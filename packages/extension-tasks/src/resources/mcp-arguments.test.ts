import { describe, expect, it } from 'vite-plus/test'
import {
  argumentRows,
  argumentValues,
  insertArguments,
  moveArgument,
  removeArgument,
  replaceArgument,
  setArgument,
  splitCommandLine,
  suggestedArguments,
} from './mcp-arguments'

const args = ['-y', '@modelcontextprotocol/server-filesystem', '/Users/me/My Project']

describe('MCP argument rows', () => {
  it('keeps an argument with spaces and quotes as one argv string', () => {
    const rows = setArgument(argumentRows(args), 1, `--label="a 'b' c"`)
    expect(argumentValues(rows)).toEqual(['-y', `--label="a 'b' c"`, '/Users/me/My Project'])
  })
  it('adds, removes and moves rows without changing the others', () => {
    const rows = argumentRows(args)
    const added = insertArguments(rows, 1, ['--quiet'])
    expect(argumentValues(added)).toEqual(['-y', '--quiet', args[1], args[2]])
    expect(new Set(added.map((row) => row.id)).size).toBe(4)
    expect(argumentValues(removeArgument(rows, 1))).toEqual([args[0], args[2]])
    expect(argumentValues(moveArgument(rows, 2, -1))).toEqual([args[0], args[2], args[1]])
    expect(moveArgument(rows, 0, -1)).toEqual(rows)
    expect(moveArgument(rows, 2, 1)).toEqual(rows)
    expect(argumentValues(rows)).toEqual(args)
  })
  it('does not send a row the user left blank', () => {
    expect(argumentValues(insertArguments(argumentRows(args), 3, ['']))).toEqual(args)
  })
  it('replaces one row with a pasted list in place', () => {
    expect(argumentValues(replaceArgument(argumentRows(['a', '', 'z']), 1, ['b c', 'd']))).toEqual([
      'a',
      'b c',
      'd',
      'z',
    ])
  })
})

describe('command line split', () => {
  it.each([
    ['--port 3000', ['--port', '3000']],
    [`--root "/Users/me/My Project" --x`, ['--root', '/Users/me/My Project', '--x']],
    [`--name='a "b"' c\\ d`, ['--name=a "b"', 'c d']],
    [`"say \\"hi\\""`, ['say "hi"']],
    [`it's`, [`it's`]],
    ['', []],
  ])('reads %j', (text, expected) => {
    expect(splitCommandLine(text)).toEqual(expected)
  })
  it('suggests a split for shell syntax and never for a path with spaces', () => {
    expect(suggestedArguments('--port 3000')).toEqual(['--port', '3000'])
    expect(suggestedArguments('"/Users/me/My Project"')).toEqual(['/Users/me/My Project'])
    expect(suggestedArguments('/Users/me/My Project')).toBeUndefined()
    expect(suggestedArguments('--port=3000')).toBeUndefined()
  })
})
