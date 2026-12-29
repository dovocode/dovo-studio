export const DEFAULT_APPROVED_SIGN_IN_HOSTS = [
  'auth.openai.com',
  'chatgpt.com',
  'platform.openai.com',
  'claude.ai',
  'console.anthropic.com',
  'accounts.google.com',
  'aistudio.google.com',
  'github.com',
  'opencode.ai',
  'app.opencode.ai',
] as const

const SENSITIVE_QUERY_KEYS = new Set([
  'code',
  'state',
  'nonce',
  'token',
  'access_token',
  'id_token',
  'refresh_token',
  'session',
  'session_id',
  'session_state',
  'redirect_uri',
  'redirect',
  'callback',
  'callback_url',
  'return_to',
  'login_hint',
  'email',
  'account',
  'account_id',
  'user',
  'user_id',
  'username',
  'user_code',
  'device_code',
  'code_challenge',
  'code_verifier',
  'challenge',
  'signature',
  'sig',
  'key',
  'api_key',
  'secret',
  'auth',
  'ticket',
  'assertion',
  'otp',
])

const PRIVATE_PATH_SEGMENTS = [
  '/oauth/authorize',
  '/authorize',
  '/callback',
  '/sso/callback',
  '/magic-link',
  '/verify-token',
]

export type SignInLinkClassification = {
  readonly url: string
  readonly hostname: string
  readonly canOpenInBrowser: boolean
  readonly copyable: boolean
  readonly reason:
    | 'public-entry'
    | 'invalid-url'
    | 'non-https'
    | 'unapproved-host'
    | 'contains-private-params'
    | 'contains-callback-or-userinfo'
    | 'contains-fragment'
    | 'private-auth-endpoint'
}

/**
 * Classifies a sign-in URL for mobile browser launch vs copy-link sharing (#35).
 * Only clean, provider-approved HTTPS public entry URLs without codes, callbacks,
 * private parameters, fragments, or account data may offer "Copy sign-in link".
 */
export function classifySignInUrl(
  rawUrl: string,
  approvedHosts: readonly string[] = DEFAULT_APPROVED_SIGN_IN_HOSTS,
): SignInLinkClassification {
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return {
      url: rawUrl,
      hostname: '',
      canOpenInBrowser: false,
      copyable: false,
      reason: 'invalid-url',
    }
  }

  const hostname = parsed.hostname.toLowerCase()
  const canOpenInBrowser = parsed.protocol === 'https:' || parsed.protocol === 'http:'

  if (parsed.protocol !== 'https:') {
    return {
      url: parsed.toString(),
      hostname,
      canOpenInBrowser,
      copyable: false,
      reason: 'non-https',
    }
  }

  if (parsed.username || parsed.password) {
    return {
      url: parsed.toString(),
      hostname,
      canOpenInBrowser,
      copyable: false,
      reason: 'contains-callback-or-userinfo',
    }
  }

  const normalizedApproved = new Set(approvedHosts.map((host) => host.toLowerCase()))
  if (!normalizedApproved.has(hostname)) {
    return {
      url: parsed.toString(),
      hostname,
      canOpenInBrowser,
      copyable: false,
      reason: 'unapproved-host',
    }
  }

  if (parsed.hash && parsed.hash !== '#') {
    return {
      url: parsed.toString(),
      hostname,
      canOpenInBrowser,
      copyable: false,
      reason: 'contains-fragment',
    }
  }

  const lowerPath = parsed.pathname.toLowerCase()
  if (PRIVATE_PATH_SEGMENTS.some((segment) => lowerPath.includes(segment))) {
    return {
      url: parsed.toString(),
      hostname,
      canOpenInBrowser,
      copyable: false,
      reason: 'private-auth-endpoint',
    }
  }

  for (const [key, value] of parsed.searchParams.entries()) {
    const lowerKey = key.toLowerCase()
    const lowerValue = value.toLowerCase()
    if (
      SENSITIVE_QUERY_KEYS.has(lowerKey) ||
      lowerKey.includes('token') ||
      lowerKey.includes('secret') ||
      lowerKey.includes('code') ||
      lowerKey.includes('redirect') ||
      lowerKey.includes('callback') ||
      lowerKey.includes('account') ||
      lowerKey.includes('email')
    ) {
      return {
        url: parsed.toString(),
        hostname,
        canOpenInBrowser,
        copyable: false,
        reason: 'contains-private-params',
      }
    }
    if (
      lowerValue.includes('localhost') ||
      lowerValue.includes('127.0.0.1') ||
      lowerValue.includes('@') ||
      /^https?:\/\//.test(lowerValue)
    ) {
      return {
        url: parsed.toString(),
        hostname,
        canOpenInBrowser,
        copyable: false,
        reason: 'contains-callback-or-userinfo',
      }
    }
  }

  return {
    url: parsed.toString(),
    hostname,
    canOpenInBrowser,
    copyable: true,
    reason: 'public-entry',
  }
}

export type SignInAttemptSnapshot = {
  readonly attemptId: number
  readonly status: 'pending' | 'waiting' | 'completed' | 'cancelled' | 'failed'
  readonly urls: readonly string[]
}

/**
 * Returns active classified sign-in links ONLY for the current live attempt (#35).
 * Cancelling or restarting immediately removes all links from the previous attempt.
 */
export function resolveActiveSignInLinks(
  attempt: SignInAttemptSnapshot | null | undefined,
  currentAttemptId: number,
  approvedHosts: readonly string[] = DEFAULT_APPROVED_SIGN_IN_HOSTS,
): readonly SignInLinkClassification[] {
  if (!attempt || attempt.attemptId !== currentAttemptId) return []
  if (attempt.status !== 'pending' && attempt.status !== 'waiting') return []
  return attempt.urls.map((url) => classifySignInUrl(url, approvedHosts))
}
