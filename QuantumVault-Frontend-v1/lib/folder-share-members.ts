import { type Folder } from './folder-store'

/** Resolve a shared folder's current subtree without exposing unrelated files. */
export function folderShareMembers(rootId: string, folders: Folder[], fileFolderMap: Record<string, string>) {
  if (!folders.some(folder => folder.id === rootId)) throw new Error('Folder not found')
  const children = new Map<string, string[]>()
  for (const folder of folders) {
    if (!folder.parentId) continue
    const siblings = children.get(folder.parentId) || []
    siblings.push(folder.id)
    children.set(folder.parentId, siblings)
  }
  const included = new Set<string>()
  const pending = [rootId]
  while (pending.length) {
    const id = pending.pop()!
    if (included.has(id)) continue
    included.add(id)
    pending.push(...(children.get(id) || []))
  }
  const fileFolders = Object.fromEntries(Object.entries(fileFolderMap).filter(([, folderId]) => included.has(folderId)))
  return {
    folders: folders.filter(folder => included.has(folder.id)),
    fileIds: Object.keys(fileFolders),
    fileFolders,
  }
}
