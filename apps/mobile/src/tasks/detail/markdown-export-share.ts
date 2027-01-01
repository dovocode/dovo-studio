import { Directory, File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'

/** Build a clean, filesystem-safe `.md` filename from a thread title and timestamp. */
export function buildMarkdownExportFilename(title: string, nowIso?: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  const stamp = (nowIso ?? new Date().toISOString()).slice(0, 19).replace(/[:T]/g, '-')
  return `${slug || 'dovo-thread'}-${stamp}.md`
}

/** Write exported Markdown to app cache and open the native Share Sheet. */
export async function shareMarkdownExportFile(
  title: string,
  markdown: string,
  nowIso?: string,
): Promise<string> {
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('File sharing is unavailable on this device.')
  }
  const dir = new Directory(Paths.cache, 'markdown-exports')
  dir.create({ intermediates: true })
  const file = new File(dir, buildMarkdownExportFilename(title, nowIso))
  file.write(markdown)
  await Sharing.shareAsync(file.uri, {
    mimeType: 'text/markdown',
    UTI: 'net.daringfireball.markdown',
  })
  return file.uri
}
