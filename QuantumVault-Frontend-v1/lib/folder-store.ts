import { readVaultValue, writeVaultValue } from "./vault-state"
export type FolderColor = "emerald" | "cyan" | "violet" | "amber" | "rose"

export interface Folder {
  id: string
  name: string
  color: FolderColor
  createdAt: string
  updatedAt: string
  parentId?: string | null
}

export interface ColorConfig {
  id: FolderColor
  label: string
  hex: string
  bg: string
  border: string
  text: string
  badge: string
  ring: string
  gradient: string
}

export const FOLDER_COLORS: Record<FolderColor, ColorConfig> = {
  emerald: {
    id: "emerald",
    label: "Emerald",
    hex: "#10b981",
    bg: "bg-emerald-500/10 hover:bg-emerald-500/15",
    border: "border-emerald-500/30 hover:border-emerald-500/50",
    text: "text-emerald-400",
    badge: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    ring: "ring-emerald-500",
    gradient: "from-emerald-500/20 via-emerald-500/5 to-transparent",
  },
  cyan: {
    id: "cyan",
    label: "Cyber Cyan",
    hex: "#06b6d4",
    bg: "bg-cyan-500/10 hover:bg-cyan-500/15",
    border: "border-cyan-500/30 hover:border-cyan-500/50",
    text: "text-cyan-400",
    badge: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
    ring: "ring-cyan-500",
    gradient: "from-cyan-500/20 via-cyan-500/5 to-transparent",
  },
  violet: {
    id: "violet",
    label: "Neon Violet",
    hex: "#a855f7",
    bg: "bg-purple-500/10 hover:bg-purple-500/15",
    border: "border-purple-500/30 hover:border-purple-500/50",
    text: "text-purple-400",
    badge: "bg-purple-500/15 text-purple-300 border-purple-500/30",
    ring: "ring-purple-500",
    gradient: "from-purple-500/20 via-purple-500/5 to-transparent",
  },
  amber: {
    id: "amber",
    label: "Warm Amber",
    hex: "#f59e0b",
    bg: "bg-amber-500/10 hover:bg-amber-500/15",
    border: "border-amber-500/30 hover:border-amber-500/50",
    text: "text-amber-400",
    badge: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    ring: "ring-amber-500",
    gradient: "from-amber-500/20 via-amber-500/5 to-transparent",
  },
  rose: {
    id: "rose",
    label: "Crimson Rose",
    hex: "#f43f5e",
    bg: "bg-rose-500/10 hover:bg-rose-500/15",
    border: "border-rose-500/30 hover:border-rose-500/50",
    text: "text-rose-400",
    badge: "bg-rose-500/15 text-rose-300 border-rose-500/30",
    ring: "ring-rose-500",
    gradient: "from-rose-500/20 via-rose-500/5 to-transparent",
  },
}

export const COLOR_LIST: FolderColor[] = ["emerald", "cyan", "violet", "amber", "rose"]

function getFolderKey(email: string): string {
  return `qv_folders_${email.toLowerCase().trim()}`
}

function getMappingKey(email: string): string {
  return `qv_file_folder_map_${email.toLowerCase().trim()}`
}

export function loadFolders(email: string): Folder[] {
  if (typeof window === "undefined") return []
  try {
    return readVaultValue<Folder[]>(getFolderKey(email), [])
  } catch (e) {
    console.error("Failed to load folders from localStorage:", e)
    return []
  }
}

export function saveFolders(email: string, folders: Folder[]): void {
  if (typeof window === "undefined") return
  try {
    writeVaultValue(getFolderKey(email), folders)
  } catch (e) {
    throw e
  }
}

export function loadFileFolderMap(email: string): Record<string, string> {
  if (typeof window === "undefined") return {}
  try {
    return readVaultValue<Record<string, string>>(getMappingKey(email), {})
  } catch (e) {
    console.error("Failed to load file-folder map:", e)
    return {}
  }
}

export function saveFileFolderMap(email: string, map: Record<string, string>): void {
  if (typeof window === "undefined") return
  try {
    writeVaultValue(getMappingKey(email), map)
  } catch (e) {
    throw e
  }
}

export function createFolder(email: string, name: string, color: FolderColor, parentId: string | null = null): Folder {
  const folders = loadFolders(email)
  const newFolder: Folder = {
    id: crypto.randomUUID(),
    name: name.trim(),
    color,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    parentId,
  }
  folders.push(newFolder)
  saveFolders(email, folders)
  return newFolder
}

export function renameFolder(email: string, folderId: string, newName: string): Folder[] {
  const folders = loadFolders(email)
  const updated = folders.map((f) =>
    f.id === folderId ? { ...f, name: newName.trim(), updatedAt: new Date().toISOString() } : f
  )
  saveFolders(email, updated)
  return updated
}

export function changeFolderColor(email: string, folderId: string, newColor: FolderColor): Folder[] {
  const folders = loadFolders(email)
  const updated = folders.map((f) =>
    f.id === folderId ? { ...f, color: newColor, updatedAt: new Date().toISOString() } : f
  )
  saveFolders(email, updated)
  return updated
}

export function deleteFolder(email: string, folderId: string): Folder[] {
  const folders = loadFolders(email)
  const parentId = folders.find(f => f.id === folderId)?.parentId ?? null
  const updated = folders.filter((f) => f.id !== folderId).map(f => f.parentId === folderId ? { ...f, parentId } : f)
  saveFolders(email, updated)

  // Unassign files that were in this folder
  const map = loadFileFolderMap(email)
  let changed = false
  for (const [fileId, assignedFolderId] of Object.entries(map)) {
    if (assignedFolderId === folderId) {
      if (parentId) map[fileId] = parentId
      else delete map[fileId]
      changed = true
    }
  }
  if (changed) saveFileFolderMap(email, map)

  return updated
}

export function assignFileToFolder(email: string, fileId: string, folderId: string | null): Record<string, string> {
  const map = loadFileFolderMap(email)
  if (folderId) {
    map[fileId] = folderId
  } else {
    delete map[fileId]
  }
  saveFileFolderMap(email, map)
  return { ...map }
}

export function assignBatchFilesToFolder(email: string, fileIds: string[], folderId: string | null): Record<string, string> {
  const map = loadFileFolderMap(email)
  for (const fileId of fileIds) {
    if (folderId) {
      map[fileId] = folderId
    } else {
      delete map[fileId]
    }
  }
  saveFileFolderMap(email, map)
  return { ...map }
}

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
