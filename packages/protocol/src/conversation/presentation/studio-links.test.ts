import { expect, it } from 'vite-plus/test'
import {
  browserReferenceLink,
  parseStudioLink,
  runtimeReferenceLink,
  studioNavigationURL,
  threadReferenceLink,
} from './studio-links.js'
import { resolveMarkdownLink } from './markdown-links.js'

it('opens known settings and scoped studio destinations without mutation parameters', () => {
  expect(parseStudioLink('dovo://settings/speech?field=Voice%20pause')).toMatchObject({
    kind: 'settings',
    viewId: 'conversation-settings',
    mobilePath: '/settings/speech',
    field: 'Voice pause',
  })
  const link = threadReferenceLink('runtime', 'older thread')
  expect(parseStudioLink(link)).toEqual({
    kind: 'thread',
    runtimeId: 'runtime',
    threadId: 'older thread',
  })
  expect(parseStudioLink(studioNavigationURL(link) ?? '')).toEqual(parseStudioLink(link))
  const browserLink = browserReferenceLink('mac-studio', 'desktop:tab-1')
  expect(parseStudioLink(browserLink)).toEqual({
    kind: 'browser',
    runtimeId: 'mac-studio',
    browserId: 'desktop:tab-1',
  })
  expect(parseStudioLink(studioNavigationURL(browserLink) ?? '')).toEqual(
    parseStudioLink(browserLink),
  )
  const runtimeLink = runtimeReferenceLink('mac-studio')
  expect(parseStudioLink(runtimeLink)).toEqual({
    kind: 'runtime',
    runtimeId: 'mac-studio',
  })
  for (const value of [
    'dovo://settings/unknown',
    'dovo://user@settings/speech',
    'dovo://settings/speech#change',
    'dovo://thread?runtimeId=a&threadId=%00',
    'dovo://browser?runtimeId=a&browserId=%00',
    'dovo://runtime?runtimeId=a/b',
    'javascript:alert(1)',
  ])
    expect(parseStudioLink(value)).toBeUndefined()
})

it('routes thread, browser, runtime, and generic studio references through Markdown link resolution', () => {
  const threadRef = 'studio:mac-runtime:thread:dory-deployment'
  const threadTarget = {
    kind: 'thread',
    runtimeId: 'mac-runtime',
    threadId: 'dory-deployment',
  }
  expect(resolveMarkdownLink(threadRef)).toBe(threadRef)
  expect(parseStudioLink(threadRef)).toEqual(threadTarget)
  expect(parseStudioLink(studioNavigationURL(threadRef)!)).toEqual(threadTarget)

  const desktopTabRef =
    'studio:fb0156f2-5369-4f49-ba26-d23fd7277896:browser:desktop:132ced4a-2490-4744-a737-417194507cfc'
  const desktopTabTarget = {
    kind: 'browser',
    runtimeId: 'fb0156f2-5369-4f49-ba26-d23fd7277896',
    browserId: 'desktop:132ced4a-2490-4744-a737-417194507cfc',
  }
  expect(resolveMarkdownLink(desktopTabRef)).toBe(desktopTabRef)
  expect(parseStudioLink(desktopTabRef)).toEqual(desktopTabTarget)
  expect(parseStudioLink(studioNavigationURL(desktopTabRef)!)).toEqual(desktopTabTarget)

  const studioTabRef = 'studio:mac-runtime:browser:studio-browser:paired:abc:7988539b'
  expect(parseStudioLink(studioTabRef)).toEqual({
    kind: 'browser',
    runtimeId: 'mac-runtime',
    browserId: 'studio-browser:paired:abc:7988539b',
  })

  expect(parseStudioLink('studio:local:agent-browser:task-1')).toEqual({
    kind: 'browser',
    runtimeId: 'local',
    browserId: 'agent-browser:task-1',
  })
  expect(parseStudioLink('studio:mac-runtime:generic-id')).toEqual({
    kind: 'studio',
    runtimeId: 'mac-runtime',
    id: 'generic-id',
  })
  expect(parseStudioLink('runtime:mac-runtime')).toEqual({
    kind: 'runtime',
    runtimeId: 'mac-runtime',
  })
  expect(resolveMarkdownLink('studio:local:browser:tab')).toBe('studio:local:browser:tab')
  expect(resolveMarkdownLink('studio:local:thread:\u0000')).toBeUndefined()
  expect(resolveMarkdownLink('studio:local:browser:\u0000')).toBeUndefined()
})
