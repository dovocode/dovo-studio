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

/** Runs in an isolated world. Preserves Markdown headings, lists, blockquotes and code fences. */
export function readArticleMarkdown() {
  const root = document.querySelector('article, main, [role="main"]') ?? document.body
  const excluded =
    'nav,aside,form,footer,[hidden],[inert],[aria-hidden="true"],[contenteditable],[role="textbox"]'
  const blocks: string[] = []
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
    const raw = (block.tagName === 'PRE' ? (block.textContent ?? '') : block.innerText).trim()
    if (!raw) continue
    let formatted = raw
    switch (block.tagName) {
      case 'H1':
        formatted = `# ${raw}`
        break
      case 'H2':
        formatted = `## ${raw}`
        break
      case 'H3':
        formatted = `### ${raw}`
        break
      case 'H4':
        formatted = `#### ${raw}`
        break
      case 'LI':
        formatted = `- ${raw}`
        break
      case 'BLOCKQUOTE':
        formatted = raw
          .split('\n')
          .map((line) => `> ${line}`)
          .join('\n')
        break
      case 'PRE':
        formatted = `\`\`\`\n${raw}\n\`\`\``
        break
    }
    if (length + formatted.length > 100000)
      throw new Error('Article is too long. Select a passage instead.')
    blocks.push(formatted)
    length += formatted.length + 2
  }
  return blocks.join('\n\n')
}

export function estimateReadingTime(
  text: string,
  wordsPerMinute = 220,
): { readonly words: number; readonly minutes: number; readonly label: string } {
  const trimmed = text.trim()
  if (!trimmed) return { words: 0, minutes: 0, label: '0 words' }
  const words = trimmed.split(/\s+/).filter(Boolean).length
  const wpm = Math.max(60, wordsPerMinute)
  const minutes = Math.max(1, Math.ceil(words / wpm))
  return {
    words,
    minutes,
    label: `${words.toLocaleString()} ${words === 1 ? 'word' : 'words'} · ${minutes} min read`,
  }
}
