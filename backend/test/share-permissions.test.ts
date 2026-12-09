import { effectivePermission, permissionAllows } from '../lambdas/share-permissions';
it('preserves downloads for legacy shares', () => {
  expect(effectivePermission({permission: 'view'})).toBe('view_download');
  expect(permissionAllows({permission: 'view'}, 'download')).toBe(true);
});
it('enforces view-only, download, expiry and unknown versions', () => {
  expect(permissionAllows({permissionVersion: 2, permission: 'view'}, 'download')).toBe(false);
  expect(permissionAllows({permissionVersion: 2, permission: 'view_download'}, 'download')).toBe(true);
  expect(permissionAllows({permissionVersion: 2, permission: 'edit_download'}, 'download')).toBe(true);
  expect(permissionAllows({permissionVersion: 2, permission: 'view_download', expiresAt: 10}, 'download', 10)).toBe(false);
  expect(permissionAllows({permissionVersion: 99, permission: 'view_download'}, 'preview')).toBe(false);
});
