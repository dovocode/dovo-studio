import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { ImportedCodeTheme } from '@dovo/studio-core/code-themes'
import { CircleCheck, TriangleAlert } from 'lucide-react'
import {
  contrastAreas,
  faintTerminalColors,
  readableContrast,
  type ContrastArea,
} from '../code-theme-report'

const areaNames = {
  editor: 'Editor and diffs',
  sidebar: 'Sidebar',
  terminal: 'Terminal',
} satisfies Record<ContrastArea['id'], string>

/** Shows how readable an imported theme is before the user relies on it. */
export function CodeThemeContrast({ theme }: { theme: ImportedCodeTheme }) {
  const uiText = useInterfaceText()
  const areas = contrastAreas(theme)
  const faint = faintTerminalColors(theme)
  const readable = areas.every((area) => area.readable)
  return (
    <section aria-label={uiText('Contrast check')} className="space-y-2 px-4 py-3 text-xs">
      <p role="status" className="flex items-start gap-2">
        {readable ? (
          <CircleCheck aria-hidden className="mt-0.5 size-3.5 shrink-0 text-status-success" />
        ) : (
          <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-status-warning" />
        )}
        <span>
          {readable
            ? uiText('Text in this theme is easy to read. Every area has at least {value0}:1.', {
                value0: readableContrast,
              })
            : uiText(
                'Some text in this theme can be hard to read. WCAG AA asks for at least {value0}:1.',
                { value0: readableContrast },
              )}
        </span>
      </p>
      <ul className="grid gap-2 sm:grid-cols-3">
        {areas.map((area) => (
          <li key={area.id} className="flex min-w-0 items-center gap-2 rounded-md border p-2">
            <span
              aria-hidden
              className="grid size-8 shrink-0 place-items-center rounded border font-mono"
              style={{ color: area.foreground, backgroundColor: area.background }}
            >
              Aa
            </span>
            <span className="min-w-0">
              <span className="block truncate">{uiText(areaNames[area.id])}</span>
              <span className="block text-muted-foreground tabular-nums">
                {area.contrast.toFixed(1)}:1 · {area.readable ? uiText('Passes') : uiText('Low')}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {faint.length > 0 && (
        <p className="text-muted-foreground">
          {uiText('Terminals replace these faint colors with a readable one: {value0}.', {
            value0: faint.map((name) => uiText(name)).join(', '),
          })}
        </p>
      )}
    </section>
  )
}
