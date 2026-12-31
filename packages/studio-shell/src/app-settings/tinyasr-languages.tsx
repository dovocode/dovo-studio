import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  dictationDownloadProgress,
  missingTinyAsrLanguagePacks,
  resolveTinyAsrLanguagePacks,
  tinyAsrDownloadSizeLabel,
  tinyAsrLanguagePacks,
  type DictationLanguage,
  type DictationStatus,
} from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'
import { SettingRow } from './layout'

export function TinyAsrLanguageSettings({
  selectedLanguages,
  activeDictationLanguage,
  status,
  downloading,
  canDownload,
  targetLabel,
  onTogglePack,
  onDownloadSelected,
  onCancelDownload,
}: {
  selectedLanguages: readonly DictationLanguage[]
  activeDictationLanguage?: string
  status: DictationStatus | null | undefined
  downloading: boolean
  canDownload: boolean
  targetLabel?: string
  onTogglePack: (packId: string) => void
  onDownloadSelected: (languages: readonly DictationLanguage[]) => void
  onCancelDownload?: () => void
}) {
  const uiText = useInterfaceText()
  const activePacks = resolveTinyAsrLanguagePacks([
    ...selectedLanguages,
    ...(activeDictationLanguage ? [activeDictationLanguage] : []),
  ])
  const selectedIds = new Set(activePacks.map((pack) => pack.id))
  const installedIds = new Set(status?.installedTinyAsrPacks ?? [])
  const missingPacks = missingTinyAsrLanguagePacks(
    selectedLanguages,
    status?.installedTinyAsrPacks,
    activeDictationLanguage,
  )
  const missingBytes = missingPacks.reduce((sum, pack) => sum + pack.bytes, 0)
  const downloadLanguages = activePacks.map((pack) => pack.primaryLanguage)

  return (
    <div>
      <SettingRow
        label={uiText('Offline languages')}
        description="Choose which TinyASR language packs to keep offline and active for automatic detection. English and Spanish are bundled; Dutch and Greek are pre-selected to download."
      >
        <div className="flex flex-wrap items-center justify-end gap-2">
          {downloading ? (
            <>
              <span role="status" className="text-xs text-muted-foreground">
                Downloading…{' '}
                {dictationDownloadProgress(
                  status?.downloaded ?? 0,
                  'tinyasr',
                  status?.downloadTotalBytes,
                )}
                %
              </span>
              {onCancelDownload && (
                <Button variant="outline" size="sm" onClick={onCancelDownload}>
                  {uiText('Cancel download')}
                </Button>
              )}
            </>
          ) : missingPacks.length > 0 ? (
            <Button
              variant="outline"
              size="sm"
              disabled={!canDownload}
              onClick={() => onDownloadSelected(downloadLanguages)}
            >
              Download selected ({tinyAsrDownloadSizeLabel(missingBytes)})
            </Button>
          ) : (
            <span role="status" className="text-xs text-muted-foreground">
              {targetLabel
                ? `Selected languages ready on ${targetLabel}`
                : 'Selected languages ready offline'}
            </span>
          )}
        </div>
      </SettingRow>
      <div className="flex flex-wrap gap-1.5 px-4 pb-3 pt-1">
        {tinyAsrLanguagePacks.map((pack) => {
          const selected = selectedIds.has(pack.id)
          const installed = pack.bundled || installedIds.has(pack.id)
          const badge = pack.bundled
            ? 'Bundled'
            : installed
              ? 'Ready'
              : tinyAsrDownloadSizeLabel(pack.bytes)
          return (
            <button
              key={pack.id}
              type="button"
              aria-pressed={selected}
              disabled={pack.bundled || downloading}
              onClick={() => onTogglePack(pack.id)}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default ${
                selected
                  ? 'border-primary/60 bg-accent text-foreground'
                  : 'border-border bg-transparent text-muted-foreground hover:bg-accent/50 hover:text-foreground'
              }`}
            >
              <span>{pack.label}</span>
              <span className="text-[11px] opacity-75">{badge}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
