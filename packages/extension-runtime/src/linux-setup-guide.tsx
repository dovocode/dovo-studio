import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'

export function LinuxSetupGuide({ onConnect }: { onConnect: () => void }) {
  const uiText = useInterfaceText()

  const [open, setOpen] = useState(false)
  const [channel, setChannel] = useState<'stable' | 'nightly'>('stable')
  const [copied, setCopied] = useState('')
  const [error, setError] = useState('')
  const launcher = channel === 'nightly' ? 'dovo-server-nightly' : 'dovo-server'
  const commands = [
    {
      title: '1. Install the server',
      command: `bash -o pipefail -c 'curl -fsSL https://raw.githubusercontent.com/dovocode/dovo-studio/main/scripts/install-linux-server.sh | bash -s -- --channel ${channel} --host 0.0.0.0'`,
      detail:
        'Run in a terminal on the Linux host as your normal user, without sudo. The installer verifies the download and registers a systemd user service. Run the same command again to upgrade.',
    },
    {
      title: '2. Check the service and generate a pairing code',
      command: `~/.local/bin/${launcher} service status\n~/.local/bin/${launcher} pair`,
      detail:
        'Use the LAN or VPN address and eight-digit code printed on the host to connect this desktop. On mobile, scan the printed QR code. Codes expire after two minutes.',
    },
    {
      title: 'Optional: keep running after logout and reboot',
      command: 'sudo loginctl enable-linger "$USER"',
      detail:
        'Run on the Linux host if you want the service to stay available without a login session. This step needs administrator permission.',
    },
  ]
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        setOpen(value)
        setCopied('')
        setError('')
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          Set up Linux server
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[90dvh] max-w-2xl flex-col overflow-hidden">
        <DialogTitle className="shrink-0">Set up a Linux server</DialogTitle>
        <DialogDescription className="shrink-0">
          Add another environment to your workspace. Requires Linux x64 or ARM64 with glibc, Bash,
          curl, jq, tar, sha256sum and a running systemd user manager.
        </DialogDescription>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          <div className="grid gap-1 text-xs font-medium">
            <span>Release channel</span>
            <Select
              value={channel}
              onValueChange={(next) => {
                if (next !== 'stable' && next !== 'nightly') return
                setChannel(next)
                setCopied('')
                setError('')
              }}
            >
              <SelectTrigger aria-label="Release channel" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="stable">Stable</SelectItem>
                <SelectItem value="nightly">Nightly</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <p className="text-xs text-muted-foreground">
            Stable is recommended. Nightly includes the newest changes and may be less stable.
          </p>
          {commands.map((step) => (
            <div key={step.title} className="space-y-2 rounded-md border p-3">
              <h3 className="text-sm font-medium">{step.title}</h3>
              <p className="text-xs leading-5 text-muted-foreground">{step.detail}</p>
              <pre className="overflow-x-auto rounded bg-muted p-3 text-xs">
                <code>{step.command}</code>
              </pre>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setError('')
                  void copyTextToClipboard(step.command)
                    .then(() => setCopied(step.title))
                    .catch(() =>
                      setError('Could not copy. Select the command and copy it manually.'),
                    )
                }}
              >
                {copied === step.title ? uiText('Copied') : 'Copy command'}
              </Button>
            </div>
          ))}
          <p className="text-xs leading-5 text-muted-foreground">
            Connect over the same LAN or Tailscale/NetBird VPN using HTTP on port 51464. Allow that
            port through the host firewall for your network. Install and authenticate your agent
            providers on the Linux host under the same user. Data stays in ~/.dovo.
          </p>
          {!!error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </div>
        <Button
          className="shrink-0"
          onClick={() => {
            setOpen(false)
            onConnect()
          }}
        >
          Server ready — connect computer
        </Button>
      </DialogContent>
    </Dialog>
  )
}
