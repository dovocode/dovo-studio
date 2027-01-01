import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import type { Task, WorktreeChoices } from '@dovo/protocol'
import { View } from 'react-native'
import { CheckoutChoice } from '../creation/checkout-choice'
import { WorktreeBasePicker } from '../creation/worktree-base-picker'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { useTheme } from '../../ui/theme'

type PatchField<T> = { before: T | null; after: T | null }

export type ComposerCheckoutPatch = {
  execution?: PatchField<Task['execution']>
  existingWorktreePath?: PatchField<string>
  worktreeBaseBranch?: PatchField<string>
  worktreeIncludeChanges?: PatchField<boolean>
}

/** Checkout mode, existing worktree picker, and base branch controls extracted from Composer. */
export function ComposerCheckoutEditor({
  task,
  branch,
  busy,
  connected,
  choosingWorktree,
  worktrees,
  worktreeBusy,
  worktreeError,
  onLoadWorktrees,
  onCloseChoosingWorktree,
  onPatch,
}: {
  task: Task
  branch?: string
  busy: boolean
  connected: boolean
  choosingWorktree: boolean
  worktrees: WorktreeChoices | null
  worktreeBusy: boolean
  worktreeError?: string | null
  onLoadWorktrees: () => void
  onCloseChoosingWorktree: () => void
  onPatch: (changes: ComposerCheckoutPatch, onSuccess?: () => void) => void
}) {
  const uiText = useInterfaceText()
  const { styles } = useTheme()

  return (
    <>
      <CheckoutChoice
        value={task.existingWorktreePath ? 'existing' : (task.execution ?? 'main')}
        branch={branch}
        disabled={busy || !connected}
        onChange={(execution) => {
          if (execution === 'existing') {
            onLoadWorktrees()
            return
          }
          onPatch({
            execution: { before: task.execution ?? null, after: execution },
            existingWorktreePath: {
              before: task.existingWorktreePath ?? null,
              after: null,
            },
          })
        }}
      />
      {choosingWorktree && (
        <View style={{ gap: 8 }}>
          <Text style={styles.muted}>
            <InterfaceText>
              {
                'Choose a worktree on this computer. Threads using it share the same files, including uncommitted changes.'
              }
            </InterfaceText>
          </Text>
          {!!worktreeError && <Text style={styles.error}>{worktreeError}</Text>}
          {worktrees?.worktrees.map((item) => (
            <Action
              key={item.path}
              secondary
              label={`${item.branch || item.path.split('/').at(-1)}${item.dirty ? uiText(' · Changed files') : ''}`}
              disabled={!connected || busy || worktreeBusy}
              onPress={() =>
                onPatch(
                  {
                    execution: { before: task.execution ?? null, after: 'worktree' },
                    existingWorktreePath: {
                      before: task.existingWorktreePath ?? null,
                      after: item.path,
                    },
                    worktreeBaseBranch: {
                      before: task.worktreeBaseBranch ?? null,
                      after: null,
                    },
                  },
                  onCloseChoosingWorktree,
                )
              }
            />
          ))}
          {worktrees && !worktrees.worktrees.length && (
            <Text style={styles.muted}>
              <InterfaceText>{'No available worktrees for this project.'}</InterfaceText>
            </Text>
          )}
          {!worktrees && !worktreeError && (
            <Text style={styles.muted}>
              <InterfaceText>{'Loading worktrees…'}</InterfaceText>
            </Text>
          )}
        </View>
      )}
      {task.execution === 'worktree' && !task.pullRequest && !task.existingWorktreePath && (
        <>
          <Action
            secondary
            label={uiText('{value0}Include uncommitted changes', {
              value0: task.worktreeIncludeChanges ? '✓ ' : '',
            })}
            disabled={busy || !connected}
            onPress={() =>
              onPatch({
                worktreeIncludeChanges: {
                  before: task.worktreeIncludeChanges ?? null,
                  after: !task.worktreeIncludeChanges,
                },
                worktreeBaseBranch: { before: task.worktreeBaseBranch ?? null, after: null },
              })
            }
          />
          {task.worktreeIncludeChanges ? (
            <Text style={styles.muted}>
              <InterfaceText>
                {'Starts from current files, including changes. Source stays unchanged.'}
              </InterfaceText>
            </Text>
          ) : (
            <WorktreeBasePicker
              key={task.repositoryId}
              repositoryId={task.repositoryId}
              value={task.worktreeBaseBranch}
              fromOrigin={task.worktreeFromOrigin}
              onChange={(value) =>
                onPatch({
                  worktreeBaseBranch: {
                    before: task.worktreeBaseBranch ?? null,
                    after: value,
                  },
                })
              }
            />
          )}
        </>
      )}
    </>
  )
}
