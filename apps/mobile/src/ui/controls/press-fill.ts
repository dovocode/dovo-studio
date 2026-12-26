/**
 * Press fill for a control without side padding. Two solid side shadows extend the fill past the
 * label, so the label, the layout and the touch target keep their size. Use a small border radius:
 * on a pill, the shadows of a short label show as separate circles.
 */
export const flushPressFill = (color: string, inset = 10) => ({
  backgroundColor: color,
  boxShadow: `-${inset}px 0 0 0 ${color}, ${inset}px 0 0 0 ${color}`,
})
