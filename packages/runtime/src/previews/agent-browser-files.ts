import { basename } from 'node:path'
import { BROWSER_UPLOAD_MAX_BYTES, MAX_ATTACHMENT_BYTES } from '@dovo/protocol'
import { HttpError } from '../errors.js'
import { openContainedPreview } from '../scm/repositories/file-preview-open.js'
import { repositoryPath } from '../scm/repositories/paths.js'
import { readBoundedFile } from '../storage/read-bounded-file.js'
import type {
  AgentBrowserUpload,
  agentBrowserUploadSchema,
  agentBrowserSaveSchema,
} from './agent-browser.js'
import type { Services } from '../services.js'
import type { RunPolicy } from '../auth/run-credentials.js'
import { checkCodeAccess } from '../agent-tools/code-access.js'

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

export async function uploadAgentBrowserFiles(
  services: Pick<Services, 'store' | 'browsers'>,
  taskId: string,
  command: typeof agentBrowserUploadSchema.Type,
  authorize: () => void,
  grant: (Pick<RunPolicy, 'permissions' | 'codeDirectories'> & { taskId?: string }) | undefined,
  resourceId?: string,
) {
  const authorizeFiles = () => {
    authorize()
    if (grant?.taskId !== taskId)
      throw new HttpError(403, 'Upload from a browser on the same computer as the thread checkout.')
    return checkCodeAccess(services.store, { ...grant, taskId })
  }
  const { cwd } = authorizeFiles()
  return services.browsers.agentCommand(
    taskId,
    {
      action: 'upload',
      selector: command.selector,
      frame: command.frame,
      loadFiles: () => readAgentBrowserFiles(cwd, command.paths, authorizeFiles),
    },
    authorizeFiles,
    resourceId,
  )
}

export async function saveAgentBrowserDownload(
  services: Pick<Services, 'attachments' | 'browsers'>,
  taskId: string,
  command: typeof agentBrowserSaveSchema.Type,
  authorize: () => void,
  resourceId?: string,
) {
  authorize()
  const draftGuard = services.attachments.draftUploadGuard(taskId)
  const file = await services.browsers.agentDownload(
    taskId,
    command.downloadId,
    authorize,
    resourceId,
  )
  try {
    if (file.size > MAX_ATTACHMENT_BYTES)
      throw new HttpError(413, 'Files attached to a thread must be 5 MB or smaller.')
    const data = await readBoundedFile(file.handle, file.size)
    const check = () => {
      authorize()
      if (!file.current()) throw new HttpError(410, 'This browser download expired.')
    }
    if (data.length !== file.size) throw new HttpError(409, 'This browser download changed.')
    const { attachment } = await services.attachments.upload(
      {
        taskId,
        draftGuard,
        id: command.requestId,
        name: file.name.slice(0, 250),
        data: data.toString('base64'),
      },
      undefined,
      undefined,
      check,
    )
    return { ok: true as const, attachment }
  } finally {
    await file.handle.close()
  }
}
