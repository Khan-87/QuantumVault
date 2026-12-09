import { expect, it } from 'vitest'
import { canDownloadShare } from './share-permissions'

it('preserves existing download access and hides download for view-only shares', () => {
  expect(canDownloadShare({permission: 'view'})).toBe(true)
  expect(canDownloadShare({})).toBe(true)
  expect(canDownloadShare({permissionVersion: 2, permission: 'view'})).toBe(false)
  expect(canDownloadShare({permissionVersion: 2, permission: 'view_download'})).toBe(true)
  expect(canDownloadShare({permissionVersion: 2, permission: 'edit_download'})).toBe(true)
  expect(canDownloadShare({permissionVersion: 3, permission: 'edit_download'})).toBe(false)
})
