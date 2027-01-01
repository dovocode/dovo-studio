import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Check, Copy, Globe, Moon, Pencil, Plus, RotateCcw, Sun, X } from 'lucide-react'
import { Badge, Button, Input, Kbd } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { LAUNCHER_FOOTER_BAR, LAUNCHER_HEADER_BAR } from './launcher-thread-style'
import {
  defaultLabelForTimeZone,
  formatAllWorldClocksSummary,
  listAllIanaTimeZones,
  readWorldClockHour12,
  writeWorldClockHour12,
} from './launcher-refinements'

export type ClockZone = {
  id: string
  label: string
  timeZone: string
}

const DEFAULT_ZONES: readonly ClockZone[] = [
  { id: 'utc', label: 'UTC', timeZone: 'UTC' },
  { id: 'sf', label: 'San Francisco', timeZone: 'America/Los_Angeles' },
  { id: 'nyc', label: 'New York', timeZone: 'America/New_York' },
  { id: 'lon', label: 'London', timeZone: 'Europe/London' },
  { id: 'ber', label: 'Berlin', timeZone: 'Europe/Berlin' },
  { id: 'tok', label: 'Tokyo', timeZone: 'Asia/Tokyo' },
]

const PRESET_ZONES: readonly ClockZone[] = [
  ...DEFAULT_ZONES,
  { id: 'syd', label: 'Sydney', timeZone: 'Australia/Sydney' },
  { id: 'sgp', label: 'Singapore', timeZone: 'Asia/Singapore' },
  { id: 'blr', label: 'Bengaluru', timeZone: 'Asia/Kolkata' },
  { id: 'dxb', label: 'Dubai', timeZone: 'Asia/Dubai' },
  { id: 'sao', label: 'São Paulo', timeZone: 'America/Sao_Paulo' },
  { id: 'chi', label: 'Chicago', timeZone: 'America/Chicago' },
  { id: 'par', label: 'Paris', timeZone: 'Europe/Paris' },
  { id: 'ams', label: 'Amsterdam', timeZone: 'Europe/Amsterdam' },
  { id: 'seo', label: 'Seoul', timeZone: 'Asia/Seoul' },
]

const STORAGE_KEY = 'dovo:launcher:world-clocks'

function loadZones(): ClockZone[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return [...DEFAULT_ZONES]
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed) || !parsed.length) return [...DEFAULT_ZONES]
    return parsed.filter(
      (item): item is ClockZone =>
        !!item &&
        typeof item === 'object' &&
        typeof (item as ClockZone).id === 'string' &&
        typeof (item as ClockZone).label === 'string' &&
        typeof (item as ClockZone).timeZone === 'string',
    )
  } catch {
    return [...DEFAULT_ZONES]
  }
}

export function formatWorldClockOffset(offsetMinutes: number): string {
  if (offsetMinutes === 0) return 'Now'
  const sign = offsetMinutes > 0 ? '+' : '-'
  const abs = Math.abs(offsetMinutes)
  const hours = Math.floor(abs / 60)
  const mins = abs % 60
  return `${sign}${hours}h${mins ? ` ${mins}m` : ''}`
}

export function formatZoneTime(date: Date, timeZone: string, hour12 = false) {
  const time = new Intl.DateTimeFormat(undefined, {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12,
  }).format(date)
  const day = new Intl.DateTimeFormat(undefined, {
    timeZone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(date)
  const hourNum = Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: 'numeric',
      hour12: false,
    }).format(date),
  )
  const isDay = hourNum >= 7 && hourNum < 19
  return { time, day, isDay }
}

export function LauncherWorldClock({ back, dismiss }: { back: () => void; dismiss: () => void }) {
  const uiText = useInterfaceText()

  const [zones, setZones] = useState<ClockZone[]>(loadZones)
  const getStorage = () => {
    try {
      return typeof window !== 'undefined' ? window.localStorage : null
    } catch {
      return null
    }
  }
  const [hour12, setHour12] = useState(() => readWorldClockHour12(getStorage()))
  const [offsetMinutes, setOffsetMinutes] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const [filter, setFilter] = useState('')
  const [customLabelDraft, setCustomLabelDraft] = useState('')
  const [editingZoneId, setEditingZoneId] = useState('')
  const [editingLabel, setEditingLabel] = useState('')
  const [adding, setAdding] = useState(false)
  const [copied, setCopied] = useState('')

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    writeWorldClockHour12(getStorage(), hour12)
  }, [hour12])

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(zones))
    } catch {
      // ignore storage errors
    }
  }, [zones])

  const targetDate = useMemo(() => new Date(now + offsetMinutes * 60_000), [now, offsetMinutes])

  const allZoneCandidates = useMemo(() => {
    const presetByTz = new Map(PRESET_ZONES.map((item) => [item.timeZone, item]))
    const ianaZones = listAllIanaTimeZones(PRESET_ZONES.map((item) => item.timeZone))
    return ianaZones.map((tz) => {
      const preset = presetByTz.get(tz)
      return (
        preset ?? {
          id: tz.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          label: defaultLabelForTimeZone(tz),
          timeZone: tz,
        }
      )
    })
  }, [])

  const availableToAdd = useMemo(() => {
    const q = filter.trim().toLowerCase()
    const matches = allZoneCandidates.filter(
      (candidate) =>
        !zones.some((z) => z.timeZone === candidate.timeZone) &&
        (!q ||
          candidate.label.toLowerCase().includes(q) ||
          candidate.timeZone.toLowerCase().includes(q)),
    )
    return matches.slice(0, q ? 24 : 14)
  }, [allZoneCandidates, zones, filter])

  const offsetLabel = formatWorldClockOffset(offsetMinutes)

  return (
    <section
      className="flex h-full flex-col"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          if (adding) setAdding(false)
          else back()
        }
      }}
    >
      <header className={LAUNCHER_HEADER_BAR}>
        <Button size="icon-sm" variant="ghost" aria-label={uiText('Back')} onClick={back}>
          <ArrowLeft size={15} />
        </Button>
        <Globe size={15} className="text-ink-accent" />
        <h2 className="flex-1 text-xs font-semibold tracking-tight text-ink-primary">
          World Clock
        </h2>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 px-2 font-mono text-micro"
          aria-pressed={hour12}
          onClick={() => setHour12((value) => !value)}
        >
          {hour12 ? '12h' : '24h'}
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="h-7 gap-1 px-2 text-micro"
          onClick={() => setAdding((v) => !v)}
        >
          <Plus size={12} /> {adding ? uiText('Done') : 'Add City'}
        </Button>
      </header>

      <div className="space-y-2 border-b border-border-hairline bg-surface-l1/60 px-4 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-micro">
          <span className="font-medium text-ink-secondary">Meeting time preview</span>
          <div className="flex items-center gap-1.5">
            <Badge variant="secondary" className="px-1.5 py-0 font-mono text-micro">
              {offsetLabel}
            </Badge>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-5 gap-1 px-1.5 text-micro"
              onClick={() => {
                const summary = formatAllWorldClocksSummary(zones, targetDate, hour12, offsetLabel)
                void copyTextToClipboard(summary)
                  .then(() => setCopied('all times'))
                  .catch(() => {})
              }}
            >
              <Copy size={10} /> Copy all times
            </Button>
            {offsetMinutes !== 0 && (
              <Button
                size="sm"
                variant="ghost"
                className="h-5 px-1.5 text-micro"
                onClick={() => setOffsetMinutes(0)}
              >
                <RotateCcw size={10} /> {uiText('Reset')}
              </Button>
            )}
          </div>
        </div>
        <input
          type="range"
          aria-label="Time offset slider"
          min={-720}
          max={720}
          step={30}
          value={offsetMinutes}
          onChange={(e) => setOffsetMinutes(Number(e.target.value))}
          className="w-full accent-[var(--ink-accent)]"
        />
      </div>

      {adding && (
        <div className="space-y-2 border-b border-border-hairline bg-surface-l2/50 px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              autoFocus
              aria-label="Filter IANA timezones"
              placeholder="Search any IANA timezone (e.g. America/Denver, Zurich)…"
              className="h-7 min-w-44 flex-1 text-xs"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            <Input
              aria-label="Custom city or teammate label"
              placeholder="Custom label (optional)"
              className="h-7 w-40 text-xs"
              value={customLabelDraft}
              onChange={(e) => setCustomLabelDraft(e.target.value)}
            />
          </div>
          <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
            {availableToAdd.map((city) => (
              <Button
                key={city.timeZone}
                size="sm"
                variant="outline"
                className="h-6 px-2 text-micro"
                onClick={() => {
                  const customLabel = customLabelDraft.trim()
                  setZones((prev) => [
                    ...prev,
                    {
                      ...city,
                      label: customLabel || city.label,
                    },
                  ])
                  setCustomLabelDraft('')
                }}
              >
                <Plus size={11} /> {city.label}
                {city.timeZone !== city.label ? ` (${city.timeZone})` : ''}
              </Button>
            ))}
            {!availableToAdd.length && (
              <span className="text-micro text-ink-tertiary">No matching timezones</span>
            )}
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3">
        {zones.map((zone) => {
          const info = formatZoneTime(targetDate, zone.timeZone, hour12)
          const formatted = `${zone.label}: ${info.time} (${info.day})`
          const isEditing = editingZoneId === zone.id
          return (
            <div
              key={zone.id}
              className="group flex items-center gap-3 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/50 px-3.5 py-2.5 transition-colors hover:border-border-default hover:bg-control-hover/60"
            >
              <span className="flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l1 text-ink-secondary">
                {info.isDay ? <Sun size={14} className="text-ink-accent" /> : <Moon size={14} />}
              </span>
              <div className="min-w-0 flex-1">
                {isEditing ? (
                  <form
                    className="flex items-center gap-1"
                    onSubmit={(e) => {
                      e.preventDefault()
                      const nextLabel = editingLabel.trim()
                      if (nextLabel) {
                        setZones((prev) =>
                          prev.map((item) =>
                            item.id === zone.id ? { ...item, label: nextLabel } : item,
                          ),
                        )
                      }
                      setEditingZoneId('')
                    }}
                  >
                    <Input
                      autoFocus
                      aria-label={`Edit label for ${zone.timeZone}`}
                      value={editingLabel}
                      onChange={(e) => setEditingLabel(e.target.value)}
                      className="h-6 max-w-44 text-xs"
                    />
                    <Button type="submit" size="icon-sm" variant="ghost" aria-label="Save label">
                      <Check size={12} />
                    </Button>
                  </form>
                ) : (
                  <p className="truncate text-xs font-semibold text-ink-primary">{zone.label}</p>
                )}
                <p className="truncate text-micro text-ink-tertiary">
                  {zone.timeZone} · {info.day}
                </p>
              </div>
              <span className="font-mono text-lg font-semibold tabular-nums text-ink-primary">
                {info.time}
              </span>
              {!isEditing && (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Rename ${zone.label}`}
                  className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                  onClick={() => {
                    setEditingZoneId(zone.id)
                    setEditingLabel(zone.label)
                  }}
                >
                  <Pencil size={12} />
                </Button>
              )}
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Copy ${zone.label} time`}
                onClick={() => {
                  setCopied(zone.label)
                  void copyTextToClipboard(formatted)
                    .then(() => dismiss())
                    .catch(() => {})
                }}
              >
                <Copy size={13} />
              </Button>
              {zones.length > 1 && (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Remove ${zone.label}`}
                  className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                  onClick={() => setZones((prev) => prev.filter((z) => z.id !== zone.id))}
                >
                  <X size={13} />
                </Button>
              )}
            </div>
          )
        })}
      </div>

      <footer className={LAUNCHER_FOOTER_BAR}>
        <span>{copied ? `Copied ${copied}` : `${zones.length} timezones pinned`}</span>
        <span className="inline-flex items-center gap-1">
          <Kbd>Esc</Kbd> {uiText('Back')}
        </span>
      </footer>
    </section>
  )
}
