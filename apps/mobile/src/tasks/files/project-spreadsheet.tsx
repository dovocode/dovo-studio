import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { type FlatList as RNFlatList, TextInput, useWindowDimensions, View } from 'react-native'
import { spreadsheetPreviewSchema, type SpreadsheetPreview } from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { useSelectedRuntime } from '../../runtime/connection/selector'

function selectCallConnection(runtime: Runtime) {
  return { call: runtime.call, connection: runtime.connection }
}
import { useTheme } from '../../ui/theme'
import {
  AppFlatList as FlatList,
  AppScrollView as ScrollView,
  type AppScrollViewRef,
  useViewportScrollbars,
  ViewportScrollbarOverlay,
} from '../../ui/layout/scroll'
import { Sheet } from '../../ui/layout/sheet'
import { Choice } from '../../ui/controls/choice'
import { Action } from '../../ui/controls/action'
import { Text } from '../../ui/content/text'

const ROWS_PER_PAGE = 25
const HEADING_HEIGHT = 36

export function ProjectSpreadsheet({
  taskId,
  checkoutId,
  path,
  revision,
}: {
  taskId: string
  checkoutId?: string
  path: string
  revision: number
}) {
  const uiText = useInterfaceText()

  const { call, connection } = useSelectedRuntime(runtimeProvider, selectCallConnection)
  const { colors, styles } = useTheme()
  const { height: windowHeight } = useWindowDimensions()
  const tableMaxHeight = Math.max(260, Math.min(Math.round(windowHeight * 0.56), 640))
  const horizontalScrollRef = useRef<AppScrollViewRef>(null)
  const verticalScrollRef = useRef<RNFlatList<readonly string[]>>(null)
  const [sheet, setSheet] = useState('')
  const [retry, setRetry] = useState(0)
  const [page, setPage] = useState(0)
  const [column, setColumn] = useState(0)
  const [row, setRow] = useState(0)
  const [widths, setWidths] = useState<Record<number, number>>({})
  const [heights, setHeights] = useState<Record<number, number>>({})
  const [sizesOpen, setSizesOpen] = useState(false)
  const identity = JSON.stringify([
    connection?.address,
    connection?.token,
    taskId,
    checkoutId,
    path,
    sheet,
    revision,
    retry,
  ])
  const [result, setResult] = useState<{
    identity: string
    value?: SpreadsheetPreview
    error?: string
  }>()
  const current = result?.identity === identity ? result : undefined
  useEffect(() => {
    let active = true
    void call(
      '/api/tasks/files/spreadsheet',
      { id: taskId, checkoutId, path, sheet: sheet || undefined },
      spreadsheetPreviewSchema,
    ).then(
      (value) => {
        if (active) setResult({ identity, value })
      },
      (error: unknown) => {
        if (active)
          setResult({ identity, error: error instanceof Error ? error.message : String(error) })
      },
    )
    return () => {
      active = false
    }
  }, [call, identity, taskId, checkoutId, path, sheet])
  const preview = current?.value
  const visibleRows = useMemo(
    () => (preview ? preview.rows.slice(page * ROWS_PER_PAGE, (page + 1) * ROWS_PER_PAGE) : []),
    [preview, page],
  )
  const columnCount = useMemo(
    () => preview?.rows.reduce((max, cells) => Math.max(max, cells.length), 0) ?? 0,
    [preview],
  )
  const estimatedWidth = useMemo(() => {
    if (!columnCount) return undefined
    let total = 44
    for (let i = 0; i < columnCount; i++) total += widths[i] ?? 140
    return total
  }, [columnCount, widths])
  const rowHeight = (index: number) => heights[page * ROWS_PER_PAGE + index] ?? 40
  const rowLayout = useMemo(() => {
    const offsets: number[] = []
    let end = HEADING_HEIGHT
    for (let index = 0; index < visibleRows.length; index++) {
      offsets.push(end)
      end += heights[page * ROWS_PER_PAGE + index] ?? 40
    }
    return { offsets, height: visibleRows.length ? end : undefined }
  }, [visibleRows, heights, page])
  const scrollbars = useViewportScrollbars({
    contentWidth: estimatedWidth,
    contentHeight: rowLayout.height,
    resetKey: JSON.stringify([path, sheet, page, widths, heights]),
  })
  const handleScrollVertical = useCallback(
    (offset: number) => {
      scrollbars.syncScrollOffset('y', offset)
      verticalScrollRef.current?.scrollToOffset({ offset, animated: false })
    },
    [scrollbars.syncScrollOffset],
  )
  const handleScrollHorizontal = useCallback(
    (offset: number) => {
      scrollbars.syncScrollOffset('x', offset)
      horizontalScrollRef.current?.scrollTo({ x: offset, animated: false })
    },
    [scrollbars.syncScrollOffset],
  )
  const cellStyle = { borderWidth: 0.5, borderColor: colors.border, padding: 6 }
  const hasCustomSizes = Object.keys(widths).length > 0 || Object.keys(heights).length > 0
  return (
    <View
      accessibilityLabel={uiText('Spreadsheet preview')}
      style={{ flex: 1, minHeight: 280, gap: 8 }}
    >
      {!current && (
        <Text>
          <InterfaceText>{'Loading spreadsheet…'}</InterfaceText>
        </Text>
      )}
      {current?.error && (
        <>
          <Text accessibilityRole="alert" style={styles.error}>
            {current.error}
          </Text>
          <Action label={uiText('Retry')} onPress={() => setRetry((value) => value + 1)} />
        </>
      )}
      {preview && (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Choice
                compact
                hideLabel
                pill
                label={uiText('Worksheet')}
                value={preview.sheet}
                items={preview.sheets.map((name) => ({ id: name, name }))}
                onChange={(value) => {
                  setSheet(value)
                  setPage(0)
                  setColumn(0)
                  setRow(0)
                  setWidths({})
                  setHeights({})
                }}
              />
            </View>
            <Action
              compact
              secondary={!hasCustomSizes}
              label={uiText('Sizes')}
              onPress={() => setSizesOpen(true)}
            />
          </View>
          {sizesOpen && (
            <Sheet
              title={uiText('Column & row sizes')}
              size="half"
              onClose={() => setSizesOpen(false)}
            >
              <View style={{ padding: 16, gap: 12 }}>
                <Text style={styles.muted}>
                  <InterfaceText>{'Read-only spreadsheet'}</InterfaceText>
                </Text>
                <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
                  <View style={{ gap: 4 }}>
                    <Text>
                      <InterfaceText>{'Column'}</InterfaceText>
                    </Text>
                    <TextInput
                      accessibilityLabel={uiText('Column to resize')}
                      keyboardType="number-pad"
                      value={String(column + 1)}
                      onChangeText={(value) =>
                        setColumn(
                          Math.max(
                            0,
                            Math.min(
                              (preview.rows[0]?.length ?? 1) - 1,
                              Number(value.replace(/\D/g, '')) - 1 || 0,
                            ),
                          ),
                        )
                      }
                      style={[styles.input, { width: 80 }]}
                    />
                  </View>
                  <View style={{ gap: 4 }}>
                    <Text>
                      <InterfaceText>{'Width'}</InterfaceText>
                    </Text>
                    <TextInput
                      accessibilityLabel={uiText('Column width')}
                      keyboardType="number-pad"
                      value={String(widths[column] ?? 140)}
                      onChangeText={(value) =>
                        setWidths((current) => ({
                          ...current,
                          [column]: Math.max(
                            64,
                            Math.min(600, Number(value.replace(/\D/g, ''))) || 64,
                          ),
                        }))
                      }
                      style={[styles.input, { width: 80 }]}
                    />
                  </View>
                  <View style={{ gap: 4 }}>
                    <Text>
                      <InterfaceText>{'Row'}</InterfaceText>
                    </Text>
                    <TextInput
                      accessibilityLabel={uiText('Row to resize')}
                      keyboardType="number-pad"
                      value={String(row + 1)}
                      onChangeText={(value) =>
                        setRow(
                          Math.max(
                            0,
                            Math.min(
                              preview.rows.length - 1,
                              Number(value.replace(/\D/g, '')) - 1 || 0,
                            ),
                          ),
                        )
                      }
                      style={[styles.input, { width: 80 }]}
                    />
                  </View>
                  <View style={{ gap: 4 }}>
                    <Text>
                      <InterfaceText>{'Height'}</InterfaceText>
                    </Text>
                    <TextInput
                      accessibilityLabel={uiText('Row height')}
                      keyboardType="number-pad"
                      value={String(heights[row] ?? 40)}
                      onChangeText={(value) =>
                        setHeights((current) => ({
                          ...current,
                          [row]: Math.max(
                            28,
                            Math.min(600, Number(value.replace(/\D/g, ''))) || 28,
                          ),
                        }))
                      }
                      style={[styles.input, { width: 80 }]}
                    />
                  </View>
                </View>
                <Action
                  secondary
                  label={uiText('Reset sizes')}
                  onPress={() => {
                    setWidths({})
                    setHeights({})
                  }}
                />
              </View>
            </Sheet>
          )}
          {preview.truncated && (
            <Text style={styles.muted}>
              <InterfaceText>
                {'Preview limited to 200 rows, 50 columns, and bounded cell text.'}
              </InterfaceText>
            </Text>
          )}
          <View
            onLayout={scrollbars.onViewportLayout}
            style={{
              width: '100%',
              maxHeight: tableMaxHeight,
              position: 'relative',
              overflow: 'hidden',
            }}
          >
            <ScrollView
              ref={horizontalScrollRef}
              horizontal
              keyboardShouldPersistTaps="handled"
              showsHorizontalScrollIndicator={false}
              onLayout={scrollbars.onHorizontalLayout}
              onScroll={scrollbars.onHorizontalScroll}
              onContentSizeChange={scrollbars.onHorizontalContentSizeChange}
              scrollEventThrottle={32}
              style={{ width: '100%', maxWidth: '100%', maxHeight: tableMaxHeight, flexGrow: 0 }}
              contentContainerStyle={estimatedWidth ? { width: estimatedWidth } : undefined}
            >
              <FlatList
                ref={verticalScrollRef}
                data={visibleRows}
                keyExtractor={(_, index) => String(page * ROWS_PER_PAGE + index)}
                extraData={rowLayout}
                getItemLayout={(_, index) => ({
                  index,
                  length: rowHeight(index),
                  offset: rowLayout.offsets[index] ?? 0,
                })}
                initialNumToRender={12}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
                onLayout={scrollbars.onVerticalLayout}
                onScroll={scrollbars.onVerticalScroll}
                onContentSizeChange={scrollbars.onVerticalContentSizeChange}
                scrollEventThrottle={32}
                style={{ width: estimatedWidth ?? '100%', maxHeight: tableMaxHeight, flexGrow: 0 }}
                ListHeaderComponent={
                  <View
                    accessibilityLabel={uiText('Spreadsheet column headings')}
                    style={{ flexDirection: 'row', height: HEADING_HEIGHT }}
                  >
                    <Text style={[cellStyle, { width: 44, backgroundColor: colors.surface }]}>
                      #
                    </Text>
                    {Array.from({ length: columnCount }, (_, index) => (
                      <Text
                        key={index}
                        style={[
                          cellStyle,
                          { width: widths[index] ?? 140, backgroundColor: colors.surface },
                        ]}
                      >
                        {index + 1}
                      </Text>
                    ))}
                  </View>
                }
                renderItem={({ item: cells, index }) => {
                  const height = rowHeight(index)
                  return (
                    <View style={{ flexDirection: 'row', height }}>
                      <Text style={[cellStyle, { width: 44, backgroundColor: colors.surface }]}>
                        {page * ROWS_PER_PAGE + index + 1}
                      </Text>
                      {Array.from({ length: columnCount }, (_, i) => (
                        <Text
                          key={i}
                          selectable
                          style={[
                            cellStyle,
                            { width: widths[i] ?? 140, height, overflow: 'hidden' },
                          ]}
                        >
                          {cells[i] ?? ''}
                        </Text>
                      ))}
                    </View>
                  )
                }}
              />
            </ScrollView>
            <ViewportScrollbarOverlay
              metrics={scrollbars.metrics}
              active={scrollbars.active}
              showVertical
              showHorizontal
              onScrollVertical={handleScrollVertical}
              onScrollHorizontal={handleScrollHorizontal}
            />
          </View>
          <Text style={styles.muted}>
            <InterfaceText
              values={{
                value0: Math.min(page * ROWS_PER_PAGE + 1, preview.rows.length),
                value1: Math.min((page + 1) * ROWS_PER_PAGE, preview.rows.length),
                value2: preview.rows.length,
              }}
            >
              {'Rows {value0}–{value1} of {value2}'}
            </InterfaceText>
          </Text>
          <View style={styles.row}>
            <Action
              secondary
              label={uiText('Previous rows')}
              disabled={!page}
              onPress={() => setPage((value) => value - 1)}
            />
            <Action
              secondary
              label={uiText('Next rows')}
              disabled={(page + 1) * ROWS_PER_PAGE >= preview.rows.length}
              onPress={() => setPage((value) => value + 1)}
            />
          </View>
        </>
      )}
    </View>
  )
}
