import { describe, expect, it } from 'vite-plus/test'
import type { BrowserDownloadItem } from '@dovo/protocol'
import { classifyDownloadType, filterBrowserDownloads } from './browser-downloads-panel'
import { estimateReaderStats, readBrowserReaderPrefs } from './browser-reader'

const makeDownload = (
  id: number,
  filename: string,
  state: BrowserDownloadItem['state'] = 'complete',
): BrowserDownloadItem => ({
  id,
  url: `https://example.com/${filename}`,
  filename: `/downloads/${filename}`,
  state,
  paused: false,
  canResume: false,
  danger: 'unverified',
  bytesReceived: 1024,
  totalBytes: 1024,
  exists: true,
})

describe('browser downloads & reader refinements (#84, #88)', () => {
  it('classifies download types and filters by status, query, and type category (#88)', () => {
    expect(classifyDownloadType('diagram.png')).toBe('images')
    expect(classifyDownloadType('release.tar.gz')).toBe('archives')
    expect(classifyDownloadType('spec.pdf')).toBe('documents')
    expect(classifyDownloadType('schema.ts')).toBe('code')
    expect(classifyDownloadType('binary.bin')).toBe('other')

    const items = [
      makeDownload(1, 'hero.webp'),
      makeDownload(2, 'bundle.zip'),
      makeDownload(3, 'report.pdf'),
      makeDownload(4, 'index.tsx'),
    ]
    expect(filterBrowserDownloads(items, '', 'all', new Set(), 'images').map((i) => i.id)).toEqual([
      1,
    ])
    expect(filterBrowserDownloads(items, '', 'all', new Set(), 'code').map((i) => i.id)).toEqual([
      4,
    ])
    expect(
      filterBrowserDownloads(items, 'report', 'completed', new Set(), 'documents').map((i) => i.id),
    ).toEqual([3])
  })

  it('computes reader word count and reading time and defaults reader preferences (#84)', () => {
    expect(estimateReaderStats('hello world')).toEqual({
      words: 2,
      minutes: 1,
      label: '2 words · 1 min read',
    })
    expect(readBrowserReaderPrefs()).toMatchObject({
      size: 18,
      font: 'sans',
      measure: 'medium',
      theme: 'auto',
    })
  })
})
