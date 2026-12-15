import { memo, type ReactNode } from 'react'
import { parseSharedMarkdown, type SharedMarkdownNode } from '@dovo/protocol'

// Replies can contain untrusted HTML, links and remote images. Render text only.
function render(node: SharedMarkdownNode, index: number): ReactNode {
  const content = 'children' in node ? node.children.map(render) : null
  switch (node.type) {
    case 'heading':
      return (
        <h3 key={index} className="font-semibold">
          {content}
        </h3>
      )
    case 'paragraph':
      return <p key={index}>{content}</p>
    case 'strong':
      return <strong key={index}>{content}</strong>
    case 'emphasis':
      return <em key={index}>{content}</em>
    case 'delete':
      return <del key={index}>{content}</del>
    case 'break':
      return <br key={index} />
    case 'list':
      return node.ordered ? (
        <ol key={index} className="list-decimal pl-5">
          {content}
        </ol>
      ) : (
        <ul key={index} className="list-disc pl-5">
          {content}
        </ul>
      )
    case 'listItem':
      return (
        <li key={index}>
          {node.checked == null ? '' : node.checked ? '☑ ' : '☐ '}
          {content}
        </li>
      )
    case 'blockquote':
      return (
        <blockquote
          key={index}
          className="border-l-2 border-border-default pl-3 text-ink-secondary"
        >
          {content}
        </blockquote>
      )
    case 'code':
      return (
        <pre
          key={index}
          className="overflow-auto rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset p-3 font-mono text-xs text-ink-primary"
        >
          <code>{node.value}</code>
        </pre>
      )
    case 'inlineCode':
      return (
        <code
          key={index}
          className="rounded-[var(--radius-xs)] border border-border-hairline bg-surface-inset px-1 font-mono text-[0.9em]"
        >
          {node.value}
        </code>
      )
    case 'link':
      return (
        <span key={index}>
          {content} ({node.url})
        </span>
      )
    case 'image':
      return node.alt ?? ''
    case 'table':
      return (
        <div key={index} className="overflow-auto">
          <table>
            <tbody>{content}</tbody>
          </table>
        </div>
      )
    case 'tableRow':
      return <tr key={index}>{content}</tr>
    case 'tableCell':
      return (
        <td key={index} className="border border-border-hairline px-2 py-1">
          {content}
        </td>
      )
    default:
      return 'value' in node ? node.value : content
  }
}

export const LauncherAnswer = memo(function LauncherAnswer({ text }: { text: string }) {
  let answer: ReactNode
  try {
    answer = parseSharedMarkdown(text).children.map(render)
  } catch {
    answer = text
  }
  return (
    <div className="select-text space-y-2 whitespace-pre-wrap break-words leading-relaxed">
      {answer}
    </div>
  )
})
