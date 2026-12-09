export type SharePermission = 'view' | 'view_download' | 'edit_download'
export type SharePermissionRecord = { permission?: SharePermission; permissionVersion?: number }

/** Old shares labeled view included downloads. Unknown versions fail closed. */
export function canDownloadShare(share: SharePermissionRecord): boolean {
  if (share.permissionVersion == null) return share.permission == null || share.permission === 'view'
  return share.permissionVersion === 2 && (share.permission === 'view_download' || share.permission === 'edit_download')
}
