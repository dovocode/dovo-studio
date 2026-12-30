import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import {
  clampMdxTableContainerWidth,
  computeMdxTableLayout,
  visibleTableCellLength,
} from './mdx-table-layout'

const REPO_ROOT = join(import.meta.dirname, '../../../../..')
const requireFromMobile = createRequire(join(REPO_ROOT, 'apps/mobile/package.json'))

describe('mdx-table-layout', () => {
  it('strips inline markdown syntax when measuring visible cell length', () => {
    expect(visibleTableCellLength('[notes.md](file:///very/long/path/to/notes.md#L10-L20)')).toBe(
      'notes.md'.length,
    )
    expect(visibleTableCellLength('**Done** and `ok`')).toBe('Done and ok'.length)
  })

  it('fits a short 3-column table inside a 335pt phone container and distributes spare width', () => {
    const layout = computeMdxTableLayout({
      headers: ['Env', 'Status', 'Time'],
      rows: [
        ['iOS', 'Pass', '1.2s'],
        ['Android', 'Pass', '3.4s'],
      ],
      containerWidth: 335,
    })

    expect(layout.mode).toBe('fit')
    expect(layout.columnWidths).toHaveLength(3)
    expect(layout.totalWidth).toBe(335)
    expect(layout.columnWidths.every((w) => w >= 76)).toBe(true)
  })

  it('stacks a prose-heavy table with <= 12 rows instead of forcing horizontal scroll', () => {
    const layout = computeMdxTableLayout({
      headers: ['Cause', 'What happened', 'Where'],
      rows: [
        [
          'Deadlock',
          'syncMicrophoneAvailability skipped setReady while preparing, leaving the button disabled.',
          '[KeyboardViewController.swift](file:///apps/mobile/plugins/keyboard/ios/KeyboardViewController.swift)',
        ],
        [
          'AudioContext hang',
          'Calling context.resume before getUserMedia outside a gesture stays pending on iOS WebKit.',
          '[microphone.html](file:///apps/mobile/plugins/keyboard/ios/microphone.html)',
        ],
      ],
      containerWidth: 335,
    })

    expect(layout.mode).toBe('stack')
    expect(layout.totalWidth).toBe(335)
  })

  it('uses aligned horizontal scroll for a 20-row wide table', () => {
    const rows = Array.from({ length: 20 }, (_, i) => [
      `service-${i + 1}`,
      'running',
      `${12 + i}ms`,
      `${99.1 + (i % 5) * 0.1}%`,
      `us-east-${(i % 3) + 1}`,
    ])
    const layout = computeMdxTableLayout({
      headers: ['Service', 'State', 'P95', 'Uptime', 'Region'],
      rows,
      containerWidth: 335,
    })

    expect(layout.mode).toBe('scroll')
    expect(layout.columnWidths).toHaveLength(5)
    expect(layout.totalWidth).toBeGreaterThan(335)
    expect(layout.totalWidth).toBe(layout.columnWidths.reduce((a, b) => a + b, 0))
  })

  it('respects larger system fontScale when deciding fit vs scroll/stack', () => {
    const normal = computeMdxTableLayout({
      headers: ['Metric', 'Before', 'After'],
      rows: [['Startup time', '420ms', '140ms']],
      containerWidth: 335,
      fontScale: 1,
    })
    const large = computeMdxTableLayout({
      headers: ['Metric', 'Before', 'After'],
      rows: [['Startup time', '420ms', '140ms']],
      containerWidth: 335,
      fontScale: 1.4,
    })

    expect(normal.mode).toBe('fit')
    expect(large.mode).toBe('scroll')
  })

  it('clamps measured container width to windowWidth so wide tables stay horizontally scrollable', () => {
    const windowWidth = 390
    const clamped = clampMdxTableContainerWidth(640, windowWidth)
    expect(clamped).toBe(390)

    const rows = Array.from({ length: 16 }, (_, i) => [
      `${i + 1}`,
      'High',
      `server-uploads-${i + 1}.ts:46`,
      'Falls back to process.cwd() when DOVO_DATA_ROOT is unset across runtimes.',
    ])
    const layout = computeMdxTableLayout({
      headers: ['#', 'Sev', 'Location', 'Bug'],
      rows,
      containerWidth: clamped,
    })

    expect(layout.mode).toBe('scroll')
    expect(layout.totalWidth).toBeGreaterThan(clamped)
  })

  it('keeps native enriched-markdown TableContainerView horizontal scroll working when horizontalOverflow is 0', () => {
    const patchSource = readFileSync(
      join(REPO_ROOT, 'patches/react-native-enriched-markdown@1.2.0.patch'),
      'utf8',
    )
    const pkgDir = dirname(requireFromMobile.resolve('react-native-enriched-markdown/package.json'))
    const iosTable = readFileSync(join(pkgDir, 'ios/segments/TableContainerView.m'), 'utf8')
    const androidTable = readFileSync(
      join(
        pkgDir,
        'android/src/main/java/com/swmansion/enriched/markdown/segments/TableContainerView.kt',
      ),
      'utf8',
    )

    for (const source of [patchSource, iosTable]) {
      expect(source).toContain('_scrollView.alwaysBounceVertical = NO;')
      expect(source).toContain('_scrollView.directionalLockEnabled = YES;')
      expect(source).toContain(
        '_scrollView.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;',
      )
      expect(source).toContain('BOOL canScroll = (_totalTableWidth > containerWidth);')
      expect(source).toContain('if (!canScroll || insetChanged) {')
      expect(source).toContain(
        'else if (!_scrollView.isTracking && !_scrollView.isDragging && !_scrollView.isDecelerating)',
      )
    }

    // Must never unconditionally zero contentOffset in the non-overhang branch on every layout pass.
    expect(iosTable).not.toMatch(
      /_scrollView\.contentInset = UIEdgeInsetsZero;\s*_scrollView\.contentOffset = CGPointZero;/,
    )

    for (const source of [patchSource, androidTable]) {
      expect(source).toContain('lastRtlTableWidth != totalTableWidth')
      expect(source).toContain('lastRtlEffectiveWidth != effectiveWidth')
    }
  })
})
