export const MIN_PASSWORD_LENGTH = 12
const COMMON_PASSWORDS = new Set([
  'password123!', 'password1234!', 'password12345!', 'password123456!',
  'password@123', 'password@1234', 'qwerty123456!', 'qwertyuiop123!',
  'welcome1234!', 'welcome12345!', 'admin123456!', 'letmein12345!',
])
export function passwordPolicyError(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password) || !/[^a-zA-Z0-9\s]/.test(password)) {
    return "Include uppercase and lowercase letters, a number, and a symbol."
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase())) return 'Choose a less common password.'
  return null
}
