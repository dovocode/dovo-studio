import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vite-plus/test'

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  ScrollView: 'ScrollView',
  FlatList: 'FlatList',
  SectionList: 'SectionList',
  View: 'View',
}))

vi.mock('../theme', () => ({
  useTheme: () => ({ mode: 'dark', colors: { text: '#ffffff' }, highContrast: false }),
}))

import {
  AppFlatList,
  AppScrollView,
  AppSectionList,
  HORIZONTAL_SCROLL_BASE_STYLE,
  computeScrollOffsetFromTrack,
  computeScrollThumb,
  horizontalScrollProps,
  parseHexLuminance,
  resolveHorizontalScrollStyle,
  scrollIndicatorStyle,
  verticalScrollProps,
} from './scroll'

const MOBILE_SRC = join(import.meta.dirname, '../..')

function mobileSourceFiles(): string[] {
  return readdirSync(MOBILE_SRC, { recursive: true, encoding: 'utf8' }).filter(
    (file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file),
  )
}

describe('mobile scroll indicators and helpers', () => {
  it('computes hex luminance for 3, 6, and 8 digit hex colors', () => {
    expect(parseHexLuminance('#000')).toBe(0)
    expect(parseHexLuminance('#fff')).toBeCloseTo(1, 4)
    expect(parseHexLuminance('#111827')).toBeLessThan(0.1)
    expect(parseHexLuminance('#f8fafc')).toBeGreaterThan(0.9)
    expect(parseHexLuminance('#111827cc')).toBeLessThan(0.1)
    expect(parseHexLuminance('transparent')).toBeUndefined()
    expect(parseHexLuminance(undefined)).toBeUndefined()
  })

  it('picks contrast-matched indicatorStyle from surface luminance or appearance mode', () => {
    expect(scrollIndicatorStyle('dark')).toBe('white')
    expect(scrollIndicatorStyle('light')).toBe('black')
    // Dark code theme inside light app mode still gets white scrollbars.
    expect(scrollIndicatorStyle('light', '#0d1117')).toBe('white')
    // Light code theme inside dark app mode still gets black scrollbars.
    expect(scrollIndicatorStyle('dark', '#ffffff')).toBe('black')
  })

  it('hides viewport scrollbar thumb when content fits inside viewport', () => {
    expect(computeScrollThumb({ viewport: 360, content: 360, offset: 0 })).toEqual({
      visible: false,
      length: 0,
      offset: 0,
    })
    expect(computeScrollThumb({ viewport: 0, content: 800, offset: 0 })).toEqual({
      visible: false,
      length: 0,
      offset: 0,
    })
  })

  it('computes clamped thumb length and offset across start, middle, and end scroll', () => {
    const start = computeScrollThumb({
      viewport: 200,
      content: 1000,
      offset: 0,
      insetStart: 4,
      insetEnd: 4,
    })
    expect(start.visible).toBe(true)
    expect(start.length).toBe(38)
    expect(start.offset).toBe(4)

    const mid = computeScrollThumb({
      viewport: 200,
      content: 1000,
      offset: 400,
      insetStart: 4,
      insetEnd: 4,
    })
    expect(mid.offset).toBe(4 + Math.round(0.5 * (192 - 38)))

    const end = computeScrollThumb({
      viewport: 200,
      content: 1000,
      offset: 1200,
      insetStart: 4,
      insetEnd: 4,
    })
    expect(end.offset).toBe(4 + (192 - 38))
  })

  it('maps track drag coordinates back to clamped scroll offsets', () => {
    expect(
      computeScrollOffsetFromTrack({
        trackPosition: 100,
        viewport: 300,
        content: 300,
        thumbLength: 40,
      }),
    ).toBe(0)

    const viewport = 200
    const content = 1000
    const insetStart = 4
    const insetEnd = 4
    const thumb = computeScrollThumb({ viewport, content, offset: 0, insetStart, insetEnd })
    const track = viewport - insetStart - insetEnd

    expect(
      computeScrollOffsetFromTrack({
        trackPosition: -20,
        viewport,
        content,
        thumbLength: thumb.length,
        insetStart,
        insetEnd,
      }),
    ).toBe(0)
    expect(
      computeScrollOffsetFromTrack({
        trackPosition: thumb.length / 2,
        viewport,
        content,
        thumbLength: thumb.length,
        insetStart,
        insetEnd,
      }),
    ).toBe(0)
    expect(
      computeScrollOffsetFromTrack({
        trackPosition: track / 2,
        viewport,
        content,
        thumbLength: thumb.length,
        insetStart,
        insetEnd,
      }),
    ).toBe(400)
    expect(
      computeScrollOffsetFromTrack({
        trackPosition: track - thumb.length / 2,
        viewport,
        content,
        thumbLength: thumb.length,
        insetStart,
        insetEnd,
      }),
    ).toBe(800)
    expect(
      computeScrollOffsetFromTrack({
        trackPosition: 9999,
        viewport,
        content,
        thumbLength: thumb.length,
        insetStart,
        insetEnd,
      }),
    ).toBe(800)
  })

  it('builds safe nested horizontal and vertical scroll props', () => {
    const h = horizontalScrollProps('dark')
    expect(h.horizontal).toBe(true)
    expect(h.nestedScrollEnabled).toBe(true)
    expect(h.directionalLockEnabled).toBe(true)
    expect(h.alwaysBounceVertical).toBe(false)
    expect(h.indicatorStyle).toBe('white')
    expect(h.showsHorizontalScrollIndicator).toBe(true)
    expect(h.persistentScrollbar).toBe(true)

    const v = verticalScrollProps('light', { insetTop: 56, insetBottom: 80 })
    expect(v.nestedScrollEnabled).toBe(true)
    expect(v.directionalLockEnabled).toBe(true)
    expect(v.indicatorStyle).toBe('black')
    expect(v.showsVerticalScrollIndicator).toBe(true)
    expect(v.scrollIndicatorInsets).toEqual({ top: 56, bottom: 80, right: 1 })
  })

  it('applies bounded horizontal defaults, surface contrast, and inverted inset safety', () => {
    const hScroll = AppScrollView({ horizontal: true, style: { marginTop: 4 } })
    expect(hScroll.props.style).toEqual([HORIZONTAL_SCROLL_BASE_STYLE, { marginTop: 4 }])
    expect(hScroll.props.showsHorizontalScrollIndicator).toBe(true)
    expect(hScroll.props.showsVerticalScrollIndicator).toBe(false)
    expect(hScroll.props.persistentScrollbar).toBe(true)
    expect(hScroll.props.alwaysBounceVertical).toBe(false)
    expect(hScroll.props.alwaysBounceHorizontal).toBe(false)
    expect(hScroll.props.keyboardShouldPersistTaps).toBe('handled')

    const lightSurfaceScroll = AppScrollView({ surfaceColor: '#ffffff' })
    expect(lightSurfaceScroll.props.indicatorStyle).toBe('black')
    expect(lightSurfaceScroll.props.showsVerticalScrollIndicator).toBe(true)
    expect(lightSurfaceScroll.props.scrollIndicatorInsets).toEqual({ right: 1 })

    const invertedList = AppFlatList({
      data: [],
      renderItem: () => null,
      inverted: true,
    })
    expect(invertedList.props.contentInsetAdjustmentBehavior).toBe('never')
    expect(invertedList.props.automaticallyAdjustsScrollIndicatorInsets).toBe(false)

    const sectionList = AppSectionList({
      sections: [],
      renderItem: () => null,
      horizontal: true,
      surfaceColor: '#f8fafc',
    })
    expect(sectionList.props.style).toBe(HORIZONTAL_SCROLL_BASE_STYLE)
    expect(sectionList.props.indicatorStyle).toBe('black')
    expect(sectionList.props.showsHorizontalScrollIndicator).toBe(true)
  })

  it('preserves caller flex and flexGrow on horizontal scroll views without collapsing width', () => {
    expect(resolveHorizontalScrollStyle(undefined)).toBe(HORIZONTAL_SCROLL_BASE_STYLE)
    expect(resolveHorizontalScrollStyle({ marginTop: 4 })).toEqual([
      HORIZONTAL_SCROLL_BASE_STYLE,
      { marginTop: 4 },
    ])
    expect(resolveHorizontalScrollStyle({ flex: 1 })).toEqual([
      { maxWidth: '100%' },
      { flex: 1 },
      { flexGrow: 1 },
    ])
    expect(resolveHorizontalScrollStyle({ flex: 0 })).toEqual([
      { maxWidth: '100%' },
      { flex: 0 },
      { flexGrow: 0 },
    ])
    expect(resolveHorizontalScrollStyle([{ padding: 2 }, { flexGrow: 2 }])).toEqual([
      { maxWidth: '100%' },
      [{ padding: 2 }, { flexGrow: 2 }],
    ])

    const flexScroll = AppScrollView({ horizontal: true, style: { flex: 1 } })
    expect(flexScroll.props.style).toEqual([{ maxWidth: '100%' }, { flex: 1 }, { flexGrow: 1 }])
  })
})

function findRawScrollImports(source: string): string[] {
  const rawImportPattern = /^import\s+(?!type\b)\{([^}]+)\}\s+from\s+['"]react-native['"]/gms
  const found: string[] = []
  for (const match of source.matchAll(rawImportPattern)) {
    const specifiers = match[1]!
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item && !item.startsWith('type '))
      .map((item) => item.split(/\s+as\s+/)[0]!.trim())
    for (const name of specifiers) {
      if (name === 'ScrollView' || name === 'FlatList' || name === 'SectionList') {
        found.push(name)
      }
    }
  }
  return found
}

function findDoubleInsetScrollTags(source: string): number[] {
  const tagPattern =
    /<(?:ScrollView|AppScrollView|FlatList|AppFlatList|SectionList|AppSectionList|SettingsScrollView)\b[\s\S]*?(?=\/>|>)/g
  const lines: number[] = []
  for (const match of source.matchAll(tagPattern)) {
    const tag = match[0]
    if (!tag.includes('contentInsetAdjustmentBehavior="automatic"')) continue
    if (tag.includes('automaticallyAdjustsScrollIndicatorInsets={false}')) continue
    const insetMatch = /scrollIndicatorInsets=\{\{([^}]*)\}\}/.exec(tag)
    if (!insetMatch) continue
    const body = insetMatch[1]!
    if (/\btop\s*:/.test(body) || /\bbottom\s*:\s*chrome\.bottom\b/.test(body)) {
      lines.push(source.slice(0, match.index).split('\n').length)
    }
  }
  return lines
}

function findHiddenScrollIndicators(source: string): number[] {
  const hiddenPattern = /shows(?:Horizontal|Vertical)ScrollIndicator=\{false\}/
  const lines: number[] = []
  source.split('\n').forEach((line, index) => {
    if (hiddenPattern.test(line)) lines.push(index + 1)
  })
  return lines
}

function readJsxOpeningTag(
  source: string,
  start: number,
): { tag: string; end: number; selfClosing: boolean } | null {
  let i = start
  let braceDepth = 0
  let quote: '"' | "'" | '`' | null = null
  while (i < source.length) {
    const ch = source[i]!
    if (quote) {
      if (ch === '\\') {
        i += 2
        continue
      }
      if (ch === quote) quote = null
      i += 1
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch
      i += 1
      continue
    }
    if (ch === '{') {
      braceDepth += 1
      i += 1
      continue
    }
    if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1)
      i += 1
      continue
    }
    if (braceDepth === 0 && ch === '>') {
      const selfClosing = source[i - 1] === '/'
      return { tag: source.slice(start, i + 1), end: i + 1, selfClosing }
    }
    i += 1
  }
  return null
}

const SELF_SCROLLING_SHEET_CHILDREN = new Set([
  'FlatList',
  'AppFlatList',
  'SectionList',
  'AppSectionList',
  'MobileActivityInbox',
  'GithubRepositoryPicker',
  'MobileBotHome',
  'MobileBotRoomsPanel',
  'DiffView',
  'DirectoryPicker',
])

function findNestedVerticalScrollViewsInSheets(source: string): number[] {
  const marker =
    /<Sheet\b|<\/Sheet>|<(?:ScrollView|AppScrollView|FlatList|AppFlatList|SectionList|AppSectionList|MobileActivityInbox|GithubRepositoryPicker|MobileBotHome|MobileBotRoomsPanel|DiffView|DirectoryPicker)\b/g
  const sheetStack: Array<'always' | 'conditional' | 'never'> = []
  const lines: number[] = []
  for (let match = marker.exec(source); match; match = marker.exec(source)) {
    const token = match[0]
    if (token === '</Sheet>') {
      sheetStack.pop()
      continue
    }
    const parsed = readJsxOpeningTag(source, match.index)
    if (!parsed) break
    marker.lastIndex = parsed.end
    if (token === '<Sheet') {
      if (!parsed.selfClosing) {
        if (/\bscrollable=\{false\}/.test(parsed.tag)) {
          sheetStack.push('never')
        } else if (/\bscrollable=\{true\}/.test(parsed.tag) || !/\bscrollable\b/.test(parsed.tag)) {
          sheetStack.push('always')
        } else {
          sheetStack.push('conditional')
        }
      }
      continue
    }
    const tagName = token.slice(1)
    if (SELF_SCROLLING_SHEET_CHILDREN.has(tagName)) {
      if (tagName === 'MobileBotRoomsPanel' && /\bembedded(?:\b|=)/.test(parsed.tag)) continue
      if (!sheetStack.includes('always')) continue
    } else if (!sheetStack.some((mode) => mode !== 'never')) {
      continue
    }
    if (
      /\bhorizontal(?:\b|=)/.test(parsed.tag) ||
      /\bnestedScrollEnabled(?:\b|=)/.test(parsed.tag)
    ) {
      continue
    }
    lines.push(source.slice(0, match.index).split('\n').length)
  }
  return lines
}

describe('mobile scrollbar regression guards', () => {
  it('routes all runtime ScrollView, FlatList, and SectionList usage through ui/layout/scroll', () => {
    expect(findRawScrollImports(`import { ScrollView, View } from 'react-native'`)).toEqual([
      'ScrollView',
    ])
    expect(
      findRawScrollImports(
        `import { type ScrollView, View } from 'react-native'\nimport type { FlatList } from 'react-native'`,
      ),
    ).toEqual([])

    const violations: string[] = []
    for (const file of mobileSourceFiles()) {
      if (file === 'ui/layout/scroll.tsx') continue
      const source = readFileSync(join(MOBILE_SRC, file), 'utf8')
      const forbidden = findRawScrollImports(source)
      if (forbidden.length > 0) {
        violations.push(`${file}: ${forbidden.join(', ')}`)
      }
    }
    expect(violations).toEqual([])
  })

  it('prevents iOS double-inset scrollbars on contentInsetAdjustmentBehavior="automatic" views', () => {
    expect(
      findDoubleInsetScrollTags(
        `<FlatList\n  contentInsetAdjustmentBehavior="automatic"\n  scrollIndicatorInsets={{ top: chrome.top, bottom: chrome.bottom, right: 1 }}\n/>`,
      ),
    ).toEqual([1])
    expect(
      findDoubleInsetScrollTags(
        `<ScrollView\n  contentInsetAdjustmentBehavior="automatic"\n  scrollIndicatorInsets={{ bottom: Math.max(0, bottomInset - chrome.bottom), right: 1 }}\n/>`,
      ),
    ).toEqual([])

    const violations: string[] = []
    for (const file of mobileSourceFiles()) {
      const source = readFileSync(join(MOBILE_SRC, file), 'utf8')
      for (const line of findDoubleInsetScrollTags(source)) {
        violations.push(`${file}:${line}`)
      }
    }
    expect(violations).toEqual([])
  })

  it('keeps scroll indicators enabled everywhere except intentional overlay and fullscreen gallery views', () => {
    expect(
      findHiddenScrollIndicators(
        `<ScrollView horizontal showsHorizontalScrollIndicator={false} />`,
      ),
    ).toEqual([1])
    expect(
      findHiddenScrollIndicators(`<ScrollView horizontal persistentScrollbar={false} />`),
    ).toEqual([])

    const allowed = new Set([
      // Pinch-to-zoom full-screen image viewer and paged photo gallery.
      'tasks/conversation/components/message-attachments.tsx',
      'tasks/conversation/components/tool-result-images.tsx',
      // 2D code, diff, and spreadsheet surfaces backed by interactive ViewportScrollbarOverlay.
      'ui/content/code-block.tsx',
      'tasks/preview/interactive-diff-view.tsx',
      'tasks/files/project-spreadsheet.tsx',
    ])
    const violations: string[] = []
    for (const file of mobileSourceFiles()) {
      if (allowed.has(file)) continue
      const source = readFileSync(join(MOBILE_SRC, file), 'utf8')
      for (const line of findHiddenScrollIndicators(source)) {
        violations.push(`${file}:${line}`)
      }
    }
    expect(violations).toEqual([])
  })

  it('prevents nesting vertical ScrollViews and self-scrolling views inside scrollable Sheet containers', () => {
    expect(
      findNestedVerticalScrollViewsInSheets(
        `<Sheet title="Logs" onClose={() => close()}>\n  <ScrollView style={{ maxHeight: 240 }} />\n</Sheet>`,
      ),
    ).toEqual([2])
    expect(
      findNestedVerticalScrollViewsInSheets(
        `<Sheet title="Inbox" onClose={close}>\n  <MobileActivityInbox />\n  <FlatList data={[]} />\n</Sheet>`,
      ),
    ).toEqual([2, 3])
    expect(
      findNestedVerticalScrollViewsInSheets(
        `<Sheet title="Logs" scrollable={false} onClose={close}>\n  <ScrollView />\n  <MobileActivityInbox />\n</Sheet>`,
      ),
    ).toEqual([])
    expect(
      findNestedVerticalScrollViewsInSheets(
        `<Sheet title="Patch" scrollable={!patchPath} onClose={close}>\n  <DiffView />\n</Sheet>`,
      ),
    ).toEqual([])
    expect(
      findNestedVerticalScrollViewsInSheets(
        `<Sheet title="Logs" onClose={close}>\n  <ScrollView horizontal />\n  <ScrollView nestedScrollEnabled />\n</Sheet>`,
      ),
    ).toEqual([])

    const violations: string[] = []
    for (const file of mobileSourceFiles()) {
      const source = readFileSync(join(MOBILE_SRC, file), 'utf8')
      for (const line of findNestedVerticalScrollViewsInSheets(source)) {
        violations.push(`${file}:${line}`)
      }
    }
    expect(violations).toEqual([])
  })

  it('keeps embedded mobile detail, picker, sharing, and tray components free of vertical ScrollViews', () => {
    const findVerticalScrollViews = (source: string): number[] => {
      const hits: number[] = []
      const marker = /<(?:ScrollView|AppScrollView)\b/g
      for (let match = marker.exec(source); match; match = marker.exec(source)) {
        const parsed = readJsxOpeningTag(source, match.index)
        if (!parsed) break
        marker.lastIndex = parsed.end
        if (/\bhorizontal(?:\b|=)/.test(parsed.tag)) continue
        hits.push(source.slice(0, match.index).split('\n').length)
      }
      return hits
    }

    expect(findVerticalScrollViews(`<ScrollView style={{ maxHeight: 220 }} />`)).toEqual([1])
    expect(findVerticalScrollViews(`<ScrollView horizontal />`)).toEqual([])

    const embeddedFiles = [
      'tasks/detail/approval-details.tsx',
      'ui/controls/choice.tsx',
      'ui/content/sharing-panel.tsx',
      'scm/review/review-guide.tsx',
      'scm/review-annotation-tray.tsx',
      'browser/design-annotation-tray.tsx',
      'tasks/detail/race-comparison.tsx',
      'tasks/composer/draft-sync-notice.tsx',
      'tasks/preview/remote-browser.tsx',
      'terminal/workspace-terminal-screen.tsx',
    ]
    const violations: string[] = []
    for (const file of embeddedFiles) {
      const source = readFileSync(join(MOBILE_SRC, file), 'utf8')
      for (const line of findVerticalScrollViews(source)) {
        violations.push(`${file}:${line}`)
      }
    }
    expect(violations).toEqual([])
  })

  it('keeps keyboardShouldPersistTaps="handled" on audited interactive mobile ScrollViews and FlatLists', () => {
    const findScrollViewsMissingKeyboardTapHandling = (source: string): number[] => {
      const hits: number[] = []
      const marker = /<(?:ScrollView|AppScrollView|FlatList|AppFlatList)\b/g
      for (let match = marker.exec(source); match; match = marker.exec(source)) {
        const parsed = readJsxOpeningTag(source, match.index)
        if (!parsed) break
        marker.lastIndex = parsed.end
        if (!/\bkeyboardShouldPersistTaps\s*=/.test(parsed.tag)) {
          hits.push(source.slice(0, match.index).split('\n').length)
        }
      }
      return hits
    }

    expect(findScrollViewsMissingKeyboardTapHandling(`<ScrollView style={{ flex: 1 }} />`)).toEqual(
      [1],
    )
    expect(
      findScrollViewsMissingKeyboardTapHandling(
        `<ScrollView keyboardShouldPersistTaps="handled" />`,
      ),
    ).toEqual([])

    const interactiveScrollFiles = [
      'ui/content/inline-artifact.tsx',
      'ui/content/task-visualization.tsx',
      'tasks/composer/thread-context-picker.tsx',
      'bots/bot-rooms-and-trust.tsx',
      'tasks/detail/task-agents.tsx',
      'app/(more)/sovereign-app.tsx',
      'tasks/files/project-spreadsheet.tsx',
      'tasks/composer/message-queue.tsx',
      'screens/settings-save-bar.tsx',
      'tasks/preview/browser-pane.tsx',
      'tasks/conversation/components/image-ocr.tsx',
      'screens/report-problem.tsx',
      'screens/settings-search.tsx',
      'scm/pulls/list/add-to-thread.tsx',
      'ui/content/artifact-library-actions.tsx',
      'tasks/detail/approvals.tsx',
      'ui/content/artifact-extras.tsx',
      'tasks/conversation/components/native-todos.tsx',
      'ui/content/mdx-dynamic-blocks.tsx',
      'scm/pulls/detail/pull-detail.tsx',
      'tasks/detail/replicated-thread.tsx',
      'workspace/activity-inbox.tsx',
      'screens/tasks.tsx',
      'tasks/conversation/components/attachment-archive.tsx',
      'tasks/files/saved-file-preview.tsx',
      'ui/content/artifacts.tsx',
    ]
    const violations: string[] = []
    for (const file of interactiveScrollFiles) {
      const source = readFileSync(join(MOBILE_SRC, file), 'utf8')
      for (const line of findScrollViewsMissingKeyboardTapHandling(source)) {
        violations.push(`${file}:${line}`)
      }
    }
    expect(violations).toEqual([])

    const imageOcrSource = readFileSync(
      join(MOBILE_SRC, 'tasks/conversation/components/image-ocr.tsx'),
      'utf8',
    )
    expect(imageOcrSource).toContain('<KeyboardAvoidingView')
    expect(imageOcrSource).toContain('keyboardDismissMode="on-drag"')

    for (const file of [
      'ui/content/artifact-library-actions.tsx',
      'tasks/composer/thread-context-picker.tsx',
      'scm/review/file-review.tsx',
    ]) {
      const source = readFileSync(join(MOBILE_SRC, file), 'utf8')
      expect(source).toContain('<KeyboardAvoidingView')
    }

    const biometricLockSource = readFileSync(
      join(MOBILE_SRC, 'ui/security/biometric-lock.tsx'),
      'utf8',
    )
    expect(biometricLockSource).toContain('<SafeModal')
    expect(biometricLockSource).not.toMatch(/<Modal\b/)
  })
})
