import type React from 'react'
import type { z } from 'zod/v3'
import {
  createComponentImplementation as rawCreateComponentImplementation,
  type ReactA2uiComponentProps,
  type ReactComponentImplementation,
} from '@a2ui/react'
import type { ResolveA2uiProps } from '@a2ui/web_core'

export function createComponentImplementation<S extends z.ZodTypeAny>(
  api: { name: string; schema: S },
  RenderComponent: React.FC<ReactA2uiComponentProps<ResolveA2uiProps<z.infer<S>>>>,
): ReactComponentImplementation {
  return rawCreateComponentImplementation(api as never, RenderComponent as never)
}
