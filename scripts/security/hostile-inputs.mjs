/**
 * Shared hostile-input corpus for mechanical sink testing across Dovo Studio boundaries.
 * Every consumer test must assert both rejection of hostile categories and acceptance
 * of realistic positive controls (including HTTP LAN/VPN addresses).
 */
export const HOSTILE_INPUTS = Object.freeze({
  lineBreaks: Object.freeze([
    'safe\nX-Injected: true',
    'safe\r\nSet-Cookie: a=1',
    'safe\rhidden',
    'safe\u2028line-sep',
    'safe\u2029para-sep',
  ]),
  controlAndBidi: Object.freeze([
    'null\u0000byte',
    '\u001b[31mred-ansi\u001b[0m',
    'bell\u0007sound',
    'del\u007fchar',
    'spoof\u202eexe.fdp',
    'lri\u2066override\u2069',
    'alm\u061cmark',
  ]),
  loneSurrogates: Object.freeze([
    'high-\uD800-only',
    'low-\uDC00-only',
    'reversed-\uDC00\uD800-pair',
  ]),
  dangerousUrlSchemes: Object.freeze([
    'javascript:alert(1)',
    'JAVASCRIPT:fetch("https://evil.example")',
    'vbscript:msgbox(1)',
    'data:text/html,<script>alert(1)</script>',
    'chrome://settings',
    'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/index.html',
    'about:srcdoc',
    'blob:https://example.com/1234',
    'file:///etc/passwd',
  ]),
  pathTraversals: Object.freeze([
    '../../../etc/passwd',
    '..\\..\\windows\\system32\\config\\sam',
    '%2e%2e%2fetc%2fpasswd',
    '%252e%252e%252fetc%252fpasswd',
    '..%5c..%5csecret',
    '/safe/dir/../../outside',
  ]),
  prototypeKeys: Object.freeze(['__proto__', 'constructor', 'prototype']),
  overlongStrings: Object.freeze(['a'.repeat(16_384), `https://example.com/${'x'.repeat(10_000)}`]),
  hostHeaders: Object.freeze([
    'evil.example:9222',
    '127.0.0.1.evil.example:9222',
    'localhost@evil.example:9222',
    '127.0.0.1:9999',
    '',
  ]),
  externalSecretRefs: Object.freeze([
    'pass://../../etc/passwd',
    'pass://--clip',
    'pass://prod/$(whoami)',
    'vault://-flag#token',
    'vault://secret/../../root#key',
    'keychain://-s/evil',
    'keychain://svc/acc\u0000hidden',
    'keychain://svc/acc\nnewline',
    'op://vault/item;rm -rf /',
    'aws-sm://us-east-1/-flag-secret',
    'file:///etc/shadow',
    `pass://${'a'.repeat(1200)}`,
  ]),
  mcpBridgeMessages: Object.freeze([
    '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"__proto__":{"admin":true}}}',
    'javascript:alert(1)',
    'https://evil.example/mcp-spoof',
    `{"jsonrpc":"2.0","id":1,"method":"ui/open","params":{"data":"${'x'.repeat(20_000)}"}}`,
  ]),
  webhookPayloads: Object.freeze([
    Object.freeze({
      timestampHeader: '1000000000',
      signatureHeader: 'sha256=' + '0'.repeat(64),
      rawBody: '{"event":"stale"}',
    }),
    Object.freeze({
      timestampHeader: '9999999999',
      signatureHeader: 'sha256=' + 'f'.repeat(64),
      rawBody: '{"event":"future"}',
    }),
    Object.freeze({
      timestampHeader: 'not-a-timestamp',
      signatureHeader: '',
      rawBody: '{"event":"missing-sig"}',
    }),
    Object.freeze({
      timestampHeader: '1700000000',
      signatureHeader: 'sha256=deadbeef\r\nX-Injected: 1',
      rawBody: '{"event":"crlf"}',
    }),
  ]),
  a2uiPayloads: Object.freeze([
    Object.freeze({ action: 'publish', key: 'k', messages: [{ __proto__: { polluted: true } }] }),
    Object.freeze({ action: 'publish', key: 'k', url: 'javascript:alert(1)' }),
    Object.freeze({ action: 'unknown-action', key: 'k' }),
    Object.freeze({ action: 'publish', key: 'k', payload: 'x'.repeat(400_000) }),
  ]),
})

export const POSITIVE_CONTROLS = Object.freeze({
  urls: Object.freeze([
    'https://github.com/dovo/studio',
    'http://127.0.0.1:3000/workspace',
    'http://localhost:5173/',
    'http://100.64.10.20:8080/api/health',
    'http://192.168.1.50:4000/',
    'http://devbox.local:3000/',
  ]),
  plainTitles: Object.freeze(['Dovo Studio', 'PR #42: Fix reconnect', 'localhost:3000: Preview']),
  externalSecretUris: Object.freeze([
    'keychain://dovo/openai-key',
    'op://Engineering/OpenAI/credential',
    'pass://work/dovo/api-key',
    'vault://secret/data/dovo#api_key@prod',
    'aws-sm://us-east-1/prod/dovo-api#token',
  ]),
})
