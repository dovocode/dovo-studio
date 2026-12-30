import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useMemo, useState } from 'react'
import { Pressable, View } from 'react-native'
import { AppSectionList as SectionList } from '../layout/scroll'
import {
  buildFileTree,
  fileIconKind,
  type FileTreeEntry,
  type FileTreeNode,
  type ReviewGroup,
} from '@dovo/protocol'
import { Icon, type IconName } from '../controls/icon'
import { Text } from './text'
import { ChangeTypeIndicator } from './change-types'
import { useTheme } from '../theme'

const fileIcons: Record<ReturnType<typeof fileIconKind>, IconName> = {
  code: 'code',
  image: 'fileImage',
  audio: 'waveform',
  data: 'fileJson',
  config: 'settings',
  terminal: 'terminal',
  text: 'fileText',
  file: 'file',
}
export function MobileFileTypeIcon({ path }: { path: string }) {
  const { colors } = useTheme()
  const kind = fileIconKind(path)
  const color =
    kind === 'code'
      ? colors.syntaxKeyword
      : kind === 'image' || kind === 'audio'
        ? colors.accent
        : kind === 'data'
          ? colors.warning
          : kind === 'terminal'
            ? colors.success
            : colors.muted
  return <Icon name={fileIcons[kind]} size={16} color={color} />
}
type Row = { node: FileTreeNode; depth: number; open: boolean; flat?: boolean }
function hasLineStat(node: FileTreeNode, field: 'additions' | 'deletions'): boolean {
  return node.kind === 'directory'
    ? node.children.some((child) => hasLineStat(child, field))
    : node[field] !== undefined
}
export function MobileFileTree({
  files,
  selected = '',
  onSelect,
  groups = [],
  related = false,
  search = '',
  disabled = false,
  scrollable = true,
  defaultExpandedDepth = 1,
  showChangeBars = false,
}: {
  files: readonly FileTreeEntry[]
  selected?: string
  onSelect: (path: string) => void
  groups?: ReviewGroup[]
  related?: boolean
  search?: string
  disabled?: boolean
  scrollable?: boolean
  defaultExpandedDepth?: number
  showChangeBars?: boolean
}) {
  const uiText = useInterfaceText()

  const { colors, styles, highContrast } = useTheme()
  const [expanded, setExpanded] = useState(new Map<string, boolean>())
  const [searchClosed, setSearchClosed] = useState({ query: '', paths: new Set<string>() })
  useEffect(() => {
    const parts = selected.split('/')
    setExpanded((previous) => {
      const next = new Map(previous)
      for (let index = 1; index < parts.length; index++)
        next.set(parts.slice(0, index).join('/'), true)
      return next
    })
  }, [selected])
  const sections = useMemo(() => {
    const remaining = new Map(files.map((file) => [file.path, file]))
    const sections: { title: string; summary?: string; impact?: string; data: Row[] }[] = []
    if (related)
      for (const group of groups) {
        if (group.basis !== 'feature') continue
        const members = group.paths.flatMap((path) => {
          const file = remaining.get(path)
          if (!file) return []
          remaining.delete(path)
          return [
            {
              node: { ...file, kind: 'file' as const, name: path.split('/').at(-1) ?? path },
              depth: 0,
              open: false,
              flat: true,
            },
          ]
        })
        if (members.length)
          sections.push({
            title: uiText('Feature · {value0}', { value0: group.label }),
            summary: group.summary,
            impact: group.impact,
            data: members,
          })
      }
    const rows: Row[] = []
    const flatten = (nodes: FileTreeNode[], depth = 0) => {
      for (const node of nodes) {
        const open =
          node.kind === 'directory' &&
          (search
            ? searchClosed.query !== search || !searchClosed.paths.has(node.path)
            : (expanded.get(node.path) ??
              (depth < defaultExpandedDepth || selected.startsWith(`${node.path}/`))))
        rows.push({ node, depth, open })
        if (node.kind === 'directory' && open) flatten(node.children, depth + 1)
      }
    }
    flatten(buildFileTree([...remaining.values()]))
    if (rows.length)
      sections.push({ title: sections.length ? uiText('Other files') : '', data: rows })
    return sections
  }, [
    files,
    groups,
    related,
    search,
    expanded,
    searchClosed,
    selected,
    defaultExpandedDepth,
    uiText,
  ])
  const row = ({ node, depth, open, flat }: Row) => {
    const folder = node.kind === 'directory'
    const active = !folder && node.path === selected
    return (
      <Pressable
        key={node.path}
        accessibilityRole="button"
        accessibilityLabel={`${node.path}${folder ? '' : node.changedSinceViewed ? uiText(', changed since viewed') : node.viewed !== undefined ? (node.viewed ? uiText(', viewed') : uiText(', unviewed')) : ''}`}
        accessibilityState={folder ? { expanded: open } : { selected: active, disabled }}
        disabled={!folder && disabled}
        onPress={() => {
          if (!folder) onSelect(node.path)
          else if (search)
            setSearchClosed((previous) => {
              const paths = new Set(previous.query === search ? previous.paths : [])
              if (open) paths.add(node.path)
              else paths.delete(node.path)
              return { query: search, paths }
            })
          else setExpanded((previous) => new Map(previous).set(node.path, !open))
        }}
        style={({ pressed }) => ({
          minHeight: 44,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingVertical: 7,
          paddingRight: 10,
          paddingLeft: 8 + Math.min(depth, 4) * 12,
          borderRadius: 8,
          backgroundColor: active || pressed ? colors.selection : 'transparent',
          opacity: !folder && disabled ? 0.5 : 1,
          borderWidth: highContrast ? 1 : 0,
          borderColor: active ? colors.accent : 'transparent',
        })}
      >
        {folder ? (
          <Icon name={open ? 'down' : 'next'} size={12} color={colors.muted} />
        ) : (
          <View style={{ width: 12 }} />
        )}
        {folder ? (
          <Icon name="folder" size={16} color={colors.muted} />
        ) : (
          <MobileFileTypeIcon path={node.path} />
        )}
        {!folder && node.changeKind && <ChangeTypeIndicator kind={node.changeKind} />}
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text
            numberOfLines={1}
            style={{
              color: colors.text,
              fontSize: 13,
              fontWeight: active ? '600' : folder ? '500' : '400',
            }}
          >
            {node.name}
          </Text>
          {!folder && node.changedSinceViewed && (
            <Text style={{ color: colors.warning, fontSize: 12 }}>
              <InterfaceText>{'Changed since viewed'}</InterfaceText>
            </Text>
          )}
          {flat && node.path.includes('/') && (
            <Text numberOfLines={1} style={[styles.muted, { fontSize: 12 }]}>
              {node.path.slice(0, node.path.lastIndexOf('/'))}
            </Text>
          )}
        </View>
        {folder && showChangeBars ? (
          <View style={{ flexDirection: 'row', gap: 5, alignItems: 'center' }}>
            <Text style={[styles.muted, { fontSize: 12 }]}>
              {node.count} {node.count === 1 ? uiText('file') : uiText('files')}
            </Text>
            {hasLineStat(node, 'additions') && (
              <Text style={{ color: colors.success, fontSize: 12, fontVariant: ['tabular-nums'] }}>
                +{node.additions}
              </Text>
            )}
            {hasLineStat(node, 'deletions') && (
              <Text style={{ color: colors.error, fontSize: 12, fontVariant: ['tabular-nums'] }}>
                −{node.deletions}
              </Text>
            )}
          </View>
        ) : !folder ? (
          <View style={{ flexDirection: 'row', gap: 5, alignItems: 'center' }}>
            {(showChangeBars ? node.additions !== undefined : !!node.additions) && (
              <Text style={{ color: colors.success, fontSize: 12, fontVariant: ['tabular-nums'] }}>
                +{node.additions?.toLocaleString()}
              </Text>
            )}
            {(showChangeBars ? node.deletions !== undefined : !!node.deletions) && (
              <Text style={{ color: colors.error, fontSize: 12, fontVariant: ['tabular-nums'] }}>
                −{node.deletions?.toLocaleString()}
              </Text>
            )}
            {showChangeBars && !!((node.additions ?? 0) + (node.deletions ?? 0)) && (
              <View
                style={{
                  width: 24,
                  height: 4,
                  flexDirection: 'row',
                  overflow: 'hidden',
                  borderRadius: 2,
                }}
              >
                {!!node.additions && (
                  <View style={{ flex: node.additions, backgroundColor: colors.success }} />
                )}
                {!!node.deletions && (
                  <View style={{ flex: node.deletions, backgroundColor: colors.error }} />
                )}
              </View>
            )}
            {!!node.label && (
              <Text numberOfLines={1} style={[styles.muted, { fontSize: 12, maxWidth: 80 }]}>
                {node.label}
              </Text>
            )}
            {!!node.viewed && <Icon name="check" size={13} color={colors.success} />}
          </View>
        ) : null}
      </Pressable>
    )
  }
  const header = (section: (typeof sections)[number]) =>
    section.title ? (
      <View style={{ paddingHorizontal: 10, paddingTop: 14, paddingBottom: 6, gap: 5 }}>
        <Text
          accessibilityRole="header"
          style={[styles.muted, { fontWeight: '600', fontSize: 12 }]}
        >
          {section.title}
        </Text>
        {!!section.summary && (
          <Text style={{ color: colors.text, fontSize: 13 }}>{section.summary}</Text>
        )}
        {!!section.impact && (
          <Text style={styles.muted}>
            <InterfaceText values={{ value0: section.impact }}>
              {'Linked impact: {value0}'}
            </InterfaceText>
          </Text>
        )}
      </View>
    ) : null
  if (!scrollable)
    return (
      <View>
        {sections.map((section, index) => (
          <View key={section.title || index}>
            {header(section)}
            {section.data.map(row)}
          </View>
        ))}
      </View>
    )
  return (
    <SectionList
      sections={sections}
      keyExtractor={(item) => item.node.path}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      stickySectionHeadersEnabled={false}
      renderSectionHeader={({ section }) => header(section)}
      renderItem={({ item }) => row(item)}
      ListEmptyComponent={
        <Text style={styles.muted}>
          <InterfaceText>{'No matching files.'}</InterfaceText>
        </Text>
      }
    />
  )
}
