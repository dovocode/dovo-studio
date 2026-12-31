import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import {
  BROWSER_UPLOAD_MAX_BYTES,
  BROWSER_UPLOAD_MAX_FILES,
  MAX_ATTACHMENT_BYTES,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'
import { openContainedPreview } from '../scm/repositories/file-preview-open.js'
import { repositoryPath } from '../scm/repositories/paths.js'
import { readBoundedFile } from '../storage/read-bounded-file.js'
import type {
  AgentBrowserUpload,
  AgentBrowserUploadFile,
  agentBrowserUploadSchema,
  agentBrowserSaveSchema,
} from './agent-browser.js'
import type { Services } from '../services.js'
import type { RunPolicy } from '../auth/run-credentials.js'
import { checkCodeAccess } from '../agent-tools/code-access.js'
import { DESKTOP_BROWSER_PREFIX, desktopBrowserUpload } from './desktop-browser.js'

function sanitizeUploadName(raw: string) {
  const cleaned = basename(raw.replaceAll('\\', '/')).replace(/[\p{Cc}\p{Cf}]/gu, '_')
  return !cleaned || cleaned === '.' || cleaned === '..' ? 'upload.bin' : cleaned.slice(0, 250)
}

export async function readAgentBrowserFiles(
  cwd: string,
  paths: readonly string[],
  authorize: () => void,
  remainingBytes = BROWSER_UPLOAD_MAX_BYTES,
): Promise<{ files: AgentBrowserUploadFile[]; remainingBytes: number }> {
  authorize()
  const root = await repositoryPath(cwd)
  const files: AgentBrowserUploadFile[] = []
  let remaining = remainingBytes
  for (const path of paths) {
    authorize()
    const { handle } = await openContainedPreview(root, path)
    try {
      const { size } = await handle.stat()
      if (size > remaining) throw new HttpError(413, 'Browser upload exceeds 50 MB in total')
      const buffer = await readBoundedFile(handle, size)
      remaining -= buffer.byteLength
      // Playwright infers the MIME type from the filename when it is empty.
      files.push({ name: sanitizeUploadName(path), mimeType: '', buffer })
    } finally {
      await handle.close()
    }
  }
  authorize()
  return { files, remainingBytes: remaining }
}

function readAgentBrowserAttachments(
  attachments: Services['attachments'],
  taskId: string,
  attachmentIds: readonly string[],
  authorize: () => void,
  remainingBytes: number,
): { files: AgentBrowserUploadFile[]; remainingBytes: number } {
  authorize()
  const files: AgentBrowserUploadFile[] = []
  let remaining = remainingBytes
  for (const attachmentId of attachmentIds) {
    authorize()
    const saved = attachments.read(taskId, attachmentId)
    const buffer = Buffer.from(saved.data, 'base64')
    if (buffer.byteLength > remaining)
      throw new HttpError(413, 'Browser upload exceeds 50 MB in total')
    remaining -= buffer.byteLength
    files.push({
      name: sanitizeUploadName(saved.attachment.name),
      mimeType: saved.attachment.mime || '',
      buffer,
    })
  }
  authorize()
  return { files, remainingBytes: remaining }
}

export async function uploadAgentBrowserFiles(
  services: Pick<Services, 'store' | 'browsers' | 'attachments'>,
  taskId: string,
  command: typeof agentBrowserUploadSchema.Type,
  authorize: () => void,
  grant: (Pick<RunPolicy, 'permissions' | 'codeDirectories'> & { taskId?: string }) | undefined,
  resourceId?: string,
) {
  if (command.paths === undefined && command.attachmentIds === undefined) {
    throw new HttpError(400, 'Specify paths and/or attachmentIds to upload.')
  }
  const paths = command.paths ?? []
  const attachmentIds = command.attachmentIds ?? []
  if (paths.length + attachmentIds.length > BROWSER_UPLOAD_MAX_FILES) {
    throw new HttpError(400, `Upload at most ${BROWSER_UPLOAD_MAX_FILES} files at a time.`)
  }
  if (command.drop) {
    if (!command.selector)
      throw new HttpError(400, 'Specify a dropzone selector when drop is true.')
    if (paths.length + attachmentIds.length === 0)
      throw new HttpError(400, 'Choose at least one file to drop.')
  }
  if (command.chooserId && command.selector) {
    throw new HttpError(400, 'Use chooserId without selector, or pass selector directly.')
  }
  const authorizeFiles = () => {
    authorize()
    if (grant?.taskId !== taskId)
      throw new HttpError(403, 'Upload from a browser on the same computer as the thread checkout.')
    const code = checkCodeAccess(services.store, { ...grant, taskId })
    if (command.checkoutId) {
      const link = code.linked.find((entry) => entry.id === command.checkoutId)
      if (!link) throw new HttpError(403, 'Linked checkout is outside this run snapshot.')
      if (
        !services.store
          .taskSummary(taskId)
          .linkedCheckouts?.some(
            (current) =>
              current.id === link.id &&
              current.repositoryId === link.repositoryId &&
              current.access === link.access,
          )
      ) {
        throw new HttpError(403, 'Linked checkout access changed.')
      }
      return { cwd: link.path }
    }
    return { cwd: code.cwd }
  }
  authorizeFiles()
  const upload: AgentBrowserUpload = {
    action: 'upload',
    ...(command.selector !== undefined ? { selector: command.selector } : {}),
    ...(command.frame !== undefined ? { frame: command.frame } : {}),
    ...(command.chooserId !== undefined ? { chooserId: command.chooserId } : {}),
    ...(command.drop !== undefined ? { drop: command.drop } : {}),
    loadFiles: async () => {
      const { cwd } = authorizeFiles()
      let remaining = BROWSER_UPLOAD_MAX_BYTES
      const files: AgentBrowserUploadFile[] = []
      if (paths.length > 0) {
        const loaded = await readAgentBrowserFiles(cwd, paths, authorizeFiles, remaining)
        files.push(...loaded.files)
        remaining = loaded.remainingBytes
      }
      if (attachmentIds.length > 0) {
        const loaded = readAgentBrowserAttachments(
          services.attachments,
          taskId,
          attachmentIds,
          authorizeFiles,
          remaining,
        )
        files.push(...loaded.files)
      }
      return files
    },
  }
  if (resourceId?.startsWith(DESKTOP_BROWSER_PREFIX)) {
    return desktopBrowserUpload(resourceId, upload, authorizeFiles)
  }
  return services.browsers.agentCommand(taskId, upload, authorizeFiles, resourceId)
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
        id: command.requestId ?? randomUUID(),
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
