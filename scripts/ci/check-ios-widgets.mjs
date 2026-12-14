import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createContext, runInContext } from 'node:vm'
import config from '../../apps/mobile/app.json' with { type: 'json' }

// Use the same serialized layouts and renderer that the WidgetKit extension ships.
const bundle = join(process.argv[2], 'PlugIns/ExpoWidgetsTarget.appex/ExpoWidgets.bundle')
const { widgets } = JSON.parse(readFileSync(join(bundle, 'ExpoWidgetsLayoutRegistry.json'), 'utf8'))
const context = createContext({})
runInContext(readFileSync(join(bundle, 'ExpoWidgets.bundle'), 'utf8'), context)
const [, options] = config.expo.plugins.find(([name]) => name === 'expo-widgets')
const thread = 'dovo://thread/computer/123'
const examples = {
  DovoTasks: {
    running: 1,
    waiting: 0,
    items: [{ url: thread, title: 'Build', status: 'Working' }],
  },
  DovoLauncher: { online: 1, total: 2 },
}
for (const { name, ios } of options.widgets) {
  const widget = widgets[name]
  assert.ok(widget?.layout, `Missing embedded layout for ${name}`)
  context.__expoWidgetLayout = runInContext(`(${widget.layout})`, context)
  for (const widgetFamily of ios.supportedFamilies) {
    for (const props of [examples[name], widget.initialProps]) {
      const { modifiers } = context.__expoWidgetRender(props, { widgetFamily }).props
      const background = modifiers.find((m) => m.$type === 'containerBackground')
      assert.equal(
        background?.container,
        'widget',
        `${name} ${widgetFamily} needs a WidgetKit background`,
      )
      const url = modifiers.find((m) => m.$type === 'widgetURL')?.url
      assert.equal(
        url,
        name === 'DovoLauncher' ? 'dovo://quick-ai' : (props.items[0]?.url ?? 'dovo://launch'),
      )
    }
    console.log(
      `${name} ${widgetFamily} rendered initial and updated content with widget backgrounds.`,
    )
  }
}
