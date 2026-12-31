import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { CredentialEditor, resourceError } from '@dovo/studio-ui/resource-editors'
import { McpOAuthPanel } from '@dovo/studio-ui/mcp-oauth'
import {
  credentialFields,
  credentialValues,
  ValidationError,
  safeValidationIssues,
  RuntimeRequestError,
} from '@dovo/protocol'
import { useApplicationState } from '@dovo/studio-core/state'
import { decode } from '@dovo/protocol'
import {
  mcpServerSchema,
  mcpTestResultSchema,
  useWorkspaceSelector,
  type McpServer,
} from '@dovo/studio-core'
import { McpArgumentEditor } from './mcp-argument-editor'
import { argumentRows, argumentValues } from './mcp-arguments'
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  Disclosure,
  FormField,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from '@dovo/studio-ui'
function bindings(text: string) {
  const result: Record<string, string> = {}
  for (const line of text.split('\n').filter((line) => line.trim())) {
    const parts = line.split('=').map((part) => part.trim())
    if (parts.length !== 2 || !parts[0] || !parts[1] || Object.hasOwn(result, parts[0]))
      throw new Error('Use one unique NAME=RUNTIME_ENV_NAME binding per line')
    result[parts[0]] = parts[1]
  }
  return result
}
const lines = (value: Record<string, string>) =>
  Object.entries(value)
    .map(([key, value]) => `${key}=${value}`)
    .join('\n')
export function McpEditor({
  initial,
  notes,
  scope,
  shared = false,
  onSave,
  onClose,
}: {
  notes?: string[]
  initial?: McpServer
  scope: string
  shared?: boolean
  onSave: (server: McpServer) => Promise<void>
  onClose: () => void
}) {
  const uiText = useInterfaceText()

  const request = useWorkspaceSelector((store) => store.request)
  const [draft, setDraft] = useApplicationState<McpServer>(
    initial ?? {
      name: '',
      enabled: true,
      transport: 'stdio',
      command: '',
      args: [],
      url: '',
      env: {},
      headerEnv: {},
      bearerTokenEnv: '',
    },
  )
  const [args, setArgs] = useApplicationState(() => argumentRows(initial?.args ?? []))
  const [env, setEnv] = useApplicationState(lines(initial?.env ?? {}))
  const [headers, setHeaders] = useApplicationState(lines(initial?.headerEnv ?? {}))
  const [envValues, setEnvValues] = useApplicationState(
    credentialFields(shared ? {} : (initial?.envValues ?? {})),
  )
  const [headerValues, setHeaderValues] = useApplicationState(
    credentialFields(shared ? {} : (initial?.headerValues ?? {})),
  )
  const [busy, setBusy] = useApplicationState<'test' | 'save' | null>(null)
  const [error, setError] = useApplicationState('')
  const [issues, setIssues] = useApplicationState<readonly { path: string; message: string }[]>([])
  const fieldError = (path: string) => issues.find((issue) => issue.path === path)?.message
  const [result, setResult] = useApplicationState('')
  const perform = async (test: boolean) => {
    setBusy(test ? 'test' : 'save')
    setError('')
    setIssues([])
    setResult('')
    try {
      const server = decode(mcpServerSchema, {
        ...draft,
        args: argumentValues(args),
        env: bindings(env),
        headerEnv: bindings(headers),
        envValues: shared ? undefined : credentialValues(envValues),
        headerValues: shared ? undefined : credentialValues(headerValues),
      })
      if ([server.url, ...server.args].some((value) => value.includes('__CONFIGURE_')))
        throw new Error('Replace the __CONFIGURE_…__ placeholders before saving or testing.')
      if (test) {
        const response = await request('/api/agents/mcp/test', server, mcpTestResultSchema)
        const events = response.events
        const eventList = events?.map(({ name, delivery }) => `${name} (${delivery.join(', ')})`)
        setResult(
          `Connected to ${response.server} · ${response.tools.length} tools${response.tools.length ? `: ${response.tools.join(', ')}` : ''}` +
            (eventList ? ` · MCP Events: ${eventList.join(', ') || 'none advertised'}` : ''),
        )
      } else await onSave(server)
    } catch (error) {
      setIssues(
        error instanceof ValidationError
          ? safeValidationIssues(error)
          : error instanceof RuntimeRequestError
            ? (error.issues ?? [])
            : [],
      )
      setError(resourceError(error))
    } finally {
      setBusy(null)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent className="flex max-h-[90dvh] flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle>{initial ? 'Edit MCP server' : uiText('Add MCP server')}</DialogTitle>
          <DialogDescription>
            Saved at {scope}. Test the connection before saving to see which tools it offers.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
          onSubmit={(event) => {
            event.preventDefault()
            void perform(false)
          }}
        >
          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            <fieldset disabled={!!busy} className="grid gap-4">
              {initial?.sourceUrl && (
                <a
                  className="text-xs underline"
                  href={initial.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Registry source · {initial.sourceRevision}
                </a>
              )}
              {!!notes?.length && (
                <ul className="space-y-1 text-xs text-muted-foreground">
                  {notes.map((note, i) => (
                    <li key={i}>{note}</li>
                  ))}
                </ul>
              )}
              <FormField label={uiText('Name')} error={fieldError('name')}>
                <Input
                  required
                  value={draft.name}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      name: event.target.value,
                    })
                  }
                />
              </FormField>
              <FormField label="Connection type">
                <Select
                  value={draft.transport}
                  onValueChange={(value) =>
                    setDraft({
                      ...draft,
                      transport: value === 'http' ? 'http' : 'stdio',
                      ...(value !== 'http' ? { acpTransport: undefined } : {}),
                    })
                  }
                >
                  <SelectTrigger aria-label={uiText('Transport')} className="text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="stdio">{uiText('Local command (stdio)')}</SelectItem>
                    <SelectItem value="http">Remote server (Streamable HTTP)</SelectItem>
                  </SelectContent>
                </Select>
              </FormField>
              {draft.transport === 'stdio' ? (
                <>
                  <FormField label={uiText('Command')} error={fieldError('command')}>
                    <Input
                      required
                      placeholder="npx"
                      value={draft.command}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          command: event.target.value,
                        })
                      }
                    />
                  </FormField>
                  <McpArgumentEditor
                    rows={args}
                    onChange={setArgs}
                    error={issues.find((issue) => issue.path.startsWith('args'))?.message}
                  />
                  <FormField label="Environment variables">
                    <Textarea
                      placeholder="API_KEY=MY_API_KEY"
                      value={env}
                      onChange={(event) => setEnv(event.target.value)}
                    />
                    <span className="font-normal leading-relaxed">
                      One NAME=COMPUTER_VARIABLE per line. The server receives NAME set to the value
                      of COMPUTER_VARIABLE on the computer that runs it.
                    </span>
                  </FormField>
                </>
              ) : (
                <>
                  <FormField label={uiText('Server URL')} error={fieldError('url')}>
                    <Input
                      required
                      type="url"
                      placeholder="https://example.com/mcp"
                      value={draft.url}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          url: event.target.value,
                        })
                      }
                    />
                  </FormField>
                  <label className="flex items-start gap-2 text-xs">
                    <Checkbox
                      className="mt-0.5"
                      checked={draft.acpTransport ?? false}
                      onCheckedChange={(checked) =>
                        setDraft({ ...draft, acpTransport: checked === true })
                      }
                    />
                    Prefer MCP-over-ACP when supported (requires a native MCP 2026-07-28 server)
                  </label>
                  <McpOAuthPanel draft={draft} onChange={setDraft} disabled={!!busy} />
                  <FormField
                    label="Bearer token variable (optional)"
                    error={fieldError('bearerTokenEnv')}
                  >
                    <Input
                      placeholder="MY_API_TOKEN"
                      value={draft.bearerTokenEnv}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          bearerTokenEnv: event.target.value,
                        })
                      }
                    />
                  </FormField>
                  <FormField label="Headers from environment variables">
                    <Textarea
                      placeholder="X-API-Key=MY_API_KEY"
                      value={headers}
                      onChange={(event) => setHeaders(event.target.value)}
                    />
                    <span className="font-normal leading-relaxed">
                      One Header-Name=COMPUTER_VARIABLE per line.
                    </span>
                  </FormField>
                </>
              )}
              {shared ? (
                <p className="rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                  {uiText(
                    'Shared MCP servers reference environment variables on each computer. Save literal secret values at Computer or Project on computer.',
                  )}
                </p>
              ) : (
                <Disclosure title={<> Saved secret values (optional) </>}>
                  <p className="mb-3 mt-2 text-xs leading-relaxed text-muted-foreground">
                    Store a value on the computer instead of reading it from an environment
                    variable. Saved values stay hidden.
                  </p>
                  <FormField
                    label={
                      draft.transport === 'stdio' ? 'Environment credentials' : 'Header credentials'
                    }
                  >
                    <CredentialEditor
                      fields={draft.transport === 'stdio' ? envValues : headerValues}
                      onChange={draft.transport === 'stdio' ? setEnvValues : setHeaderValues}
                      disabled={!!busy}
                    />
                  </FormField>
                </Disclosure>
              )}
              <p className="text-xs leading-relaxed text-muted-foreground">
                Test connection lists tools and any advertised MCP Events. It makes no tool calls or
                event subscriptions.
              </p>
              {error && (
                <p role="alert" className="text-xs text-destructive whitespace-pre-wrap">
                  {error}
                </p>
              )}
              {result && (
                <p role="status" className="text-xs break-words">
                  {result}
                </p>
              )}
            </fieldset>
          </div>
          <div className="mt-4 flex shrink-0 flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" disabled={!!busy} onClick={onClose}>
              {uiText('Cancel')}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!!busy}
              onClick={() => void perform(true)}
            >
              {busy === 'test' ? uiText('Testing…') : uiText('Test connection')}
            </Button>
            <Button type="submit" disabled={!!busy}>
              {busy === 'save' ? uiText('Saving…') : uiText('Save server')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
