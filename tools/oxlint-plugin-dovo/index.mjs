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
}

export default { meta: { name: 'dovo' }, rules }
