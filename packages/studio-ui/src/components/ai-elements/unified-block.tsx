import type { ReactNode } from 'react'
import type { UnifiedMdxBlockSpec } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { MdxUiBlockView } from './mdx-ui-blocks'
import { cn } from '../../lib/utils'
import { compileUnifiedBlock, unifiedBlockRole } from './unified-block-model'

export { unifiedBlock, type UnifiedBlockItem, type UnifiedBlockKind } from './unified-block-model'

/** Web adapter for the canonical block spec. It reuses the chat block renderer and its styles. */
export function UnifiedBlockView({
  spec,
  empty,
  onOpenFile,
  className,
}: {
  spec: UnifiedMdxBlockSpec
  /** Shown when the block has no items. */
  empty?: ReactNode
  onOpenFile?: (path: string) => void
  className?: string
}) {
  const uiText = useInterfaceText()
  const { nodes, heading, skipped } = compileUnifiedBlock(spec)
  return (
    <div
      role={unifiedBlockRole(spec.ariaRole)}
      aria-label={spec.title}
      data-unified-block={spec.kind}
      className={cn('grid min-w-0 gap-2', className)}
    >
      {heading && <h4 className="m-0 text-xs font-semibold text-foreground">{heading}</h4>}
      {nodes.length > 0 ? (
        <MdxUiBlockView block={{ nodes }} source="" onOpenFile={onOpenFile} className="my-0" />
      ) : (
        !skipped &&
        (empty ?? <p className="text-xs text-muted-foreground">{uiText('Nothing to show yet.')}</p>)
      )}
      {skipped > 0 && (
        <p role="note" className="text-micro text-muted-foreground">
          {uiText('{value0} items have a format this version cannot show.', { value0: skipped })}
        </p>
      )}
    </div>
  )
}
