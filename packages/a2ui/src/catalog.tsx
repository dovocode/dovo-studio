import { useContext, useId } from 'react'
import { createComponentImplementation } from './component-impl'
import { Catalog, type ComponentApi, type ResolvedChildRef } from '@a2ui/web_core'
import { A2UI_CATALOG_ID, a2uiApis } from '@dovo/protocol/a2ui'
import { basicComponents, modalTriggerContext } from './basic-components'
import { actionErrorContext, disabledContext } from './surface-context'
import { workbenchComponents } from './workbench'

const implementations = [
  ...basicComponents,
  ...workbenchComponents,
  createComponentImplementation(a2uiApis.Text, ({ props }) =>
    props.variant === 'heading' ? (
      <h2>{props.text}</h2>
    ) : (
      <p className={props.variant === 'caption' ? 'caption' : undefined}>{props.text}</p>
    ),
  ),
  ...(['Column', 'Row', 'List'] as const).map((name) =>
    createComponentImplementation(a2uiApis[name], ({ props, buildChild }) => (
      <div className={name.toLowerCase()} role={name === 'List' ? 'list' : undefined}>
        {props.children.map((child: string | ResolvedChildRef) => (
          <div
            key={typeof child === 'string' ? child : `${child.id}:${child.basePath}`}
            role={name === 'List' ? 'listitem' : undefined}
          >
            {typeof child === 'string' ? buildChild(child) : buildChild(child.id, child.basePath)}
          </div>
        ))}
      </div>
    )),
  ),
  createComponentImplementation(a2uiApis.Card, ({ props, buildChild }) => (
    <section className="card">{buildChild(props.child)}</section>
  )),
  createComponentImplementation(a2uiApis.Divider, () => <hr />),
  createComponentImplementation(a2uiApis.TextField, ({ props }) => {
    const disabled = useContext(disabledContext)
    return (
      <label className="field">
        <span>
          {props.label}
          {props.required ? ' *' : ''}
        </span>
        {props.multiline ? (
          <textarea
            value={props.value ?? ''}
            required={props.required}
            disabled={disabled}
            maxLength={4000}
            onChange={(event) => props.setValue(event.target.value)}
          />
        ) : (
          <input
            value={props.value ?? ''}
            required={props.required}
            disabled={disabled}
            maxLength={4000}
            onChange={(event) => props.setValue(event.target.value)}
          />
        )}
      </label>
    )
  }),
  createComponentImplementation(a2uiApis.CheckBox, ({ props }) => {
    const disabled = useContext(disabledContext)
    return (
      <label className="check">
        <input
          type="checkbox"
          checked={props.value ?? false}
          disabled={disabled}
          onChange={(event) => props.setValue(event.target.checked)}
        />
        <span>{props.label}</span>
      </label>
    )
  }),
  createComponentImplementation(a2uiApis.ChoicePicker, ({ props }) => {
    const name = useId()
    const disabled = useContext(disabledContext)
    return (
      <fieldset className="choices" disabled={disabled}>
        <legend>
          {props.label}
          {props.required ? ' *' : ''}
        </legend>
        {props.options.map((option) => (
          <label className="check" key={option.value}>
            <input
              type={props.multiple ? 'checkbox' : 'radio'}
              name={name}
              value={option.value}
              checked={props.value?.includes(option.value) ?? false}
              onChange={(event) =>
                props.setValue(
                  props.multiple
                    ? event.target.checked
                      ? [...(props.value ?? []), option.value]
                      : (props.value ?? []).filter((item) => item !== option.value)
                    : [option.value],
                )
              }
            />
            {option.label}
          </label>
        ))}
      </fieldset>
    )
  }),
  createComponentImplementation(a2uiApis.Button, ({ props }) => {
    const disabled = useContext(disabledContext)
    const openModal = useContext(modalTriggerContext)
    const fail = useContext(actionErrorContext)
    return (
      <button
        type="button"
        aria-haspopup={openModal ? 'dialog' : undefined}
        disabled={disabled && !openModal}
        onClick={() => {
          if (openModal) openModal()
          else void props.action?.().catch(fail)
        }}
      >
        {props.label}
      </button>
    )
  }),
]
/** The Dovo components, shared by the thread card and by pinned tools. */
export const surfaceCatalog = new Catalog(
  A2UI_CATALOG_ID,
  '1.0',
  implementations as unknown as ComponentApi[],
)
