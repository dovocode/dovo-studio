import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { flushSync } from 'react-dom'
import {
  History,
  Star,
  PanelsTopLeft,
  Search,
  Globe2,
  LockKeyhole,
  ArrowUpRight,
  X,
} from 'lucide-react'
import { Input } from '@dovo/studio-ui'
import {
  browserSearchUrl,
  browserSearchProviders,
  formatReadableBrowserUrl,
  isBrowserLocalFileUrl,
  matchBrowserSearchBangs,
  type BrowserSearchBangSuggestion,
  type BrowserSearchEngine,
  type CustomBrowserSearchBang,
} from '@dovo/protocol'
import { joinWrappedAddress } from './browser-address-paste'
import { browserAddressIntent, browserPageKey, type BrowserTab } from './shared-browser-tabs'
import {
  browserAddressInlineCompletion,
  browserAddressScopeOption,
  browserAddressSuggestions,
  parseBrowserAddressInput,
  parseBrowserBangPickerInput,
  shouldPreventInlineCompletion,
  type BrowserAddressInlineCompletion,
  type BrowserAddressScope,
  type BrowserAddressSource,
} from './browser-address-suggestions'

export {
  browserAddressInlineCompletion,
  browserAddressSuggestions,
  parseBrowserAddressInput,
  parseBrowserBangPickerInput,
  shouldPreventInlineCompletion,
  type BrowserAddressInlineCompletion,
  type BrowserAddressScope,
  type BrowserAddressScopeOption,
  type BrowserAddressSource,
  type BrowserAddressSuggestion,
  type BrowserBangPickerInput,
  type ParsedBrowserAddress,
} from './browser-address-suggestions'

function ScopeIcon({ scope, size }: { scope: BrowserAddressScope; size: number }) {
  if (scope === 'tabs') return <PanelsTopLeft size={size} aria-hidden="true" />
  if (scope === 'bookmarks') return <Star size={size} aria-hidden="true" />
  return <History size={size} aria-hidden="true" />
}

function sourceIcon(source: BrowserAddressSource) {
  return source === 'Tab' ? PanelsTopLeft : source === 'Bookmark' ? Star : History
}

function privateScopeUnavailableMessage(scope: BrowserAddressScope): string {
  return scope === 'bookmarks'
    ? "Bookmarks aren't available in private browsing."
    : "History isn't available in private browsing."
}

/** Covers the resting text of the input beside it, which keeps the exact address and all input. */
function ReadableAddress({ url, disabled }: { url: string; disabled: boolean }) {
  const { scheme, host, path, insecureHttp } = formatReadableBrowserUrl(url)
  return (
    <span
      data-readable-address
      aria-hidden
      className={`pointer-events-none absolute inset-0 flex items-center text-control text-ink-tertiary peer-focus:hidden forced-colors:hidden [.studio-browser-toolbar[data-compact=true]_&]:px-1 [@media(pointer:coarse)]:text-base ${disabled ? 'opacity-60' : ''}`}
    >
      <span className="truncate">
        {scheme === 'http' && (
          <span className={insecureHttp ? 'text-status-warning' : undefined}>http://</span>
        )}
        <span className="font-semibold text-ink-primary">{host}</span>
        {path}
      </span>
    </span>
  )
}

export function BrowserAddressInput({
  value,
  onChange,
  inputRef,
  disabled,
  shared,
  tabs,
  bookmarks,
  visits,
  profileId,
  onChoose,
  onEditing,
  search,
  customBangs,
  onManageBangs,
  onNavigate,
  label = 'Preview URL',
  suggestOnFocus = true,
  siteInfo,
  copyUrl,
}: {
  siteInfo?: ReactNode
  /** Set where the field shows the open page. A web address is then easy to read and copy. */
  copyUrl?: ReactNode
  suggestOnFocus?: boolean
  label?: string
  value: string
  onChange: (value: string) => void
  inputRef: RefObject<HTMLInputElement | null>
  disabled: boolean
  shared: boolean
  tabs: BrowserTab[]
  bookmarks: BrowserTab[]
  visits: BrowserTab[]
  profileId: string
  onChoose: (tab: BrowserTab, newTab: boolean) => void
  search?: BrowserSearchEngine
  customBangs?: readonly CustomBrowserSearchBang[]
  onManageBangs?: () => void
  onNavigate: (url: string, newTab: boolean) => void
  onEditing: (editing: boolean) => void
}) {
  const uiText = useInterfaceText()

  const id = useId()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState(false)
  const [active, setActive] = useState(-1)
  const [inlineState, setInlineState] = useState<BrowserAddressInlineCompletion | undefined>(
    undefined,
  )
  const pastedRef = useRef(false)
  const deletedRef = useRef(false)
  const composingRef = useRef(false)
  const previousTypedRef = useRef(value)
  const valueAtFocusRef = useRef(value)
  const activeInline =
    shared && inlineState && inlineState.completion === value ? inlineState : undefined

  useLayoutEffect(() => {
    const element = inputRef.current
    if (!element || !activeInline || document.activeElement !== element) return
    const start = activeInline.typed.length
    const end = activeInline.completion.length
    if (element.selectionStart !== start || element.selectionEnd !== end) {
      element.setSelectionRange(start, end)
    }
  }, [activeInline, inputRef])

  useEffect(() => {
    if (!activeInline) previousTypedRef.current = value
  }, [activeInline, value])

  const parsed = shared
    ? parseBrowserAddressInput(activeInline ? activeInline.typed : value, profileId)
    : ({ kind: 'unscoped', query: value } as const)
  const isScoped = parsed.kind === 'scoped'
  const isScopePicker = parsed.kind === 'scope-picker'
  const isScopeActiveOrPicker = parsed.kind !== 'unscoped'
  const scopeMeta = isScoped ? browserAddressScopeOption(parsed.scope) : undefined
  const displayValue = isScoped ? parsed.query : value

  const showScopedDropdown = shared && open && isScopeActiveOrPicker
  const showUnscopedDropdown = shared && open && !isScopeActiveOrPicker && (suggestOnFocus || typed)

  const suggestionQuery = activeInline ? activeInline.typed : value
  const scopeOptions = showScopedDropdown && isScopePicker ? parsed.options : []
  const bangPicker =
    shared && open && typed && !isScopeActiveOrPicker
      ? parseBrowserBangPickerInput(suggestionQuery, customBangs)
      : undefined
  const bangOptions = bangPicker ? matchBrowserSearchBangs(bangPicker.prefix, customBangs, 8) : []
  const suggestions = showScopedDropdown
    ? isScoped
      ? browserAddressSuggestions(value, tabs, bookmarks, visits, profileId)
      : []
    : showUnscopedDropdown
      ? browserAddressSuggestions(typed ? suggestionQuery : '', tabs, bookmarks, visits, profileId)
      : []

  const query = !isScopeActiveOrPicker ? value.trim() : ''
  let intent: ReturnType<typeof browserAddressIntent> | undefined
  let addressError = ''
  if (shared && open && typed && !isScopeActiveOrPicker && query && query !== '!') {
    try {
      intent = browserAddressIntent(query, search, customBangs)
    } catch (cause) {
      addressError = cause instanceof Error ? cause.message : String(cause)
    }
  }
  const provider =
    search?.engine === 'custom'
      ? 'your search engine'
      : (browserSearchProviders.find((item) => item.id === (search?.engine ?? 'google'))?.name ??
        'Google')
  let alternativeUrl: string | undefined
  if (intent?.kind === 'navigate' || (intent?.kind === 'search' && intent.bang)) {
    try {
      alternativeUrl = browserSearchUrl(query, search)
    } catch {
      /* An address can fit even when its encoded search query is too long. */
    }
  }
  const alternative = !!alternativeUrl
  const suggestionOffset = bangOptions.length
  const alternativeIndex = suggestionOffset + suggestions.length
  const lastUnscoped = alternativeIndex + (alternative ? 1 : 0) - 1

  let scopedNotice = ''
  if (showScopedDropdown && isScopePicker && parsed.blockedScope) {
    scopedNotice = privateScopeUnavailableMessage(parsed.blockedScope)
  } else if (showScopedDropdown && isScoped && parsed.unavailableInPrivate) {
    scopedNotice = privateScopeUnavailableMessage(parsed.scope)
  } else if (showScopedDropdown && isScoped && suggestions.length === 0 && scopeMeta) {
    const trimmed = parsed.query.trim()
    scopedNotice = trimmed
      ? `No matching ${scopeMeta.label.toLowerCase()} for “${trimmed}”`
      : scopeMeta.emptyLabel
  }

  const effectiveActive = isScopePicker
    ? scopeOptions.length > 0
      ? active >= 0 && active < scopeOptions.length
        ? active
        : 0
      : -1
    : isScoped
      ? suggestions.length > 0
        ? active >= 0 && active < suggestions.length
          ? active
          : 0
        : -1
      : active >= 0 && active <= lastUnscoped
        ? active
        : -1

  const shown = isScopePicker
    ? showScopedDropdown && (scopeOptions.length > 0 || !!scopedNotice)
    : isScoped
      ? showScopedDropdown && (suggestions.length > 0 || !!scopedNotice)
      : bangOptions.length > 0 || suggestions.length > 0 || !!intent || !!addressError

  const activeDescendant = !shown
    ? undefined
    : isScopePicker
      ? effectiveActive >= 0
        ? `${id}-scope-${effectiveActive}`
        : undefined
      : isScoped
        ? effectiveActive >= 0
          ? `${id}-${effectiveActive}`
          : undefined
        : effectiveActive >= 0 && effectiveActive < bangOptions.length
          ? `${id}-bang-${effectiveActive}`
          : effectiveActive >= 0 || intent
            ? `${id}-${effectiveActive}`
            : undefined

  const submit = (target: string, newTab: boolean) => {
    setOpen(false)
    onEditing(false)
    inputRef.current?.blur()
    onNavigate(target, newTab)
  }
  const searchInstead = (newTab: boolean) => {
    if (alternativeUrl) submit(alternativeUrl, newTab)
  }
  const choose = (tab: BrowserTab, newTab: boolean) => {
    setOpen(false)
    onEditing(false)
    onChange(tab.url)
    inputRef.current?.blur()
    onChoose(tab, newTab)
  }
  const activateScope = (scope: BrowserAddressScope) => {
    onChange(`@${scope} `)
    setTyped(true)
    setOpen(true)
    setActive(0)
    requestAnimationFrame(() => inputRef.current?.focus())
  }
  const selectBang = (option: BrowserSearchBangSuggestion) => {
    const nextValue =
      bangPicker?.mode === 'trailing'
        ? `${bangPicker.beforeQuery} !${option.bang.trigger}`
        : `!${option.bang.trigger} `
    setInlineState(undefined)
    previousTypedRef.current = nextValue
    onChange(nextValue)
    setTyped(true)
    setOpen(true)
    setActive(-1)
    requestAnimationFrame(() => {
      const element = inputRef.current
      if (!element) return
      element.focus()
      if (element.value === nextValue) {
        element.setSelectionRange(nextValue.length, nextValue.length)
      }
    })
  }
  const cancelEdit = () => {
    setInlineState(undefined)
    // On blur the owner compares the text with the text at focus, so revert it first.
    flushSync(() => onChange(valueAtFocusRef.current))
    inputRef.current?.blur()
  }
  const exitScope = (remainingQuery: string) => {
    onChange(remainingQuery)
    setTyped(true)
    setOpen(true)
    setActive(-1)
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  const scopedSubmitHandler = useRef<() => boolean>(() => false)
  useEffect(() => {
    scopedSubmitHandler.current = () => {
      if (!shared || !isScopeActiveOrPicker) return false
      if (isScopePicker) {
        if (parsed.options.length > 0) {
          const target =
            parsed.options[
              effectiveActive >= 0 && effectiveActive < parsed.options.length ? effectiveActive : 0
            ]
          if (target) activateScope(target.scope)
        } else {
          setOpen(true)
          setTyped(true)
          inputRef.current?.focus()
        }
        return true
      }
      if (isScoped) {
        if (
          open &&
          !parsed.unavailableInPrivate &&
          effectiveActive >= 0 &&
          suggestions[effectiveActive]
        ) {
          choose(suggestions[effectiveActive]!.tab, false)
        } else {
          setOpen(true)
          setTyped(true)
          inputRef.current?.focus()
        }
        return true
      }
      return true
    }
  })

  useEffect(() => {
    if (!shared) return
    const form = inputRef.current?.form
    if (!form) return
    const interceptScopedSubmit = (event: SubmitEvent) => {
      if (!scopedSubmitHandler.current()) return
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
    }
    form.addEventListener('submit', interceptScopedSubmit, true)
    return () => form.removeEventListener('submit', interceptScopedSubmit, true)
  }, [shared, inputRef])

  const placeholder =
    isScoped && scopeMeta
      ? scopeMeta.placeholder
      : shared
        ? 'Search or enter address'
        : 'Enter website address'

  const readable = !!copyUrl && formatReadableBrowserUrl(value).scheme !== 'other'

  return (
    <div className="flex min-w-0 flex-1 items-center self-stretch">
      {isScoped ? null : siteInfo && !(open && typed) && !isScopePicker ? (
        siteInfo
      ) : (
        <span
          className={`flex w-9 shrink-0 justify-center @max-[380px]/browser:hidden [@media(pointer:coarse)]:w-11 ${
            intent?.bang ? 'text-primary' : 'text-muted-foreground'
          }`}
          aria-hidden="true"
        >
          {intent?.kind === 'search' || isScopePicker || bangOptions.length > 0 ? (
            <Search size={15} />
          ) : !(open && typed) && /^https:\/\//i.test(value) ? (
            <LockKeyhole size={15} />
          ) : (
            <Globe2 size={15} />
          )}
        </span>
      )}
      {isScoped && scopeMeta ? (
        <span
          data-address-scope={parsed.scope}
          className={`ml-1.5 mr-1 inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-micro font-medium ${
            parsed.unavailableInPrivate
              ? 'border-destructive/30 bg-destructive/10 text-destructive'
              : 'border-primary/25 bg-primary/10 text-primary'
          }`}
        >
          <ScopeIcon scope={parsed.scope} size={12} />
          <span>{scopeMeta.label}</span>
          <button
            type="button"
            aria-label={`Exit ${scopeMeta.label} search`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => exitScope(parsed.query)}
            className="-my-1 -mr-1.5 inline-flex size-6 items-center justify-center rounded-full hover:bg-primary/15 focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-ring"
          >
            <X size={11} aria-hidden="true" />
          </button>
        </span>
      ) : null}
      <div className="group/address relative h-full w-full min-w-0">
        <Input
          ref={inputRef}
          type="text"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          role={shared ? 'combobox' : undefined}
          aria-autocomplete={shared ? 'list' : undefined}
          aria-expanded={shared ? shown : undefined}
          aria-controls={shown ? id : undefined}
          aria-activedescendant={activeDescendant}
          aria-label={label}
          disabled={disabled}
          value={displayValue}
          onFocus={(event) => {
            onEditing(true)
            event.currentTarget.select()
            setInlineState(undefined)
            previousTypedRef.current = value
            valueAtFocusRef.current = value
            setTyped(isScopeActiveOrPicker)
            setActive(isScopeActiveOrPicker ? 0 : -1)
            setOpen(true)
          }}
          onBlur={() => {
            setInlineState(undefined)
            onEditing(false)
            setOpen(false)
          }}
          onPaste={(event) => {
            pastedRef.current = true
            const address = joinWrappedAddress(event.clipboardData?.getData('text/plain') ?? '')
            if (address === undefined) return
            event.preventDefault()
            // Inserted as typing would be, so the caret, undo and onChange all work as usual.
            document.execCommand('insertText', false, address)
          }}
          onCut={() => {
            deletedRef.current = true
          }}
          onCompositionStart={() => {
            composingRef.current = true
            setInlineState(undefined)
          }}
          onCompositionEnd={() => {
            composingRef.current = false
          }}
          onChange={(event) => {
            const nextRaw = event.target.value
            const pasted = pastedRef.current
            const deleted = deletedRef.current
            pastedRef.current = false
            deletedRef.current = false
            if (isScoped) {
              setInlineState(undefined)
              const reparsed = parseBrowserAddressInput(nextRaw, profileId)
              const nextValue = reparsed.kind === 'scoped' ? nextRaw : `@${parsed.scope} ${nextRaw}`
              previousTypedRef.current = nextValue
              onChange(nextValue)
              setTyped(true)
              setOpen(true)
              setActive(0)
              return
            }
            const basePrevious = activeInline ? activeInline.typed : previousTypedRef.current
            const caretAtEnd =
              event.target.selectionStart === nextRaw.length &&
              event.target.selectionEnd === nextRaw.length
            const preventInline =
              !shared ||
              composingRef.current ||
              !caretAtEnd ||
              shouldPreventInlineCompletion(basePrevious, nextRaw, { pasted, deleted })
            const nextParsed = shared ? parseBrowserAddressInput(nextRaw, profileId) : undefined
            const inline =
              !preventInline && nextParsed?.kind === 'unscoped'
                ? browserAddressInlineCompletion(nextRaw, visits, profileId, false)
                : undefined
            previousTypedRef.current = nextRaw
            setInlineState(inline)
            onChange(inline ? inline.completion : nextRaw)
            setTyped(true)
            setOpen(true)
            setActive(nextParsed && nextParsed.kind !== 'unscoped' ? 0 : -1)
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return

            if (event.key === 'Backspace' || event.key === 'Delete') {
              deletedRef.current = true
              if (activeInline) {
                // Deleting while an inline suffix is highlighted drops the suffix without re-completing.
                setInlineState(undefined)
                previousTypedRef.current = activeInline.typed
              }
            }

            if (
              activeInline &&
              (event.key === 'ArrowRight' || event.key === 'End' || event.key === 'Tab') &&
              !event.shiftKey &&
              !event.altKey &&
              !event.ctrlKey &&
              !event.metaKey
            ) {
              event.preventDefault()
              const accepted = activeInline.completion
              setInlineState(undefined)
              previousTypedRef.current = accepted
              const element = event.currentTarget
              element.setSelectionRange(accepted.length, accepted.length)
              return
            }

            if (
              isScoped &&
              event.key === 'Backspace' &&
              event.currentTarget.selectionStart === 0 &&
              event.currentTarget.selectionEnd === 0
            ) {
              event.preventDefault()
              exitScope(parsed.query)
              return
            }

            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              if (shown) {
                setOpen(false)
                setActive(isScopeActiveOrPicker ? 0 : -1)
              } else if (isScoped) exitScope(parsed.query)
              else cancelEdit()
              return
            }

            if (shared && isScopePicker && event.key === 'Tab' && scopeOptions.length > 0) {
              event.preventDefault()
              const target = scopeOptions[effectiveActive >= 0 ? effectiveActive : 0]
              if (target) activateScope(target.scope)
              return
            }

            if (
              shared &&
              !isScopeActiveOrPicker &&
              shown &&
              bangPicker &&
              bangOptions.length > 0 &&
              event.key === 'Tab' &&
              !event.shiftKey &&
              !event.altKey &&
              !event.ctrlKey &&
              !event.metaKey
            ) {
              const activeBang =
                effectiveActive >= 0 && effectiveActive < bangOptions.length
                  ? bangOptions[effectiveActive]
                  : undefined
              const shouldComplete =
                !!activeBang ||
                bangPicker.mode === 'leading' ||
                bangOptions[0]!.bang.trigger !== bangPicker.prefix
              if (shouldComplete) {
                event.preventDefault()
                selectBang(activeBang ?? bangOptions[0]!)
                return
              }
            }

            if (shown && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
              event.preventDefault()
              if (isScopePicker) {
                if (scopeOptions.length > 0) {
                  setActive((current) => {
                    const base = current >= 0 && current < scopeOptions.length ? current : 0
                    return event.key === 'ArrowDown'
                      ? (base + 1) % scopeOptions.length
                      : (base - 1 + scopeOptions.length) % scopeOptions.length
                  })
                }
                return
              }
              if (isScoped) {
                if (suggestions.length > 0) {
                  setActive((current) => {
                    const base = current >= 0 && current < suggestions.length ? current : 0
                    return event.key === 'ArrowDown'
                      ? (base + 1) % suggestions.length
                      : (base - 1 + suggestions.length) % suggestions.length
                  })
                }
                return
              }
              setActive((current) =>
                event.key === 'ArrowDown'
                  ? current >= lastUnscoped
                    ? -1
                    : current + 1
                  : current < 0
                    ? lastUnscoped
                    : current - 1,
              )
              return
            }

            if (event.key === 'Enter' && shared && isScopeActiveOrPicker) {
              event.preventDefault()
              event.stopPropagation()
              if (isScopePicker) {
                if (!open) {
                  setOpen(true)
                  setTyped(true)
                  return
                }
                if (scopeOptions.length > 0) {
                  const target = scopeOptions[effectiveActive >= 0 ? effectiveActive : 0]
                  if (target) activateScope(target.scope)
                } else {
                  setOpen(true)
                }
                return
              }
              if (isScoped) {
                if (!open) {
                  setOpen(true)
                  setTyped(true)
                  return
                }
                if (
                  !parsed.unavailableInPrivate &&
                  effectiveActive >= 0 &&
                  suggestions[effectiveActive]
                ) {
                  choose(suggestions[effectiveActive]!.tab, event.ctrlKey || event.metaKey)
                } else {
                  setOpen(true)
                }
                return
              }
            }

            if (
              event.key === 'Enter' &&
              shown &&
              effectiveActive >= 0 &&
              effectiveActive < bangOptions.length &&
              bangOptions[effectiveActive]
            ) {
              event.preventDefault()
              selectBang(bangOptions[effectiveActive]!)
            } else if (
              event.key === 'Enter' &&
              intent &&
              effectiveActive === -1 &&
              (event.ctrlKey || event.metaKey)
            ) {
              event.preventDefault()
              submit(intent.url, true)
            } else if (
              event.key === 'Enter' &&
              shown &&
              alternative &&
              effectiveActive === alternativeIndex
            ) {
              event.preventDefault()
              searchInstead(event.ctrlKey || event.metaKey)
            } else if (
              event.key === 'Enter' &&
              shown &&
              effectiveActive >= suggestionOffset &&
              suggestions[effectiveActive - suggestionOffset]
            ) {
              event.preventDefault()
              choose(
                suggestions[effectiveActive - suggestionOffset]!.tab,
                event.ctrlKey || event.metaKey,
              )
            } else if (event.key === 'Enter') {
              setOpen(false)
            }
          }}
          placeholder={placeholder}
          className={`peer h-full min-w-0 border-0 bg-transparent bg-none text-left text-control shadow-none transition-none focus-visible:outline-none focus-visible:ring-0 [@media(pointer:coarse)]:text-base ${readable ? '[&:not(:focus)]:text-transparent' : ''}`}
        />
        {readable && (
          <>
            <ReadableAddress url={value} disabled={disabled} />
            {/* Floats over the end of the address, so it never takes width from the input. */}
            <span className="pointer-events-none absolute inset-y-0 right-0 flex items-center opacity-0 group-hover/address:pointer-events-auto group-hover/address:opacity-100 has-[:focus-visible]:pointer-events-auto has-[:focus-visible]:opacity-100 has-[[data-copied]]:opacity-100 peer-focus:invisible @max-[480px]/browser:hidden [@media(hover:none)]:hidden">
              {copyUrl}
            </span>
          </>
        )}
      </div>
      {shown && (
        <div
          id={id}
          role="listbox"
          aria-label="Address suggestions"
          className="studio-menu-surface absolute left-0 top-full z-50 mt-2 max-h-[min(28rem,60dvh)] w-full overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1.5"
        >
          {isScopePicker && scopeOptions.length > 0 && (
            <>
              <p className="px-3 pb-1 pt-1.5 text-micro font-medium text-muted-foreground">
                Search scopes
              </p>
              {scopeOptions.map((option, index) => (
                <div
                  key={option.scope}
                  id={`${id}-scope-${index}`}
                  role="option"
                  aria-selected={index === effectiveActive}
                  onMouseDown={(event) => event.preventDefault()}
                  onPointerMove={() => setActive(index)}
                  onClick={() => activateScope(option.scope)}
                  className={`flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs ${index === effectiveActive ? 'bg-accent' : 'hover:bg-accent/50'}`}
                >
                  <span className="rounded-lg bg-primary/10 p-1.5 text-primary" aria-hidden="true">
                    <ScopeIcon scope={option.scope} size={14} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">
                      {option.actionLabel}{' '}
                      <span className="font-mono text-micro font-normal text-muted-foreground">
                        {option.keyword}
                      </span>
                    </p>
                    <p className="truncate text-muted-foreground">{option.description}</p>
                  </div>
                  <span className="shrink-0 rounded border px-1.5 py-0.5 text-micro text-muted-foreground">
                    Tab
                  </span>
                </div>
              ))}
              {onManageBangs && (
                <div className="mt-1 border-t border-border-hairline pt-1">
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      setOpen(false)
                      onEditing(false)
                      inputRef.current?.blur()
                      onManageBangs()
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <span>
                      {bangPicker?.prefix &&
                      !bangOptions.some((option) => option.bang.trigger === bangPicker.prefix)
                        ? `Add !${bangPicker.prefix} bang in Settings…`
                        : 'Manage search bangs…'}
                    </span>
                    <ArrowUpRight size={13} aria-hidden="true" />
                  </button>
                </div>
              )}
            </>
          )}
          {intent && (
            <div
              id={`${id}--1`}
              role="option"
              aria-selected={effectiveActive === -1}
              onMouseDown={(event) => event.preventDefault()}
              onPointerMove={() => setActive(-1)}
              onClick={(event) => submit(intent.url, event.ctrlKey || event.metaKey)}
              className={`flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-xs ${effectiveActive === -1 ? 'bg-accent' : 'hover:bg-accent/50'}`}
            >
              <span className="rounded-lg bg-primary/10 p-2 text-primary" aria-hidden="true">
                {intent.kind === 'search' ? (
                  <Search size={16} />
                ) : intent.kind === 'handoff' ? (
                  <ArrowUpRight size={16} />
                ) : (
                  <Globe2 size={16} />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex min-w-0 items-center gap-1.5 font-medium">
                  <span className="truncate">
                    {intent.bang
                      ? intent.bang.query || intent.bang.bang.name
                      : intent.kind === 'search'
                        ? query
                        : intent.url}
                  </span>
                  {intent.bang && (
                    <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 font-mono text-micro font-medium text-primary">
                      !{intent.bang.trigger}
                    </span>
                  )}
                </p>
                <p className="truncate text-muted-foreground">
                  {intent.bang
                    ? intent.bang.query
                      ? `Search ${intent.bang.bang.name}`
                      : `Open ${intent.bang.bang.name}`
                    : intent.kind === 'search'
                      ? `Search with ${provider}`
                      : intent.kind === 'handoff'
                        ? `Open in ${intent.scheme ?? 'external'} app`
                        : isBrowserLocalFileUrl(intent.url)
                          ? 'Open local file'
                          : 'Go to website'}
                </p>
              </div>
              <span className="shrink-0 text-micro text-muted-foreground" aria-hidden="true">
                ↵
              </span>
            </div>
          )}
          {addressError && <p className="px-3 py-2 text-xs text-destructive">{addressError}</p>}
          {bangOptions.length > 0 && (
            <>
              <p className="px-3 pb-1 pt-2 text-micro font-medium text-muted-foreground">
                Search bangs
              </p>
              {bangOptions.map((option, index) => (
                <div
                  key={`${option.custom ? 'custom' : 'builtin'}:${option.bang.trigger}`}
                  id={`${id}-bang-${index}`}
                  role="option"
                  aria-selected={index === effectiveActive}
                  onMouseDown={(event) => event.preventDefault()}
                  onPointerMove={() => setActive(index)}
                  onClick={() => selectBang(option)}
                  className={`flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs ${index === effectiveActive ? 'bg-accent' : 'hover:bg-accent/50'}`}
                >
                  <span className="shrink-0 rounded-lg bg-primary/10 px-2 py-1 font-mono text-micro font-medium text-primary">
                    !{option.bang.trigger}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 truncate font-medium">
                      <span className="truncate">{option.bang.name}</span>
                      {option.custom && (
                        <span className="shrink-0 rounded-full border border-primary/25 bg-primary/10 px-1.5 py-0.5 text-micro font-medium leading-none text-primary">
                          Custom
                        </span>
                      )}
                    </p>
                    {option.bang.aliases && option.bang.aliases.length > 0 && (
                      <p className="truncate font-mono text-micro text-muted-foreground">
                        {option.bang.aliases.map((alias) => `!${alias}`).join(' · ')}
                      </p>
                    )}
                  </div>
                  <span className="shrink-0 rounded border px-1.5 py-0.5 text-micro text-muted-foreground">
                    Tab
                  </span>
                </div>
              ))}
              {onManageBangs && (
                <div className="mt-1 border-t border-border-hairline pt-1">
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      setOpen(false)
                      onEditing(false)
                      inputRef.current?.blur()
                      onManageBangs()
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <span>
                      {bangPicker?.prefix &&
                      !bangOptions.some((option) => option.bang.trigger === bangPicker.prefix)
                        ? `Add !${bangPicker.prefix} bang in Settings…`
                        : 'Manage search bangs…'}
                    </span>
                    <ArrowUpRight size={13} aria-hidden="true" />
                  </button>
                </div>
              )}
            </>
          )}
          {scopedNotice && (
            <div role="status" className="px-3 py-2.5 text-xs text-muted-foreground">
              <p
                className={
                  isScoped && parsed.unavailableInPrivate ? 'font-medium text-foreground' : ''
                }
              >
                {scopedNotice}
              </p>
              {isScoped && (
                <p className="mt-0.5 text-micro text-muted-foreground">
                  Press Backspace to exit {scopeMeta?.label.toLowerCase()} search.
                </p>
              )}
            </div>
          )}
          {suggestions.length > 0 && (
            <p className="px-3 pb-1 pt-2 text-micro font-medium text-muted-foreground">
              {isScoped && scopeMeta ? scopeMeta.label : 'Tabs, bookmarks & history'}
            </p>
          )}
          {suggestions.map(({ tab, source }, index) => {
            const Glyph = sourceIcon(source)
            const optionIndex = suggestionOffset + index
            return (
              <div
                key={browserPageKey(tab)}
                id={`${id}-${optionIndex}`}
                role="option"
                aria-selected={optionIndex === effectiveActive}
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => choose(tab, event.ctrlKey || event.metaKey)}
                onContextMenu={(event) => {
                  // macOS delivers Control-click as a context menu event.
                  if (event.ctrlKey) {
                    event.preventDefault()
                    choose(tab, true)
                  }
                }}
                onPointerMove={() => setActive(optionIndex)}
                className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-xs ${optionIndex === effectiveActive ? 'bg-accent' : 'hover:bg-accent/50'}`}
              >
                <Glyph size={14} className="shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{tab.title || tab.url}</p>
                  <p className="truncate text-muted-foreground">{tab.url}</p>
                </div>
                <span className="shrink-0 text-micro text-muted-foreground">{source}</span>
              </div>
            )
          })}
          {alternative && (
            <div
              id={`${id}-${alternativeIndex}`}
              role="option"
              aria-selected={effectiveActive === alternativeIndex}
              onMouseDown={(event) => event.preventDefault()}
              onPointerMove={() => setActive(alternativeIndex)}
              onClick={(event) => searchInstead(event.ctrlKey || event.metaKey)}
              className={`flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-xs ${effectiveActive === alternativeIndex ? 'bg-accent' : 'hover:bg-accent/50'}`}
            >
              <Search size={14} className="shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">
                {uiText('Search')} {provider} for “{query}”
              </span>
              <ArrowUpRight size={14} className="shrink-0 text-muted-foreground" />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
