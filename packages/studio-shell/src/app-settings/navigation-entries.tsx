import { updateAppPreferences, useAppPreferences } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { Fragment, useContext } from 'react'
import { railGroups, railSectionHideable, RailViewsContext, swapRailSections } from '../rail'
import { SettingRow, SettingsGroup, Toggle } from './layout'

/** Edits the sections the rail draws, in the order it draws them. */
export function NavigationEntries() {
  const uiText = useInterfaceText()
  const views = useContext(RailViewsContext)
  const { hiddenNavSections, navSectionOrder, navigationLabels } = useAppPreferences()
  const swap = (first: string, second: string) =>
    updateAppPreferences({
      navSectionOrder: swapRailSections(views, navSectionOrder, first, second),
    })
  return (
    <SettingsGroup
      advanced
      title={uiText('Navigation entries')}
      description={uiText(
        'Hide or reorder navigation entries on this device and restore defaults anytime.',
      )}
    >
      <SettingRow
        label={uiText('Navigation labels')}
        description={uiText('Show the name beside each navigation icon.')}
      >
        <Toggle
          label={uiText('Navigation labels')}
          checked={navigationLabels}
          onChange={(navigationLabels) => updateAppPreferences({ navigationLabels })}
        />
      </SettingRow>
      {railGroups(views, navSectionOrder).map((group) => (
        <Fragment key={group[0].id}>
          {group.map((view, index) => {
            const label = uiText(view.title)
            const previous = group[index - 1]
            const next = group[index + 1]
            return (
              <SettingRow key={view.id} label={label}>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7"
                    aria-label={uiText('Move {value0} up', { value0: label })}
                    disabled={!previous}
                    onClick={() => previous && swap(view.id, previous.id)}
                  >
                    <ArrowUp className="size-3.5" aria-hidden="true" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7"
                    aria-label={uiText('Move {value0} down', { value0: label })}
                    disabled={!next}
                    onClick={() => next && swap(view.id, next.id)}
                  >
                    <ArrowDown className="size-3.5" aria-hidden="true" />
                  </Button>
                  {railSectionHideable(view.id) && (
                    <Toggle
                      label={uiText('Show {value0}', { value0: label })}
                      checked={!hiddenNavSections.includes(view.id)}
                      onChange={(checked) =>
                        updateAppPreferences({
                          hiddenNavSections: checked
                            ? hiddenNavSections.filter((id) => id !== view.id)
                            : [...new Set([...hiddenNavSections, view.id])],
                        })
                      }
                    />
                  )}
                </div>
              </SettingRow>
            )
          })}
        </Fragment>
      ))}
      {(navSectionOrder.length > 0 || hiddenNavSections.length > 0) && (
        <SettingRow label={uiText('Reset navigation')}>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => updateAppPreferences({ navSectionOrder: [], hiddenNavSections: [] })}
          >
            {uiText('Reset defaults')}
          </Button>
        </SettingRow>
      )}
    </SettingsGroup>
  )
}
