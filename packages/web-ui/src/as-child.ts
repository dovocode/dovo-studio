import { Children, type ReactElement, type ReactNode } from 'react'

export type AsChildProps = { asChild?: boolean; children?: ReactNode }

/** Turns `asChild` into the SDK's `render`: the only child becomes the element of the part. */
export function renderAsChild<Props extends AsChildProps>({
  asChild,
  children,
  ...props
}: Props): Omit<Props, 'asChild' | 'children'> & {
  children?: ReactNode
  render?: ReactElement
} {
  return asChild
    ? { ...props, render: Children.only(children) as ReactElement }
    : { ...props, children }
}

/** Popups render at the end of the page, so the styles of their surroundings do not reach them. */
export const popupContainer = () => (typeof document === 'undefined' ? undefined : document.body)
