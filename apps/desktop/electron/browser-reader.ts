// Runs in an isolated world. Only visible article text crosses into Studio.
export function readArticle() {
  const root = document.querySelector('article, main, [role="main"]') ?? document.body
  const excluded =
    'nav,aside,form,footer,[hidden],[inert],[aria-hidden="true"],[contenteditable],[role="textbox"]'
  const lines: string[] = []
  let length = 0
  for (const block of root.querySelectorAll<HTMLElement>('h1,h2,h3,h4,p,li,blockquote,pre')) {
    if (
      block.closest(excluded) ||
      block.querySelector('p,li,blockquote,pre,textarea,input,select,' + excluded) ||
      !block.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
      Array.from(block.querySelectorAll('*')).some(
        (child) =>
          child.getClientRects().length &&
          !child.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
      )
    )
      continue
    const text = block.innerText.trim()
    if (!text) continue
    if (length + text.length > 100000)
      throw new Error('Article is too long. Select a passage instead.')
    lines.push(text)
    length += text.length + 2
  }
  return lines.join('\n\n')
}
