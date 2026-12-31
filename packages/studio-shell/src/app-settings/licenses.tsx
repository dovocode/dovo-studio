import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Disclosure } from '@dovo/studio-ui'
import { useState } from 'react'
import { Button, Dialog, DialogContent, DialogTitle, DialogDescription } from '@dovo/studio-ui'
import aiElements from '../../../studio-ui/licenses/ai-elements.txt?raw'
import shadcn from '../../../studio-ui/licenses/shadcn-ui.txt?raw'
import simulatorProtocols from '../../../../docs/licenses/simulator-protocols.md?raw'
import idb from '../../../../docs/licenses/idb-MIT.txt?raw'
import apache from '../../../../docs/licenses/Apache-2.0.txt?raw'
import t3MiddleTruncate from '../../../../docs/licenses/t3-code-MIT.txt?raw'
import { SettingRow } from './layout'
const notices = [
  ['AI Elements', aiElements],
  ['shadcn/ui', shadcn],
  ['T3 Code middle truncation', t3MiddleTruncate],
  ['Simulator protocols', simulatorProtocols],
  ['idb companion', idb],
  ['Apache License 2.0', apache],
] as const
export function LicenseSettingsRow() {
  const uiText = useInterfaceText()

  const [open, setOpen] = useState(false)
  return (
    <>
      <SettingRow
        label={uiText('Open source notices')}
        description="License notices for adapted UI components and optional simulator tools."
      >
        <Button variant="outline" onClick={() => setOpen(true)}>
          View notices
        </Button>
      </SettingRow>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden sm:max-w-2xl">
          <DialogTitle className="shrink-0">{uiText('Open source notices')}</DialogTitle>
          <DialogDescription className="shrink-0">
            Notices included with Dovo’s adapted components and optional tools.
          </DialogDescription>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
            {notices.map(([name, text]) => (
              <Disclosure key={name} title={<>{name}</>}>
                <pre className="mt-3 whitespace-pre-wrap break-words text-xs text-muted-foreground">
                  {text}
                </pre>
              </Disclosure>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
