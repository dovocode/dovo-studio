import { describe, expect, it } from 'vite-plus/test'
import { userErrorMessage } from './error-message'

const message = (error: unknown) => userErrorMessage(error, (text) => text)

describe('userErrorMessage', () => {
  it('keeps a readable message and removes the error class name', () => {
    expect(message(new Error('The branch is protected.'))).toBe('The branch is protected.')
    expect(message('TypeError: The branch is protected.')).toBe('The branch is protected.')
  })

  it('shows the root cause of a rejected native call', () => {
    expect(
      message(
        new Error(
          "Call to function 'ExpoSharing.shareAsync' has been rejected.\n→ Caused by: Another share request is being processed now.",
        ),
      ),
    ).toBe('Another share request is being processed now.')
  })

  it('explains a failed request instead of showing the platform text', () => {
    const expected = 'Could not reach the computer. Check the connection and try again.'
    expect(message(new TypeError('Network request failed'))).toBe(expected)
    expect(message(new TypeError('Failed to fetch'))).toBe(expected)
  })

  it('gives a next step when the failure has no text', () => {
    for (const error of [{}, undefined, null, new Error('')])
      expect(message(error)).toBe('Something went wrong. Try again.')
  })
})
