import { useEffect, useMemo, type ReactNode } from 'react'
import { resolveInterfaceLanguage, type InterfaceLanguage } from '@dovo/protocol'
import { useAppPreferences } from '@dovo/studio-core'
import {
  InterfaceLanguageProvider,
  useInterfaceLanguage,
  interfaceDirection,
} from '@dovo/studio-core/interface-language'

const interfaceLanguageKeys = ['interfaceLanguage'] as const

export type ResolvedDocumentLanguage = {
  readonly lang: InterfaceLanguage
  readonly dir: 'ltr' | 'rtl'
}

/** Pure resolver returning the `<html lang>` and `<html dir>` attributes for an active interface language. */
export function resolveDocumentLanguage(
  interfaceLanguage: InterfaceLanguage,
  deviceLanguages: readonly string[] = [],
): ResolvedDocumentLanguage {
  const lang = resolveInterfaceLanguage(interfaceLanguage, deviceLanguages)
  return { lang, dir: interfaceDirection(lang) }
}

/**
 * Resolves the active interface language and text direction for root document shells (SSR-safe)
 * and keeps `document.documentElement.lang` / `.dir` synchronized when preferences change.
 */
export function useResolvedDocumentLanguage(): ResolvedDocumentLanguage {
  const { interfaceLanguage } = useAppPreferences(interfaceLanguageKeys)
  const deviceLanguages =
    typeof navigator !== 'undefined' && Array.isArray(navigator.languages)
      ? navigator.languages
      : []
  const resolved = useMemo(
    () => resolveDocumentLanguage(interfaceLanguage, deviceLanguages),
    [interfaceLanguage, deviceLanguages],
  )
  useEffect(() => {
    if (typeof document === 'undefined') return
    const root = document.documentElement
    root.lang = resolved.lang
    root.dir = resolved.dir
  }, [resolved.dir, resolved.lang])
  return resolved
}

export function AppInterfaceLanguage({ children }: { children: ReactNode }) {
  const { interfaceLanguage } = useAppPreferences(interfaceLanguageKeys)
  return (
    <InterfaceLanguageProvider
      language={interfaceLanguage}
      deviceLanguages={globalThis.navigator?.languages}
    >
      <DocumentLanguage />
      {children}
    </InterfaceLanguageProvider>
  )
}
function DocumentLanguage() {
  const language = useInterfaceLanguage()
  useEffect(() => {
    const root = document.documentElement
    const previous = { lang: root.lang, dir: root.dir }
    root.lang = language
    root.dir = interfaceDirection(language)
    return () => {
      root.lang = previous.lang
      root.dir = previous.dir
    }
  }, [language])
  return null
}
