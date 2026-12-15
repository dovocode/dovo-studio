import { Schema } from 'effect'
import { maxValue, strictStruct } from './shared/schema.js'

export const browserLinkSchema = strictStruct({
  title: maxValue(Schema.String, 300),
  url: maxValue(Schema.String, 4096),
  folder: Schema.optional(maxValue(Schema.String, 256)),
})

export type BrowserLink = typeof browserLinkSchema.Type

export function browserWebLink(link: BrowserLink): BrowserLink | undefined {
  if (!/^https?:\/\//i.test(link.url) || link.url.length > 4096) return
  let url: URL
  try {
    url = new URL(link.url)
  } catch {
    return
  }
  if (url.username || url.password || url.href.length > 4096) return
  const folder = link.folder?.trim().slice(0, 256)
  return {
    url: url.href,
    title: link.title.trim().slice(0, 300) || url.hostname,
    ...(folder ? { folder } : {}),
  }
}
