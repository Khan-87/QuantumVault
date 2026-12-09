import { describe, expect, it } from 'vitest'
import { passwordPolicyError } from './password-policy'

describe('password requirements', () => {
  it('requires at least 12 characters', () => {
    expect(passwordPolicyError('Abcdefg1!')).toContain('12')
  })
  it('requires uppercase, lowercase, a number, and a symbol', () => {
    for (const password of ['lowercase123!', 'UPPERCASE123!', 'NoNumbersHere!', 'NoSymbolsHere123']) {
      expect(passwordPolicyError(password)).not.toBeNull()
    }
  })
  it('rejects known common examples and accepts a stronger passphrase', () => {
    expect(passwordPolicyError('Password123!')).toBe('Choose a less common password.')
    expect(passwordPolicyError('Violet!River7Stone')).toBeNull()
  })
})
