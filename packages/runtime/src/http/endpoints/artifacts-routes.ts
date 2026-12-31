import type { IncomingMessage } from 'node:http'
import { Effect } from 'effect'
import {
  ARTIFACT_MAX_BYTES,
  artifactAttachSchema,
  artifactCommentCreateRequestSchema,
  artifactCommentDeleteRequestSchema,
  artifactCommentReopenRequestSchema,
  artifactCommentReplyRequestSchema,
  artifactCommentResolveRequestSchema,
  artifactCommentsListRequestSchema,
  artifactCreateSchema,
  artifactDeleteSchema,
  artifactFeedEnableSchema,
  artifactFeedPreviewSchema,
  artifactFile,
  artifactMhtmlRequestSchema,
  artifactPdfRequestSchema,
  artifactPngRequestSchema,
  artifactPreviewHtml,
  artifactReadSchema,
  artifactScopeSchema,
  artifactUpdateSchema,
  decode,
  isInteractiveArtifactFormat,
  mutableStruct,
  resolveTaskAgent,
  sharingWriterConfigSchema,
  uuidSchema as feedUuidSchema,
} from '@dovo/protocol'
import { RuntimeServices } from '../../runtime-services.js'
import { HttpError } from '../../errors.js'
import { body } from '../support/body.js'
import { routeProgram, serviceResult } from '../support/effect.js'
import type { RunCredentials } from '../../auth/run-credentials.js'
type RunGrant = ReturnType<RunCredentials['authenticate']>

export function artifactsRoute(
  request: IncomingMessage,
  path: string,
  device: { id: string; owner: boolean },
  run: RunGrant | undefined,
  agentDeviceAccess: boolean,
) {
  return routeProgram(
    Effect.gen(function* () {
      const s = yield* RuntimeServices
      if (!s.preferences.get().enableArtifacts)
        throw new HttpError(403, 'Enable Dovo Artifacts in this computer’s settings first')
      if (path.startsWith('/api/artifacts/feed/')) {
        if (!path.endsWith('/status') && !path.endsWith('/stop')) s.policy.require('sharing')
        if (agentDeviceAccess || s.peers.internet.contains(device.id))
          throw new HttpError(403, 'A separately paired human client must approve artifact feeds')
        const input = yield* serviceResult(body(request, 32 * 1024))
        if (path.endsWith('/tools'))
          return yield* serviceResult(
            s.artifactFeeds.tools(decode(artifactReadSchema, input), device.id),
          )
        if (path.endsWith('/preview')) {
          const ref = decode(artifactFeedPreviewSchema, input)
          return yield* serviceResult(s.artifactFeeds.preview(ref, ref.query, device.id))
        }
        if (path.endsWith('/enable')) {
          const { previewId, credential } = decode(artifactFeedEnableSchema, input)
          return yield* serviceResult(s.artifactFeeds.enable(previewId, credential, device.id))
        }
        if (path.endsWith('/enable-encrypted')) {
          const { previewId, config } = decode(
            mutableStruct({ previewId: feedUuidSchema, config: sharingWriterConfigSchema }),
            input,
          )
          return yield* serviceResult(s.sharedThreads.enableFeed(previewId, config, device.id))
        }
        const ref = decode(
          mutableStruct({ ...artifactReadSchema.fields, publicationId: feedUuidSchema }),
          input,
        )
        if (path.endsWith('/status'))
          return s.artifactFeeds.status(ref, ref.publicationId, device.id)
        if (path.endsWith('/stop')) return s.artifactFeeds.stop(ref, ref.publicationId, device.id)
        throw new HttpError(404, 'Unknown artifact feed action')
      }
      if (path.startsWith('/api/artifacts/comments/')) {
        const resolveAuthor = (
          taskId: string,
          requested?: { kind: 'human' | 'agent'; label: string; agent?: string },
        ) => {
          if (run) {
            const task = s.store.task(taskId)
            const agent = resolveTaskAgent(task, s.store.get().agents)
            const provider = agent?.provider ?? 'agent'
            const label =
              requested?.label?.trim() ||
              agent?.name ||
              (provider === 'claude'
                ? 'Claude'
                : provider === 'codex'
                  ? 'Codex'
                  : provider === 'opencode'
                    ? 'OpenCode'
                    : provider === 'agent'
                      ? 'Agent'
                      : provider)
            return { kind: 'agent' as const, label, agent: requested?.agent ?? provider }
          }
          const deviceRecord = s.devices.list().find((entry) => entry.id === device.id)
          const label = requested?.label?.trim() || deviceRecord?.name || 'You'
          return { kind: 'human' as const, label }
        }
        const input = yield* serviceResult(body(request, 64 * 1024))
        if (path === '/api/artifacts/comments/list') {
          return s.artifacts.comments.list(decode(artifactCommentsListRequestSchema, input))
        }
        if (path === '/api/artifacts/comments/create') {
          const parsed = decode(artifactCommentCreateRequestSchema, input)
          return {
            thread: s.artifacts.comments.create(
              parsed,
              resolveAuthor(parsed.taskId, parsed.author),
            ),
          }
        }
        if (path === '/api/artifacts/comments/reply') {
          const parsed = decode(artifactCommentReplyRequestSchema, input)
          return {
            thread: s.artifacts.comments.reply(parsed, resolveAuthor(parsed.taskId, parsed.author)),
          }
        }
        if (path === '/api/artifacts/comments/resolve') {
          const parsed = decode(artifactCommentResolveRequestSchema, input)
          return {
            thread: s.artifacts.comments.resolve(
              parsed,
              resolveAuthor(parsed.taskId, parsed.author),
            ),
          }
        }
        if (path === '/api/artifacts/comments/reopen') {
          const parsed = decode(artifactCommentReopenRequestSchema, input)
          return {
            thread: s.artifacts.comments.reopen(parsed),
          }
        }
        if (path === '/api/artifacts/comments/delete') {
          if (run) throw new HttpError(403, 'Deleting artifact comments requires a human client')
          const parsed = decode(artifactCommentDeleteRequestSchema, input)
          return s.artifacts.comments.deleteComment(parsed)
        }
        throw new HttpError(404, 'Unknown artifact comment action')
      }
      if (path === '/api/artifacts/library')
        return yield* serviceResult({ artifacts: s.artifacts.library() })
      if (path === '/api/artifacts/delete') {
        const { taskId, id, expectedRevision } = decode(
          artifactDeleteSchema,
          yield* serviceResult(body(request, 4096)),
        )
        return yield* serviceResult(s.artifacts.delete(taskId, id, expectedRevision))
      }
      if (path === '/api/artifacts/attach') {
        const { taskId, id, targetTaskId, revision } = decode(
          artifactAttachSchema,
          yield* serviceResult(body(request, 4096)),
        )
        return yield* serviceResult({
          artifact: yield* serviceResult(s.artifacts.attach(taskId, id, targetTaskId, revision)),
        })
      }
      if (path === '/api/artifacts/download') {
        const { taskId, id, revision } = decode(
          artifactReadSchema,
          yield* serviceResult(body(request, 4096)),
        )
        return yield* serviceResult(s.artifacts.download(taskId, id, revision))
      }
      if (path === '/api/artifacts/html') {
        const { taskId, id, revision } = decode(
          artifactReadSchema,
          yield* serviceResult(body(request, 4096)),
        )
        const artifact = s.artifacts.read(taskId, id, revision)
        if (!isInteractiveArtifactFormat(artifact.format))
          throw new HttpError(400, 'Interactive HTML export requires an HTML, MDX, or SVG artifact')
        return {
          name: artifactFile(artifact).name.replace(/\.[^.]+$/, '.html'),
          mime: 'text/html',
          data: Buffer.from(artifactPreviewHtml(artifact.content), 'utf8').toString('base64'),
        }
      }
      if (path === '/api/artifacts/export-preview') {
        const { taskId, id, revision } = decode(
          artifactReadSchema,
          yield* serviceResult(body(request, 4096)),
        )
        return {
          content: yield* serviceResult(
            s.browsers.artifactExportPreview(s.artifacts.read(taskId, id, revision)),
          ),
        }
      }
      if (path === '/api/artifacts/mhtml') {
        const { taskId, id, revision, draftHtml } = decode(
          artifactMhtmlRequestSchema,
          yield* serviceResult(body(request, ARTIFACT_MAX_BYTES * 6 + 4096)),
        )
        const saved = s.artifacts.read(taskId, id, revision)
        const artifact =
          draftHtml === undefined
            ? saved
            : { ...saved, format: 'html' as const, content: draftHtml }
        const archive = yield* serviceResult(s.browsers.artifactMhtml(artifact))
        return {
          name: artifactFile(saved).name.replace(/\.[^.]+$/, '.mhtml'),
          mime: 'multipart/related',
          data: archive.toString('base64'),
        }
      }
      if (path === '/api/artifacts/pdf') {
        const { taskId, id, revision, options, draftHtml } = decode(
          artifactPdfRequestSchema,
          yield* serviceResult(body(request, ARTIFACT_MAX_BYTES * 6 + 4096)),
        )
        const saved = s.artifacts.read(taskId, id, revision)
        const artifact =
          draftHtml === undefined
            ? saved
            : { ...saved, format: 'html' as const, content: draftHtml }
        const pdf = yield* serviceResult(s.browsers.artifactPdf(artifact, options))
        return {
          name: artifactFile(saved).name.replace(/\.[^.]+$/, '.pdf'),
          mime: 'application/pdf',
          data: pdf.toString('base64'),
        }
      }
      if (path === '/api/artifacts/png') {
        const { taskId, id, revision, width } = decode(
          artifactPngRequestSchema,
          yield* serviceResult(body(request, 4096)),
        )
        const artifact = s.artifacts.read(taskId, id, revision)
        const image = yield* serviceResult(s.browsers.artifactPng(artifact, width))
        return {
          name: artifactFile(artifact).name.replace(/\.[^.]+$/, '.png'),
          mime: 'image/png',
          data: image.toString('base64'),
        }
      }
      if (path === '/api/artifacts/snapshot') {
        const { taskId, id, revision } = decode(
          artifactReadSchema,
          yield* serviceResult(body(request, 4096)),
        )
        return yield* serviceResult(
          s.artifacts.snapshot(taskId, id, revision, (content) =>
            s.browsers.artifactSnapshot(content),
          ),
        )
      }
      if (path === '/api/artifacts/create' || path === '/api/artifacts/update') {
        if (!device.owner && !run)
          throw new HttpError(403, 'Artifacts are created by the thread’s agent')
        // JSON can escape each content byte as six characters; metadata stays small.
        const value = yield* serviceResult(body(request, ARTIFACT_MAX_BYTES * 6 + 128 * 1024))
        const input = path.endsWith('/create')
          ? decode(artifactCreateSchema, value)
          : decode(artifactUpdateSchema, value)
        return { artifact: yield* serviceResult(s.artifacts.write(input)) }
      }
      if (path === '/api/artifacts/list') {
        const { taskId } = decode(artifactScopeSchema, yield* serviceResult(body(request, 4096)))
        return yield* serviceResult({
          artifacts: s.artifacts.list(taskId),
          links: s.artifacts.links(taskId),
        })
      }
      if (path === '/api/artifacts/read' || path === '/api/artifacts/versions') {
        const { taskId, id, revision } = decode(
          artifactReadSchema,
          yield* serviceResult(body(request, 4096)),
        )
        return yield* serviceResult(
          path.endsWith('/read')
            ? { artifact: s.artifacts.read(taskId, id, revision) }
            : { versions: s.artifacts.versions(taskId, id) },
        )
      }
      throw new HttpError(404, 'Not found')
    }),
  )
}
