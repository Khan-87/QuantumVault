import type { Folder } from './folder-store'

/** Sum original file sizes into their folders and ancestors. Null means incomplete. */
export function folderSizes(folders: Folder[], fileFolders: Record<string, string>, sizes: Record<string, number | null>): Record<string, number | null> {
  const parents = new Map(folders.map(folder => [folder.id, folder.parentId]))
  const totals: Record<string, number | null> = Object.fromEntries(folders.map(folder => [folder.id, 0]))
  for (const [fileId, start] of Object.entries(fileFolders)) {
    let id: string | null | undefined = start
    const seen = new Set<string>()
    const size = sizes[fileId]
    while (id && parents.has(id) && !seen.has(id)) {
      seen.add(id)
      totals[id] = totals[id] === null || size == null || !Number.isFinite(size) || size < 0 ? null : totals[id]! + size
      id = parents.get(id)
    }
  }
  return totals
}

/** Calculate owned-folder totals using only files currently in the active vault. */
export function ownedFolderSizes(
  folders: Folder[],
  fileFolders: Record<string, string>,
  files: ReadonlyArray<{id: string; size: number | null}>,
  trashedIds: ReadonlySet<string>,
): Record<string, number | null> {
  const activeFiles = files.filter(file => !trashedIds.has(file.id))
  const activeLocations = Object.fromEntries(
    activeFiles.filter(file => fileFolders[file.id]).map(file => [file.id, fileFolders[file.id]]),
  )
  const sizes = Object.fromEntries(activeFiles.map(file => [file.id, file.size]))
  return folderSizes(folders, activeLocations, sizes)
}
