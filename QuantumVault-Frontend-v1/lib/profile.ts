import { flushVaultState, readVaultValue, writeVaultValue } from './vault-state'
export type Profile = { firstName: string; lastName: string }
const key = (email: string) => `qv_profile_${email.trim().toLowerCase()}`
export function loadProfile(email: string): Profile { return readVaultValue<Profile>(key(email), { firstName: '', lastName: '' }) }
export async function saveProfile(email: string, profile: Profile): Promise<void> {
  const firstName = profile.firstName.trim(), lastName = profile.lastName.trim()
  if (!firstName || !lastName || firstName.length > 80 || lastName.length > 80) throw new Error('Enter a first and last name, each under 80 characters.')
  writeVaultValue(key(email), { firstName, lastName })
  await flushVaultState()
}
