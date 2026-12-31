import { expect, it } from 'vite-plus/test'
import type { TerminalInfo } from '@dovo/protocol'
import { TerminalMetadata, updateChildActivities, type MetadataEvent } from './metadata.js'

function observer() {
  const events: MetadataEvent[] = []
  const queries: string[] = []
  const parser = new TerminalMetadata(
    (event) => events.push(event),
    (reply) => queries.push(reply),
  )
  return { parser, events, queries }
}
const report = (body: string) => `\x1b]7501;${body}\x1b\\`
const base64 = (text: string) => Buffer.from(text).toString('base64')

it('reads OSC 0/2 and root activity at every possible chunk boundary', () => {
  const stream =
    `plain\x1b]0;Build 🙂\x07\x1b]2;Test\x1b\\` +
    report(
      `state=blocked:app=my-agent:kind=permission:progress=40:title=${base64('Build')}:msg=${base64('Apply changes?')}`,
    )
  for (let split = 0; split <= stream.length; split++) {
    const { parser, events } = observer()
    parser.write(stream.slice(0, split))
    parser.write(stream.slice(split))
    expect(events).toEqual([
      { type: 'title', title: 'Build 🙂' },
      { type: 'title', title: 'Test' },
      {
        type: 'activity',
        activity: {
          state: 'blocked',
          app: 'my-agent',
          kind: 'permission',
          progress: 40,
          title: 'Build',
          message: 'Apply changes?',
        },
      },
    ])
  }
})

it('replaces reports, skips malformed pairs, uses the last key and ignores unsupported kinds/progress', () => {
  const { parser, events } = observer()
  parser.write(report('state=working:app=build:progress=20'))
  parser.write(report('oops:unknown=yes:state=working:state=blocked:kind=future:progress=101'))
  parser.write(report(' state = idle : progress=40:kind=permission '))
  expect(events.map((event) => (event.type === 'activity' ? event.activity : undefined))).toEqual([
    { state: 'working', app: 'build', progress: 20 },
    { state: 'blocked' },
    { state: 'idle' },
  ])
})

it.each([
  'state=future',
  'app=build',
  '?',
  'state=blocked:id=invalid#id',
  `state=blocked:id=${'x'.repeat(129)}`,
  'state=working:id=',
  'state=working:id=bad//id',
  'state=working:abcdefghijklmnopq=x',
  `state=working:app=${'a'.repeat(33)}:app=valid`,
  'state=working:title=a',
  'state=working:msg=YWJj=',
  `state=working:msg=${base64('line\nbreak')}`,
  `state=working:title=${base64('\x1b]2;spoof')}`,
  `state=working:title=${base64('\u202espoof')}`,
  `state=working:msg=${Buffer.from([0xff]).toString('base64')}`,
  `state=working:title=${base64('🙂'.repeat(49))}`,
  `state=working:msg=${base64('a'.repeat(2049))}`,
])('does not apply invalid or unsupported reports: %s', (body) => {
  const { parser, events } = observer()
  parser.write(report(body))
  expect(events).toEqual([])
})

it('clears transient reports at prompts and exit, retains done/error, and honors clear and RIS', () => {
  for (const state of ['working', 'blocked', 'idle', 'done', 'error']) {
    const { parser, events } = observer()
    parser.write(report(`state=${state}`))
    parser.write('\x1b]133;A;aid=prompt\x07')
    parser.endProcess()
    expect(events.filter((event) => event.type === 'activity').at(-1)?.activity).toEqual(
      ['done', 'error'].includes(state) ? { state } : undefined,
    )
    parser.write(report('state=clear'))
    expect(events.at(-1)).toEqual({ type: 'activity', activity: undefined })
    parser.write(report('state=done') + '\x1bc')
    expect(events.at(-1)).toEqual({ type: 'activity', activity: undefined })
  }
})

it('bounds incomplete/oversized sequences, ignores nested control strings and recovers at terminators', () => {
  const { parser, events } = observer()
  parser.write('\x1b]2;' + 'x'.repeat(100_000))
  parser.write('\x1b]2;hidden\x07')
  parser.write('\x1bP' + report('state=working') + '\x1b\\')
  parser.write('\x1b]2;cancelled\x18')
  expect(events).toEqual([])
  parser.write('\x1b]2;Recovered\x07')
  parser.write(report('state=done'))
  expect(events).toEqual([
    { type: 'title', title: 'Recovered' },
    { type: 'activity', activity: { state: 'done' } },
  ])
})

it('rejects unsafe/oversized titles, accepts bounded Unicode and allows an explicit empty title', () => {
  const { parser, events } = observer()
  for (const title of ['\n', '\u202eSpoof', '\ud800', ' '.repeat(5), 'x'.repeat(257)])
    parser.write(`\x1b]2;${title}\x07`)
  parser.write('\x1b]2;项目 🙂\x07\x1b]0;\x07')
  expect(events).toEqual([
    { type: 'title', title: '项目 🙂' },
    { type: 'title', title: undefined },
  ])
})

it('keeps scoped reports separate from root reports across chunk boundaries', () => {
  const stream =
    report('state=working') +
    report('state=blocked:id=workers/check') +
    report('state=clear:id=workers')
  for (let split = 0; split <= stream.length; split++) {
    const { parser, events } = observer()
    parser.write(stream.slice(0, split))
    parser.write(stream.slice(split))
    expect(events).toEqual([
      { type: 'activity', activity: { state: 'working' } },
      { type: 'children', id: 'workers/check', activity: { state: 'blocked' } },
      { type: 'children', id: 'workers' },
    ])
  }
})

it('bounds children and clears only the named subtree, including when its parent has no record', () => {
  let children: TerminalInfo['childActivities']
  const parser = new TerminalMetadata((event) => {
    if (event.type === 'children') children = updateChildActivities(children, event)
  })
  for (let i = 1; i <= 32; i++) parser.write(report(`state=working:id=w${i}`))
  parser.write(report('state=done:id=w1'))
  parser.write(report('state=blocked:id=workers/check/build'))
  expect(children).toHaveLength(32)
  expect(children?.some(({ id }) => id === 'w2')).toBe(false)
  parser.write(report('state=clear:id=workers'))
  expect(children).toHaveLength(31)
  expect(children?.at(-1)).toEqual({ id: 'w1', activity: { state: 'done' } })
  parser.write(report('state=clear'))
  expect(children).toBeUndefined()
  for (const reset of ['\x1bc', '\x1b]133;A\x07']) {
    parser.write(report('state=blocked:id=child') + reset)
    expect(children).toBeUndefined()
  }
})

it('preserves turn IDs on root, child and clear reports across PTY chunks', () => {
  const turnId = 'codex/Abc_1.2+3-4'
  const stream =
    report(`state=working:turnId=${turnId}`) +
    report(`state=done:id=worker:turnId=${turnId}`) +
    report(`state=clear:turnId=${turnId}`)
  for (let split = 0; split <= stream.length; split++) {
    const { parser, events } = observer()
    parser.write(stream.slice(0, split))
    parser.write(stream.slice(split))
    expect(events).toEqual([
      { type: 'activity', activity: { state: 'working', turnId } },
      { type: 'children', id: 'worker', activity: { state: 'done', turnId } },
      { type: 'children' },
      { type: 'activity', activity: undefined, turnId },
    ])
  }
})

it('rejects malformed turn IDs without changing the current activity', () => {
  const { parser, events } = observer()
  for (const value of ['', 'a b', 'a=b', 'x'.repeat(129), 'bad\u202eid'])
    parser.write(report(`state=done:turnId=${value}`))
  expect(events).toEqual([])
  const turnId = 'a'.repeat(128)
  parser.write(report(`state=done:turnId=${turnId}`))
  expect(events).toEqual([{ type: 'activity', activity: { state: 'done', turnId } }])
})

it('answers OSC 7501 capability queries with matching terminator without emitting activity events', () => {
  const { parser, events, queries } = observer()
  parser.write('\x1b]7501;?\x07\x1b]7501;?\x1b\\')
  expect(events).toEqual([])
  expect(queries).toEqual([
    '\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x07',
    '\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\',
  ])
})

it('parses OSC 9;4 progress, deduplicates repeats, and clears on 0, prompt, command end, and RIS', () => {
  const { parser, events } = observer()
  parser.write('\x1b]9;4;1;42\x07\x1b]9;4;1;42\x1b\\\x1b]9;4;3\x07\x1b]9;4;4;80\x07\x1b]9;4;0\x07')
  parser.write('\x1b]9;4;2;95\x07\x1b]133;D;2\x07')
  parser.write('\x1b]9;4;1;10\x07\x1bc')
  expect(events).toEqual([
    { type: 'progress', progress: { state: 'normal', value: 42 } },
    { type: 'progress', progress: { state: 'indeterminate' } },
    { type: 'progress', progress: { state: 'paused', value: 80 } },
    { type: 'progress', progress: undefined },
    { type: 'progress', progress: { state: 'error', value: 95 } },
    { type: 'progress', progress: undefined },
    { type: 'command', running: false, exitCode: 2 },
    { type: 'progress', progress: { state: 'normal', value: 10 } },
    { type: 'progress', progress: undefined },
    { type: 'children' },
    { type: 'activity', activity: undefined },
  ])
})

it('parses safe OSC 7 working directories and rejects remote hosts or invalid encodings', () => {
  const { parser, events } = observer()
  parser.write('\x1b]7;file://example.com/etc/passwd\x07')
  parser.write('\x1b]7;file:///bad%ZZpath\x07')
  parser.write('\x1b]7;file:///bad%00path\x07')
  parser.write('\x1b]7;file://localhost/tmp/my%20project\x07')
  parser.write('\x1b]7;file:///tmp/my%20project\x1b\\')
  parser.write('\x1b]7;file:///tmp/caf%C3%A9\x07')
  expect(events).toEqual([
    { type: 'cwd', cwd: '/tmp/my project' },
    { type: 'cwd', cwd: '/tmp/café' },
  ])
})

it('tracks OSC 133;C command start and OSC 133;D exit codes, plus coalesced standalone BELs', () => {
  const { parser, events } = observer()
  parser.write('\x1b]133;C\x07output\x07\x07more\x1b]2;NotABell\x07\x1b]133;D;0\x07')
  expect(events).toEqual([
    { type: 'command', running: true },
    { type: 'bell' },
    { type: 'title', title: 'NotABell' },
    { type: 'command', running: false, exitCode: 0 },
  ])
})
