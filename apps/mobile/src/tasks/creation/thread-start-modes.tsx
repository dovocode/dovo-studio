import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { designTokens } from '@dovo/design'
import { Icon } from '../../ui/controls/icon'
import type { ReactNode } from 'react'
import { Pressable, View } from 'react-native'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'

export function ThreadStartModes({
  selected,
  disabled,
  onGeneral,
  project,
  server,
  projectList,
  home = false,
}: {
  selected: boolean
  disabled: boolean
  onGeneral: () => void
  project: ReactNode
  server: ReactNode
  projectList?: ReactNode
  home?: boolean
}) {
  const uiText = useInterfaceText()

  const { colors, highContrast } = useTheme()
  if (projectList)
    return (
      <View
        accessibilityLabel={home ? uiText('Start a terminal') : uiText('Start a thread')}
        style={{
          width: '100%',
          maxWidth: 480,
          alignSelf: 'center',
          alignItems: 'stretch',
          gap: 14,
          marginTop: 4,
          marginBottom: 4,
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            width: '100%',
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              home ? uiText('Start in home folder') : uiText('Start without a project')
            }
            accessibilityHint={
              home ? uiText('Open a shell in your home folder') : uiText('Start without a project')
            }
            accessibilityState={{ selected, disabled }}
            disabled={disabled}
            onPress={onGeneral}
            style={{
              flex: 1,
              flexDirection: 'row',
              gap: 6,
              alignItems: 'center',
              justifyContent: 'center',
              minHeight: 44,
              paddingHorizontal: 14,
              paddingVertical: 8,
              borderRadius: designTokens.radius.control,
              borderWidth: selected ? 1 : highContrast ? 1 : 0.5,
              borderColor: selected ? colors.accent : colors.border,
              backgroundColor: selected ? colors.selection : colors.surface,
              opacity: disabled ? 0.45 : 1,
            }}
          >
            <Icon
              name={home ? 'home' : 'noProject'}
              size={15}
              color={selected ? colors.accent : colors.muted}
            />
            <Text
              numberOfLines={1}
              style={{
                color: selected ? colors.accent : colors.text,
                fontSize: 13,
                lineHeight: 18,
                fontWeight: selected ? '600' : '500',
              }}
            >
              {home ? uiText('Home folder') : uiText('No Project')}
            </Text>
          </Pressable>
          {project}
        </View>
        {projectList}
      </View>
    )
  return (
    <View
      accessibilityLabel={home ? uiText('Start a terminal') : uiText('Start a thread')}
      style={{
        width: '100%',
        maxWidth: 520,
        alignSelf: 'center',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        marginTop: 4,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          width: '100%',
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            home ? uiText('Start in home folder') : uiText('Start without a project')
          }
          accessibilityHint={
            home ? uiText('Open a shell in your home folder') : uiText('Start without a project')
          }
          accessibilityState={{ selected, disabled }}
          disabled={disabled}
          onPress={onGeneral}
          style={{
            flexDirection: 'row',
            gap: 6,
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: 44,
            minWidth: 80,
            paddingHorizontal: 10,
            paddingVertical: 8,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: selected ? colors.accent : colors.border,
            backgroundColor: selected ? colors.selection : 'transparent',
            opacity: disabled ? 0.4 : 1,
          }}
        >
          <Icon
            name={home ? 'home' : 'noProject'}
            size={16}
            color={selected ? colors.accent : colors.muted}
          />
          <Text
            style={{
              color: selected ? colors.accent : colors.muted,
              fontSize: 13,
              fontWeight: selected ? '600' : '500',
            }}
          >
            {home ? uiText('Home folder') : uiText('No Project')}
          </Text>
          {selected && <Icon name="check" size={14} color={colors.accent} />}
        </Pressable>
        {project}
      </View>
      {server}
    </View>
  )
}
