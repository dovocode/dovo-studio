const property = (node) => (node?.computed ? node.property.value : node?.property?.name)
function name(node) {
  if (node?.type === 'MemberExpression') return name(node.object) + '.' + property(node)
  return node?.name
}

function rule(message, visitors) {
  return {
    meta: { type: 'problem', schema: [], messages: { violation: message } },
    create(context) {
      const filename = context.filename.replaceAll('\\', '/')
      return visitors((node) => context.report({ node, messageId: 'violation' }), filename)
    },
  }
}

function testRule(message, matches) {
  return rule(message, (report, filename) => {
    if (!/(?:\.(?:test|spec|browser)|\/check-[^/]+-browser)\.[cm]?[jt]sx?$/.test(filename))
      return {}
    const enclosing = []
    let fake = false
    const enter = () => enclosing.push(fake)
    const leave = () => {
      fake = enclosing.pop()
    }
    return {
      FunctionDeclaration: enter,
      'FunctionDeclaration:exit': leave,
      FunctionExpression: enter,
      'FunctionExpression:exit': leave,
      ArrowFunctionExpression: enter,
      'ArrowFunctionExpression:exit': leave,
      CallExpression(node) {
        const method = name(node.callee)
        if (/^(vi|jest)\.useFakeTimers$/.test(method)) fake = true
        if (/^(vi|jest)\.useRealTimers$/.test(method)) fake = false
        if (!fake && matches(node, method)) report(node)
      },
      NewExpression(node) {
        if (!fake && matches(node, 'new ' + name(node.callee))) report(node)
      },
    }
  })
}

const unsupported = new Set([
  'structuredClone',
  'Object.groupBy',
  'Map.groupBy',
  'Promise.withResolvers',
  'Intl.Segmenter',
  'WeakRef',
  'FinalizationRegistry',
])
function unlimited(node) {
  if (!node) return false
  const expression = name(node.callee ?? node)
  return [
    'Infinity',
    'Number.POSITIVE_INFINITY',
    'Schedule.forever',
    'Schedule.spaced',
    'Schedule.exponential',
    'Schedule.fixed',
  ].includes(expression)
}
const rules = {
  'no-em-dash-copy': rule('Split UI copy into sentences.', (report) => {
    const check = (node, value) => {
      if (typeof value === 'string' && /\u2014/.test(value)) report(node)
    }
    return {
      Literal: (node) => check(node, node.value),
      JSXText: (node) => check(node, node.value),
      TemplateElement: (node) => check(node, node.value.cooked),
    }
  }),
  'no-hermes-unsupported-apis': rule(
    'Use an API supported by the mobile Hermes runtime.',
    (report, filename) => {
      if (!/(?:^|\/)apps\/mobile\/src\//.test(filename)) return {}
      const check = (node) => {
        if (unsupported.has(name(node.callee)?.replace(/^globalThis\./, ''))) report(node)
      }
      return { CallExpression: check, NewExpression: check }
    },
  ),
  'no-real-time-wait-in-tests': testRule(
    'Wait for a state change or advance fake timers.',
    (node, method) =>
      /(?:^|\.)(?:sleep|delay|waitForTimeout)$/.test(method) ||
      (/(?:^|\.)setTimeout$/.test(method) && node.arguments[1]?.value > 0),
  ),
  'no-wall-clock-in-tests': testRule(
    'Use a fixed clock in tests.',
    (node, method) =>
      method === 'Date.now' ||
      method === 'performance.now' ||
      (method === 'new Date' && node.arguments.length === 0),
  ),
  'no-unbounded-retry': rule('Give retries a finite budget.', (report) => ({
    CallExpression(node) {
      const method = name(node.callee)
      if (!/(?:^|\.)(?:retry|pRetry)$/.test(method)) return
      const options = node.arguments.at(-1)
      if (!options) {
        if (method === 'Effect.retry') report(node)
        return
      }
      if (unlimited(options)) return report(node)
      const fields = options.properties ?? []
      const limit = fields.find((p) =>
        ['times', 'retries', 'attempts', 'maxAttempts'].includes(p.key?.name ?? p.key?.value),
      )
      if (limit) {
        if (unlimited(limit.value)) report(node)
        return
      }
      if (
        method === 'Effect.retry' &&
        ((options.type === 'Identifier' && node.arguments.length === 1) ||
          (options.type === 'ObjectExpression' &&
            fields.every(
              (p) =>
                p.type !== 'SpreadElement' && (p.key?.name !== 'schedule' || unlimited(p.value)),
            )))
      )
        report(node)
    },
  })),
  'no-raw-mcp-registration': rule(
    'Register tools through the audited MCP server.',
    (report, filename) => {
      if (/\/(?:agent-tools\/mcp-server|briefs\/external-mcp)\.ts$/.test(filename)) return {}
      return {
        CallExpression(node) {
          if (
            property(node.callee) === 'registerTool' ||
            /^(mcp|mcpServer|server)\.tool$/.test(name(node.callee))
          )
            report(node)
        },
      }
    },
  ),
  'require-error-cause': rule('Preserve the caught error with { cause }.', (report) => ({
    ThrowStatement(node) {
      const error = node.argument
      if (
        !['NewExpression', 'CallExpression'].includes(error.type) ||
        name(error.callee) !== 'Error'
      )
        return
      let parent = node.parent
      while (parent && parent.type !== 'CatchClause' && !/Function/.test(parent.type))
        parent = parent.parent
      if (parent?.type !== 'CatchClause' || !parent.param) return
      const options = error.arguments[1]
      if (
        !options ||
        (options.type === 'ObjectExpression' &&
          !options.properties.some((p) => (p.key?.name ?? p.key?.value) === 'cause'))
      )
        report(node)
    },
  })),
  'no-native-title-tooltip': rule('Use the Studio tooltip and an accessible label.', (report) => ({
    JSXAttribute(node) {
      const tag = node.parent.name
      if (
        node.name.name === 'title' &&
        tag.type === 'JSXIdentifier' &&
        tag.name !== 'iframe' &&
        /^[a-z]/.test(tag.name)
      )
        report(node)
    },
  })),
  'no-nested-interactive-in-form-field': rule(
    'Avoid placing multiple controls, buttons, or links together inside FormField (which renders a <label>).',
    (report) => {
      const tagOf = (el) =>
        el?.openingElement?.name?.type === 'JSXIdentifier' ? el.openingElement.name.name : undefined
      const controlTags = new Set([
        'input',
        'Input',
        'textarea',
        'Textarea',
        'select',
        'Select',
        'ChoicePicker',
        'Switch',
        'Checkbox',
      ])
      const buttonTags = new Set(['button', 'Button'])
      const linkTags = new Set(['a', 'Link'])
      const emptyBranch = () => [{ controls: [], buttons: [], links: [] }]
      const mergeBranch = (a, b) => ({
        controls: [...a.controls, ...b.controls],
        buttons: [...a.buttons, ...b.buttons],
        links: [...a.links, ...b.links],
      })
      const combineBranches = (left, right) => {
        const out = []
        for (const a of left) {
          for (const b of right) {
            out.push(mergeBranch(a, b))
            if (out.length >= 32) return out
          }
        }
        return out
      }
      const collectBranches = (node) => {
        if (!node || typeof node !== 'object') return emptyBranch()
        if (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression')
          return emptyBranch()
        if (node.type === 'JSXElement') {
          const tag = tagOf(node)
          if (tag === 'FormField') return emptyBranch()
          let branches = [
            {
              controls: controlTags.has(tag) ? [node] : [],
              buttons: buttonTags.has(tag) ? [node] : [],
              links: linkTags.has(tag) ? [node] : [],
            },
          ]
          for (const child of node.children ?? []) {
            branches = combineBranches(branches, collectBranches(child))
          }
          return branches
        }
        if (node.type === 'JSXFragment') {
          let branches = emptyBranch()
          for (const child of node.children ?? []) {
            branches = combineBranches(branches, collectBranches(child))
          }
          return branches
        }
        if (node.type === 'JSXExpressionContainer') {
          return collectBranches(node.expression)
        }
        if (node.type === 'ConditionalExpression') {
          return [...collectBranches(node.consequent), ...collectBranches(node.alternate)].slice(
            0,
            32,
          )
        }
        if (node.type === 'LogicalExpression') {
          if (node.operator === '&&') {
            return [...emptyBranch(), ...collectBranches(node.right)].slice(0, 32)
          }
          return [...collectBranches(node.left), ...collectBranches(node.right)].slice(0, 32)
        }
        return emptyBranch()
      }
      return {
        JSXElement(node) {
          if (tagOf(node) !== 'FormField') return
          let branches = emptyBranch()
          for (const child of node.children ?? []) {
            branches = combineBranches(branches, collectBranches(child))
          }
          const reported = new Set()
          const reportOnce = (target) => {
            if (reported.has(target)) return
            reported.add(target)
            report(target)
          }
          for (const branch of branches) {
            for (const link of branch.links) reportOnce(link)
            if (branch.controls.length > 1) {
              for (const extraControl of branch.controls.slice(1)) reportOnce(extraControl)
            }
            if (
              (branch.controls.length > 0 && branch.buttons.length > 0) ||
              branch.buttons.length > 1
            ) {
              for (const button of branch.buttons) reportOnce(button)
            }
          }
        },
      }
    },
  ),
  'no-placeholder-only-input': rule(
    'Pair placeholder inputs and textareas with a visible label, FormField, or aria-label.',
    (report) => {
      const labelAncestors = new Set(['label', 'Label', 'FormField', 'Field'])
      const inputTags = new Set(['input', 'Input', 'textarea', 'Textarea'])
      const attrName = (attr) => (attr?.type === 'JSXAttribute' ? attr.name?.name : undefined)
      const literalString = (valueNode) => {
        if (!valueNode) return undefined
        if (valueNode.type === 'Literal' && typeof valueNode.value === 'string')
          return valueNode.value
        if (valueNode.type === 'JSXExpressionContainer') {
          const expr = valueNode.expression
          if (expr?.type === 'Literal' && typeof expr.value === 'string') return expr.value
          if (expr?.type === 'TemplateLiteral' && expr.expressions.length === 0)
            return expr.quasis[0]?.value?.cooked
        }
        return undefined
      }
      const staticForIds = new Set()
      let hasDynamicHtmlFor = false
      const candidates = []
      return {
        JSXOpeningElement(node) {
          const tag = node.name?.type === 'JSXIdentifier' ? node.name.name : undefined
          const attrs = node.attributes ?? []
          if (tag === 'label' || tag === 'Label') {
            for (const attr of attrs) {
              if (attr.type === 'JSXSpreadAttribute') {
                hasDynamicHtmlFor = true
                continue
              }
              if (attrName(attr) === 'htmlFor') {
                const lit = literalString(attr.value)
                if (lit !== undefined) staticForIds.add(lit)
                else hasDynamicHtmlFor = true
              }
            }
            return
          }
          if (!inputTags.has(tag)) return
          let hasPlaceholder = false
          let idAttr = null
          for (const attr of attrs) {
            if (attr.type === 'JSXSpreadAttribute') return
            const key = attrName(attr)
            if (key === 'placeholder') {
              if (literalString(attr.value) === '') continue
              hasPlaceholder = true
            }
            if (key === 'aria-label' || key === 'aria-labelledby' || key === 'accessibilityLabel')
              return
            if (key === 'id') idAttr = attr.value
            if (key === 'type' && literalString(attr.value) === 'hidden') return
          }
          if (!hasPlaceholder) return
          let parent = node.parent?.parent
          while (parent) {
            if (
              parent.type === 'JSXElement' &&
              parent.openingElement?.name?.type === 'JSXIdentifier' &&
              labelAncestors.has(parent.openingElement.name.name)
            )
              return
            parent = parent.parent
          }
          candidates.push({ node, idAttr })
        },
        'Program:exit'() {
          for (const { node, idAttr } of candidates) {
            if (!idAttr) {
              report(node)
              continue
            }
            const litId = literalString(idAttr)
            if (litId !== undefined) {
              if (!staticForIds.has(litId)) report(node)
            } else if (!hasDynamicHtmlFor) {
              report(node)
            }
          }
        },
      }
    },
  ),
}

export default { meta: { name: 'dovo' }, rules }
