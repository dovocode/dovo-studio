import { Menu, type BrowserWindow, type WebContents } from 'electron'

export function registerEditMenu(
  window: BrowserWindow,
  contents: WebContents = window.webContents,
) {
  contents.on('context-menu', (_event, params) => {
    if (!params.isEditable && !params.misspelledWord && !params.selectionText) return
    const template: Electron.MenuItemConstructorOptions[] = []
    if (params.misspelledWord) {
      if (params.dictionarySuggestions.length > 0) {
        for (const suggestion of params.dictionarySuggestions.slice(0, 6)) {
          template.push({
            label: suggestion,
            click: () => contents.replaceMisspelling(suggestion),
          })
        }
      } else {
        template.push({ label: 'No spelling suggestions', enabled: false })
      }
      template.push(
        { type: 'separator' },
        {
          label: 'Add to dictionary',
          click: () => contents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
        },
        { type: 'separator' },
      )
    }
    const { canCut, canCopy, canPaste, canSelectAll } = params.editFlags
    if (params.isEditable) template.push({ role: 'cut', enabled: canCut })
    template.push({ role: 'copy', enabled: canCopy })
    if (params.isEditable) template.push({ role: 'paste', enabled: canPaste })
    template.push({ type: 'separator' }, { role: 'selectAll', enabled: canSelectAll })
    Menu.buildFromTemplate(template).popup({ window })
  })
}
