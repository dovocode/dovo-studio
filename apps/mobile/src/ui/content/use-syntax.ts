import { useEffect, useRef, useState } from 'react'
import { prepareSyntax } from './syntax-engine'
import type { SyntaxTokenize } from './syntax-highlighter'
import { useTheme } from '../theme'

const STREAM_SYNTAX_DEBOUNCE_MS = 350

export function useSyntax<T>(
  languages: readonly (string | undefined)[],
  highlight: (tokenize: SyntaxTokenize) => T,
) {
  const { syntaxTheme } = useTheme()
  const key = [...new Set(languages.filter((language) => language !== undefined))].sort().join(',')
  const hasHighlightedRef = useRef(false)
  const [result, setResult] = useState<{
    key: string
    theme: typeof syntaxTheme
    highlight: typeof highlight
    value?: T
    error?: string
  }>()
  useEffect(() => {
    if (!key) return
    let active = true
    const run = async () => {
      try {
        const tokenize = await prepareSyntax(key.split(','), syntaxTheme)
        if (active) {
          hasHighlightedRef.current = true
          setResult({ key, theme: syntaxTheme, highlight, value: highlight(tokenize) })
        }
      } catch (error: unknown) {
        console.error('Could not highlight source', error)
        if (active)
          setResult({
            key,
            theme: syntaxTheme,
            highlight,
            error: 'Syntax highlighting unavailable. Showing plain text.',
          })
      }
    }
    if (!hasHighlightedRef.current) {
      void run()
      return () => {
        active = false
      }
    }
    const timer = setTimeout(() => {
      void run()
    }, STREAM_SYNTAX_DEBOUNCE_MS)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [key, syntaxTheme, highlight])
  return result?.key === key && result.theme === syntaxTheme && result.highlight === highlight
    ? result
    : undefined
}
