import { Image, Pressable, View } from 'react-native'
import { useImperativeHandle, useRef, useState, type Ref } from 'react'
import {
  useCheckpointReview,
  type CheckpointReviewProps,
} from '@dovo/studio-core/checkpoint-review'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Sheet } from '../../ui/layout/sheet'
import type { HeaderAction } from '../../ui/layout/screen-header'
import { Field } from '../../ui/controls/field'
import { Action } from '../../ui/controls/action'
import { Choice } from '../../ui/controls/choice'
import { Text } from '../../ui/content/text'
import { ArtifactWebView } from '../../ui/content/artifact-web-view'
import { useDictation } from '../composer/use-dictation'

function VoiceFeedback({
  change,
  disabled,
}: {
  change: (note: string) => void
  disabled: boolean
}) {
  const voice = useDictation()
  const text = useInterfaceText()
  const listening = voice.isStarting || voice.isRecording || voice.isStopping
  if (!voice.available) return null
  return (
    <>
      <Action
        secondary
        label={listening ? text('Finish dictation') : text('Dictate feedback')}
        disabled={disabled || voice.isStarting || voice.isStopping}
        onPress={() => {
          if (listening) voice.stop()
          else void voice.start({ onResult: () => {}, onFinish: change })
        }}
      />
      <Text>
        {text('Dictate a note or say “Dovo brief me”, “Dovo preview” or “Dovo next checkpoint”.')}
      </Text>
      {voice.error && <Text accessibilityRole="alert">{voice.error}</Text>}
    </>
  )
}
export function CheckpointReview(props: CheckpointReviewProps & { ref?: Ref<HeaderAction> }) {
  const r = useCheckpointReview(props)
  const { title, setOpen } = r
  useImperativeHandle(
    props.ref,
    (): HeaderAction => ({
      label: title,
      icon: 'history',
      group: 'Navigate',
      overflow: true,
      onPress: () => setOpen(true),
    }),
    [title, setOpen],
  )
  const app = r.app
  const view = app?.view
  const appLayout = useRef({ width: 0, height: 0 })
  const [marking, setMarking] = useState(false)
  const viewport = useRef({ width: 0, height: 0 })
  function spoken(value: string) {
    const command = value
      .trim()
      .toLowerCase()
      .replace(/[.!?]$/, '')
    if (command === 'dovo brief me') r.showBriefing()
    else if (command === 'dovo next checkpoint' && r.options.length > 1)
      r.select((r.index + 1) % r.options.length)
    else if (command === 'dovo preview' && props.artifacts) {
      if (!r.preview) r.togglePreview()
    } else r.appendNote(value)
  }
  const text = useInterfaceText()
  function markPoint(width: number, height: number, x: number, y: number) {
    r.appendNote(
      text('Preview {width} × {height} · point ({x}, {y})', {
        width: Math.round(width),
        height: Math.round(height),
        x: Math.round(x),
        y: Math.round(y),
      }),
    )
    setMarking(false)
  }
  return (
    <>
      <Action compact variant="ghost" label={r.title} onPress={() => r.setOpen(true)} />
      {r.open && (
        <Sheet title={r.title} onClose={() => r.setOpen(false)}>
          <View style={{ gap: 12 }}>
            <Text>
              {text(
                'Compare saved files and prepare an independent draft. Drafting does not start an agent.',
              )}
            </Text>
            <Action secondary disabled={r.busy} onPress={r.showBriefing} label={r.briefLabel} />
            {!!r.brief && <Text>{r.brief}</Text>}
            {r.attention?.map((item) => (
              <Action
                secondary
                key={item.id}
                label={item.label}
                onPress={() => props.onSelect(item.id)}
              />
            ))}
            {r.options.length ? (
              <Choice
                label={r.title}
                items={r.options.map((name, i) => ({ name, id: String(i) }))}
                value={String(r.index)}
                onChange={(id) => r.select(Number(id))}
              />
            ) : (
              !r.busy && !r.error && <Text>{r.empty}</Text>
            )}
            {r.busy && <Text>{text('Loading…')}</Text>}
            {!!r.error && <Text accessibilityRole="alert">{r.error}</Text>}
            {r.report && (
              <>
                <Text selectable>{r.lines.join('\n')}</Text>
                {r.report.related.map((t) => (
                  <Action
                    secondary
                    key={t.taskId}
                    label={t.label}
                    onPress={() => props.onSelect(t.taskId)}
                  />
                ))}
                {r.targets.length > 0 && (
                  <>
                    <Text>{r.checkLabel}</Text>
                    {r.targets.map((target) => (
                      <Action
                        key={target.id}
                        secondary
                        disabled={r.busy}
                        onPress={target.run}
                        label={target.label}
                      />
                    ))}
                  </>
                )}
                {!!r.result && (
                  <>
                    <Text>{r.result}</Text>
                    <Action
                      compact
                      secondary
                      disabled={r.busy}
                      onPress={r.addResult}
                      label={r.addResultLabel}
                    />
                  </>
                )}
                {app && (
                  <>
                    <Text>{app.hint}</Text>
                    <Action
                      disabled={r.busy}
                      label={app.label}
                      onPress={() => {
                        setMarking(false)
                        app.start()
                      }}
                    />
                    {app.stop && (
                      <>
                        <Action
                          secondary
                          disabled={r.busy}
                          label={app.stopLabel}
                          onPress={app.stop}
                        />
                        <Text>{app.expires}</Text>
                      </>
                    )}
                    {view && (
                      <>
                        <Text>{view.title}</Text>
                        <Action
                          secondary
                          disabled={r.busy}
                          label={
                            marking ? text('Cancel marking') : text('Mark a point on the preview')
                          }
                          onPress={() => setMarking(!marking)}
                        />
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={marking ? text('Mark this point') : view.target}
                          disabled={r.busy}
                          style={{
                            width: '100%',
                            maxWidth: view.width,
                            alignSelf: 'center',
                            aspectRatio: view.width / view.height,
                          }}
                          onLayout={(event) => {
                            appLayout.current = event.nativeEvent.layout
                          }}
                          onPress={(event) => {
                            const { width, height } = appLayout.current
                            const { locationX, locationY } = event.nativeEvent
                            if (width <= 0 || height <= 0) return
                            const x = locationX / width
                            const y = locationY / height
                            if (marking)
                              markPoint(view.width, view.height, x * view.width, y * view.height)
                            else view.click(x, y)
                          }}
                        >
                          <Image
                            pointerEvents="none"
                            source={{ uri: view.uri }}
                            resizeMode="stretch"
                            style={{ width: '100%', height: '100%' }}
                          />
                        </Pressable>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                          {r.audit?.map((line) => (
                            <Text key={line}>{line}</Text>
                          ))}
                          {view.controls.map((control) => (
                            <Action
                              key={control.label}
                              compact
                              secondary
                              label={control.label}
                              disabled={r.busy}
                              onPress={control.run}
                            />
                          ))}
                        </View>
                        <Field
                          label={view.placeholder}
                          maxLength={500}
                          editable={!r.busy}
                          value={view.typing}
                          onChangeText={view.setTyping}
                        />
                        <Action
                          secondary
                          disabled={r.busy || !view.typing}
                          label={view.typeLabel}
                          onPress={view.type}
                        />
                      </>
                    )}
                  </>
                )}
                {props.artifacts && (
                  <Action
                    secondary
                    label={r.previewLabel}
                    disabled={r.busy}
                    onPress={() => {
                      setMarking(false)
                      r.togglePreview()
                    }}
                  />
                )}
                {r.preview && (
                  <>
                    <Action
                      secondary
                      disabled={r.busy}
                      label={marking ? text('Cancel marking') : text('Mark a point on the preview')}
                      onPress={() => setMarking(!marking)}
                    />
                    <View
                      style={{ height: 320 }}
                      onLayout={(event) => {
                        viewport.current = event.nativeEvent.layout
                      }}
                    >
                      <ArtifactWebView
                        content={r.preview.content}
                        onError={() => r.setError(text('Preview unavailable'))}
                      />
                      {marking && (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={text('Mark this point')}
                          style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 }}
                          onPress={(event) => {
                            const { locationX, locationY } = event.nativeEvent
                            const { width, height } = viewport.current
                            if (width > 0 && height > 0)
                              markPoint(width, height, locationX, locationY)
                          }}
                        />
                      )}
                    </View>
                  </>
                )}
                <Field
                  label={r.prompt}
                  multiline
                  maxLength={4000}
                  editable={!r.busy}
                  value={r.note}
                  onChangeText={r.setNote}
                />
                <VoiceFeedback key={r.index} change={spoken} disabled={r.busy} />
                {r.actions.map((a) => (
                  <Action
                    key={a.purpose}
                    secondary={a.purpose !== 'feedback'}
                    disabled={r.busy || a.disabled}
                    label={a.label}
                    onPress={() => r.draft(a.purpose)}
                  />
                ))}
                {r.report.memoryEnabled && (
                  <Action
                    secondary
                    label={r.memoryLabel}
                    disabled={r.busy || (!r.report.correction && !r.note.trim())}
                    onPress={r.memory}
                  />
                )}
                {r.team && (
                  <View style={{ gap: 6 }}>
                    <Text>{r.team.title}</Text>
                    {r.team.lines.map((line, i) => (
                      <Text key={i}>{line}</Text>
                    ))}
                    {r.team.actions.map((action) => (
                      <Action
                        key={action.label}
                        label={action.label}
                        compact
                        secondary
                        disabled={r.busy || r.team?.pending || action.disabled}
                        onPress={action.run}
                      />
                    ))}
                  </View>
                )}
              </>
            )}
          </View>
        </Sheet>
      )}
    </>
  )
}
