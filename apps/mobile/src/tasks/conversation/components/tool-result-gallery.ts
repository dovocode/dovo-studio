import type { ToolImageReference } from '@dovo/protocol'

export type ToolResultGalleryItem =
  | { kind: 'reference'; key: string; taskId: string; reference: ToolImageReference; label: string }
  | { kind: 'uri'; key: string; taskId: string; uri: string; label: string }

export function buildToolResultGalleryItems({
  taskId,
  title,
  references,
  images,
  formatLabel,
}: {
  taskId: string
  title: string
  references: readonly ToolImageReference[]
  images: readonly { uri: string }[]
  formatLabel: (title: string, oneBasedIndex: number) => string
}): ToolResultGalleryItem[] {
  if (references.length) {
    return references.map((reference, index) => ({
      kind: 'reference',
      key: `${reference.eventId}:${reference.index}`,
      taskId,
      reference,
      label: formatLabel(title, index + 1),
    }))
  }
  return images.map((image, index) => ({
    kind: 'uri',
    key: `uri:${index}:${image.uri.slice(0, 32)}`,
    taskId,
    uri: image.uri,
    label: formatLabel(title, index + 1),
  }))
}

/** Return the active index and its immediate left/right neighbors for on-demand preloading. */
export function galleryPreloadIndices(activeIndex: number, total: number): number[] {
  if (total <= 0) return []
  const clamped = Math.max(0, Math.min(total - 1, activeIndex))
  const indices: number[] = [clamped]
  if (clamped - 1 >= 0) indices.push(clamped - 1)
  if (clamped + 1 < total) indices.push(clamped + 1)
  return indices
}

export function clampGalleryIndex(index: number, total: number): number {
  if (total <= 0) return 0
  return Math.max(0, Math.min(total - 1, index))
}
