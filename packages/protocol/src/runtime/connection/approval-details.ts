export type ApprovalDetailField = {
  label: string
  text?: string
  code?: boolean
  children?: ApprovalDetailField[]
}

/** Expose control characters in review without changing the text sent to the clipboard. */
export function approvalVisibleText(text: string) {
  return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (character) =>
    character === '\n'
      ? character
      : `⟦U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}⟧`,
  )
}

const webAddress = /^https?:\/\/\S+$/i
const hiddenValue = (value: string) => `[hidden, ${value.length} characters]`

/** Keeps the site, path and parameter names. Values, credentials and fragments stay private. */
export function redactWebAddress(address: string) {
  const [withoutFragment, fragment] = address.split(/#([\s\S]*)/, 2)
  const query = withoutFragment.indexOf('?')
  const site = (query < 0 ? withoutFragment : withoutFragment.slice(0, query)).replace(
    /^(https?:\/\/)[^/@]*@/i,
    '$1[hidden]@',
  )
  const parameters =
    query < 0
      ? ''
      : `?${withoutFragment
          .slice(query + 1)
          .split('&')
          .map((parameter) => {
            const equals = parameter.indexOf('=')
            const value = parameter.slice(equals + 1)
            if (!value) return parameter
            return equals < 0
              ? hiddenValue(value)
              : parameter.slice(0, equals + 1) + hiddenValue(value)
          })
          .join('&')}`
  return site + parameters + (fragment ? `#${hiddenValue(fragment)}` : '')
}

/** Redacts every web address inside prose. */
export const redactWebAddresses = (text: string) =>
  text.replace(/https?:\/\/[^\s"'<>]+/gi, redactWebAddress)

/** Redacts values that are web addresses. Commands and other text keep every character. */
export function redactAddressValues(detail: string) {
  return detail
    .replace(/"(?:[^"\\]|\\.)*"/g, (literal) => {
      if (!/^"https?:/i.test(literal)) return literal
      try {
        const value: unknown = JSON.parse(literal)
        if (typeof value !== 'string' || !webAddress.test(value)) return literal
        const redacted = redactWebAddress(value)
        return redacted === value ? literal : JSON.stringify(redacted)
      } catch {
        return literal
      }
    })
    .replace(/^https?:\/\/\S+$/gim, redactWebAddress)
}

const labels: Readonly<Record<string, string>> = {
  cwd: 'Working folder',
  workdir: 'Working folder',
  workingdirectory: 'Working folder',
  filepath: 'File',
  rawinput: 'Tool input',
  input: 'Tool input',
  toolname: 'Tool',
  networkapprovalcontext: 'Network access',
  additionalpermissions: 'Additional permissions',
  filesystem: 'File access',
  grantroot: 'Grant root',
  oldstring: 'Original text',
  newstring: 'Replacement text',
  url: 'URL',
  mcprequest: 'MCP request',
}
const priority = [
  'mcprequest',
  'reason',
  'justification',
  'description',
  'command',
  'commands',
  'cwd',
  'workdir',
  'workingdirectory',
  'filepath',
  'path',
  'url',
  'host',
]
const technical = new Set(['threadid', 'turnid', 'itemid', 'toolcallid', 'sessionid'])
const moreDetails = 'More details are available in Full JSON.'
const code = new Set([
  'command',
  'commands',
  'cwd',
  'workdir',
  'workingdirectory',
  'filepath',
  'path',
  'paths',
  'patch',
  'diff',
  'content',
  'oldstring',
  'newstring',
  'script',
])
const normalize = (key: string) => key.replace(/[_-]/g, '').toLowerCase()
const scalar = (value: unknown) => {
  if (typeof value === 'string') return value || '(empty)'
  if (typeof value === 'number') return String(value)
  return value === true ? 'Yes' : value === false ? 'No' : 'Not set'
}
const label = (key: string) => {
  const normalized = normalize(key)
  if (Object.hasOwn(labels, normalized)) return labels[normalized]
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** A bounded, display-only view. Private parts of web addresses are hidden everywhere in it. */
export function approvalDetails(source: string): {
  fields: ApprovalDetailField[]
  raw: string
  json: boolean
} {
  const detail = redactAddressValues(source)
  let value: unknown
  try {
    value = JSON.parse(detail)
  } catch {
    return { fields: [{ label: '', text: detail }], raw: detail, json: false }
  }
  let remaining = 120
  const fields = (value: unknown, depth: number): ApprovalDetailField[] => {
    const entries = Array.isArray(value)
      ? value.map((item: unknown, index) => [String(index + 1), item] as const)
      : value !== null && typeof value === 'object'
        ? Object.entries(value).sort(([a], [b]) => {
            const rank = (key: string) => {
              const index = priority.indexOf(normalize(key))
              return index < 0 ? priority.length : index
            }
            return rank(a) - rank(b)
          })
        : [['', value] as const]
    const result: ApprovalDetailField[] = []
    for (const [key, item] of entries) {
      if (depth === 0 && technical.has(normalize(key))) continue
      if (remaining-- <= 0) {
        result.push({ label: '', text: moreDetails })
        break
      }
      const field: ApprovalDetailField = { label: label(key) }
      if (
        Array.isArray(item) &&
        item.every((value: unknown) => value === null || typeof value !== 'object')
      ) {
        field.text = item.length ? item.map(scalar).join('\n') : 'No items'
        field.code = true
      } else if (item !== null && typeof item === 'object') {
        if (depth >= 4) {
          field.text = moreDetails
        } else {
          field.children = fields(item, depth + 1)
          if (!field.children.length) field.text = Array.isArray(item) ? 'No items' : 'No fields'
        }
      } else {
        field.code = code.has(normalize(key))
        field.text = field.code && typeof item === 'string' ? item : scalar(item)
      }
      result.push(field)
    }
    return result
  }
  return { fields: fields(value, 0), raw: detail, json: true }
}
