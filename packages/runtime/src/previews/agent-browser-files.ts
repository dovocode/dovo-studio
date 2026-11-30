import { basename } from 'node:path'
import { BROWSER_UPLOAD_MAX_BYTES } from '@dovo/protocol'
import { HttpError } from '../errors.js'
import { openContainedPreview } from '../scm/repositories/file-preview-open.js'
import { repositoryPath } from '../scm/repositories/paths.js'
import { readBoundedFile } from '../storage/read-bounded-file.js'
import type { AgentBrowserUpload } from './agent-browser.js'

export async function readAgentBrowserFiles(
  cwd: string,
  paths: readonly string[],
  authorize: () => void,
): ReturnType<AgentBrowserUpload['loadFiles']> {
  authorize()
  const root = await repositoryPath(cwd)
  const files = []
  let remaining = BROWSER_UPLOAD_MAX_BYTES
  for (const path of paths) {
    authorize()
    const { handle } = await openContainedPreview(root, path)
    try {
      const { size } = await handle.stat()
      if (size > remaining) throw new HttpError(413, 'Browser upload exceeds 50 MB in total')
      const buffer = await readBoundedFile(handle, size)
      remaining -= buffer.byteLength
      // Playwright infers the MIME type from the filename when it is empty.
      files.push({ name: basename(path), mimeType: '', buffer })
    } finally {
      await handle.close()
    }
  }
  authorize()
  return files
}
