export function orderNavItems<T extends { id: string }>(
  items: readonly T[],
  order: readonly string[] = [],
): T[] {
  if (!order?.length) return [...items]
  const rank = new Map(order.map((id, index) => [id, index]))
  return items
    .map((item, index) => ({ item, index, pos: rank.get(item.id) }))
    .sort((a, b) => {
      if (a.pos !== undefined && b.pos !== undefined) return a.pos - b.pos
      if (a.pos !== undefined) return -1
      if (b.pos !== undefined) return 1
      return a.index - b.index
    })
    .map((entry) => entry.item)
}

export function moveNavItem(
  ids: readonly string[],
  id: string,
  direction: 'up' | 'down',
): string[] {
  const list = [...ids]
  const index = list.indexOf(id)
  if (index < 0) return list
  const target = direction === 'up' ? index - 1 : index + 1
  if (target < 0 || target >= list.length) return list
  const [moved] = list.splice(index, 1)
  list.splice(target, 0, moved!)
  return list
}
