import { readVaultValue, writeVaultValue } from "./vault-state"
import { type FileType, type VaultFile } from "@/lib/mock-data"
import { type Folder } from "@/lib/folder-store"

export interface TrashItem {
  id: string
  name: string
  type: FileType
  size: number
  storageSize?: number
  uploadedAt: string
  deletedAt: string
  originalFolderId?: string | null
  iv?: string
  kind?: "folder"
  folders?: Folder[]
  files?: (VaultFile & { iv: string })[]
}

function getTrashKey(email: string): string {
  return `qv_trash_${email.toLowerCase().trim()}`
}

export function loadTrash(email: string): TrashItem[] {
  if (typeof window === "undefined") return []
  try {
    return readVaultValue<TrashItem[]>(getTrashKey(email), [])
  } catch (e) {
    console.error("Failed to load trash from localStorage:", e)
    return []
  }
}

export function saveTrash(email: string, items: TrashItem[]): void {
  if (typeof window === "undefined") return
  try {
    writeVaultValue(getTrashKey(email), items)
  } catch (e) {
    throw e
  }
}

export function addToTrash(email: string, item: Omit<TrashItem, "deletedAt">): TrashItem[] {
  const current = loadTrash(email)
  const newItem: TrashItem = {
    ...item,
    deletedAt: new Date().toISOString(),
  }
  // Avoid duplicate entries
  const filtered = current.filter((t) => t.id !== item.id)
  const updated = [newItem, ...filtered]
  saveTrash(email, updated)
  return updated
}

export function removeFromTrash(email: string, id: string): TrashItem[] {
  const current = loadTrash(email)
  const updated = current.filter((t) => t.id !== id)
  saveTrash(email, updated)
  return updated
}

export function emptyTrash(email: string): void {
  if (typeof window === "undefined") return
  try {
    writeVaultValue(getTrashKey(email), [])
  } catch (e) {
    throw e
  }
}

/** Include files contained in trashed folders when filtering the active vault. */
export function trashFileIds(items: TrashItem[]): Set<string> {
  return new Set(items.flatMap(item => item.kind === "folder" ? (item.files || []).map(file => file.id) : [item.id]))
}
