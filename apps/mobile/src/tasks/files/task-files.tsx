import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFilePages } from '@dovo/studio-core/file-pages'
import { ProjectSpreadsheet } from './project-spreadsheet'
import { isSpreadsheet, notebookMarkdown, type RtfSpan } from '@dovo/protocol'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Image, Pressable, View, useWindowDimensions } from 'react-native'
import { AppScrollView as ScrollView } from '../../ui/layout/scroll'
import { filePreviewSchema, markdownMediaKind, responses, type Task } from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import { sameRuntimeSlice, useSelectedRuntime } from '../../runtime/connection/selector'
import { ProjectFileBrowser } from './project-file-browser'
import { CodeBlock } from '../../ui/content/code-block'
import { fileLanguage } from '../../ui/content/syntax-highlighter'
import { Text } from '../../ui/content/text'
import { Markdown } from '../../ui/content/markdown'
import { Action } from '../../ui/controls/action'
import { Choice } from '../../ui/controls/choice'
import { Field } from '../../ui/controls/field'
import { Icon, type IconName } from '../../ui/controls/icon'
import { useTheme } from '../../ui/theme'
import type { DraftPersistence } from '../../runtime/state/detail-drafts'
import { DraftStorageNotice } from '../../ui/content/draft-storage-notice'
import { appendRuntimeDraft } from '../draft/runtime-drafts'

export type ThreadFileDraft = {
  path: string
  checkoutId: string
  expected: string
  contents: string
}
type FileResult = {
  path: string
  contents?: string
  size?: number
  complete?: boolean
  truncated?: boolean
  startLine?: number
  hasMore?: boolean
  cursor?: string
  nextCursor?: string
  encoding?: 'gb18030'
  document?: readonly (readonly RtfSpan[])[]
  image?: string
  notice?: string
  error?: string
}

export function TaskFiles({
  task,
  draft,
  onDraftChange,
  draftPersistence,
}: {
  task: Task
  draft: ThreadFileDraft | null
  onDraftChange: (draft: ThreadFileDraft | null) => void
  draftPersistence?: DraftPersistence
}) {
  const uiText = useInterfaceText()

  const {
    call,
    connected,
    connection,
    activeId,
    projectRtfPreviewSupported,
    projectFilePagingSupported,
    repositories,
  } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      call: runtime.call,
      connected: runtime.connected,
      connection: runtime.connection,
      activeId: runtime.activeId,
      projectRtfPreviewSupported: runtime.snapshot?.projectRtfPreviewSupported === true,
      projectFilePagingSupported: runtime.snapshot?.projectFilePagingSupported === true,
      repositories: runtime.snapshot?.workspace.repositories,
    }),
    sameRuntimeSlice,
  )
  const { styles, colors, typography, highContrast } = useTheme()
  const hairline = highContrast ? 1 : 0.5
  const [addedToDraft, setAddedToDraft] = useState(false)
  const [checkoutId, setCheckoutId] = useState(draft?.checkoutId ?? '')
  const [selected, setSelected] = useState(draft?.path ?? '')
  useEffect(() => setAddedToDraft(false), [selected])
  const [folder, setFolder] = useState('')
  const { width, height: windowHeight } = useWindowDimensions()
  const splitPreview = !!folder && !!selected && width >= 760
  const treeVisible = !selected || splitPreview
  const [focusedLine, setFocusedLine] = useState<number>()
  const [fullRead, setFullRead] = useState(!!draft)
  const [tablePreviewKey, setTablePreviewKey] = useState('')
  const [rtfSourceKey, setRtfSourceKey] = useState('')
  const [documentPage, setDocumentPage] = useState(0)
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState<{ key: string; file: FileResult }>()
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const owner = JSON.stringify([
    connection?.address,
    connection?.token,
    task.id,
    checkoutId,
    task.execution,
    task.checkoutBranch,
    task.existingWorktreePath,
    task.delegation?.checkoutId,
  ])
  const listKey = JSON.stringify([owner, revision])
  const tableKey = JSON.stringify([owner, selected])
  const delimitedText = /\.(csv|tsv)$/i.test(selected)
  const sheetPreview = isSpreadsheet(selected) && (!delimitedText || tablePreviewKey === tableKey)
  const editing = draft?.path === selected && draft.checkoutId === checkoutId ? draft : null
  const rtfFile = projectRtfPreviewSupported && /\.rtf$/i.test(selected)
  const rtfPreview = rtfFile && rtfSourceKey !== tableKey && !editing
  const baseFileKey = JSON.stringify([
    listKey,
    selected,
    focusedLine,
    fullRead,
    sheetPreview,
    rtfPreview,
  ])
  const pages = useFilePages(baseFileKey)
  const pagingSupported = projectFilePagingSupported
  const cursor = pagingSupported ? pages.cursor : undefined
  const fileKey = JSON.stringify([baseFileKey, cursor, pagingSupported])
  const currentKey = useRef(fileKey)
  currentKey.current = fileKey
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const file = result?.key === fileKey ? result.file : undefined
  const links = task.linkedCheckouts ?? []
  const link = links.find((link) => link.id === checkoutId)
  const readOnly = !!task.example || (checkoutId !== '' && link?.access !== 'edit')
  const document = rtfPreview ? file?.document : undefined
  const visibleDocumentPage = Math.min(documentPage, (document?.length ?? 1) - 1)
  useEffect(() => setDocumentPage(0), [tableKey, rtfPreview])
  const dirty = !!editing && editing.contents !== editing.expected
  useEffect(() => {
    if (!connected || !selected) return
    let active = true
    const load = async (): Promise<FileResult> => {
      const input = { id: task.id, path: selected, checkoutId: checkoutId || undefined }
      if (markdownMediaKind(selected) === 'image') {
        const preview = await call('/api/tasks/files/preview', input, filePreviewSchema)
        const side = preview.after
        return {
          path: selected,
          image: side?.image,
          notice: side?.notice,
          error: side?.image ? undefined : 'This image format cannot be previewed.',
        }
      }
      if (sheetPreview) return { path: selected }
      const result = await call(
        '/api/tasks/files/read',
        {
          ...input,
          preview: rtfPreview
            ? { format: 'rtf' }
            : {
                ...(cursor ? { cursor } : { startLine: fullRead ? 1 : (focusedLine ?? 1) }),
                maxBytes: fullRead ? 1024 * 1024 : 128 * 1024,
              },
        },
        responses.projectFile,
      )
      return result.complete === undefined
        ? { ...result, contents: result.contents.slice(0, 200000) }
        : result
    }
    void load().then(
      (file) => {
        if (active) setResult({ key: fileKey, file })
      },
      (error) => {
        if (active)
          setResult({
            key: fileKey,
            file: { path: selected, error: error instanceof Error ? error.message : String(error) },
          })
      },
    )
    return () => {
      active = false
    }
  }, [
    call,
    connected,
    task.id,
    checkoutId,
    selected,
    focusedLine,
    fullRead,
    fileKey,
    sheetPreview,
    cursor,
    rtfPreview,
  ])
  const discardThen = (action: () => void) => {
    if (saving) return
    const proceed = () => {
      onDraftChange(null)
      setSaveError('')
      action()
    }
    if (dirty)
      Alert.alert(uiText('Discard file edits?'), uiText('Your unsaved changes will be lost.'), [
        { text: uiText('Keep editing'), style: 'cancel' },
        { text: uiText('Discard'), style: 'destructive', onPress: proceed },
      ])
    else proceed()
  }
  const save = async () => {
    if (
      !editing ||
      saving ||
      !connected ||
      readOnly ||
      file?.complete !== true ||
      file.truncated !== false ||
      file.encoding !== undefined ||
      file.startLine !== 1 ||
      file.size === undefined ||
      file.size > 1024 * 1024
    )
      return
    const key = fileKey
    setSaving(true)
    setSaveError('')
    try {
      const saved = await call(
        '/api/tasks/files/write',
        {
          id: task.id,
          checkoutId: checkoutId || undefined,
          path: editing.path,
          contents: editing.contents,
          expectedContents: editing.expected,
        },
        responses.projectFile,
      )
      if (mounted.current && currentKey.current === key) {
        setResult({
          key,
          file: {
            ...saved,
            size: new TextEncoder().encode(saved.contents).byteLength,
            complete: true,
            truncated: false,
            startLine: 1,
          },
        })
        onDraftChange(null)
      }
    } catch (error) {
      if (mounted.current && currentKey.current === key)
        setSaveError(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }
  const editLimit =
    file?.complete !== true ||
    file.truncated !== false ||
    file.encoding !== undefined ||
    file.startLine !== 1 ||
    file.size === undefined ||
    file.size > 1024 * 1024
  const visibleContents = file?.contents ?? ''
  const isNotebook = /\.ipynb$/i.test(selected)
  const [textPreview, setTextPreview] = useState<{ key: string; enabled: boolean }>()
  const formattedText = useMemo(() => {
    if (file?.complete !== true || editing || focusedLine) return undefined
    if (isNotebook) return notebookMarkdown(visibleContents)
    return /\.(?:md|markdown)$/i.test(selected) ? visibleContents : undefined
  }, [editing, file?.complete, focusedLine, isNotebook, selected, visibleContents])
  const formatted =
    formattedText !== undefined &&
    (textPreview?.key === tableKey ? textPreview.enabled : isNotebook)
  const refreshFiles = () =>
    discardThen(() => {
      setRevision((value) => value + 1)
    })
  const compactChip = (
    label: string,
    onPress: () => void,
    options?: { disabled?: boolean; icon?: IconName; active?: boolean },
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!options?.disabled }}
      disabled={options?.disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        minHeight: 34,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 9,
        borderWidth: hairline,
        borderColor: options?.active ? colors.accent : colors.border,
        backgroundColor: pressed || options?.active ? colors.selection : colors.surface,
        opacity: options?.disabled ? 0.4 : 1,
      })}
    >
      {options?.icon && <Icon name={options.icon} size={14} color={colors.accent} />}
      <Text style={{ fontSize: 13, fontWeight: '600', color: colors.accent }}>{label}</Text>
    </Pressable>
  )
  return (
    <View style={{ flex: 1 }}>
      {(!!links.length || !connected) && (
        <View style={{ paddingHorizontal: 12, paddingTop: 6, paddingBottom: 2, gap: 4 }}>
          {!!links.length && (
            <Choice
              compact
              hideLabel
              pill
              label={uiText('Project folder')}
              value={checkoutId}
              disabled={saving}
              items={[
                {
                  id: '',
                  name:
                    repositories?.find((repo) => repo.id === task.repositoryId)?.name ??
                    'Thread folder',
                },
                ...links.map((link) => ({
                  id: link.id,
                  name: `${repositories?.find((repo) => repo.id === link.repositoryId)?.name ?? link.repositoryId}${link.access === 'read-only' ? ' (read-only)' : ''}`,
                })),
              ]}
              onChange={(value) =>
                discardThen(() => {
                  setCheckoutId(value)
                  setFolder('')
                  setSelected('')
                  setFocusedLine(undefined)
                  setFullRead(false)
                })
              }
            />
          )}
          {!connected && (
            <Text style={[styles.muted, { fontSize: 12 }]}>
              <InterfaceText>{'Reconnect to browse and save files.'}</InterfaceText>
            </Text>
          )}
        </View>
      )}
      <View style={{ flex: 1, minHeight: 0, flexDirection: splitPreview ? 'row' : 'column' }}>
        <View
          style={
            !treeVisible
              ? { display: 'none' }
              : splitPreview
                ? { width: '35%', minHeight: 0, borderEndWidth: 1, borderColor: colors.border }
                : { flex: 1, minHeight: 0 }
          }
        >
          <ProjectFileBrowser
            key={JSON.stringify([task.id, checkoutId, folder])}
            taskId={task.id}
            checkoutId={checkoutId}
            revision={revision}
            rootFingerprint={owner}
            selected={selected}
            active={treeVisible}
            folder={folder}
            onRefresh={selected ? undefined : refreshFiles}
            refreshDisabled={!connected || saving}
            onPreviewFolder={(path) =>
              discardThen(() => {
                setFolder(path)
                setSelected('')
                setFocusedLine(undefined)
                setFullRead(false)
              })
            }
            onSelect={(path, line) => {
              if (path === selected && line === focusedLine) return
              discardThen(() => {
                setSelected(path)
                setFocusedLine(line)
                setFullRead(false)
              })
            }}
          />
        </View>
        {!!selected && (
          <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
            <View
              style={{
                paddingHorizontal: 12,
                paddingTop: 6,
                paddingBottom: 8,
                gap: 6,
                borderBottomWidth: hairline,
                borderBottomColor: colors.border,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    splitPreview ? uiText('Close file preview') : uiText('Browse files')
                  }
                  accessibilityState={{ disabled: saving }}
                  disabled={saving}
                  onPress={() => discardThen(() => setSelected(''))}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                    minHeight: 34,
                    paddingHorizontal: 9,
                    borderRadius: 9,
                    borderWidth: hairline,
                    borderColor: colors.border,
                    backgroundColor: pressed ? colors.selection : colors.surface,
                    opacity: saving ? 0.4 : 1,
                    flexShrink: 0,
                  })}
                >
                  <Icon name={splitPreview ? 'close' : 'back'} size={14} color={colors.accent} />
                  <Text style={{ fontSize: 13, fontWeight: '600', color: colors.accent }}>
                    {splitPreview ? uiText('Close') : uiText('Files')}
                  </Text>
                </Pressable>
                <Text
                  selectable
                  numberOfLines={1}
                  ellipsizeMode="middle"
                  style={{
                    flex: 1,
                    minWidth: 0,
                    color: colors.text,
                    fontSize: 13,
                    fontWeight: '600',
                  }}
                >
                  {selected}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={uiText('Refresh files')}
                  accessibilityState={{ disabled: !connected || saving }}
                  disabled={!connected || saving}
                  hitSlop={6}
                  onPress={refreshFiles}
                  style={({ pressed }) => ({
                    width: 34,
                    height: 34,
                    borderRadius: 9,
                    borderWidth: hairline,
                    borderColor: colors.border,
                    backgroundColor: pressed ? colors.selection : colors.surface,
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: !connected || saving ? 0.4 : 1,
                    flexShrink: 0,
                  })}
                >
                  <Icon name="refresh" size={15} color={colors.accent} />
                </Pressable>
              </View>
              <View
                style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}
              >
                {!!activeId &&
                  compactChip(
                    addedToDraft ? uiText('Added to draft') : uiText('Add to draft'),
                    () => {
                      void appendRuntimeDraft(activeId, task.id, `@${selected}`).then(() =>
                        setAddedToDraft(true),
                      )
                    },
                    { active: addedToDraft },
                  )}
                {!editing &&
                  !sheetPreview &&
                  !formatted &&
                  !document &&
                  file?.contents !== undefined &&
                  compactChip(
                    uiText('Edit file'),
                    () =>
                      onDraftChange({
                        path: selected,
                        checkoutId,
                        contents: file.contents ?? '',
                        expected: file.contents ?? '',
                      }),
                    { disabled: !connected || readOnly || editLimit },
                  )}
                {rtfFile &&
                  !editing &&
                  compactChip(
                    rtfPreview ? uiText('Show RTF source') : uiText('Show formatted preview'),
                    () => {
                      setRtfSourceKey(rtfPreview ? tableKey : '')
                      setFullRead(false)
                    },
                  )}
                {delimitedText &&
                  !editing &&
                  compactChip(sheetPreview ? uiText('Text view') : uiText('Table preview'), () =>
                    setTablePreviewKey(sheetPreview ? '' : tableKey),
                  )}
                {formattedText !== undefined &&
                  compactChip(
                    formatted ? uiText('Show source') : uiText('Show formatted preview'),
                    () => setTextPreview({ key: tableKey, enabled: !formatted }),
                  )}
              </View>
            </View>
            <ScrollView
              style={{ flex: 1, minWidth: 0 }}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={[styles.content, { paddingTop: 10, gap: 10 }]}
            >
              {!!file?.error && (
                <Text accessibilityRole="alert" style={styles.error}>
                  {file.error}
                </Text>
              )}
              {!!saveError && (
                <Text accessibilityRole="alert" style={styles.error}>
                  {saveError}
                </Text>
              )}
              {editing && <DraftStorageNotice persistence={draftPersistence} />}
              {!file && connected && !editing && !sheetPreview && (
                <Text style={styles.muted}>
                  <InterfaceText>{'Loading file…'}</InterfaceText>
                </Text>
              )}
              {editing ? (
                <>
                  <Field
                    label={uiText('File contents')}
                    value={editing.contents}
                    editable={!saving && !editLimit}
                    multiline
                    autoCorrect={false}
                    autoCapitalize="none"
                    style={{
                      minHeight: 300,
                      fontFamily: typography?.monospaceFontFamily,
                      textAlignVertical: 'top',
                    }}
                    onChangeText={(contents) => onDraftChange({ ...editing, contents })}
                  />
                  <View style={[styles.row, { gap: 8 }]}>
                    <Action
                      label={saving ? uiText('Saving…') : uiText('Save file')}
                      disabled={!connected || saving || readOnly || editLimit || !dirty}
                      onPress={() => void save()}
                    />
                    <Action
                      secondary
                      label={uiText('Cancel editing')}
                      disabled={saving}
                      onPress={() => discardThen(() => {})}
                    />
                  </View>
                  <Text style={styles.muted}>
                    <InterfaceText>
                      {
                        'Saves only if the file still matches the version you opened. Refresh to load changes from disk.'
                      }
                    </InterfaceText>
                  </Text>
                  {editLimit && (
                    <Text style={styles.muted}>
                      <InterfaceText>
                        {'A complete file read is required to continue editing.'}
                      </InterfaceText>
                    </Text>
                  )}
                </>
              ) : sheetPreview ? (
                <ProjectSpreadsheet
                  key={JSON.stringify([owner, selected])}
                  taskId={task.id}
                  checkoutId={checkoutId || undefined}
                  path={selected}
                  revision={revision}
                />
              ) : formatted ? (
                <Markdown text={formattedText ?? ''} taskId={task.id} />
              ) : document ? (
                <>
                  {document.length > 1 && (
                    <View style={[styles.row, { flexWrap: 'wrap', gap: 8 }]}>
                      <Action
                        secondary
                        disabled={visibleDocumentPage === 0}
                        label={uiText('Previous page')}
                        onPress={() => setDocumentPage(visibleDocumentPage - 1)}
                      />
                      <Text>
                        {visibleDocumentPage + 1} / {document.length}
                      </Text>
                      <Action
                        secondary
                        disabled={visibleDocumentPage + 1 === document.length}
                        label={uiText('Next page')}
                        onPress={() => setDocumentPage(visibleDocumentPage + 1)}
                      />
                    </View>
                  )}
                  <Text selectable>
                    {document[visibleDocumentPage]?.map((span, index) => (
                      <Text
                        key={index}
                        style={{
                          fontWeight: span.bold ? 'bold' : undefined,
                          fontStyle: span.italic ? 'italic' : undefined,
                          textDecorationLine: span.underline ? 'underline' : undefined,
                        }}
                      >
                        {span.text}
                      </Text>
                    ))}
                  </Text>
                </>
              ) : (
                <>
                  {file?.contents !== undefined && (
                    <>
                      {editLimit && (
                        <Text style={styles.muted}>
                          {file.size === undefined
                            ? uiText('Update the runtime for bounded, editable file previews.')
                            : uiText('Read-only preview · {value0} bytes total.', {
                                value0: file.size,
                              })}
                        </Text>
                      )}
                      {editLimit &&
                        !file.encoding &&
                        file.size !== undefined &&
                        file.size <= 1024 * 1024 && (
                          <Action
                            secondary
                            label={uiText('Load complete file to edit')}
                            onPress={() => setFullRead(true)}
                          />
                        )}
                      {pagingSupported && pages.hasPrevious && (
                        <Action
                          secondary
                          disabled={!connected}
                          label={uiText('Previous page')}
                          onPress={pages.previous}
                        />
                      )}
                      {pagingSupported && file.cursor && file.nextCursor && (
                        <Action
                          secondary
                          disabled={!connected}
                          label={uiText('Next page')}
                          onPress={() => pages.next(file.cursor!, file.nextCursor!)}
                        />
                      )}
                      {!pagingSupported && file.hasMore && !visibleContents.includes('\n') && (
                        <Text style={styles.muted}>
                          {uiText('Update the runtime to page through this file.')}
                        </Text>
                      )}
                      {(!pagingSupported || !file.cursor) &&
                        file.hasMore &&
                        visibleContents.includes('\n') && (
                          <Action
                            secondary
                            label={uiText('Next lines')}
                            onPress={() => {
                              setFocusedLine(
                                (file.startLine ?? 1) + (visibleContents.match(/\n/g)?.length ?? 0),
                              )
                              setFullRead(false)
                            }}
                          />
                        )}
                      {!!focusedLine && !cursor && (
                        <View
                          style={{ gap: 6 }}
                          accessibilityLabel={uiText('Selected line {value0}', {
                            value0: focusedLine,
                          })}
                        >
                          <Text style={styles.muted}>
                            <InterfaceText values={{ value0: focusedLine }}>
                              {'Search result · line {value0}'}
                            </InterfaceText>
                          </Text>
                          <CodeBlock
                            content={file.contents
                              .split('\n')
                              .slice(
                                Math.max(0, focusedLine - (file.startLine ?? 1) - 5),
                                focusedLine - (file.startLine ?? 1) + 6,
                              )
                              .map(
                                (line, index) =>
                                  `${Math.max(0, focusedLine - (file.startLine ?? 1) - 5) + index + (file.startLine ?? 1) === focusedLine ? '→' : ' '} ${Math.max(0, focusedLine - (file.startLine ?? 1) - 5) + index + (file.startLine ?? 1)}  ${line}`,
                              )
                              .join('\n')}
                            language={fileLanguage(selected)}
                          />
                        </View>
                      )}
                      <CodeBlock content={visibleContents} language={fileLanguage(selected)} />
                    </>
                  )}
                  {!!file?.image && (
                    <Image
                      accessibilityLabel={selected}
                      source={{ uri: file.image }}
                      resizeMode="contain"
                      style={{
                        width: '100%',
                        height: Math.max(180, Math.min(300, Math.round(windowHeight * 0.38))),
                      }}
                    />
                  )}
                  {!!file?.notice && <Text style={styles.muted}>{file.notice}</Text>}
                  {readOnly && (
                    <Text style={styles.muted}>
                      <InterfaceText>{'This folder is read-only.'}</InterfaceText>
                    </Text>
                  )}
                </>
              )}
            </ScrollView>
          </View>
        )}
      </View>
    </View>
  )
}
