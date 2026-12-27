import { describe, expect, it } from 'vite-plus/test'
import { classifyApprovalActionKind, classifyApprovalFromDetail } from './action-approvals.js'

describe('action approval risk classification', () => {
  it('classifies destructive shell commands as delete even before hyphen stripping', () => {
    expect(classifyApprovalActionKind({ toolName: 'Run command', command: 'rm -rf ./dist' })).toBe(
      'delete',
    )
    expect(classifyApprovalActionKind({ toolName: 'Run command', command: 'rm -fr build/' })).toBe(
      'delete',
    )
    expect(
      classifyApprovalActionKind({
        toolName: 'Run command',
        command: 'git push --force origin main',
      }),
    ).toBe('delete')
    expect(classifyApprovalActionKind({ toolName: 'Run command', command: 'git push -f' })).toBe(
      'delete',
    )
    expect(
      classifyApprovalActionKind({ toolName: 'Run command', command: 'git reset --hard HEAD~1' }),
    ).toBe('delete')
    expect(classifyApprovalActionKind({ toolName: 'Run command', command: 'git clean -fd' })).toBe(
      'delete',
    )
    expect(
      classifyApprovalActionKind({ toolName: 'Run command', command: 'DROP TABLE users;' }),
    ).toBe('delete')
  })

  it('inspects approval detail payloads when the title alone is generic', () => {
    expect(classifyApprovalFromDetail('Run command', '{"command":"rm -rf /tmp/foo"}')).toBe(
      'delete',
    )
    expect(classifyApprovalFromDetail('Run command', 'rm -rf /tmp/foo')).toBe('delete')
    expect(
      classifyApprovalFromDetail(
        'API request',
        '{"method":"DELETE","url":"https://api.example.com/v1/items/1"}',
      ),
    ).toBe('delete')
    expect(classifyApprovalFromDetail('Run command', '{"command":"git status"}')).toBe('ordinary')
  })
})
