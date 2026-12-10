/** Version 2 separates preview from downloads. */
export type SharePermission = 'view' | 'view_download' | 'edit_download';
export type ShareAction = 'preview' | 'download';

/** Older records use 'view' to mean both preview and download. */
export function effectivePermission(record: { permission?: unknown; permissionVersion?: unknown }): SharePermission | null {
  if (record.permissionVersion == null && (record.permission == null || record.permission === 'view')) return 'view_download';
  if (record.permissionVersion !== 2) return null;
  return record.permission === 'view' || record.permission === 'view_download' || record.permission === 'edit_download' ? record.permission : null;
}

export function permissionAllows(record: { permission?: unknown; permissionVersion?: unknown; expiresAt?: unknown }, action: ShareAction, now = Date.now()): boolean {
  if (record.expiresAt != null && (!Number.isSafeInteger(record.expiresAt) || (record.expiresAt as number) <= now)) return false;
  const permission = effectivePermission(record);
  if (!permission) return false;
  if (action === 'preview') return true;
  if (action === 'download') return permission !== 'view';
  return false;
}
