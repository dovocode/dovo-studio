import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState } from 'react'
import { Effect } from 'effect'
import { Pressable, View } from 'react-native'
import { AppScrollView as ScrollView } from '../../ui/layout/scroll'
import { responses, type ProjectContentSearch } from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { ProjectSearchCoordinator, type ProjectSearchMode } from './project-search-index'

function selectFileBrowserRuntime(runtime: Runtime) {
  return {
    readEffect: runtime.readEffect,
    connected: runtime.connected,
    connection: runtime.connection,
  }
}
import { Action } from '../../ui/controls/action'
import { Choice } from '../../ui/controls/choice'
import { SearchField } from '../../ui/controls/field'
import { Icon } from '../../ui/controls/icon'
import { Text } from '../../ui/content/text'
import { MobileFileTypeIcon } from '../../ui/content/file-tree'
import { ProjectDirectoryTree } from './project-directory-tree'
import { useTheme } from '../../ui/theme'

export function ProjectFileBrowser({
  taskId,
  checkoutId,
  revision,
  rootFingerprint = '',
  selected,
  active = true,
  onSelect,
  folder = '',
  onPreviewFolder,
  onRefresh,
  refreshDisabled = false,
}: {
  taskId: string
  checkoutId: string
  revision: number
  rootFingerprint?: string
  selected?: string
  active?: boolean
  onSelect: (path: string, line?: number) => void
  folder?: string
  onPreviewFolder: (path: string) => void
  onRefresh?: () => void
  refreshDisabled?: boolean
}) {
  const uiText = useInterfaceText()

  const { readEffect, connected, connection } = useSelectedRuntime(
    runtimeProvider,
    selectFileBrowserRuntime,
  )
  const { styles, colors, typography, highContrast } = useTheme()
  const hairline = highContrast ? 1 : 0.5
  const [mode, setMode] = useState<ProjectSearchMode>('files')
  const [query, setQuery] = useState('')
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState<{
    identity: string
    paths?: string[]
    content?: ProjectContentSearch
    truncated?: boolean
    error?: string
  }>()
  const connectionKey = JSON.stringify([connection?.address, connection?.token])
  const effectiveFingerprint = `${rootFingerprint}:${revision}`
  const coordinatorRef = useRef<ProjectSearchCoordinator<{
    paths?: string[]
    content?: ProjectContentSearch
    truncated?: boolean
  }> | null>(null)
  if (!coordinatorRef.current) {
    coordinatorRef.current = new ProjectSearchCoordinator({
      connectionKey,
      taskId,
      checkoutId,
      rootFingerprint: effectiveFingerprint,
    })
  }
  const coordinator = coordinatorRef.current
  const rootTransition = coordinator.updateRoot({
    connectionKey,
    taskId,
    checkoutId,
    rootFingerprint: effectiveFingerprint,
  })
  coordinator.setMode(mode)
  coordinator.setQuery(query)
  const identity = JSON.stringify([coordinator.getRootKey(), mode, query])
  const current = !rootTransition.invalidated && result?.identity === identity ? result : undefined
  useEffect(() => {
    if (!active || !connected || !query) return
    let currentRequest = true
    const controller = new AbortController()
    const ticket = coordinator.beginSearch()
    const timeout = setTimeout(
      () => {
        const run = (): Effect.Effect<
          {
            paths?: string[]
            content?: ProjectContentSearch
            truncated?: boolean
          },
          Error
        > => {
          const input = { id: taskId, checkoutId: checkoutId || undefined }
          if (ticket.mode === 'content')
            return readEffect(
              '/api/tasks/files/search-content',
              { ...input, query: ticket.query },
              responses.projectContentSearch,
            ).pipe(Effect.map((content) => ({ content })))
          return readEffect(
            '/api/tasks/files/search-paths',
            { ...input, query: ticket.query },
            responses.projectFileList,
          ).pipe(Effect.map((paths) => ({ paths: paths.files, truncated: paths.truncated })))
        }
        const failed = (error: unknown) => {
          if (currentRequest && coordinator.getRootKey() === ticket.rootKey)
            setResult((previous) => ({
              ...(previous?.identity === identity ? previous : {}),
              identity,
              error: error instanceof Error ? error.message : String(error),
            }))
        }
        void Effect.runPromise(
          run().pipe(
            Effect.match({
              onSuccess: (value) => {
                if (currentRequest && coordinator.acceptReply(ticket, value)) {
                  setResult({ identity, ...value })
                }
              },
              onFailure: failed,
            }),
          ),
          { signal: controller.signal },
        ).catch(failed)
      },
      query ? 200 : 0,
    )
    return () => {
      currentRequest = false
      clearTimeout(timeout)
      controller.abort()
    }
  }, [
    active,
    readEffect,
    connected,
    taskId,
    checkoutId,
    mode,
    query,
    revision,
    rootFingerprint,
    retry,
    identity,
    coordinator,
  ])
  const refreshButton = onRefresh ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={uiText('Refresh files')}
      accessibilityState={{ disabled: refreshDisabled }}
      disabled={refreshDisabled}
      onPress={onRefresh}
      style={({ pressed }) => ({
        width: 38,
        height: 38,
        borderRadius: 10,
        borderWidth: hairline,
        borderColor: colors.border,
        backgroundColor: pressed ? colors.selection : colors.surface,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: refreshDisabled ? 0.4 : 1,
        flexShrink: 0,
      })}
    >
      <Icon name="refresh" size={16} color={colors.accent} />
    </Pressable>
  ) : null
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      {folder ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingHorizontal: 12,
            paddingTop: 6,
            paddingBottom: 6,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Go to parent folder')}
            onPress={() => onPreviewFolder(folder.split('/').slice(0, -1).join('/'))}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              minHeight: 34,
              paddingHorizontal: 10,
              borderRadius: 9,
              borderWidth: hairline,
              borderColor: colors.border,
              backgroundColor: pressed ? colors.selection : colors.surface,
              flexShrink: 0,
            })}
          >
            <Icon name="back" size={14} color={colors.accent} />
            <Text style={{ fontSize: 13, fontWeight: '600', color: colors.accent }}>
              <InterfaceText>{'Back'}</InterfaceText>
            </Text>
          </Pressable>
          <Text
            selectable
            numberOfLines={1}
            ellipsizeMode="middle"
            style={[styles.text, { flex: 1, minWidth: 0, fontSize: 13, fontWeight: '600' }]}
          >
            {folder}
          </Text>
          {refreshButton}
        </View>
      ) : (
        <View style={{ paddingHorizontal: 12, paddingTop: 6, paddingBottom: 4, gap: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <SearchField
                label={mode === 'content' ? uiText('Search project code') : uiText('Search files')}
                placeholder={
                  mode === 'content' ? uiText('Search project code') : uiText('Search files…')
                }
                value={query}
                onChangeText={(value) => {
                  setQuery(value.slice(0, 256))
                }}
              />
            </View>
            <Choice
              compact
              hideLabel
              pill
              label={uiText('Project search mode')}
              value={mode}
              items={[
                { id: 'files', name: uiText('File names') },
                { id: 'content', name: uiText('Code contents') },
              ]}
              onChange={(value) => {
                if (value === 'files' || value === 'content') setMode(value)
              }}
            />
            {refreshButton}
          </View>
          {mode === 'content' && (
            <Text style={[styles.muted, { fontSize: 12 }]}>
              <InterfaceText>
                {'Case-sensitive literal search · up to 200 matching lines.'}
              </InterfaceText>
            </Text>
          )}
        </View>
      )}
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 12, paddingTop: 4, paddingBottom: 12, gap: 2 }}
      >
        <View style={!query && mode === 'files' ? undefined : { display: 'none' }}>
          <ProjectDirectoryTree
            key={JSON.stringify([
              connection?.address,
              connection?.token,
              taskId,
              checkoutId,
              effectiveFingerprint,
            ])}
            taskId={taskId}
            checkoutId={checkoutId}
            directory={folder}
            revision={revision}
            active={active && !query && mode === 'files'}
            selected={selected}
            onSelect={onSelect}
            onPreviewFolder={onPreviewFolder}
          />
        </View>
        {!query && mode === 'files' ? null : !connected ? (
          <Text style={styles.muted}>
            <InterfaceText>{'Reconnect to browse files.'}</InterfaceText>
          </Text>
        ) : mode === 'content' && !query ? (
          <Text style={styles.muted}>
            <InterfaceText>{'Enter text to search this checkout’s code.'}</InterfaceText>
          </Text>
        ) : !current ? (
          <Text>{query ? uiText('Searching…') : uiText('Loading folder…')}</Text>
        ) : (
          <>
            {current.error && (
              <View>
                <Text accessibilityRole="alert" style={styles.error}>
                  {current.error}
                </Text>
                <Action
                  secondary
                  label={uiText('Retry file search')}
                  onPress={() => {
                    setRetry((value) => value + 1)
                  }}
                />
              </View>
            )}
            {current.paths?.map((path) => (
              <Pressable
                key={path}
                accessibilityRole="button"
                accessibilityLabel={path}
                onPress={() => onSelect(path)}
                style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}
              >
                <MobileFileTypeIcon path={path} />
                <Text style={{ flexShrink: 1 }}>{path}</Text>
              </Pressable>
            ))}
            {current.content?.matches.map((match) => (
              <Pressable
                key={`${match.path}:${match.line}`}
                accessibilityRole="button"
                accessibilityLabel={uiText('Open {value0} line {value1}', {
                  value0: match.path,
                  value1: match.line,
                })}
                onPress={() => onSelect(match.path, match.line)}
                style={{ minHeight: 56, paddingVertical: 8 }}
              >
                <Text style={{ fontWeight: '600' }}>
                  {match.path}:{match.line}
                </Text>
                <Text
                  numberOfLines={2}
                  style={{ fontFamily: typography?.monospaceFontFamily, color: colors.muted }}
                >
                  {match.excerpt.slice(0, match.matchStart)}
                  <Text style={{ color: colors.text, fontWeight: '700' }}>
                    {match.excerpt.slice(match.matchStart, match.matchEnd)}
                  </Text>
                  {match.excerpt.slice(match.matchEnd)}
                </Text>
              </Pressable>
            ))}
            {(current.truncated || current.content?.truncated) && (
              <Text style={styles.muted}>
                <InterfaceText>
                  {'Some files are omitted. Narrow the search or open a smaller folder.'}
                </InterfaceText>
              </Text>
            )}
            {current.paths && current.truncated === undefined && (
              <Text style={styles.muted}>
                <InterfaceText>
                  {'Listing completeness is unknown. Search covers returned files.'}
                </InterfaceText>
              </Text>
            )}
            {!!current.content?.skippedFiles && (
              <Text style={styles.muted}>
                <InterfaceText
                  values={{
                    value0: current.content.skippedFiles,
                    value1: current.content.skippedFiles === 1 ? uiText('item') : uiText('items'),
                  }}
                >
                  {'{value0} {value1} skipped because they changed or exceeded read limits.'}
                </InterfaceText>
              </Text>
            )}
            {(current.paths?.length === 0 || current.content?.matches.length === 0) && (
              <Text style={styles.muted}>
                {query
                  ? current.paths
                    ? current.truncated === false
                      ? uiText('No matching files.')
                      : uiText('No matching files in this listing.')
                    : uiText('No matches in the searched files.')
                  : uiText('No matching files.')}
              </Text>
            )}
          </>
        )}
      </ScrollView>
    </View>
  )
}
