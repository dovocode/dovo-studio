type Size = { width: number; height: number }
export function fitPreview(view: Size, page: Size) {
  const scale = Math.min(view.width / page.width, view.height / page.height)
  return { width: page.width * scale, height: page.height * scale }
}
export function previewPoint(
  rect: Size & { left: number; top: number },
  page: Size,
  point: { clientX: number; clientY: number },
) {
  return {
    x: Math.min(
      page.width - 1,
      Math.max(0, ((point.clientX - rect.left) * page.width) / rect.width),
    ),
    y: Math.min(
      page.height - 1,
      Math.max(0, ((point.clientY - rect.top) * page.height) / rect.height),
    ),
  }
}
