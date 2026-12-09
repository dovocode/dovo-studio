import { useState } from 'react'
import {
  artifactPdfDefaults,
  artifactPdfOptionsSchema,
  artifactPdfPaperChoices,
  artifactPngWidthSchema,
  ARTIFACT_PNG_DEFAULT_WIDTH,
  decodeResult,
  type ArtifactPdfOptions,
} from '@dovo/protocol'
import {
  Button,
  Checkbox,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  cn,
} from '@dovo/studio-ui'
import { LoaderCircle, X } from 'lucide-react'

export function ArtifactExportOptions({
  busy,
  disabled,
  onPdf,
  onPng,
  onClose,
}: {
  busy: boolean
  disabled: boolean
  onPdf: (options: ArtifactPdfOptions) => void
  onPng: (width: number) => void
  onClose: () => void
}) {
  const [format, setFormat] = useState<'pdf' | 'png'>('pdf')
  const [paperSize, setPaperSize] = useState<string>(artifactPdfDefaults.paperSize)
  const [landscape, setLandscape] = useState<boolean>(artifactPdfDefaults.landscape)
  const [margin, setMargin] = useState(String(artifactPdfDefaults.marginMm))
  const [scale, setScale] = useState(String(artifactPdfDefaults.scale))
  const [background, setBackground] = useState<boolean>(artifactPdfDefaults.background)
  const [width, setWidth] = useState(String(ARTIFACT_PNG_DEFAULT_WIDTH))
  const options = decodeResult(artifactPdfOptionsSchema, {
    paperSize,
    landscape,
    marginMm: margin.trim() ? Number(margin) : NaN,
    scale: scale.trim() ? Number(scale) : NaN,
    background,
  }).data
  const pngWidth = decodeResult(artifactPngWidthSchema, width.trim() ? Number(width) : NaN).data
  const valid = format === 'pdf' ? !!options : pngWidth !== undefined
  return (
    <section
      aria-label="Export options"
      className="shrink-0 border-b border-border-hairline bg-surface-l2/70 px-4 py-3.5 text-xs"
    >
      <div className="mx-auto max-w-2xl">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div
              className="inline-flex items-center rounded-[var(--radius-control)] border border-border-hairline bg-surface-l1/75 p-0.5"
              aria-label="Export format"
            >
              {(['pdf', 'png'] as const).map((value) => (
                <Button
                  key={value}
                  size="sm"
                  variant="ghost"
                  className={cn(
                    'h-[26px] rounded-[calc(var(--radius-control)-2px)] border border-transparent px-3 text-xs font-medium',
                    format === value
                      ? 'border-border-hairline/70 bg-surface-l3 text-ink-primary shadow-2xs hover:bg-surface-l3'
                      : 'text-ink-tertiary hover:bg-transparent hover:text-ink-primary',
                  )}
                  aria-pressed={format === value}
                  disabled={busy}
                  onClick={() => setFormat(value)}
                >
                  {value.toUpperCase()}
                </Button>
              ))}
            </div>
            <span className="text-[11px] font-medium text-ink-tertiary">Export settings</span>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="size-7 text-ink-tertiary hover:text-ink-primary"
            aria-label="Close export options"
            onClick={onClose}
          >
            <X className="size-3.5" />
          </Button>
        </div>
        <fieldset disabled={busy} className="grid grid-cols-2 gap-3">
          {format === 'pdf' ? (
            <>
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium text-ink-secondary">Paper size</span>
                <Select value={paperSize} disabled={busy} onValueChange={setPaperSize}>
                  <SelectTrigger
                    aria-label="Paper size"
                    className="h-8 rounded-[var(--radius-control)] border-border-hairline bg-surface-l3 text-xs"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {artifactPdfPaperChoices.map((choice) => (
                      <SelectItem key={choice.value} value={choice.value}>
                        {choice.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium text-ink-secondary">Orientation</span>
                <Select
                  value={landscape ? 'landscape' : 'portrait'}
                  disabled={busy}
                  onValueChange={(value) => setLandscape(value === 'landscape')}
                >
                  <SelectTrigger
                    aria-label="Orientation"
                    className="h-8 rounded-[var(--radius-control)] border-border-hairline bg-surface-l3 text-xs"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="portrait">Portrait</SelectItem>
                    <SelectItem value="landscape">Landscape</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium text-ink-secondary">Margins (mm)</span>
                <Input
                  aria-label="Margins (mm)"
                  className="h-8 rounded-[var(--radius-control)] border-border-hairline bg-surface-l3 text-xs"
                  type="number"
                  min={0}
                  max={50}
                  step="any"
                  value={margin}
                  onChange={(event) => setMargin(event.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium text-ink-secondary">Scale (%)</span>
                <Input
                  aria-label="Scale (%)"
                  className="h-8 rounded-[var(--radius-control)] border-border-hairline bg-surface-l3 text-xs"
                  type="number"
                  min={10}
                  max={200}
                  step="any"
                  value={scale}
                  onChange={(event) => setScale(event.target.value)}
                />
              </label>
              <label className="col-span-2 flex items-center gap-2 text-ink-secondary">
                <Checkbox
                  checked={background}
                  onCheckedChange={(checked) => setBackground(checked === true)}
                />
                Include backgrounds
              </label>
            </>
          ) : (
            <label className="col-span-2 flex flex-col gap-1.5">
              <span className="text-[11px] font-medium text-ink-secondary">Width (px)</span>
              <Input
                aria-label="Width (px)"
                className="h-8 rounded-[var(--radius-control)] border-border-hairline bg-surface-l3 text-xs"
                type="number"
                min={320}
                max={4096}
                step={1}
                value={width}
                onChange={(event) => setWidth(event.target.value)}
              />
            </label>
          )}
        </fieldset>
        <p className="mt-2.5 text-[11px] text-ink-tertiary">
          {format === 'pdf'
            ? paperSize === 'auto'
              ? 'Automatic keeps any page size and orientation defined by the artifact. A4 is the fallback.'
              : 'Print layout with your selected page size and orientation.'
            : 'Full page at this width. Height adjusts to the content.'}
        </p>
        {!valid && (
          <p role="alert" className="mt-2 text-status-error">
            {format === 'pdf'
              ? 'Enter margins from 0–50 mm and a scale from 10–200%.'
              : 'Enter a whole width from 320–4096 px.'}
          </p>
        )}
        <div className="mt-3 flex items-center justify-between gap-2 border-t border-border-hairline/70 pt-2.5">
          <span className="text-[11px] text-ink-tertiary">Selected saved version</span>
          <Button
            size="sm"
            className="h-8 gap-2 text-xs"
            disabled={disabled || busy || !valid}
            onClick={() => {
              if (format === 'pdf' && options) onPdf(options)
              if (format === 'png' && pngWidth !== undefined) onPng(pngWidth)
            }}
          >
            {busy && <LoaderCircle className="size-3 animate-spin" />}
            {busy ? 'Exporting…' : `Export ${format.toUpperCase()}`}
          </Button>
        </div>
      </div>
    </section>
  )
}
