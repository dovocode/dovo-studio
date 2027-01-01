import { registerEditMenu } from './edit-menu.js'
import { app, BrowserWindow, type AuthInfo, type WebContents } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { formatHttpAuthScheme, isPlainHttpNonLoopback } from '@dovo/protocol'

export interface BrowserAuthChallenge {
  url: string
  origin: string
  host: string
  port?: number
  scheme: string
  schemeLabel: string
  realm: string
  isProxy: boolean
  isPlainHttp: boolean
  attempt: number
}

export interface BrowserAuthCredentials {
  username: string
  password: string
}

export interface BrowserAuthPromptHandle {
  answer: Promise<BrowserAuthCredentials | undefined>
  close(): void
}

function sanitizeLine(value: string, maxLength: number): string {
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .trim()
    .slice(0, maxLength)
}

export function isPromptableAuthUrl(url: string, isProxy: boolean): boolean {
  if (isProxy) return true
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export function buildBrowserAuthChallenge(
  url: string,
  authInfo: Pick<AuthInfo, 'isProxy' | 'scheme' | 'host' | 'port' | 'realm'>,
  attempt: number,
): BrowserAuthChallenge {
  let origin = ''
  let fallbackHost = ''
  let fallbackPort: number | undefined
  try {
    const parsed = new URL(url)
    origin = parsed.origin
    fallbackHost = parsed.hostname
    if (parsed.port) {
      const parsedPort = Number.parseInt(parsed.port, 10)
      if (Number.isSafeInteger(parsedPort) && parsedPort > 0) fallbackPort = parsedPort
    }
  } catch {
    origin = ''
  }
  const host = sanitizeLine(authInfo.host || fallbackHost || 'unknown host', 255)
  const port =
    typeof authInfo.port === 'number' && Number.isSafeInteger(authInfo.port) && authInfo.port > 0
      ? authInfo.port
      : fallbackPort
  const scheme = sanitizeLine(authInfo.scheme || 'basic', 64)
  const realm = sanitizeLine(authInfo.realm || '', 256)
  const effectiveOrigin =
    origin || (authInfo.isProxy ? `http://${host}${port ? `:${port}` : ''}` : '')
  return {
    url: sanitizeLine(url, 2048),
    origin: effectiveOrigin,
    host,
    ...(port !== undefined ? { port } : {}),
    scheme,
    schemeLabel: formatHttpAuthScheme(scheme),
    realm,
    isProxy: !!authInfo.isProxy,
    isPlainHttp: !authInfo.isProxy && isPlainHttpNonLoopback(effectiveOrigin || url),
    attempt: Math.max(1, Math.floor(attempt)),
  }
}

export interface LoginWebContentsLike {
  readonly id: number
  isDestroyed(): boolean
  once(event: 'destroyed', listener: () => void): unknown
  removeListener?(event: 'destroyed', listener: () => void): unknown
}

export function createBrowserAuthCoordinator<W = BrowserWindow>(options: {
  openPrompt: (input: { parent?: W; challenge: BrowserAuthChallenge }) => BrowserAuthPromptHandle
  findParentWindow: (webContents: LoginWebContentsLike | null) => W | undefined
  now?: () => number
  attemptWindowMs?: number
}) {
  const now = options.now ?? (() => Date.now())
  const attemptWindowMs = options.attemptWindowMs ?? 60_000
  const activeByContents = new Map<number, { cancel: () => void }>()
  const attempts = new Map<string, { count: number; updatedAt: number }>()

  const handleLogin = (
    event: { preventDefault(): void },
    webContents: LoginWebContentsLike | null,
    details: { url: string },
    authInfo: Pick<AuthInfo, 'isProxy' | 'scheme' | 'host' | 'port' | 'realm'>,
    callback: (username?: string, password?: string) => void,
  ): boolean => {
    if (webContents?.isDestroyed() || !isPromptableAuthUrl(details.url, !!authInfo.isProxy)) {
      return false
    }
    event.preventDefault()

    const contentsId = webContents?.id ?? -1
    // Cancel any stale pending auth prompt for the same webContents.
    activeByContents.get(contentsId)?.cancel()

    const attemptKey = JSON.stringify([
      contentsId,
      !!authInfo.isProxy,
      authInfo.host,
      authInfo.port,
      authInfo.realm,
    ])
    const prev = attempts.get(attemptKey)
    const timestamp = now()
    const attempt = prev && timestamp - prev.updatedAt <= attemptWindowMs ? prev.count + 1 : 1
    attempts.set(attemptKey, { count: attempt, updatedAt: timestamp })

    const challenge = buildBrowserAuthChallenge(details.url, authInfo, attempt)
    let settled = false
    let prompt: BrowserAuthPromptHandle | undefined

    const finish = (credentials?: BrowserAuthCredentials) => {
      if (settled) return
      settled = true
      if (activeByContents.get(contentsId)?.cancel === cancel) {
        activeByContents.delete(contentsId)
      }
      webContents?.removeListener?.('destroyed', onDestroyed)
      if (!credentials) {
        attempts.delete(attemptKey)
        callback()
      } else {
        attempts.set(attemptKey, { count: attempt, updatedAt: now() })
        callback(credentials.username, credentials.password)
      }
    }

    const cancel = () => {
      prompt?.close()
      finish(undefined)
    }

    const onDestroyed = () => cancel()
    webContents?.once('destroyed', onDestroyed)
    activeByContents.set(contentsId, { cancel })

    try {
      prompt = options.openPrompt({
        parent: options.findParentWindow(webContents),
        challenge,
      })
    } catch {
      finish(undefined)
      return true
    }

    void prompt.answer.then(
      (credentials) => finish(credentials),
      () => finish(undefined),
    )
    return true
  }

  return {
    handleLogin,
    dispose() {
      for (const entry of [...activeByContents.values()]) entry.cancel()
      activeByContents.clear()
      attempts.clear()
    },
  }
}

/** Trusted, isolated native sign-in modal for HTTP Basic, Digest, NTLM, Negotiate, and Proxy auth. */
export function openBrowserAuthPrompt(options: {
  parent?: BrowserWindow
  challenge: BrowserAuthChallenge
}): BrowserAuthPromptHandle {
  const directory = join(app.getPath('userData'), 'browser-runtime')
  mkdirSync(directory, { recursive: true })
  const preload = join(directory, 'auth-prompt.cjs')
  writeFileSync(
    preload,
    `const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('authPrompt',{
  read:()=>ipcRenderer.invoke('browser-auth:read'),
  answer:value=>ipcRenderer.send('browser-auth:answer',value),
})`,
  )
  const window = new BrowserWindow({
    title: options.challenge.isProxy ? 'Proxy authentication' : 'Sign in',
    parent: options.parent,
    modal: !!options.parent,
    width: 440,
    height: options.challenge.isPlainHttp || options.challenge.attempt > 1 ? 370 : 320,
    minWidth: 360,
    minHeight: 280,
    resizable: false,
    show: false,
    autoHideMenuBar: true,
    webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false },
  })

  let settled = false
  let settle = (_value: BrowserAuthCredentials | undefined) => {}
  const answer = new Promise<BrowserAuthCredentials | undefined>((resolve) => {
    settle = resolve
  })
  const finish = (value?: BrowserAuthCredentials) => {
    if (settled) return
    settled = true
    settle(value)
    if (!window.isDestroyed()) window.close()
  }

  registerEditMenu(window)
  window.webContents.ipc.handle('browser-auth:read', (event) =>
    event.senderFrame === window.webContents.mainFrame ? options.challenge : undefined,
  )
  window.webContents.ipc.on('browser-auth:answer', (event, raw: unknown) => {
    if (event.senderFrame !== window.webContents.mainFrame) return
    if (
      !raw ||
      typeof raw !== 'object' ||
      !('username' in raw) ||
      !('password' in raw) ||
      typeof raw.username !== 'string' ||
      typeof raw.password !== 'string'
    ) {
      finish(undefined)
      return
    }
    finish({
      username: raw.username.slice(0, 1024),
      password: raw.password.slice(0, 4096),
    })
  })

  const timeout = setTimeout(() => finish(undefined), 5 * 60_000)
  window.once('closed', () => {
    clearTimeout(timeout)
    if (!settled) {
      settled = true
      settle(undefined)
    }
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())

  const html = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<style>
:root{color-scheme:light dark;font:14px system-ui,-apple-system,sans-serif}
*{box-sizing:border-box}
body{margin:20px;display:flex;flex-direction:column;gap:12px}
h1{font-size:17px;margin:0}
#meta{margin:0;font-size:13px;opacity:.78;overflow-wrap:anywhere}
.banner{margin:0;padding:8px 10px;border-radius:8px;font-size:12px;background:rgba(127,127,127,.16)}
#retry{color:#d93025;background:rgba(217,48,37,.12)}
@media (prefers-color-scheme:dark){#retry{color:#ff8a80}}
label{display:flex;flex-direction:column;gap:5px;font-size:12px;font-weight:500}
input{width:100%;font:inherit;font-size:14px;padding:8px 10px;border-radius:8px;border:1px solid rgba(127,127,127,.35);background:transparent;color:inherit}
.pw-row{display:flex;gap:6px}
.pw-row input{flex:1}
button{font:inherit;font-size:13px;padding:8px 14px;border-radius:8px;border:1px solid rgba(127,127,127,.35);background:transparent;color:inherit;cursor:pointer}
button.primary{background:#2563eb;border-color:#2563eb;color:#fff;font-weight:500}
footer{display:flex;justify-content:flex-end;gap:8px;margin-top:4px}
[hidden]{display:none!important}
</style></head><body>
<h1 id="title">Sign in</h1>
<p id="meta"></p>
<p id="warning" class="banner" hidden></p>
<p id="retry" class="banner" role="alert" hidden></p>
<form id="form">
  <label>Username
    <input id="username" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false">
  </label>
  <label style="margin-top:10px">Password
    <span class="pw-row">
      <input id="password" type="password" autocomplete="off">
      <button id="toggle" type="button" aria-label="Show password">Show</button>
    </span>
  </label>
  <footer>
    <button id="cancel" type="button">Cancel</button>
    <button id="submit" type="submit" class="primary">Sign in</button>
  </footer>
</form>
<script>
const form=document.getElementById('form'),u=document.getElementById('username'),p=document.getElementById('password'),t=document.getElementById('toggle');
t.onclick=()=>{const s=p.type==='password';p.type=s?'text':'password';t.textContent=s?'Hide':'Show';t.setAttribute('aria-label',s?'Hide password':'Show password')};
window.authPrompt.read().then(c=>{
  if(!c)return;
  const target=c.port?c.host+':'+c.port:c.host;
  document.title=c.isProxy?'Proxy authentication':'Sign in to '+target;
  document.getElementById('title').textContent=c.isProxy?'Proxy authentication required':'Sign in to '+target;
  document.getElementById('meta').textContent=c.realm?c.schemeLabel+' authentication · “'+c.realm+'”':c.schemeLabel+' authentication required';
  const w=document.getElementById('warning');
  w.hidden=!c.isPlainHttp;
  if(c.isPlainHttp)w.textContent='Your connection to this site is not private (HTTP). Credentials are sent unencrypted.';
  const r=document.getElementById('retry');
  r.hidden=c.attempt<=1;
  if(c.attempt>1)r.textContent='The server rejected your previous credentials. Try again.';
  u.focus();
});
form.onsubmit=e=>{e.preventDefault();const creds={username:u.value,password:p.value};p.value='';window.authPrompt.answer(creds)};
document.getElementById('cancel').onclick=()=>{p.value='';window.authPrompt.answer(null)};
document.addEventListener('keydown',e=>{if(e.key==='Escape'){p.value='';window.authPrompt.answer(null)}});
</script></body></html>`

  void window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).then(
    () => {
      if (!window.isDestroyed()) window.show()
    },
    (error: unknown) => {
      console.error('Could not load the sign-in prompt.', error)
      finish(undefined)
    },
  )

  return {
    answer,
    close: () => finish(undefined),
  }
}

export function resolveAuthPromptParent(
  webContents: WebContents | null,
): BrowserWindow | undefined {
  return (
    (webContents ? BrowserWindow.fromWebContents(webContents) : null) ??
    BrowserWindow.getFocusedWindow() ??
    BrowserWindow.getAllWindows().find((win) => !win.isDestroyed())
  )
}
