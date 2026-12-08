"use client"

import { loadProfile, saveProfile } from "@/lib/profile"
import { flushVaultState } from "@/lib/vault-state"
import { useMemo, useState, useEffect, useRef } from "react"
import { Sidebar, type NavView } from "@/components/sidebar"
import { Topbar } from "@/components/topbar"
import { UploadArea } from "@/components/upload-area"
import { FileTable } from "@/components/file-table"
import { AccountSettings } from "@/components/account-settings"
import { DeletedFilesView } from "@/components/deleted-files-view"
import { type VaultFile, type FileType } from "@/lib/mock-data"
import { renameSessionFile, fetchUserFiles, resolveSessionFileRecords, uploadEncryptedFile, downloadSessionFile, deleteFile, type FileRecord } from "@/lib/api"
import { deriveDeterministicUUID } from "@/lib/crypto"
import { type UserSession } from "@/app/page"
import { createFolder, loadFileFolderMap, assignFileToFolder } from "@/lib/folder-store"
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
    uploadedAt: record.uploadTimestamp,
    status: record.fileStatus === "uploaded" ? "synced" : "processing",
    iv: record.iv || "",
  }
}

export function Dashboard({
  session,
  onSignOut,
}: {
  session: UserSession
  onSignOut: () => void
}) {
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
  const [view, setView] = useState<NavView>("all-files")
  const [folderDialogOpen, setFolderDialogOpen] = useState(false)
  const [folderName, setFolderName] = useState("")
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [files, setFiles] = useState<(VaultFile & { iv: string })[]>([])
  const [trashItems, setTrashItems] = useState<TrashItem[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)

  const ownerId = useMemo(() => deriveDeterministicUUID(session.email), [session.email])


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

  async function handleRename(id: string, name: string) {
    try {
      await renameSessionFile(session.token, id, name, ownerId)
      setFiles((prev) => prev.map((f) => (f.id === id ? { ...f, name } : f)))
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
    setToastMessage(msg)
    setTimeout(() => {
      setToastMessage(null)
    }, 3500)
  }

  function handleTriggerUpload() {
    fileInputRef.current?.click()
  }

  function handleCreateFolderPrompt() { setFolderDialogOpen(true) }
  function handleCreateFolder(event: React.FormEvent) {
    event.preventDefault()
    if (!folderName.trim()) return
    createFolder(session.email, folderName.trim(), "cyan")
    setFolderDialogOpen(false); setFolderName("")
    void handleRefresh()
    showToast("Folder created.")
  }

  return (
    <div className="min-h-screen flex bg-surface text-on-surface">
      {(syncError || syncPending) && <div role="status" className="fixed top-3 left-1/2 z-50 -translate-x-1/2 rounded bg-surface-container p-3 border border-outline-variant">
        {syncError ? `Changes are not saved: ${syncError}` : "Saving changes…"}
        {syncError && <button className="ml-3 underline" onClick={() => { void flushVaultState().catch(error => setSyncError(error.message)) }}>Retry</button>}
        {syncError && <button className="ml-3 underline" onClick={() => { if (window.confirm("Discard unsaved changes and sign out? Your stored files will remain.")) onSignOut() }}>Discard unsaved changes and sign out</button>}
      </div>}
      {folderDialogOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setFolderDialogOpen(false)}><form role="dialog" aria-modal="true" aria-labelledby="new-folder-title" onSubmit={handleCreateFolder} onClick={event => event.stopPropagation()} className="w-full max-w-sm space-y-4 rounded-xl border border-outline-variant bg-surface-container-low p-6"><h2 id="new-folder-title" className="text-lg font-semibold">New folder</h2><label className="block text-sm">Folder name<input autoFocus required value={folderName} onChange={event => setFolderName(event.target.value)} className="mt-2 w-full rounded-lg border border-outline-variant bg-surface-container px-3 py-2 outline-none focus:border-primary" /></label><div className="flex justify-end gap-3"><button type="button" onClick={() => setFolderDialogOpen(false)} className="rounded-lg px-4 py-2 text-sm">Cancel</button><button className="rounded-lg bg-primary px-4 py-2 text-sm text-white">Create folder</button></div></form></div>}
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-5 right-5 z-50 rounded-lg border border-primary/50 bg-primary-container/90 backdrop-blur-md px-4 py-2.5 text-on-primary-container font-label text-label-md shadow-xl animate-in fade-in slide-in-from-bottom-2">
          {toastMessage}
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
          onOpenSidebar={() => setSidebarOpen(true)} onNavigate={setView} onSignOut={signOutSafely}
          onUpload={handleTriggerUpload} onNewFolder={handleCreateFolderPrompt} />

        <main className="flex w-full max-w-7xl flex-1 flex-col gap-6 px-4 py-6 lg:px-8">
          {view === "all-files" ? (
            <>
              {/* Drag and Drop Upload Zone */}
              <UploadArea
                onUpload={handleRefresh}
                fileInputRef={fileInputRef}
                uploadFile={(file, onProgress) =>
                  uploadEncryptedFile(
                    session.token,
                    file,
                    session.kyberPublicKey,
                    ownerId,
                    session.vaultKey,
                    onProgress
                  )
                }
              />

              {/* Interactive File Table */}
              <FileTable
                files={files}
                searchQuery={search}
                userEmail={session.email}
                loading={loading}
                onDownloadFile={handleDownload}
                onDeleteFile={handleDelete}
                onRenameFile={handleRename}
                onRefresh={handleRefresh}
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
          ) : (
            <AccountSettings key={view} view={view} email={session.email} profile={profile} token={session.token}
              onSaveProfile={async value => { await saveProfile(session.email, value); setProfile(value) }}
              onPasswordChanged={signOutSafely} />
          )}
        </main>
      </div>
    </div>
  )
}
