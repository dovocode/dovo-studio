import { describe, expect, it } from 'vite-plus/test'
import {
  LAUNCHER_UTILITY_MAX_INPUT_CHARS,
  launcherUtilities,
  type LauncherUtilityResult,
} from './launcher-utilities'

const FIXED_NOW = Date.UTC(2026, 11, 14, 12, 0, 0) // 2026-12-14T12:00:00.000Z

function fixedRandomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length)
  for (let i = 0; i < length; i++) {
    out[i] = (i * 17 + 11) & 0xff
  }
  return out
}

function byId(results: LauncherUtilityResult[], id: string): LauncherUtilityResult | undefined {
  return results.find((item) => item.id === id)
}

describe('launcherUtilities', () => {
  describe('safe math parser (no eval)', () => {
    it('evaluates arithmetic, precedence, parentheses, unary ops, and floating-point cleanup', () => {
      expect(byId(launcherUtilities('2 + 2'), 'math:result')?.value).toBe('4')
      expect(byId(launcherUtilities('2 + 3 * 4'), 'math:result')?.value).toBe('14')
      expect(byId(launcherUtilities('(15 + 5) * 3 / 2'), 'math:result')?.value).toBe('30')
      expect(byId(launcherUtilities('0.1 + 0.2'), 'math:result')?.value).toBe('0.3')
      expect(byId(launcherUtilities('= 1,250 + 750'), 'math:result')?.value).toBe('2000')
      expect(byId(launcherUtilities('2^3^2'), 'math:result')?.value).toBe('512')
      expect(byId(launcherUtilities('-2^2'), 'math:result')?.value).toBe('-4')
      expect(byId(launcherUtilities('(-2)^2'), 'math:result')?.value).toBe('4')
      expect(byId(launcherUtilities('2(3 + 4)'), 'math:result')?.value).toBe('14')
      expect(byId(launcherUtilities('10 % 3'), 'math:result')?.value).toBe('1')
      expect(byId(launcherUtilities('10%3'), 'math:result')?.value).toBe('1')
      expect(byId(launcherUtilities('10 × 4 ÷ 2'), 'math:result')?.value).toBe('20')
    })

    it('supports Raycast-style percentage calculations', () => {
      expect(byId(launcherUtilities('20% of 150'), 'math:result')?.value).toBe('30')
      expect(byId(launcherUtilities('150 + 20%'), 'math:result')?.value).toBe('180')
      expect(byId(launcherUtilities('150 - 20%'), 'math:result')?.value).toBe('120')
      expect(byId(launcherUtilities('20% + 100'), 'math:result')?.value).toBe('100.2')
      expect(byId(launcherUtilities('100 + 20% + 50'), 'math:result')?.value).toBe('170')
      expect(byId(launcherUtilities('50% + 25%'), 'math:result')?.value).toBe('0.75')
      expect(byId(launcherUtilities('30 is what % of 150'), 'math:result')?.value).toBe('20%')
    })

    it('supports constants, functions, factorials, and programmer bitwise math', () => {
      expect(byId(launcherUtilities('sqrt(144) + 5!'), 'math:result')?.value).toBe('132')
      expect(byId(launcherUtilities('max(1,234)'), 'math:result')?.value).toBe('234')
      expect(byId(launcherUtilities('round(pi, 4)'), 'math:result')?.value).toBe('3.1416')
      expect(byId(launcherUtilities('log(1000)'), 'math:result')?.value).toBe('3')
      expect(byId(launcherUtilities('log(8, 2)'), 'math:result')?.value).toBe('3')
      expect(byId(launcherUtilities('sind(30)'), 'math:result')?.value).toBe('0.5')
      expect(byId(launcherUtilities('clamp(15, 0, 10)'), 'math:result')?.value).toBe('10')

      const bitwise = launcherUtilities('0xff & 0x0f')
      expect(byId(bitwise, 'math:result')?.value).toBe('15')
      expect(byId(bitwise, 'math:hex')?.value).toBe('0xf')
      expect(byId(bitwise, 'math:bin')?.value).toBe('0b1111')
      expect(byId(launcherUtilities('1 << 10'), 'math:result')?.value).toBe('1024')
    })

    it('rejects code injection, bare decimals, division by zero, and excessive recursion', () => {
      expect(launcherUtilities('process.exit(1)')).toEqual([])
      expect(launcherUtilities('globalThis.constructor("return 1")()')).toEqual([])
      expect(launcherUtilities('42')).toEqual([])
      expect(launcherUtilities('1 / 0')).toEqual([])
      expect(launcherUtilities('200!')).toEqual([])
      expect(launcherUtilities('('.repeat(60) + '1' + ')'.repeat(60))).toEqual([])
    })
  })

  describe('number bases and chmod permissions', () => {
    it('converts hex, binary, octal literals, explicit base queries, and chmod modes', () => {
      const hex = launcherUtilities('0xff')
      expect(byId(hex, 'base:dec')?.value).toBe('255')
      expect(byId(hex, 'base:bin')?.value).toBe('0b11111111')
      expect(byId(hex, 'base:oct')?.value).toBe('0o377')

      // 64-bit unsigned hex via BigInt without precision loss
      expect(byId(launcherUtilities('0xffffffffffffffff'), 'base:dec')?.value).toBe(
        '18446744073709551615',
      )

      expect(byId(launcherUtilities('255 to hex'), 'base:hex')?.value).toBe('0xff')
      expect(byId(launcherUtilities('bin 42'), 'base:bin')?.value).toBe('0b101010')

      const oct = launcherUtilities('0o755')
      expect(byId(oct, 'chmod:symbolic')?.value).toBe('rwxr-xr-x')

      expect(byId(launcherUtilities('chmod 644'), 'chmod:symbolic')?.value).toBe('rw-r--r--')
      expect(byId(launcherUtilities('chmod rwxr-xr-x'), 'chmod:octal')?.value).toBe('755')
      expect(byId(launcherUtilities('rwxr-xr-x'), 'chmod:octal')?.value).toBe('755')
    })
  })

  describe('unit conversions', () => {
    it('converts explicit unit queries across dimensions including temperature and expressions', () => {
      expect(byId(launcherUtilities('100 km to mi'), 'unit:km-to-mi')?.value).toBe('62.13712 mi')
      expect(byId(launcherUtilities('(10 + 5) km to mi'), 'unit:km-to-mi')?.value).toBe(
        '9.320568 mi',
      )
      expect(byId(launcherUtilities('-40 c to f'), 'unit:c-to-f')?.value).toBe('-40 °F')
      expect(byId(launcherUtilities('0 c to k'), 'unit:c-to-k')?.value).toBe('273.15 K')
      expect(byId(launcherUtilities('100 m2 to ft2'), 'unit:m2-to-ft2')?.value).toBe('1076.391 ft²')
      expect(byId(launcherUtilities('100 km/h to mph'), 'unit:kmh-to-mph')?.value).toBe(
        '62.13712 mph',
      )
      expect(byId(launcherUtilities('1024 mib to gib'), 'unit:mib-to-gib')?.value).toBe('1 GiB')
      expect(byId(launcherUtilities('1 gb to gib'), 'unit:gb-to-gib')?.value).toBe('0.9313226 GiB')
      expect(byId(launcherUtilities('8 b to B'), 'unit:bit-to-byte')?.value).toBe('1 B')
      expect(byId(launcherUtilities('100 mbps to MB/s'), 'unit:mbps-to-mbs')?.value).toBe(
        '12.5 MB/s',
      )
      expect(byId(launcherUtilities('32 px to rem'), 'unit:px-to-rem')?.value).toBe('2 rem')
      expect(byId(launcherUtilities('12 pt to px'), 'unit:pt_css-to-px')?.value).toBe('16 px')
      expect(byId(launcherUtilities('2 pt to ml'), 'unit:pt-to-ml')?.value).toBe('946.3529 mL')
      expect(byId(launcherUtilities('180 deg to rad'), 'unit:deg-to-rad')?.value).toBe(
        '3.141593 rad',
      )
    })

    it('supports single-unit auto-conversions and imperial height shorthand', () => {
      const temp = launcherUtilities('72 f')
      expect(byId(temp, 'unit:f-to-c')?.value).toBe('22.22222 °C')
      expect(byId(temp, 'unit:f-to-k')?.value).toBe('295.3722 K')

      const height = launcherUtilities('5\'11"')
      expect(byId(height, 'unit:height-cm')?.value).toBe('180.34 cm')
      expect(byId(height, 'unit:height-m')?.value).toBe('1.8034 m')

      // Incompatible dimensions produce no conversion
      expect(launcherUtilities('10 kg to km')).toEqual([])
    })
  })

  describe('timestamps, dates, date math, and cron', () => {
    it('handles current time keywords and numeric Unix timestamps deterministically', () => {
      const nowResults = launcherUtilities('now', { now: FIXED_NOW })
      expect(byId(nowResults, 'time:iso')?.value).toBe('2026-12-14T12:00:00.000Z')
      expect(byId(nowResults, 'time:unix-s')?.value).toBe(String(Math.floor(FIXED_NOW / 1000)))
      expect(byId(nowResults, 'time:unix-ms')?.value).toBe(String(FIXED_NOW))

      const fromSec = launcherUtilities('1700000000', { now: FIXED_NOW })
      expect(byId(fromSec, 'time:iso')?.value).toBe('2023-11-14T22:13:20.000Z')
      expect(byId(fromSec, 'time:unix-ms')?.value).toBe('1700000000000')
      expect(byId(fromSec, 'time:relative')?.value).toBe('3.1y ago')

      const fromMs = launcherUtilities('1700000000000', { now: FIXED_NOW })
      expect(byId(fromMs, 'time:iso')?.value).toBe('2023-11-14T22:13:20.000Z')
      expect(byId(fromMs, 'time:unix-s')?.value).toBe('1700000000')
    })

    it('parses ISO dates without misinterpreting them as math subtraction and supports date math', () => {
      const dateResults = launcherUtilities('2026-12-14', { now: FIXED_NOW })
      expect(byId(dateResults, 'math:result')).toBeUndefined()
      expect(byId(dateResults, 'time:iso')?.value).toBe('2026-12-14T00:00:00.000Z')
      expect(byId(dateResults, 'time:unix-s')?.value).toBe('1797206400')

      // Invalid calendar dates do not parse as valid dates
      expect(byId(launcherUtilities('2026-02-30', { now: FIXED_NOW }), 'time:iso')).toBeUndefined()

      const plusDays = launcherUtilities('now + 7 days', { now: FIXED_NOW })
      expect(byId(plusDays, 'time:calc-iso')?.value).toBe('2026-12-21T12:00:00.000Z')

      const diff = launcherUtilities('2026-12-31 - 2026-12-14', { now: FIXED_NOW })
      expect(byId(diff, 'time:diff-days')?.value).toBe('17 days')

      const rel = launcherUtilities('in 3 hours', { now: FIXED_NOW })
      expect(byId(rel, 'time:rel-iso')?.value).toBe('2026-12-14T15:00:00.000Z')
    })

    it('explains 5-field cron expressions', () => {
      expect(byId(launcherUtilities('*/15 * * * *'), 'cron:explain')?.value).toBe(
        'Every 15 minutes',
      )
      expect(byId(launcherUtilities('0 9 * * 1-5'), 'cron:explain')?.value).toBe(
        'At 09:00 on Mon–Fri',
      )
    })
  })

  describe('JSON utilities', () => {
    it('formats, minifies, sorts keys, converts to query string, and infers TypeScript types', () => {
      const compact = '{"z":1,"a":[{"id":1,"name":"Ada"},{"id":2,"name":"Grace","admin":true}]}'
      const results = launcherUtilities(compact)

      expect(byId(results, 'json:minify')).toBeUndefined()
      expect(byId(results, 'json:pretty')?.value).toBe(JSON.stringify(JSON.parse(compact), null, 2))
      expect(byId(results, 'json:sort')?.value.indexOf('"a"')).toBeLessThan(
        byId(results, 'json:sort')?.value.indexOf('"z"') ?? -1,
      )
      expect(byId(results, 'json:types')?.value).toBe(
        [
          'type Root = {',
          '  z: number',
          '  a: Array<{',
          '    id: number',
          '    name: string',
          '    admin?: boolean',
          '  }>',
          '}',
        ].join('\n'),
      )

      const prettyInput = JSON.stringify({ host: 'localhost', port: 8080 }, null, 2)
      const prettyResults = launcherUtilities(prettyInput)
      expect(byId(prettyResults, 'json:pretty')).toBeUndefined()
      expect(byId(prettyResults, 'json:minify')?.value).toBe('{"host":"localhost","port":8080}')
      expect(byId(prettyResults, 'json:querystring')?.value).toBe('host=localhost&port=8080')
    })

    it('unescapes stringified JSON and bounds deep nesting safely', () => {
      const escaped = '"{\\"ok\\":true,\\"count\\":3}"'
      const results = launcherUtilities(escaped)
      expect(byId(results, 'json:unescape-pretty')?.value).toBe('{\n  "ok": true,\n  "count": 3\n}')

      // Deeply nested JSON (depth > 16) stays bounded without stack overflow
      const deep = '{"a":'.repeat(40) + '1' + '}'.repeat(40)
      const deepResults = launcherUtilities(deep)
      expect(byId(deepResults, 'json:types')?.value).toContain('unknown')
    })
  })

  describe('URL and Base64 utilities', () => {
    it('parses HTTP/HTTPS URLs without upgrading http:// and cleans tracking params', () => {
      const lanUrl = 'http://100.64.0.1:4123/tasks?q=hello%20world&utm_source=cli&page=2'
      const results = launcherUtilities(lanUrl)

      expect(byId(results, 'url:strip-tracking')?.value).toBe(
        'http://100.64.0.1:4123/tasks?q=hello+world&page=2',
      )
      expect(byId(results, 'url:strip-query')?.value).toBe('http://100.64.0.1:4123/tasks')
      expect(JSON.parse(byId(results, 'url:params-json')?.value ?? '{}')).toEqual({
        q: 'hello world',
        utm_source: 'cli',
        page: '2',
      })
      expect(byId(results, 'url:decode')?.value).toBe(
        'http://100.64.0.1:4123/tasks?q=hello world&utm_source=cli&page=2',
      )
    })

    it('decodes bare query strings, percent encoding, and explicit encode/decode commands', () => {
      const qs = launcherUtilities('a=1&b=hello%20world&a=2')
      expect(JSON.parse(byId(qs, 'url:query-to-json')?.value ?? '{}')).toEqual({
        a: ['1', '2'],
        b: 'hello world',
      })
      expect(byId(launcherUtilities('hello%20world%21'), 'url:decode')?.value).toBe('hello world!')
      expect(launcherUtilities('bad%ZZescape')).toEqual([])
      expect(byId(launcherUtilities('urlencode a b&c'), 'url:encode')?.value).toBe('a%20b%26c')
      expect(byId(launcherUtilities('urldecode a%20b%26c'), 'url:decode')?.value).toBe('a b&c')
    })

    it('encodes and decodes UTF-8 Base64/Base64URL while avoiding English word false positives', () => {
      const encoded = launcherUtilities('b64 hello 🌍')
      expect(byId(encoded, 'base64:encode')?.value).toBe('aGVsbG8g8J+MjQ==')
      expect(byId(encoded, 'base64:encode-url')?.value).toBe('aGVsbG8g8J-MjQ')

      expect(byId(launcherUtilities('aGVsbG8g8J+MjQ=='), 'base64:decode')?.value).toBe('hello 🌍')
      expect(byId(launcherUtilities('b64d aGVsbG8g8J-MjQ'), 'base64:decode')?.value).toBe(
        'hello 🌍',
      )

      // Unpadded Base64URL containing JSON decodes and pretty-prints
      const jsonB64 = launcherUtilities('eyJhIjoxfQ')
      expect(byId(jsonB64, 'base64:decode')?.value).toBe('{"a":1}')
      expect(byId(jsonB64, 'base64:decode-json')?.value).toBe('{\n  "a": 1\n}')

      // Plain words must not trigger Base64 decode
      for (const word of ['password', 'document', 'database', 'settings', 'TypeScript']) {
        expect(byId(launcherUtilities(word), 'base64:decode')).toBeUndefined()
      }
    })
  })

  describe('JWT inspection', () => {
    it('decodes JWT header, payload, and claim expiry relative to now', () => {
      const jwt =
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' +
        'eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyLCJleHAiOjE3OTcyOTI4MDB9.' +
        'signature_placeholder'
      const results = launcherUtilities(jwt, { now: FIXED_NOW })

      expect(JSON.parse(byId(results, 'jwt:header')?.value ?? '{}')).toEqual({
        alg: 'HS256',
        typ: 'JWT',
      })
      expect(JSON.parse(byId(results, 'jwt:payload')?.value ?? '{}')).toEqual({
        sub: '1234567890',
        name: 'John Doe',
        iat: 1516239022,
        exp: 1797292800,
      })
      expect(byId(results, 'jwt:claims')?.value).toContain('alg: HS256')
      expect(byId(results, 'jwt:claims')?.value).toContain('sub: 1234567890')
      expect(byId(results, 'jwt:claims')?.value).toContain('valid, in 12h')
      expect(byId(results, 'base64:decode')).toBeUndefined()
    })
  })

  describe('UUID, ULID, NanoID, and token utilities', () => {
    it('generates RFC 4122 UUID v4, RFC 9562 UUID v7, ULID, NanoID, and inspects pasted IDs', () => {
      const generated = launcherUtilities('uuid', { now: FIXED_NOW, randomBytes: fixedRandomBytes })
      const v4 = byId(generated, 'id:uuid-v4')?.value ?? ''
      const v7 = byId(generated, 'id:uuid-v7')?.value ?? ''
      expect(v4).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
      expect(v7).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)

      // Round-trip UUID v7 inspection recovers exact UTC timestamp
      const inspectedV7 = launcherUtilities(v7)
      expect(byId(inspectedV7, 'uuid:v7-timestamp')?.value).toBe('2026-12-14T12:00:00.000Z')
      expect(byId(inspectedV7, 'uuid:compact')?.value).toBe(v7.replace(/-/g, ''))
      expect(byId(inspectedV7, 'uuid:urn')?.value).toBe(`urn:uuid:${v7}`)

      // Round-trip ULID generation & timestamp extraction
      const ulid = byId(
        launcherUtilities('ulid', { now: FIXED_NOW, randomBytes: fixedRandomBytes }),
        'id:ulid',
      )?.value
      expect(ulid).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/)
      expect(byId(launcherUtilities(ulid!), 'ulid:iso')?.value).toBe('2026-12-14T12:00:00.000Z')

      const nanoid = byId(
        launcherUtilities('nanoid', { randomBytes: fixedRandomBytes }),
        'id:nanoid',
      )?.value
      expect(nanoid).toMatch(/^[0-9A-Za-z_-]{21}$/)

      const secret = launcherUtilities('secret', { randomBytes: fixedRandomBytes })
      expect(byId(secret, 'id:password')?.value).toHaveLength(24)
      expect(byId(secret, 'id:hex-token')?.value).toHaveLength(64)
    })
  })

  describe('color conversions and WCAG contrast', () => {
    it('converts HEX, RGB/RGBA, HSL, and OKLCH and computes WCAG contrast', () => {
      const hex = launcherUtilities('#ff6b00')
      expect(byId(hex, 'color:rgb')?.value).toBe('rgb(255, 107, 0)')
      expect(byId(hex, 'color:hsl')?.value).toBe('hsl(25, 100%, 50%)')
      const oklchStr = byId(hex, 'color:oklch')?.value ?? ''
      expect(oklchStr).toMatch(/^oklch\(\d+(?:\.\d+)?% \d+(?:\.\d+)? \d+(?:\.\d+)?\)$/)
      expect(byId(hex, 'color:contrast')?.value).toBe('White 2.86:1 (Fail) · Black 7.36:1 (AAA)')

      // Round-trip OKLCH back to HEX
      expect(byId(launcherUtilities(oklchStr), 'color:hex')?.value).toBe('#ff6b00')

      // CSS Color 4 space syntax with alpha
      const rgba = launcherUtilities('rgb(255 107 0 / 50%)')
      expect(byId(rgba, 'color:hex')?.value).toBe('#ff6b0080')
      expect(byId(rgba, 'color:rgb')?.value).toBe('rgba(255, 107, 0, 0.5)')
      expect(byId(rgba, 'color:hsl')?.value).toBe('hsla(25, 100%, 50%, 0.5)')

      // Invalid channel rejected
      expect(launcherUtilities('rgb(300, 0, 0)')).toEqual([])
    })
  })

  describe('hashing, CIDR, and HTTP status', () => {
    it('computes standard SHA-256 and CRC32 vectors synchronously without Node crypto', () => {
      expect(byId(launcherUtilities('sha256 abc'), 'hash:sha256')?.value).toBe(
        'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      )
      expect(byId(launcherUtilities('crc32 123456789'), 'hash:crc32')?.value).toBe('cbf43926')
    })

    it('calculates IPv4 CIDR ranges and looks up HTTP status codes', () => {
      const cidr = launcherUtilities('192.168.1.42/24')
      expect(byId(cidr, 'cidr:network')?.value).toBe('192.168.1.0')
      expect(byId(cidr, 'cidr:broadcast')?.value).toBe('192.168.1.255')
      expect(byId(cidr, 'cidr:mask')?.value).toBe('255.255.255.0')
      expect(byId(cidr, 'cidr:summary')?.value).toBe('192.168.1.1–192.168.1.254 (254 usable hosts)')

      expect(byId(launcherUtilities('10.0.0.1/31'), 'cidr:summary')?.value).toBe(
        '10.0.0.0–10.0.0.1 (2 usable hosts)',
      )
      expect(launcherUtilities('999.168.1.0/24')).toEqual([])

      expect(byId(launcherUtilities('http 418'), 'http:418')?.value).toContain("I'm a teapot")
      expect(byId(launcherUtilities('status 404'), 'http:404')?.value).toContain('Not Found')
    })
  })

  describe('intelligent clipboard and developer text transforms', () => {
    it('auto-converts identifier casing without triggering on plain launcher searches', () => {
      const camel = launcherUtilities('parseHTMLString')
      expect(byId(camel, 'case:camel')?.value).toBe('parseHtmlString')
      expect(byId(camel, 'case:snake')?.value).toBe('parse_html_string')
      expect(byId(camel, 'case:kebab')?.value).toBe('parse-html-string')
      expect(byId(camel, 'case:pascal')?.value).toBe('ParseHtmlString')
      expect(byId(camel, 'case:constant')?.value).toBe('PARSE_HTML_STRING')

      const plainCamel = launcherUtilities('userProfileId')
      expect(byId(plainCamel, 'case:camel')).toBeUndefined()
      expect(byId(plainCamel, 'case:snake')?.value).toBe('user_profile_id')

      // Ordinary launcher search queries stay silent
      expect(launcherUtilities('settings')).toEqual([])
      expect(launcherUtilities('open browser')).toEqual([])
      expect(launcherUtilities('fix login bug')).toEqual([])
      expect(launcherUtilities('sort out the tasks')).toEqual([])
    })

    it('handles explicit text commands, HTML entities, string escapes, ENV, CSV, and line lists', () => {
      expect(byId(launcherUtilities('slug Café & Crème!'), 'text:slug')?.value).toBe('cafe-creme')
      expect(byId(launcherUtilities('camel hello world'), 'case:camel')?.value).toBe('helloWorld')
      expect(byId(launcherUtilities('escape html <a href="x">hi</a>'), 'html:escape')?.value).toBe(
        '&lt;a href=&quot;x&quot;&gt;hi&lt;/a&gt;',
      )
      expect(byId(launcherUtilities('Tom &amp; Jerry &#x27;26'), 'html:unescape')?.value).toBe(
        "Tom & Jerry '26",
      )
      expect(byId(launcherUtilities('line1\\nline2\\u0021'), 'text:unescape')?.value).toBe(
        'line1\nline2!',
      )

      const env = launcherUtilities('# comment\nAPI_URL="http://localhost:3000"\nDEBUG=true')
      expect(JSON.parse(byId(env, 'clipboard:env-json')?.value ?? '{}')).toEqual({
        API_URL: 'http://localhost:3000',
        DEBUG: 'true',
      })

      const csv = launcherUtilities('name,role\nAda,Lead\nGrace,Staff')
      expect(JSON.parse(byId(csv, 'clipboard:table-json')?.value ?? '[]')).toEqual([
        { name: 'Ada', role: 'Lead' },
        { name: 'Grace', role: 'Staff' },
      ])

      const lines = launcherUtilities('banana\napple\nbanana\ncherry')
      expect(byId(lines, 'lines:dedupe')?.value).toBe('banana\napple\ncherry')
      expect(byId(lines, 'lines:sort')?.value).toBe('apple\nbanana\nbanana\ncherry')
      expect(byId(lines, 'lines:sort-dedupe')?.value).toBe('apple\nbanana\ncherry')
      expect(byId(lines, 'lines:join')?.value).toBe('banana, apple, banana, cherry')
      expect(byId(lines, 'lines:json-array')?.value).toBe('["banana","apple","banana","cherry"]')
    })
  })

  describe('input bounds and output contract', () => {
    it('returns empty results for blank or oversized inputs and always returns unique {id,title,value}', () => {
      expect(launcherUtilities('')).toEqual([])
      expect(launcherUtilities('   \n\t  ')).toEqual([])
      expect(launcherUtilities('a'.repeat(LAUNCHER_UTILITY_MAX_INPUT_CHARS + 1))).toEqual([])

      const sampleInputs = [
        '2 + 2',
        '100 km to mi',
        '1700000000',
        '{"a":1,"b":2}',
        '#ff6b00',
        'https://example.com?a=1&utm_source=x',
        'uuid',
        'banana\napple\nbanana',
      ]
      for (const sample of sampleInputs) {
        const out = launcherUtilities(sample, { now: FIXED_NOW, randomBytes: fixedRandomBytes })
        expect(out.length).toBeGreaterThan(0)
        const ids = new Set(out.map((item) => item.id))
        expect(ids.size).toBe(out.length)
        for (const item of out) {
          expect(Object.keys(item).sort()).toEqual(['id', 'title', 'value'])
          expect(typeof item.id).toBe('string')
          expect(typeof item.title).toBe('string')
          expect(typeof item.value).toBe('string')
          expect(item.id.length).toBeGreaterThan(0)
          expect(item.title.length).toBeGreaterThan(0)
          expect(item.value.length).toBeGreaterThan(0)
        }
      }
    })
  })
})

it('declines lossy JSON conversions even inside quoted JSON', () => {
  const json = '{"id":9007199254740999}'
  for (const input of [json, JSON.stringify(json), '['.repeat(7000) + ']'.repeat(7000)]) {
    expect(launcherUtilities(input).filter((item) => item.id.startsWith('json:'))).toEqual([])
  }
})

it('preserves prototype keys when sorting JSON and declines duplicate CSV columns', () => {
  const sorted = byId(launcherUtilities('{"z":0,"__proto__":{"a":1}}'), 'json:sort')
  expect(JSON.stringify(JSON.parse(sorted!.value))).toBe('{"__proto__":{"a":1},"z":0}')
  expect(byId(launcherUtilities('id,id\n1,2\n3,4'), 'clipboard:table-json')).toBeUndefined()
})

it.each(['sort', 'unique', 'dedupe'])('keeps every line for %s', (command) => {
  const lines = Array.from({ length: 501 }, (_, i) => String(i).padStart(3, '0'))
  const result = byId(
    launcherUtilities(command + ' ' + lines.join('\n')),
    command === 'sort' ? 'lines:sort' : 'lines:dedupe',
  )
  expect(result?.value.split('\n')).toEqual(lines)
})

it('preserves small products, microsecond boundaries and special permission bits', () => {
  expect(byId(launcherUtilities('1e-13 * 2'), 'math:result')?.value).toBe('2e-13')
  expect(byId(launcherUtilities('9007199254740999'), 'time:iso')?.value).toBe(
    new Date(9007199254740).toISOString(),
  )
  expect(byId(launcherUtilities('chmod 4755'), 'chmod:symbolic')?.value).toBe('rwsr-xr-x')
  expect(byId(launcherUtilities('chmod 7666'), 'chmod:symbolic')?.value).toBe('rwSrwSrwT')
  expect(byId(launcherUtilities('chmod 7755'), 'chmod:symbolic')?.value).toBe('rwsr-sr-t')
})

it('evaluates spaced multiplication as math instead of a cron schedule (186-b1)', () => {
  expect(byId(launcherUtilities('2 * 3 * 4'), 'math:result')?.value).toBe('24')
  expect(byId(launcherUtilities('2 * 3 * 4'), 'cron:explain')).toBeUndefined()
  expect(byId(launcherUtilities('5 * 10 * 2'), 'math:result')?.value).toBe('100')
  expect(byId(launcherUtilities('5 * 10 * 2'), 'cron:explain')).toBeUndefined()
  expect(byId(launcherUtilities('0 9 * * 1-5'), 'cron:explain')?.value).toContain('09:00')
})

it('handles out-of-range dates in date math and JWT claims without throwing (186-b2)', () => {
  expect(() => launcherUtilities('now + 99999999999 days')).not.toThrow()
  expect(() => launcherUtilities('in 99999999999 days')).not.toThrow()
  const toBase64Url = (value: string) =>
    btoa(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
  const header = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = toBase64Url(JSON.stringify({ sub: 'u1', iat: 9999999999999, exp: 9999999999999 }))
  const token = `${header}.${payload}.sig`
  const results = launcherUtilities(token)
  expect(byId(results, 'jwt:payload')?.value).toContain('"sub": "u1"')
  expect(byId(results, 'jwt:claims')?.value).toContain('out of range')
})

it('does not collide with Object.prototype keys in URL query JSON (186-b6)', () => {
  const single = byId(
    launcherUtilities('https://x.test/?constructor=1&toString=ok'),
    'url:params-json',
  )
  expect(JSON.parse(single!.value)).toEqual({ constructor: '1', toString: 'ok' })
  const multi = byId(
    launcherUtilities('https://x.test/?constructor=1&constructor=2'),
    'url:params-json',
  )
  expect(JSON.parse(multi!.value)).toEqual({ constructor: ['1', '2'] })
})
