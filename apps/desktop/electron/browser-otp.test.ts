import { describe, expect, it } from 'vite-plus/test'
import {
  extractOtpCandidatesFromPage,
  extractOtpCode,
  findRecentOtpCodes,
  shouldAutoScanTabForOtp,
} from './browser-otp.js'

describe('browser-otp', () => {
  it('extracts EN and NL OTP codes across pure, prefixed, grouped, and sentence formats', () => {
    for (const message of [
      'Shipping 12345678',
      'Shopping cart 1250',
      'Postcode 1012 AB',
      '1250 postcode',
    ]) {
      expect(extractOtpCode(message)).toBeUndefined()
    }
    for (const host of ['webmail.example.com', 'mail.zoho.com', 'roundcube.example.nl']) {
      expect(shouldAutoScanTabForOtp('https://' + host, 'Inbox')).toBe(true)
    }
    expect(extractOtpCode('482910')).toBe('482910')
    expect(extractOtpCode('123 456')).toBe('123456')
    expect(extractOtpCode('12-34-56')).toBe('123456')
    expect(extractOtpCode('G-482910')).toBe('482910')
    expect(extractOtpCode('FB-991024')).toBe('991024')
    expect(extractOtpCode('#774120')).toBe('774120')
    expect(extractOtpCode('G-482910 is your Google verification code.')).toBe('482910')
    expect(extractOtpCode('Your Apple Account code is: 814 290. Do not share.')).toBe('814290')
    expect(extractOtpCode('482910 is your verification code for GitHub')).toBe('482910')
    expect(extractOtpCode('482 910 is uw verificatiecode voor ABN AMRO')).toBe('482910')
    expect(extractOtpCode('Gebruik bevestigingscode 9021-44 om in te loggen')).toBe('902144')
    expect(extractOtpCode('Uw eenmalige code: 7319')).toBe('7319')

    expect(extractOtpCode('See you at 14:30 tomorrow')).toBeUndefined()
    expect(extractOtpCode('Order total is 1250 euros for the chair')).toBeUndefined()
    expect(extractOtpCode('')).toBeUndefined()
  })

  it('extracts page OTPs only when explicit OTP keywords or prefixes are present', () => {
    expect(
      extractOtpCandidatesFromPage(
        'Inbox (3) - Gmail',
        'Welcome back!\nOrder #123456 shipped.\nYour verification code is 849 201 for GitHub.\nG-771204 is your Google code.',
      ),
    ).toEqual(['771204', '849201'])

    expect(
      extractOtpCandidatesFromPage(
        'Quarterly Report 2026',
        'Revenue reached 482910 dollars across 123456 active seats.',
      ),
    ).toEqual([])
  })

  it('identifies webmail tabs and OTP titles for automatic scanning', () => {
    expect(shouldAutoScanTabForOtp('https://mail.google.com/mail/u/0/#inbox', 'Inbox')).toBe(true)
    expect(shouldAutoScanTabForOtp('https://app.fastmail.com/mail/Inbox', 'Fastmail')).toBe(true)
    expect(
      shouldAutoScanTabForOtp('https://example.com/notice', 'Your verification code is 482910'),
    ).toBe(true)
    expect(shouldAutoScanTabForOtp('https://github.com/dovocode/dovo-studio', 'GitHub')).toBe(false)
  })

  it('deduplicates OTP candidates across clipboard, synced clips, and browser tabs', () => {
    expect(
      findRecentOtpCodes([
        { text: 'Not a code', label: 'Clipboard' },
        { text: '482 910 is uw verificatiecode', label: 'Synced (MacBook)' },
        { text: '482910', label: 'From mail.google.com' },
        { text: 'G-771204', label: 'From mail.google.com' },
      ]),
    ).toEqual([
      { code: '482910', label: 'Synced (MacBook)' },
      { code: '771204', label: 'From mail.google.com' },
    ])
  })
})
