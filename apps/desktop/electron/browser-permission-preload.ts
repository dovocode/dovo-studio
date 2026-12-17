/** Bridge permission requests/checks that Electron's boolean check cannot represent. */
export const BROWSER_PERMISSION_PRELOAD = `
if (process.isMainFrame) {
  const { contextBridge, ipcRenderer } = require('electron')
  contextBridge.executeInMainWorld({
    func: (request) => {
      const native = globalThis.queryLocalFonts
      if (typeof native !== 'function') return
      const apply = Reflect.apply
      Object.defineProperty(globalThis, 'queryLocalFonts', {
        configurable: true, writable: true,
        value: async function(...args) {
          if (!isSecureContext || window.top !== window)
            throw new DOMException('Local fonts require a secure main frame.', 'NotAllowedError')
          if (!(await request()))
            throw new DOMException('Local font access was denied.', 'NotAllowedError')
          return apply(native, globalThis, args)
        },
      })
    },
    args: [() => ipcRenderer.invoke('browser-permission:local-fonts')],
  })
  const idle = contextBridge.executeInMainWorld({
    func: (read) => {
      if (!isSecureContext || typeof IdleDetector !== 'function') return
      const permissions = navigator.permissions
      const query = permissions.query
      const request = IdleDetector.requestPermission
      const apply = Reflect.apply
      const define = Object.defineProperty
      const add = EventTarget.prototype.addEventListener
      const dispatch = EventTarget.prototype.dispatchEvent
      const stop = Event.prototype.stopImmediatePropagation
      const ChangeEvent = Event
      const statuses = new Set()
      const refresh = async () => {
        const state = await read()
        if (state === null) return
        for (const entry of statuses) {
          const status = entry.reference.deref()
          if (!status) { statuses.delete(entry); continue }
          if (entry.state === state) continue
          entry.state = state
          apply(dispatch, status, [new ChangeEvent('change')])
        }
      }
      define(permissions, 'query', {
        configurable: true, writable: true,
        value: async function(descriptor) {
          const status = await apply(query, this, arguments)
          // Keep Chromium's validation and Permissions Policy restrictions intact.
          if (this !== permissions || descriptor?.name !== 'idle-detection' ||
              !document.featurePolicy.allowsFeature('idle-detection')) return status
          const state = await read()
          if (state === null) return status
          const entry = { reference: new WeakRef(status), state }
          statuses.add(entry)
          define(status, 'state', { configurable: true, get: () => entry.state })
          apply(add, status, ['change', (event) => {
            if (!event.isTrusted) return
            apply(stop, event, [])
            void refresh()
          }, true])
          return status
        },
      })
      define(IdleDetector, 'requestPermission', {
        configurable: true, writable: true,
        value: async function() {
          try { return await apply(request, this, arguments) }
          finally { await refresh() }
        },
      })
      return { refresh }
    },
    args: [async () => {
      try { return await ipcRenderer.invoke('browser-permission:idle-state') }
      catch (error) {
        // Session preloads also run in unmanaged OAuth/extension popups. Those keep
        // Chromium's native denied state rather than gaining a Studio permission bridge.
        if (error.message.includes("No handler registered for 'browser-permission:idle-state'")) return null
        throw error
      }
    }],
  })
  ipcRenderer.on('browser-permission:idle-changed', () => idle?.refresh())
  contextBridge.executeInMainWorld({
    func: (publish) => {
      const scan = () => {
        try {
          const mc = navigator && navigator.modelContext
          if (!mc) return
          const raw = typeof mc.listTools === 'function' ? mc.listTools() : mc.tools
          Promise.resolve(raw)
            .then((tools) => {
              if (Array.isArray(tools) && tools.length) {
                publish(location.origin, tools)
              }
            })
            .catch(() => {})
        } catch {
          // Ignore pages with restricted navigator proxies.
        }
      }
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', scan, { once: true })
      } else {
        scan()
      }
      window.addEventListener('modelcontextchange', scan)
    },
    args: [(origin, tools) => ipcRenderer.send('browser:webmcp-tools', { origin, tools })],
  })
  contextBridge.executeInMainWorld({
    func: (registerHandler, unregisterHandler) => {
      if (!navigator || typeof navigator !== 'object') return
      try {
        Object.defineProperty(navigator, 'registerProtocolHandler', {
          configurable: true,
          writable: true,
          value: function(scheme, url) {
            if (typeof scheme !== 'string' || typeof url !== 'string')
              throw new TypeError('Scheme and URL template must be strings.')
            registerHandler(scheme, url, document.title || '')
          },
        })
        Object.defineProperty(navigator, 'unregisterProtocolHandler', {
          configurable: true,
          writable: true,
          value: function(scheme, url) {
            if (typeof scheme !== 'string' || typeof url !== 'string') return
            unregisterHandler(scheme, url)
          },
        })
      } catch {
        // Ignore pages with non-configurable navigator overrides.
      }
    },
    args: [
      (scheme, urlTemplate, title) =>
        ipcRenderer.send('browser:protocol-handler-register', { scheme, urlTemplate, title }),
      (scheme, urlTemplate) =>
        ipcRenderer.send('browser:protocol-handler-unregister', { scheme, urlTemplate }),
    ],
  })
  window.addEventListener(
    'submit',
    (event) => {
      if (!event.isTrusted) return
      const form = event.target
      if (!form || typeof form.querySelectorAll !== 'function') return
      const localhost =
        location.hostname === 'localhost' ||
        location.hostname === '127.0.0.1' ||
        location.hostname === '::1'
      if (!isSecureContext && !localhost) return
      const passwords = [...form.querySelectorAll('input[type="password"]')].filter(
        (el) => !el.disabled && typeof el.value === 'string' && el.value.length > 0,
      )
      if (!passwords.length) return
      const password = passwords[passwords.length - 1].value
      const users = [
        ...form.querySelectorAll(
          'input[autocomplete~="username"], input[type="email"], input[type="text"], input:not([type])',
        ),
      ].filter((el) => !el.disabled && typeof el.value === 'string' && el.value.trim().length > 0)
      const userEl =
        users.find((el) => /username|email/i.test(el.autocomplete || '')) ||
        users.find((el) => el.type === 'email') ||
        users.find((el) => /user|email|login|account/i.test((el.name || '') + ' ' + (el.id || ''))) ||
        users[0]
      if (!userEl) return
      ipcRenderer.send('browser:credential-submit', {
        username: userEl.value.trim().slice(0, 512),
        password: password.slice(0, 4096),
      })
    },
    true,
  )
}
`

/** Electron supplies neither background execution controller. Make feature detection truthful. */
export const BROWSER_UNAVAILABLE_BACKGROUND_PRELOAD = `
require('electron').contextBridge.executeInMainWorld({
  func: () => {
    if (typeof ServiceWorkerRegistration === 'undefined') return
    for (const name of ['sync', 'periodicSync', 'backgroundFetch'])
      delete ServiceWorkerRegistration.prototype[name]
  },
})
`
