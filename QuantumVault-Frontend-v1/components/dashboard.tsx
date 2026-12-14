"use client"

import { loadProfile, saveProfile } from "@/lib/profile"
import { confirmUploadInVault, flushVaultState, readVaultValue, writeVaultValue } from "@/lib/vault-state"
import { useMemo, useState, useEffect, useRef, useCallback } from "react"
import { Sidebar, type NavView } from "@/components/sidebar"
import { Topbar } from "@/components/topbar"
import { UploadArea } from "@/components/upload-area"
import { MoveFileDialog } from "@/components/move-file-dialog"
import { FileTable } from "@/components/file-table"
import { DetailsDialog, type DetailsTarget } from "@/components/details-dialog"
import { ShareDialog, FolderShareDialog } from "@/components/share-dialog"
import { SharedView } from "@/components/shared-view"
import { ReceivedFolderBrowser } from "@/components/received-folder-browser"
import { fetchReceivedFolderManifests, fetchSentFolderIds, listFolderShares, revokeFolderManifest, type ReceivedFolderShare } from "@/lib/folder-share-api"
import { shareFolder, synchronizeFolderShares } from "@/lib/folder-share-sync"
import { AccountSettings } from "@/components/account-settings"
import { watchSessionExpiry } from "@/lib/session-expiry"
import { DeletedFilesView } from "@/components/deleted-files-view"
import { formatBytes, type VaultFile, type FileType } from "@/lib/mock-data"
import { ownedFolderSizes } from "@/lib/folder-store"
import { canDownloadShare } from "@/lib/share-permissions"
import { renameSessionFile, fetchUserFiles, resolveSessionFileRecords, uploadEncryptedFile, downloadSessionFile, previewSessionFile, deleteFile, fetchSharedFiles, fetchSentShareIds, type FileRecord, type SharedFile } from "@/lib/api"
import { deriveDeterministicUUID } from "@/lib/crypto"
import { type UserSession } from "@/app/page"
import { createFolder, loadFolders, loadFileFolderMap, assignFileToFolder, renameFolder, deleteFolder } from "@/lib/folder-store"
import {
  loadTrash,
  addToTrash,
  removeFromTrash,
  type TrashItem,
} from "@/lib/trash-store"

function inferType(name: string): FileType {
  const ext = name.split(".").pop()?.toLowerCase() ?? ""
  if (["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(ext)) return "image"
  if (["mp4", "mov", "webm", "avi"].includes(ext)) return "video"
  if (["mp3", "wav", "flac", "aac"].includes(ext)) return "audio"
  if (["zip", "rar", "tar", "gz"].includes(ext)) return "archive"
  if (["ts", "js", "tsx", "jsx", "py", "go", "rs", "json"].includes(ext)) return "code"
  return "document"
}

function mapRecordToFile(record: FileRecord): VaultFile & { iv: string } {
  const name = record.fileName || "File unavailable"
  return {
    id: record.fileId,
    name,
    type: inferType(name),
    size: record.originalSize ?? record.fileSize,
    storageSize: record.fileSize,
    mimeType: record.mimeType,
    uploadedAt: record.uploadTimestamp,
    modifiedAt: record.modifiedAt,
    status: record.fileStatus === "uploaded" ? "synced" : "processing",
    iv: record.iv || "",
  }
}

export function Dashboard({
  session,
  onSignOut,
  onSessionTokenChanged,
  onSessionExpired,
}: {
  session: UserSession
  onSignOut: () => void
  onSessionTokenChanged: (token: string) => void
  onSessionExpired: () => void
}) {
  // Return to the sign-in screen if this device's session is ended elsewhere.
  const sessionTokenRef = useRef(session.token)
  sessionTokenRef.current = session.token
  const onSessionExpiredRef = useRef(onSessionExpired)
  onSessionExpiredRef.current = onSessionExpired
  useEffect(() => watchSessionExpiry(() => sessionTokenRef.current, () => onSessionExpiredRef.current()), [])
  const [syncError, setSyncError] = useState<string | null>(null)
  const [syncPending, setSyncPending] = useState(false)
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail
      setSyncError(detail.error); setSyncPending(detail.pending)
    }
    const guard = (event: BeforeUnloadEvent) => { if (syncPending || syncError) { event.preventDefault(); event.returnValue = "" } }
    window.addEventListener("qv-vault-sync", handler)
    window.addEventListener("beforeunload", guard)
    return () => { window.removeEventListener("qv-vault-sync", handler); window.removeEventListener("beforeunload", guard) }
  }, [syncPending, syncError])
  async function signOutSafely() {
    try { await flushVaultState(); onSignOut() }
    catch (error) { setSyncError(error instanceof Error ? error.message : "Could not save changes") }
  }
  const [profile, setProfile] = useState(() => loadProfile(session.email))
  const [view, setView] = useState<NavView>("home")
  const [recentFolderMenu, setRecentFolderMenu] = useState<string | null>(null)
  const [recentFileMenu, setRecentFileMenu] = useState<string | null>(null)
  const [detailsTarget, setDetailsTarget] = useState<DetailsTarget | null>(null)
  const [homeMenuPosition, setHomeMenuPosition] = useState<{top: number; right: number; maxHeight: number; transform?: string}>({ top: 0, right: 0, maxHeight: 0 })
  function positionHomeMenu(event: React.MouseEvent<HTMLButtonElement>, height: number) {
    const rect = event.currentTarget.getBoundingClientRect()
    const below = window.innerHeight - rect.bottom - 8
    const above = rect.top - 8
    const openUp = below < height && above > below
    setHomeMenuPosition({ top: openUp ? rect.top - 2 : rect.bottom + 2, right: Math.max(8, window.innerWidth - rect.right), maxHeight: Math.max(0, openUp ? above - 2 : below - 2), transform: openUp ? "translateY(-100%)" : undefined })
  }

  const [recentFileRename, setRecentFileRename] = useState<{id: string; name: string} | null>(null)
  const [recentFileMove, setRecentFileMove] = useState<{id: string; name: string} | null>(null)
  const [shareFileId, setShareFileId] = useState<string | null>(null)
  const [shareFolderId, setShareFolderId] = useState<string | null>(null)
  const [receivedFolders, setReceivedFolders] = useState<ReceivedFolderShare[]>([])
  const [openSharedFolder, setOpenSharedFolder] = useState<ReceivedFolderShare | null>(null)
  const [folderSyncError, setFolderSyncError] = useState<string | null>(null)
  const [folderSyncRetry, setFolderSyncRetry] = useState(0)
  useEffect(() => {
    let active = true, running = false, pending = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function run() {
      if (!active) return
      if (running) { pending = true; return }
      running = true
      try {
        await synchronizeFolderShares(session.token, session.email)
        if (active) setFolderSyncError(null)
      } catch (error) {
        if (active) setFolderSyncError(error instanceof Error ? error.message : 'Could not update shared folders.')
      } finally {
        running = false
        if (active && pending) { pending = false; schedule() }
      }
    }
    function schedule() { if (timer) clearTimeout(timer); timer = setTimeout(() => void run(), 500) }
    const changed = (event: Event) => { const detail = (event as CustomEvent).detail; if (!detail.pending && !detail.error) schedule() }
    window.addEventListener('qv-vault-sync', changed)
    window.addEventListener('online', schedule)
    schedule()
    return () => { active = false; if (timer) clearTimeout(timer); window.removeEventListener('qv-vault-sync', changed); window.removeEventListener('online', schedule) }
  }, [session.email, session.token, folderSyncRetry])
  const [receivedShares, setReceivedShares] = useState<SharedFile[]>([])
  const [sentShareIds, setSentShareIds] = useState<string[]>([])
  const [sentFolderIds, setSentFolderIds] = useState<string[]>([])
  const [shareError, setShareError] = useState<string | null>(null)
  const [folderRename, setFolderRename] = useState<{id: string; name: string} | null>(null)
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [files, setFiles] = useState<(VaultFile & { iv: string })[]>([])
  const [starred, setStarred] = useState<string[]>(() => readVaultValue(`qv_starred_${session.email.toLowerCase().trim()}`, []))
  const starredRef = useRef(starred)
  const [opened, setOpened] = useState<Record<string, string>>(() => readVaultValue(`qv_recent_${session.email.toLowerCase().trim()}`, {}))
  const [trashItems, setTrashItems] = useState<TrashItem[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [toastMessage, setToastMessage] = useState<string | null>(null)
  const [storageTooltip, setStorageTooltip] = useState<{ label: string; size: number; x: number; y: number } | null>(null)
  useEffect(() => { const handler = (event: KeyboardEvent) => { if (event.key === "Escape") { setRecentFolderMenu(null); setFolderRename(null); setRecentFileMenu(null); setRecentFileRename(null); setRecentFileMove(null); setShareFileId(null) } }; window.addEventListener("keydown", handler); return () => window.removeEventListener("keydown", handler) }, [])
  const [undoItem, setUndoItem] = useState<TrashItem | null>(null)
  const [undoMove, setUndoMove] = useState<(() => void) | null>(null)
  const [preview, setPreview] = useState<{id: string; name: string; url: string; mime: string; text?: string; folderShare?: ReceivedFolderShare} | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const folderInputRef = useRef<HTMLInputElement>(null)

  const ownerId = useMemo(() => deriveDeterministicUUID(session.email), [session.email])
  const getGridThumbnail = useCallback(async (file: VaultFile) => {
    if (file.type !== "image" || file.size > 10 * 1024 * 1024) return null
    const extension = file.name.split(".").pop()?.toLowerCase() || ""
    const mime = ({png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp"} as Record<string, string>)[extension]
    if (!mime) return null
    const result = await previewSessionFile(session.token, file.id, file.name, ownerId)
    return URL.createObjectURL(new Blob([new Uint8Array(result.data)], {type: mime}))
  }, [session.token, ownerId])


  // Fetch files from DynamoDB and load local trash on mount
  useEffect(() => {
    async function loadFiles() {
      try {
        setLoading(true)
        const records = await fetchUserFiles(session.token)
        const decrypted = await resolveSessionFileRecords(records, ownerId)
        const loadedTrash = loadTrash(session.email)
        setTrashItems(loadedTrash)

        // Filter out items that are currently in trash
        const trashIdSet = new Set(loadedTrash.map((t) => t.id))
        setFiles(decrypted.filter((r) => !trashIdSet.has(r.fileId)).map(mapRecordToFile))
      } catch (error) {
        console.error("Failed to load files:", error)
      } finally {
        setLoading(false)
      }
    }
    loadFiles()
  }, [session.token, session.email, ownerId])

  const used = useMemo(() => files.reduce((sum, f) => sum + (f.storageSize ?? f.size), 0) + trashItems.reduce((sum, f) => sum + (f.storageSize ?? f.size), 0), [files, trashItems])
  const recent = useMemo(() => [...files].sort((a, b) => Math.max(Date.parse(b.uploadedAt), Date.parse(opened[b.id] || b.uploadedAt)) - Math.max(Date.parse(a.uploadedAt), Date.parse(opened[a.id] || a.uploadedAt))).slice(0, 5), [files, opened])
  const searchResults = search.trim() ? [
    ...loadFolders(session.email).filter(folder => folder.name.toLowerCase().includes(search.trim().toLowerCase())).map(folder => ({id: folder.id, name: folder.name, kind: "folder" as const})),
    ...files.filter(file => file.name.toLowerCase().includes(search.trim().toLowerCase())).map(file => ({id: file.id, name: file.name, kind: "file" as const})),
  ].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true })) : []
  function selectSearchResult(result: { id: string; kind: "file" | "folder" }) {
    setSearch("")
    if (result.kind === "folder") openFolder(result.id)
    else {
      setCurrentFolderId(loadFileFolderMap(session.email)[result.id] || null)
      setView("all-files")
    }
  }
  const folderFileMap = loadFileFolderMap(session.email)
  const trashedIds = new Set(trashItems.map(item => item.id))
  const sizesByFolder = ownedFolderSizes(loadFolders(session.email), folderFileMap, files, trashedIds)
  const recentFolders = loadFolders(session.email).filter(folder => opened[`folder:${folder.id}`]).sort((a, b) => Date.parse(opened[`folder:${b.id}`]) - Date.parse(opened[`folder:${a.id}`])).slice(0, 5)
  function openFolder(id: string | null) {
    setCurrentFolderId(id)
    if (id) {
      const recentOpened = { ...opened, [`folder:${id}`]: new Date().toISOString() }
      writeVaultValue(`qv_recent_${session.email.toLowerCase().trim()}`, recentOpened)
      setOpened(recentOpened)
      setView("all-files")
    }
  }
  const breakdown = useMemo(() => ["image", "document", "video", "other"].map(type => ({type, bytes: files.filter(file => type === "other" ? !["image", "document", "video"].includes(file.type) : file.type === type).reduce((total, file) => total + (file.storageSize ?? file.size), 0)})), [files])
  const chartColors = ["#60a5fa", "#3b82f6", "#2563eb", "#1e40af"]
  const chartTotal = breakdown.reduce((sum, item) => sum + item.bytes, 0)
  let chartOffset = 0
  function toggleStar(id: string) {
    const current = starredRef.current
    const next = current.includes(id) ? current.filter(value => value !== id) : [...current, id]
    writeVaultValue(`qv_starred_${session.email.toLowerCase().trim()}`, next)
    starredRef.current = next
    setStarred(next)
  }

  async function handleRefresh() {
    try {
      const records = await fetchUserFiles(session.token)
      const decrypted = await resolveSessionFileRecords(records, ownerId)
      const loadedTrash = loadTrash(session.email)
      const trashIdSet = new Set(loadedTrash.map((t) => t.id))
      setFiles(decrypted.filter((r) => !trashIdSet.has(r.fileId)).map(mapRecordToFile))
    } catch (error) {
      console.error("Failed to refresh files:", error)
    }
  }
  async function refreshSharing() {
    const [received, sent, receivedFolderShares, sentFolders] = await Promise.allSettled([
      fetchSharedFiles(session.token), fetchSentShareIds(session.token),
      fetchReceivedFolderManifests(session.token), fetchSentFolderIds(session.token, loadFolders(session.email)),
    ])
    if (received.status === "fulfilled") setReceivedShares(received.value)
    if (sent.status === "fulfilled") setSentShareIds(sent.value)
    if (receivedFolderShares.status === "fulfilled") setReceivedFolders(receivedFolderShares.value)
    if (sentFolders.status === "fulfilled") setSentFolderIds(sentFolders.value)
    setShareError([received, sent, receivedFolderShares, sentFolders].some(result => result.status === "rejected") ? "Some shared items could not be loaded. Please retry." : null)
  }
  useEffect(() => {if (view === "shared") void refreshSharing()}, [view, session.token])

  const [fileClipboard, setFileClipboard] = useState<{id: string; mode: "copy" | "move"} | null>(null)
  const [pasting, setPasting] = useState(false)
  const pasteLock = useRef(false)

  function queueFile(id: string, mode: "copy" | "move") {
    setFileClipboard({id, mode})
    showToast(`File ready to ${mode}. Open My Files or a folder and choose Paste.`)
  }

  async function pasteFile() {
    if (!fileClipboard || view !== "all-files" || pasteLock.current) return
    const source = files.find(file => file.id === fileClipboard.id)
    if (!source || loadTrash(session.email).some(item => item.id === source.id)) {
      setFileClipboard(null)
      showToast("This file is no longer available. Restore it from Trash first.")
      return
    }
    const destination = currentFolderId
    if (destination && !loadFolders(session.email).some(folder => folder.id === destination)) {
      showToast("This folder no longer exists.")
      return
    }
    pasteLock.current = true
    setPasting(true)
    try {
      if (fileClipboard.mode === "move") {
        if ((loadFileFolderMap(session.email)[source.id] || null) === destination) {
          showToast("This file is already in this folder.")
          return
        }
        assignFileToFolder(session.email, source.id, destination)
        await flushVaultState()
        setFileClipboard(null)
      } else {
        showToast("Copying file…")
        const result = await previewSessionFile(session.token, source.id, source.name, ownerId)
        const names = new Set(files.filter(file => (loadFileFolderMap(session.email)[file.id] || null) === destination).map(file => file.name))
        const dot = source.name.lastIndexOf(".")
        const base = dot > 0 ? source.name.slice(0, dot) : source.name
        const extension = dot > 0 ? source.name.slice(dot) : ""
        let name = source.name
        for (let count = 1; names.has(name); count++) name = `${base} (copy${count > 1 ? ` ${count}` : ""})${extension}`
        const copy = new File([new Uint8Array(result.data)], name, {type: result.mimeType})
        await uploadEncryptedFile(session.token, copy, session.kyberPublicKey, ownerId, session.vaultKey, undefined, undefined,
          id => confirmUploadInVault(id, () => {}), async id => {
            assignFileToFolder(session.email, id, destination)
            await flushVaultState()
          })
      }
      await handleRefresh()
      showToast(fileClipboard.mode === "copy" ? "File copied." : "File moved.")
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not paste this file. Please retry.")
    } finally {
      pasteLock.current = false
      setPasting(false)
    }
  }

  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null
      if (!fileClipboard || view !== "all-files" || target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]') || document.querySelector('[role="dialog"]')) return
      event.preventDefault()
      void pasteFile()
    }
    document.addEventListener("paste", paste)
    return () => document.removeEventListener("paste", paste)
  })

  async function handleDownload(id: string) {
    const file = files.find((f) => f.id === id)
    if (!file) return

    try {
      showToast(`Preparing "${file.name}" for download…`)
      await downloadSessionFile(
        session.token,
        file.id,
        file.name,
        ownerId
      )
      showToast(`"${file.name}" downloaded.`)
    } catch (error) {
      console.error("Download failed:", error)
      showToast("Could not download file. Please try again.")
    }
  }

  async function handlePreview(id: string) {
    const file = files.find(item => item.id === id)
    if (!file) return
    try {
      showToast(`Opening "${file.name}"…`)
      const result = await previewSessionFile(session.token, id, file.name, ownerId)
      const ext = file.name.split(".").pop()?.toLowerCase()
      const mime = result.mimeType !== "application/octet-stream" ? result.mimeType : ({png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", pdf: "application/pdf", txt: "text/plain"} as Record<string, string>)[ext || ""] || "application/octet-stream"
      if (!mime.startsWith("image/") && !mime.startsWith("text/") && mime !== "application/pdf") { showToast("Preview is available for images, PDFs and text files."); return }
      const recentOpened = {...opened, [file.id]: new Date().toISOString()}
      writeVaultValue(`qv_recent_${session.email.toLowerCase().trim()}`, recentOpened); setOpened(recentOpened)
      const blob = new Blob([new Uint8Array(result.data)], {type: mime})
      setPreview({id: file.id, name: file.name, mime, url: URL.createObjectURL(blob), ...(mime.startsWith("text/") ? {text: new TextDecoder().decode(result.data)} : {})})
    } catch { showToast("Could not open preview. Please try again.") }
  }
  async function handleSharedPreview(file: SharedFile) {
    const name = file.fileName || "Shared file"
    try {
      const result = await previewSessionFile(session.token, file.fileId, name, deriveDeterministicUUID(file.ownerEmail))
      const ext = name.split(".").pop()?.toLowerCase() || ""
      const mime = result.mimeType !== "application/octet-stream" ? result.mimeType : ({png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", pdf: "application/pdf", txt: "text/plain"} as Record<string, string>)[ext] || "application/octet-stream"
      if (!mime.startsWith("image/") && !mime.startsWith("text/") && mime !== "application/pdf") {showToast("Preview is available for images, PDFs and text files."); return}
      setPreview({id: file.fileId, name, mime, url: URL.createObjectURL(new Blob([new Uint8Array(result.data)], {type: mime})), ...(mime.startsWith("text/") ? {text: new TextDecoder().decode(result.data)} : {})})
    } catch {showToast("Could not open this shared file. Access may have been removed.")}
  }
  async function handleSharedDownload(file: SharedFile) {
    try {await downloadSessionFile(session.token, file.fileId, file.fileName || "Shared file", deriveDeterministicUUID(file.ownerEmail)); showToast("File downloaded.")}
    catch {showToast("Could not download this shared file. Access may have been removed.")}
  }
  async function handleFolderDownload(file: FileRecord, share: ReceivedFolderShare) {
    try { await downloadSessionFile(session.token, file.fileId, file.fileName || 'Shared file', deriveDeterministicUUID(share.ownerEmail), share.folderId); showToast('File downloaded.') }
    catch { showToast('Could not download this file. Access may have been removed.') }
  }
  async function handleFolderPreview(file: FileRecord, share: ReceivedFolderShare) {
    const name = file.fileName || 'Shared file'
    try {
      const result = await previewSessionFile(session.token, file.fileId, name, deriveDeterministicUUID(share.ownerEmail), share.folderId)
      const ext = name.split('.').pop()?.toLowerCase() || ''
      const mime = result.mimeType !== 'application/octet-stream' ? result.mimeType : ({png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf', txt: 'text/plain'} as Record<string, string>)[ext] || 'application/octet-stream'
      if (!mime.startsWith('image/') && !mime.startsWith('text/') && mime !== 'application/pdf') { showToast('Preview is available for images, PDFs and text files.'); return }
      setPreview({ id: file.fileId, name, mime, folderShare: share, url: URL.createObjectURL(new Blob([new Uint8Array(result.data)], { type: mime })), ...(mime.startsWith('text/') ? { text: new TextDecoder().decode(result.data) } : {}) })
    } catch { showToast('Could not open this file. Access may have been removed.') }
  }
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url) }, [preview])
  useEffect(() => { if (!preview) return; const close = (e: KeyboardEvent) => { if (e.key === "Escape") setPreview(null) }; window.addEventListener("keydown", close); return () => window.removeEventListener("keydown", close) }, [preview])

  async function handleRename(id: string, name: string) {
    try {
      await renameSessionFile(session.token, id, name, ownerId)
      setFiles((prev) => prev.map((f) => (f.id === id ? { ...f, name, modifiedAt: new Date().toISOString() } : f)))
      showToast(`Renamed to "${name}"`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Rename failed")
    }
  }

  // Soft delete: moves to Trash store
  async function handleDelete(id: string) {
    const fileToDelete = files.find((f) => f.id === id)
    if (!fileToDelete) return

    const folderMap = loadFileFolderMap(session.email)
    const originalFolderId = folderMap[id] || null

    const updatedTrash = addToTrash(session.email, {
      id: fileToDelete.id,
      name: fileToDelete.name,
      type: fileToDelete.type,
      size: fileToDelete.size,
      storageSize: fileToDelete.storageSize,
      uploadedAt: fileToDelete.uploadedAt,
      originalFolderId,
      iv: fileToDelete.iv,
    })

    setTrashItems(updatedTrash)
    setFiles((prev) => prev.filter((f) => f.id !== id))
    showToast(`Moved "${fileToDelete.name}" to Trash.`)
    setUndoItem(updatedTrash.find(item => item.id === id) || null)
  }

  // Restore single item from trash
  function handleRestore(item: TrashItem) {
    const restoredFile: VaultFile & { iv: string } = {
      id: item.id,
      name: item.name,
      type: item.type,
      size: item.size,
      storageSize: item.storageSize,
      uploadedAt: item.uploadedAt,
      status: "synced",
      iv: item.iv || "",
    }

    setFiles((prev) => [restoredFile, ...prev])
    if (item.originalFolderId) {
      assignFileToFolder(session.email, item.id, item.originalFolderId)
    }
    const updated = removeFromTrash(session.email, item.id)
    setTrashItems(updated)
    showToast(`Restored "${item.name}" to your files.`)
  }

  // Restore multiple items
  function handleRestoreBatch(items: TrashItem[]) {
    const restoredFiles = items.map((item) => ({
      id: item.id,
      name: item.name,
      type: item.type,
      size: item.size,
      storageSize: item.storageSize,
      uploadedAt: item.uploadedAt,
      status: "synced" as const,
      iv: item.iv || "",
    }))

    items.forEach((item) => {
      if (item.originalFolderId) {
        assignFileToFolder(session.email, item.id, item.originalFolderId)
      }
      removeFromTrash(session.email, item.id)
    })

    setFiles((prev) => [...restoredFiles, ...prev])
    setTrashItems(loadTrash(session.email))
    showToast(`Restored ${items.length} items.`)
  }

  // Permanent delete from AWS S3 & DynamoDB
  async function handlePermanentDelete(id: string) {
    try {
      await deleteFile(session.token, id)
      const updated = removeFromTrash(session.email, id)
      setTrashItems(updated)
      showToast("File removed from your vault. Retained backups follow the storage retention policy.")
    } catch (error) {
      console.error("Permanent delete failed:", error)
      showToast("Could not delete file. Please try again.")
    }
  }

  // Empty entire trash
  async function handleEmptyTrash() {
    let failed = 0
    for (const item of trashItems) {
      try {
        await deleteFile(session.token, item.id)
        removeFromTrash(session.email, item.id)
      } catch (err) {
        failed++
        console.error("Failed to purge item from AWS:", item.id, err)
      }
    }
    setTrashItems(loadTrash(session.email))
    showToast(failed ? `${failed} files could not be deleted. They remain in Trash; please retry.` : "Trash emptied.")
  }

  function showToast(msg: string) {
    setUndoItem(null)
    setUndoMove(null)
    setToastMessage(msg)
    setTimeout(() => {
      setToastMessage(null)
    }, 3500)
  }

  function handleTriggerUpload() {
    fileInputRef.current?.click()
  }

  return (
    <div className="min-h-screen flex bg-surface text-on-surface">
      {(syncError || syncPending) && <div role="status" className="fixed top-3 left-1/2 z-50 -translate-x-1/2 rounded bg-surface-container p-3 border border-outline-variant">
        {syncError ? `Changes are not saved: ${syncError}` : "Saving changes…"}
        {syncError && <button className="ml-3 underline" onClick={() => { void flushVaultState().catch(error => setSyncError(error.message)) }}>Retry</button>}
        {syncError && <button className="ml-3 underline" onClick={() => { if (window.confirm("Discard unsaved changes and sign out? Your stored files will remain.")) onSignOut() }}>Discard unsaved changes and sign out</button>}
      </div>}
      {folderSyncError && <div role="alert" className="fixed bottom-3 left-3 z-50 max-w-md rounded border border-outline-variant bg-surface-container p-3 text-sm">Shared folders could not be updated: {folderSyncError} <button className="underline" onClick={() => setFolderSyncRetry(value => value + 1)}>Retry</button></div>}
      {preview && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 sm:p-8" onClick={() => setPreview(null)}><div className="flex h-[80vh] w-full max-w-5xl flex-col rounded-xl border border-outline-variant bg-surface-container-low p-4 shadow-2xl" role="dialog" aria-modal="true" aria-label={`Preview ${preview.name}`} onClick={event => event.stopPropagation()}><div className="flex items-center justify-between gap-4 pb-4"><h2 className="min-w-0 flex-1 truncate font-medium">{preview.name}</h2>{(preview.folderShare ? canDownloadShare(preview.folderShare) : (!receivedShares.find(file => file.fileId === preview.id) || canDownloadShare(receivedShares.find(file => file.fileId === preview.id)!))) && <button onClick={() => {if (preview.folderShare) {void downloadSessionFile(session.token, preview.id, preview.name, deriveDeterministicUUID(preview.folderShare.ownerEmail), preview.folderShare.folderId).catch(() => showToast("Could not download this file.")); return} const shared = receivedShares.find(file => file.fileId === preview.id); if (shared) void handleSharedDownload(shared); else void handleDownload(preview.id)}} className="rounded bg-primary px-3 py-1">Download</button>}<button onClick={() => setPreview(null)} className="rounded border border-outline-variant px-3 py-1">Close</button></div>{preview.mime.startsWith("text/") ? <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words rounded bg-surface-container p-4 text-sm text-on-surface">{preview.text}</pre> : preview.mime === "application/pdf" ? <iframe title={preview.name} src={preview.url} className="w-full min-h-0 flex-1 rounded bg-white" /> : <img alt={preview.name} src={preview.url} className="min-h-0 flex-1 object-contain" />}</div></div>}
      {shareFileId && <ShareDialog token={session.token} fileId={shareFileId} fileName={files.find(file => file.id === shareFileId)?.name || "file"} onClose={() => setShareFileId(null)} onChanged={() => void refreshSharing()} />}
      {shareFolderId && <FolderShareDialog key={shareFolderId} folderName={loadFolders(session.email).find(folder => folder.id === shareFolderId)?.name || 'folder'} listAccess={() => listFolderShares(session.token, shareFolderId)} giveAccess={(email, expiresAt) => shareFolder(session.token, session.email, shareFolderId, email, expiresAt)} removeAccess={email => revokeFolderManifest(session.token, shareFolderId, email)} onClose={() => { setShareFolderId(null); void refreshSharing() }} />}
      {folderRename && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setFolderRename(null)}><form role="dialog" aria-modal="true" aria-label="Rename folder" className="w-full max-w-sm space-y-4 rounded-xl border border-outline-variant bg-surface-container-low p-6" onClick={event => event.stopPropagation()} onSubmit={event => {event.preventDefault(); if (!folderRename.name.trim()) return; renameFolder(session.email, folderRename.id, folderRename.name.trim()); setFolderRename(null); showToast("Folder renamed.")}}><h2 className="text-lg font-semibold">Rename folder</h2><label className="block text-sm">Folder name<input autoFocus required value={folderRename.name} onChange={event => setFolderRename({...folderRename, name: event.target.value})} className="mt-2 w-full rounded-lg border border-outline-variant bg-surface-container px-3 py-2" /></label><div className="flex justify-end gap-3"><button type="button" onClick={() => setFolderRename(null)} className="rounded-lg px-4 py-2 text-sm">Cancel</button><button className="rounded-lg bg-primary px-4 py-2 text-sm text-white">Save</button></div></form></div>}
      {recentFileRename && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setRecentFileRename(null)}><form role="dialog" aria-modal="true" aria-label="Rename file" className="w-full max-w-sm space-y-4 rounded-xl border border-outline-variant bg-surface-container-low p-6" onClick={event => event.stopPropagation()} onSubmit={event => {event.preventDefault(); if (!recentFileRename.name.trim()) return; void handleRename(recentFileRename.id, recentFileRename.name.trim()); setRecentFileRename(null)}}><h2 className="text-lg font-semibold">Rename file</h2><label className="block text-sm">File name<input autoFocus required value={recentFileRename.name} onChange={event => setRecentFileRename({...recentFileRename, name: event.target.value})} className="mt-2 w-full rounded-lg border border-outline-variant bg-surface-container px-3 py-2" /></label><div className="flex justify-end gap-3"><button type="button" onClick={() => setRecentFileRename(null)} className="rounded-lg px-4 py-2 text-sm">Cancel</button><button className="rounded-lg bg-primary px-4 py-2 text-sm text-white">Save</button></div></form></div>}
      {recentFileMove && <MoveFileDialog title={`Move “${recentFileMove.name}”`} folders={loadFolders(session.email)} onClose={() => setRecentFileMove(null)} onMove={folderId => {const previous = loadFileFolderMap(session.email)[recentFileMove.id] || null; const id = recentFileMove.id; assignFileToFolder(session.email, id, folderId); setRecentFileMove(null); showToast("File moved."); setUndoMove(() => () => {assignFileToFolder(session.email, id, previous); void handleRefresh()}); void handleRefresh()}} />}
      {/* Toast Notification */}
      {toastMessage && (
        <div role="status" className="fixed bottom-5 right-5 z-50 rounded-lg border border-primary/50 bg-primary-container/90 backdrop-blur-md px-4 py-2.5 text-on-primary-container font-label text-label-md shadow-xl animate-in fade-in slide-in-from-bottom-2">
          {toastMessage}
          {undoItem && <button className="ml-4 underline" onClick={() => { handleRestore(undoItem); setUndoItem(null) }}>Undo</button>}
          {undoMove && <button className="ml-4 underline" onClick={() => { undoMove(); setUndoMove(null); showToast("Move undone.") }}>Undo</button>}
        </div>
      )}

      {/* Navigation Sidebar */}
      <Sidebar
        view={view}
        onChange={setView}
        used={used}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />

      {/* Main Workspace Area */}
      <div className="flex-1 min-w-0 flex flex-col bg-surface">
        <Topbar search={search} onSearch={setSearch} userEmail={session.email}
          displayName={[profile.firstName, profile.lastName].filter(Boolean).join(" ")}
          onOpenSidebar={() => setSidebarOpen(true)} onNavigate={setView} onSignOut={signOutSafely} searchResults={searchResults} showSearchResults={view === "home"} onSelectResult={selectSearchResult} />

        <main className="flex w-full min-w-0 flex-1 flex-col gap-6 px-4 py-6 lg:px-8">
          {files.some(file => file.status === "processing") && <section aria-label="Interrupted uploads" className="rounded-xl border border-outline-variant bg-surface-container-low p-4">
            <h2 className="font-semibold">Uploads to finish</h2>
            <p className="text-sm text-on-surface-variant">Finish an interrupted upload, or remove it and upload the file again if it did not finish transferring.</p>
            {files.filter(file => file.status === "processing").map(file => <div key={file.id} className="flex items-center gap-3 py-2">
              <span className="min-w-0 flex-1 truncate">{file.name}</span>
              <button className="text-sm text-primary" onClick={async () => {try {await confirmUploadInVault(file.id, () => {}); await handleRefresh(); showToast("Upload finished.")} catch (error) {showToast(error instanceof Error ? error.message : "Could not finish upload. Reload and retry.")}}}>Finish upload</button>
              <button className="text-sm text-error" onClick={async () => {try {await deleteFile(session.token, file.id); await handleRefresh(); showToast("Incomplete upload removed.")} catch {showToast("Could not remove upload. Please retry.")}}}>Remove incomplete upload</button>
            </div>)}
          </section>}
          <div>
            <UploadArea hideDropZone={view !== "all-files" && view !== "home"} onUpload={handleRefresh} fileInputRef={fileInputRef} folderInputRef={folderInputRef} uploadFile={async (file, onProgress, signal) => {
              const record = await uploadEncryptedFile(session.token, file, session.kyberPublicKey, ownerId, session.vaultKey, onProgress, signal, fileId => confirmUploadInVault(fileId, () => {}), async fileId => {
              const parts = file.webkitRelativePath.split("/").slice(0, -1).filter(Boolean)
              let parent: string | null = view === "all-files" ? currentFolderId : null
              for (const name of parts) {
                const match = loadFolders(session.email).find(folder => folder.name === name && (folder.parentId ?? null) === parent)
                parent = match?.id ?? createFolder(session.email, name, "cyan", parent).id
              }
              assignFileToFolder(session.email, fileId, parent)
              await flushVaultState()
              })
              showToast(`Uploaded "${file.name}".`)
              return record
            }} />
          </div>
          {view === "home" && <>
            <section className="rounded-xl border border-outline-variant bg-surface-container-low p-5">
              <h2 className="font-semibold">Storage by type</h2>
              <div className="mt-5 flex flex-col items-center gap-6 sm:flex-row sm:items-center">
                <div className="relative flex size-44 shrink-0 items-center justify-center">
                  <svg viewBox="0 0 42 42" className="size-full -rotate-90" aria-label="Storage by file type"><circle cx="21" cy="21" r="15.9155" fill="none" stroke="var(--color-surface-container-highest)" strokeWidth="6" />{chartTotal > 0 && breakdown.map((item, index) => { const length = item.bytes / chartTotal * 100; const offset = chartOffset; chartOffset += length; const label = item.type === "image" ? "Images" : item.type === "document" ? "Documents" : item.type === "video" ? "Videos" : "Other"; return <circle key={item.type} cx="21" cy="21" r="15.9155" fill="none" stroke={chartColors[index]} strokeWidth="6" strokeDasharray={`${length} ${100 - length}`} strokeDashoffset={-offset} onPointerMove={event => setStorageTooltip({label, size: item.bytes, x: event.clientX, y: event.clientY})} onPointerLeave={() => setStorageTooltip(null)} /> })}</svg>
                  <div className="pointer-events-none absolute text-center"><p className="text-sm font-semibold">{formatBytes(chartTotal)}</p><p className="text-xs text-on-surface-variant">in files</p></div>
                  {storageTooltip && <div role="tooltip" className="pointer-events-none fixed z-50 whitespace-nowrap rounded-lg border border-outline-variant bg-surface-container-high px-3 py-1.5 text-xs text-on-surface shadow-lg" style={{left: storageTooltip.x + 12, top: storageTooltip.y - 36}}>{storageTooltip.label}: {formatBytes(storageTooltip.size)}</div>}
                </div>
                <div className="grid w-full grid-cols-2 gap-3">{breakdown.map((item, index) => <div key={item.type} className="rounded-lg bg-surface-container p-3"><p className="flex items-center gap-2 text-sm capitalize text-on-surface-variant"><span className="size-2.5 shrink-0 rounded-full" style={{backgroundColor: chartColors[index]}} />{item.type === "image" ? "Images" : item.type === "document" ? "Documents" : item.type}</p><p className="mt-1 font-medium">{formatBytes(item.bytes)}</p></div>)}</div>
              </div>
              <p className="mt-3 text-xs text-on-surface-variant">Storage in Trash: {formatBytes(trashItems.reduce((sum, item) => sum + (item.storageSize ?? item.size), 0))}</p>
            </section>
            <section className="rounded-xl border border-outline-variant bg-surface-container-low p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold">Folders</h2>
                <button className="text-sm text-secondary" onClick={() => {setCurrentFolderId(null); setView("all-files")}}>View all</button>
              </div>
              {recentFolders.length > 0 ? <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{recentFolders.map(folder => <li key={folder.id} className="relative flex min-w-0 items-center gap-1 rounded-xl border border-outline-variant bg-surface-container px-3"><button className="flex min-w-0 flex-1 items-center gap-2 py-3 text-left hover:text-secondary" onClick={() => openFolder(folder.id)}><span className="material-symbols-outlined text-secondary">folder</span><span className="min-w-0 flex-1 truncate" title={`${folder.name} · ${sizesByFolder[folder.id] == null ? "Size unavailable" : formatBytes(sizesByFolder[folder.id]!)}`}>{folder.name}</span></button><button type="button" aria-label={starred.includes(`folder:${folder.id}`) ? `Remove ${folder.name} from starred` : `Add ${folder.name} to starred`} title={starred.includes(`folder:${folder.id}`) ? "Remove from starred" : "Add to starred"} aria-pressed={starred.includes(`folder:${folder.id}`)} onClick={() => toggleStar(`folder:${folder.id}`)} className="rounded p-1 text-secondary hover:bg-surface-container"><span aria-hidden="true" className="material-symbols-outlined" style={{fontVariationSettings: starred.includes(`folder:${folder.id}`) ? "'FILL' 1" : "'FILL' 0"}}>star</span></button><button type="button" aria-label={`Options for folder ${folder.name}`} aria-expanded={recentFolderMenu === folder.id} className="rounded p-1 text-on-surface-variant hover:bg-surface-container hover:text-on-surface" onClick={event => { positionHomeMenu(event, 176); setRecentFolderMenu(recentFolderMenu === folder.id ? null : folder.id) }}><span aria-hidden="true" className="material-symbols-outlined">more_vert</span></button>{recentFolderMenu === folder.id && <><button aria-label="Close folder menu" className="fixed inset-0 z-30 cursor-default" onClick={() => setRecentFolderMenu(null)} /><div className="qv-menu fixed z-40 w-44 overflow-y-auto rounded-lg border border-outline-variant bg-surface-container-high p-1 shadow-xl" style={homeMenuPosition} data-qv-menu="true"><button type="button" className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFolderMenu(null); setDetailsTarget({kind: "folder", item: folder})}}><span aria-hidden="true" className="material-symbols-outlined mr-2 align-middle text-secondary" style={{fontSize: "16px"}}>info</span>Details</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFolderMenu(null); openFolder(folder.id)}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">folder_open</span>Open folder</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFolderMenu(null); setShareFolderId(folder.id)}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">share</span>Share</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFolderMenu(null); setFolderRename({id: folder.id, name: folder.name})}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">edit</span>Rename</button><button className="block w-full rounded px-3 py-2 text-left text-sm text-error hover:bg-surface-container" onClick={() => {deleteFolder(session.email, folder.id); setRecentFolderMenu(null); showToast("Folder deleted.")}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">delete</span>Delete folder</button></div></>}</li>)}</ul> : <p className="mt-3 text-sm text-on-surface-variant">Recently opened folders will appear here.</p>}
            </section>
            <section className="rounded-xl border border-outline-variant bg-surface-container-low p-5"><div className="flex items-center justify-between"><h2 className="text-lg font-semibold">Recent files</h2><button className="text-sm text-secondary" onClick={() => {setCurrentFolderId(null); setView("all-files")}}>View all</button></div>{loading ? <p className="mt-4 text-sm text-on-surface-variant">Loading files…</p> : recent.length ? <ul className="mt-3 divide-y divide-outline-variant">{recent.map(file => <li key={file.id} className="relative flex items-center gap-3 py-3"><span className="inline-flex h-5 min-w-9 shrink-0 items-center justify-center rounded-sm bg-surface-container-highest px-1 font-mono text-xs text-on-surface-variant">{file.name.includes(".") ? file.name.split(".").pop()?.toUpperCase().slice(0, 4) : "FILE"}</span><button className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => void handlePreview(file.id)}>{file.name}</button><span className="hidden text-xs text-on-surface-variant sm:inline">{new Date(file.uploadedAt).toLocaleDateString()}</span><span className="text-sm text-on-surface-variant">{formatBytes(file.size)}</span><button aria-label={starred.includes(file.id) ? `Remove ${file.name} from starred` : `Add ${file.name} to starred`} title={starred.includes(file.id) ? "Remove from starred" : "Add to starred"} aria-pressed={starred.includes(file.id)} onClick={() => toggleStar(file.id)} className="rounded p-1 text-secondary hover:bg-surface-container"><span aria-hidden="true" className="material-symbols-outlined" style={{fontVariationSettings: starred.includes(file.id) ? "'FILL' 1" : "'FILL' 0"}}>star</span></button><button type="button" aria-label={`Options for file ${file.name}`} aria-expanded={recentFileMenu === file.id} onClick={event => { positionHomeMenu(event, 290); setRecentFileMenu(recentFileMenu === file.id ? null : file.id) }} className="rounded p-1 text-on-surface-variant hover:bg-surface-container hover:text-on-surface"><span aria-hidden="true" className="material-symbols-outlined">more_vert</span></button>{recentFileMenu === file.id && <><button aria-label="Close file menu" className="fixed inset-0 z-30 cursor-default" onClick={() => setRecentFileMenu(null)} /><div className="qv-menu fixed z-40 w-48 overflow-y-auto rounded-lg border border-outline-variant bg-surface-container-high p-1 shadow-xl" style={homeMenuPosition} data-qv-menu="true"><button type="button" className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFileMenu(null); setDetailsTarget({kind: "file", item: file})}}><span aria-hidden="true" className="material-symbols-outlined mr-2 align-middle text-secondary" style={{fontSize: "16px"}}>info</span>Details</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFileMenu(null); void handlePreview(file.id)}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">visibility</span>Preview</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFileMenu(null); void handleDownload(file.id)}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">download</span>Download</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFileMenu(null); setShareFileId(file.id)}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">share</span>Share</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFileMenu(null); setRecentFileRename({id: file.id, name: file.name})}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">edit</span>Rename</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFileMenu(null); setRecentFileMove({id: file.id, name: file.name})}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">drive_file_move</span>Move to folder</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFileMenu(null); queueFile(file.id, "copy")}}><span aria-hidden="true" className="material-symbols-outlined mr-2 align-middle text-secondary" style={{fontSize: "16px"}}>content_copy</span>Copy</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFileMenu(null); queueFile(file.id, "move")}}><span aria-hidden="true" className="material-symbols-outlined mr-2 align-middle text-secondary" style={{fontSize: "16px"}}>content_cut</span>Cut</button><button className="block w-full rounded px-3 py-2 text-left text-sm text-error hover:bg-surface-container" onClick={() => {setRecentFileMenu(null); void handleDelete(file.id)}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">delete</span>Delete file</button></div></>}</li>)}</ul> : <div className="py-8 text-center text-sm text-on-surface-variant"><span className="material-symbols-outlined block text-3xl">folder_open</span><p className="mt-2">Your recent files will appear here.</p><button className="mt-3 text-secondary" onClick={handleTriggerUpload}>Upload files</button></div>}</section>
            <section className="rounded-xl border border-outline-variant bg-surface-container-low p-5"><h2 className="text-lg font-semibold">Starred files and folders</h2>{loadFolders(session.email).some(folder => starred.includes(`folder:${folder.id}`)) && <ul className="mt-3 divide-y divide-outline-variant">{loadFolders(session.email).filter(folder => starred.includes(`folder:${folder.id}`)).map(folder => <li key={folder.id} className="relative flex items-center gap-2"><button className="flex min-w-0 flex-1 items-center gap-3 py-3 text-left hover:text-secondary" onClick={() => openFolder(folder.id)}><span className="material-symbols-outlined text-secondary">folder</span><span className="truncate">{folder.name}</span></button><span className="text-sm text-on-surface-variant">{sizesByFolder[folder.id] == null ? "Unavailable" : formatBytes(sizesByFolder[folder.id]!)}</span><button type="button" aria-label={`Remove ${folder.name} from starred`} title="Remove from starred" aria-pressed="true" onClick={() => toggleStar(`folder:${folder.id}`)} className="rounded p-1 text-secondary hover:bg-surface-container"><span aria-hidden="true" className="material-symbols-outlined" style={{fontVariationSettings: "'FILL' 1"}}>star</span></button><button type="button" aria-label={`Options for folder ${folder.name}`} aria-expanded={recentFolderMenu === `starred:${folder.id}`} onClick={event => { positionHomeMenu(event, 176); setRecentFolderMenu(recentFolderMenu === `starred:${folder.id}` ? null : `starred:${folder.id}`) }} className="rounded p-1 text-on-surface-variant hover:bg-surface-container"><span aria-hidden="true" className="material-symbols-outlined">more_vert</span></button>{recentFolderMenu === `starred:${folder.id}` && <><button aria-label="Close folder menu" className="fixed inset-0 z-30 cursor-default" onClick={() => setRecentFolderMenu(null)} /><div className="qv-menu fixed z-40 w-44 overflow-y-auto rounded-lg border border-outline-variant bg-surface-container-high p-1 shadow-xl" style={homeMenuPosition} data-qv-menu="true"><button type="button" className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFolderMenu(null); setDetailsTarget({kind: "folder", item: folder})}}><span aria-hidden="true" className="material-symbols-outlined mr-2 align-middle text-secondary" style={{fontSize: "16px"}}>info</span>Details</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFolderMenu(null); openFolder(folder.id)}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">folder_open</span>Open folder</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFolderMenu(null); setShareFolderId(folder.id)}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">share</span>Share</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFolderMenu(null); setFolderRename({id: folder.id, name: folder.name})}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">edit</span>Rename</button><button className="block w-full rounded px-3 py-2 text-left text-sm text-error hover:bg-surface-container" onClick={() => {deleteFolder(session.email, folder.id); setRecentFolderMenu(null); showToast("Folder deleted.")}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">delete</span>Delete folder</button></div></>}</li>)}</ul>}{files.filter(file => starred.includes(file.id)).length ? <ul className={`mt-3 divide-y divide-outline-variant ${loadFolders(session.email).some(folder => starred.includes(`folder:${folder.id}`)) ? "border-t border-outline-variant" : ""}`}>{files.filter(file => starred.includes(file.id)).map(file => <li key={file.id} className="relative flex items-center gap-3 py-3"><span className="inline-flex h-5 min-w-9 shrink-0 items-center justify-center rounded-sm bg-surface-container-highest px-1 font-mono text-xs text-on-surface-variant">{file.name.includes(".") ? file.name.split(".").pop()?.toUpperCase().slice(0, 4) : "FILE"}</span><button className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => void handlePreview(file.id)}>{file.name}</button><span className="hidden text-xs text-on-surface-variant sm:inline">{new Date(file.uploadedAt).toLocaleDateString()}</span><span className="text-sm text-on-surface-variant">{formatBytes(file.size)}</span><button aria-label={starred.includes(file.id) ? `Remove ${file.name} from starred` : `Add ${file.name} to starred`} title={starred.includes(file.id) ? "Remove from starred" : "Add to starred"} aria-pressed={starred.includes(file.id)} onClick={() => toggleStar(file.id)} className="rounded p-1 text-secondary hover:bg-surface-container"><span aria-hidden="true" className="material-symbols-outlined" style={{fontVariationSettings: starred.includes(file.id) ? "'FILL' 1" : "'FILL' 0"}}>star</span></button><button type="button" aria-label={`Options for file ${file.name}`} aria-expanded={recentFileMenu === `starred:${file.id}`} onClick={event => { positionHomeMenu(event, 290); setRecentFileMenu(recentFileMenu === `starred:${file.id}` ? null : `starred:${file.id}`) }} className="rounded p-1 text-on-surface-variant hover:bg-surface-container hover:text-on-surface"><span aria-hidden="true" className="material-symbols-outlined">more_vert</span></button>{recentFileMenu === `starred:${file.id}` && <><button aria-label="Close file menu" className="fixed inset-0 z-30 cursor-default" onClick={() => setRecentFileMenu(null)} /><div className="qv-menu fixed z-40 w-48 overflow-y-auto rounded-lg border border-outline-variant bg-surface-container-high p-1 shadow-xl" style={homeMenuPosition} data-qv-menu="true"><button type="button" className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFileMenu(null); setDetailsTarget({kind: "file", item: file})}}><span aria-hidden="true" className="material-symbols-outlined mr-2 align-middle text-secondary" style={{fontSize: "16px"}}>info</span>Details</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFileMenu(null); void handlePreview(file.id)}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">visibility</span>Preview</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFileMenu(null); void handleDownload(file.id)}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">download</span>Download</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFileMenu(null); setShareFileId(file.id)}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">share</span>Share</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFileMenu(null); setRecentFileRename({id: file.id, name: file.name})}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">edit</span>Rename</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFileMenu(null); setRecentFileMove({id: file.id, name: file.name})}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">drive_file_move</span>Move to folder</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFileMenu(null); queueFile(file.id, "copy")}}><span aria-hidden="true" className="material-symbols-outlined mr-2 align-middle text-secondary" style={{fontSize: "16px"}}>content_copy</span>Copy</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setRecentFileMenu(null); queueFile(file.id, "move")}}><span aria-hidden="true" className="material-symbols-outlined mr-2 align-middle text-secondary" style={{fontSize: "16px"}}>content_cut</span>Cut</button><button className="block w-full rounded px-3 py-2 text-left text-sm text-error hover:bg-surface-container" onClick={() => {setRecentFileMenu(null); void handleDelete(file.id)}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">delete</span>Delete file</button></div></>}</li>)}</ul> : loadFolders(session.email).some(folder => starred.includes(`folder:${folder.id}`)) ? null : <div className="mt-3 text-sm text-on-surface-variant"><p>Star files and folders to keep them close at hand.</p><button className="mt-2 text-secondary" onClick={handleTriggerUpload}>Upload files</button></div>}</section>
          </>}
          {detailsTarget && <DetailsDialog folderSize={detailsTarget.kind === "folder" ? sizesByFolder[detailsTarget.item.id] : undefined} target={detailsTarget} email={session.email} folders={loadFolders(session.email)} fileFolders={loadFileFolderMap(session.email)} sharedFileIds={sentShareIds} onClose={() => setDetailsTarget(null)} />}
          {view === "shared" && (openSharedFolder ? <ReceivedFolderBrowser key={`${openSharedFolder.ownerEmail}:${openSharedFolder.folderId}`} token={session.token} share={openSharedFolder} onBack={() => {setOpenSharedFolder(null); void refreshSharing()}} onOpen={(file, share) => void handleFolderPreview(file, share)} onDownload={(file, share) => void handleFolderDownload(file, share)} /> : <SharedView token={session.token} sent={files.filter(file => sentShareIds.includes(file.id))} sentFolders={loadFolders(session.email).filter(folder => sentFolderIds.includes(folder.id))} folderSizes={sizesByFolder} received={receivedShares} folders={receivedFolders} search={search} error={shareError} onRefresh={() => void refreshSharing()} onShare={file => setShareFileId(file.id)} onShareFolder={folder => setShareFolderId(folder.id)} onOpenOwnedFolder={folder => openFolder(folder.id)} onOpen={file => void handleSharedPreview(file)} onDownload={file => void handleSharedDownload(file)} onOpenFolder={setOpenSharedFolder} />)}
          {view === "all-files" || view === "recent" || view === "starred" ? (
            <>
              {/* Interactive File Table */}
              <FileTable
                key={view}
                scope={view}
                currentFolderId={currentFolderId}
                onFolderChange={openFolder}
                files={files}
                searchQuery={search}
                userEmail={session.email}
                loading={loading}
                onClipboardFile={queueFile}
                onPaste={pasteFile}
                canPaste={!!fileClipboard && !pasting}
                pasting={pasting}
                onDownloadFile={handleDownload}
                onPreviewFile={handlePreview}
                getGridThumbnail={getGridThumbnail}
                starred={starred}
                opened={opened}
                onToggleStar={toggleStar}
                onUpload={handleTriggerUpload}
                onShareFile={setShareFileId}
                onShareFolder={setShareFolderId}
                onMoveFiles={(ids, folderId) => {
                  const previous = loadFileFolderMap(session.email)
                  for (const id of ids) assignFileToFolder(session.email, id, folderId)
                  showToast(ids.length === 1 ? "File moved." : `${ids.length} files moved.`)
                  setUndoMove(() => () => { for (const id of ids) assignFileToFolder(session.email, id, previous[id] || null); void handleRefresh() })
                  void handleRefresh()
                }}
                onDeleteFile={handleDelete}
                onRenameFile={handleRename}
                onRefresh={handleRefresh}
                onDetails={setDetailsTarget}
              />
            </>
          ) : view === "deleted-files" ? (
            <DeletedFilesView
              trashItems={trashItems}
              userEmail={session.email}
              onRestore={handleRestore}
              onPermanentDelete={handlePermanentDelete}
              onRestoreBatch={handleRestoreBatch}
              onEmptyTrash={handleEmptyTrash}
            />
          ) : view === "settings" || view === "profile" ? (
            <AccountSettings key={view} view={view} email={session.email} profile={profile} token={session.token} used={used} breakdown={breakdown}
              onSaveProfile={async value => { await saveProfile(session.email, value); setProfile(value) }}
              onSessionTokenChanged={token => { sessionTokenRef.current = token; onSessionTokenChanged(token) }} onAccountDeleted={onSignOut} />
          ) : null}
        </main>
      </div>
    </div>
  )
}
