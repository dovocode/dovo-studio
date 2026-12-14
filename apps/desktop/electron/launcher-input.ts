import { clipboard, nativeImage, desktopCapturer, screen, type BrowserWindow } from 'electron'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { decodeWindowIdentity, verifyLinuxIdentity } from './launcher-windows.js'
const run = promisify(execFile)
const mac = String.raw`
ObjC.import('Foundation')
const r = JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding($.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile, $.NSUTF8StringEncoding)))
const app = Application('System Events').processes.whose({unixId:r.pid})()[0]
if (!app || app.bundleIdentifier()!==r.bundleId) throw Error()
const field = app.attributes.byName('AXFocusedUIElement').value()
if(field.subrole()==='AXSecureTextField')throw Error()
const selected=field.attributes.byName('AXSelectedText')
const text=selected.value()
if(!text || typeof text!=='string')throw Error()
if(r.expected!==undefined){
 if(text!==r.expected||!selected.settable())throw Error()
 selected.value=r.text
}
JSON.stringify(text)
`
const windows = String.raw`
$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.Encoding]::UTF8
[Console]::OutputEncoding=[Text.Encoding]::UTF8
$r=[Console]::In.ReadToEnd()|ConvertFrom-Json
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$root=[Windows.Automation.AutomationElement]::FromHandle([IntPtr]([Convert]::ToInt64($r.hwnd.Substring(2),16)))
if ($root.Current.ProcessId -ne $r.pid) {throw 'changed'}
$proc=Get-Process -Id $r.pid
if($r.startTicks -and $proc.StartTime.ToUniversalTime().Ticks.ToString() -ne $r.startTicks){throw 'changed'}
$edit=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::IsTextPatternAvailableProperty,$true)
$matches=@()
foreach ($item in $root.FindAll([Windows.Automation.TreeScope]::Subtree,$edit)){
 if($item.Current.IsPassword -or $item.Current.IsOffscreen){continue}
 $pattern=$item.GetCurrentPattern([Windows.Automation.TextPattern]::Pattern)
 foreach ($range in $pattern.GetSelection()){
  $value=$range.GetText(16001)
  if($value){$matches+=@(@{field=$item;text=$value})}
 }
}
if($matches.Count -ne 1){throw 'selection'}
$text=$matches[0].text
if($null -ne $r.expected){
 if($text -cne $r.expected){throw 'changed'}
 $pattern=$matches[0].field.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
 $value=$pattern.Current.Value
 $idx=$value.IndexOf($text,[StringComparison]::Ordinal)
 if($pattern.Current.IsReadOnly -or $idx -lt 0 -or $value.LastIndexOf($text,[StringComparison]::Ordinal) -ne $idx){throw 'changed'}
 $pattern.SetValue($value.Remove($idx,$text.Length).Insert($idx,$r.text))
}
ConvertTo-Json -Compress -InputObject $text
`
function access(script: string, input: unknown): Promise<string> {
  return new Promise((resolve, reject) => {
    const args =
      process.platform === 'darwin'
        ? ['-l', 'JavaScript', '-e', script]
        : ['-NoProfile', '-NonInteractive', '-Command', script]
    const child = execFile(
      process.platform === 'darwin' ? '/usr/bin/osascript' : 'powershell.exe',
      args,
      { timeout: 5500, windowsHide: true, maxBuffer: 160000 },
      (error, out) => {
        if (!error) {
          try {
            const value: unknown = JSON.parse(out.trim())
            if (typeof value === 'string') {
              resolve(value)
              return
            }
          } catch {}
        }
        reject(
          new Error(
            'Cannot access that selection. Check accessibility permissions or copy the text instead.',
          ),
        )
      },
    )
    child.stdin?.on('error', () => {})
    child.stdin?.end(JSON.stringify(input))
  })
}
async function selection(token: string, edit?: { expected: string; text: string }) {
  const target = decodeWindowIdentity(token)
  if (!target || target.platform !== process.platform)
    throw new Error('Select text in the original window first.')
  if (target.platform !== 'linux')
    return access(target.platform === 'darwin' ? mac : windows, { ...target, ...edit })
  await verifyLinuxIdentity(target)
  const text = await clipboard.selection.readText()
  if (!edit) return text
  if (text !== edit.expected) throw new Error('The selection changed. Copy the answer instead.')
  if (!/(?:^|[\s".,])(?:gedit|mousepad|xed|leafpad|texteditor)(?:$|[\s".,])/i.test(target.wmClass))
    throw new Error('Direct paste requires a supported text editor on X11. Use Copy answer.')
  await clipboard.writeText(edit.text)
  await run('xdotool', ['key', '--window', target.wid, '--clearmodifiers', 'ctrl+v'], {
    timeout: 1500,
  })
  return text
}
export const readSelection = (id: string) => selection(id)
export const replaceSelection = (id: string, expected: string, text: string) =>
  selection(id, { expected, text })
export async function screenImage(popup: BrowserWindow, source: 'screen' | 'clipboard') {
  const getScreen = async () => {
    const display = screen.getDisplayMatching(popup.getBounds())
    const opacity = popup.getOpacity()
    try {
      popup.setOpacity(0)
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 2048, height: 2048 },
      })
      return (
        sources.find((item) => item.display_id === String(display.id))?.thumbnail ??
        (sources.length === 1 ? sources[0].thumbnail : undefined)
      )
    } finally {
      if (!popup.isDestroyed()) popup.setOpacity(opacity)
    }
  }
  const getCopy = async () => {
    const item = (await clipboard.read()).find((i) => i.types.includes('image/png'))
    if (!item) return
    const blob = await item.getType('image/png')
    if (blob.size > 16000000) throw new Error('Choose a smaller clipboard image.')
    return nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer()))
  }
  const image = source === 'clipboard' ? await getCopy() : await getScreen()
  if (!image || image.isEmpty())
    throw new Error('No image available. Check screen recording permission or copy an image.')
  const size = image.getSize()
  const ratio = Math.min(1, 2048 / Math.max(size.width, size.height))
  return (
    ratio === 1 ? image : image.resize({ width: Math.max(1, Math.round(size.width * ratio)) })
  )
    .toPNG()
    .toString('base64')
}
