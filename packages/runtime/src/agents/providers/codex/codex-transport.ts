import { mutableStruct } from '@dovo/protocol'
import { decode } from '@dovo/protocol'
import type { Readable, Writable } from 'node:stream'
import {
  AbstractMessageReader,
  AbstractMessageWriter,
  type DataCallback,
  type Message,
  type NotificationMessage,
} from 'vscode-jsonrpc/node'
import { Schema } from 'effect'

const codexJsonRpcLineSchema = Schema.StructWithRest(
  Schema.Struct(
    mutableStruct({
      jsonrpc: Schema.optional(Schema.String),
    }).fields,
  ),
  [Schema.Record(Schema.String, Schema.mutableKey(Schema.Unknown))],
)

const codexResolvedRequestSchema = mutableStruct({
  requestId: Schema.Union([Schema.String, Schema.Number.pipe(Schema.check(Schema.isFinite()))]),
})

// Codex uses newline-delimited JSON-RPC rather than LSP Content-Length framing.
export class JsonLineReader extends AbstractMessageReader {
  constructor(private readonly input: Readable) {
    super()
  }
  listen(callback: DataCallback) {
    const receive = (line: string) => {
      try {
        const value = decode(codexJsonRpcLineSchema, JSON.parse(line))
        if (value.method === 'serverRequest/resolved') {
          const resolved = decode(codexResolvedRequestSchema, value.params)
          // App-server clears requests with this notification, rather than $/cancelRequest.
          const cancellation: NotificationMessage = {
            jsonrpc: '2.0',
            method: '$/cancelRequest',
            params: {
              id: resolved.requestId,
            },
          }
          callback(cancellation)
        }
        callback({
          ...value,
          jsonrpc: '2.0',
        })
      } catch (error) {
        this.fireError(error)
      }
    }
    // Only LF delimits a frame. U+2028 and U+2029 are valid inside JSON strings.
    let pending = ''
    const data = (chunk: string) => {
      let start = 0
      for (let end = chunk.indexOf('\n'); end >= 0; end = chunk.indexOf('\n', start)) {
        receive(pending + chunk.slice(start, end))
        pending = ''
        start = end + 1
      }
      pending += chunk.slice(start)
    }
    const error = (cause: Error) => this.fireError(cause)
    const dispose = () => {
      this.input.off('data', data)
      this.input.off('end', end)
      this.input.off('close', close)
      this.input.off('error', error)
      pending = ''
    }
    const close = () => {
      dispose()
      this.fireClose()
    }
    const end = () => {
      if (pending) receive(pending)
      close()
    }
    this.input.on('close', close)
    this.input.on('end', end)
    this.input.on('error', error)
    this.input.setEncoding('utf8').on('data', data)
    return { dispose }
  }
}
export class JsonLineWriter extends AbstractMessageWriter {
  constructor(private readonly output: Writable) {
    super()
    // A child that exits closes this pipe; an unobserved stream 'error' crashes the runtime.
    output.on('error', (error) => this.fireError(error))
    output.on('close', () => this.fireClose())
  }
  /** Never rejects: vscode-jsonrpc rethrows write failures from an async Promise executor,
   * which surfaces as an unhandled rejection. Failures go to the connection's error event, and
   * the owner settles pending requests when the transport fails or the child exits. */
  write(message: Message): Promise<void> {
    return new Promise((resolve) => {
      if (this.output.destroyed || this.output.writableEnded) {
        this.fireError(new Error('Agent process input is closed'))
        resolve()
        return
      }
      try {
        this.output.write(JSON.stringify(message) + '\n', (error) => {
          if (error) this.fireError(error)
          resolve()
        })
      } catch (error) {
        this.fireError(error)
        resolve()
      }
    })
  }
  end() {
    this.output.end()
  }
}
