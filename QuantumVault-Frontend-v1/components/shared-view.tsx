"use client"
import { useEffect, useMemo, useState } from "react"
import { formatBytes, type VaultFile } from "@/lib/mock-data"
import { type SharedFile } from "@/lib/api"
import { fetchFolderFileRecord, type ReceivedFolderShare } from "@/lib/folder-share-api"
import { folderSizes } from "@/lib/folder-store"
import { canDownloadShare } from "@/lib/share-permissions"
import { compareFoldersFirst, type SortDirection, type SortField } from "@/lib/sort-items"
import type { Folder } from "@/lib/folder-store"

type Row =
  | {kind: "owned-folder"; folder: Folder; name: string; size: number | null | undefined}
  | {kind: "received-folder"; share: ReceivedFolderShare; name: string; size: number | null | undefined}
  | {kind: "owned-file"; file: VaultFile; name: string; size: number}
  | {kind: "received-file"; file: SharedFile; name: string; size: number}

export function SharedView({ token, sent, sentFolders, folderSizes: ownedFolderSizes, received, folders = [], search, error, onRefresh, onShare, onShareFolder, onOpenOwnedFolder, onOpen, onDownload, onOpenFolder }: {
  token: string; sent: VaultFile[]; sentFolders: Folder[]; folderSizes: Record<string, number | null>; received: SharedFile[]; folders?: ReceivedFolderShare[]; search: string; error: string | null; onRefresh: () => void; onShare: (file: VaultFile) => void; onShareFolder: (folder: Folder) => void; onOpenOwnedFolder: (folder: Folder) => void; onOpen: (file: SharedFile) => void; onDownload: (file: SharedFile) => void; onOpenFolder?: (folder: ReceivedFolderShare) => void
}) {
  const [tab, setTab] = useState<"sent" | "received">("sent")
  const [sortField, setSortField] = useState<SortField | null>(null)
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc")
  function sortBy(field: SortField) { if (sortField === field) setSortDirection(value => value === "asc" ? "desc" : "asc"); else {setSortField(field); setSortDirection(field === "name" ? "asc" : "desc")} }
  const [receivedSizes, setReceivedSizes] = useState<Record<string, number | null>>({})
  useEffect(() => {
    if (tab !== "received") return
    let active = true
    setReceivedSizes({})
    void Promise.all(folders.map(async share => {
      const entries = await Promise.all(share.manifest.fileIds.map(async id => {
        try { const file = await fetchFolderFileRecord(token, share, id); return [id, file.originalSize ?? file.fileSize] as const }
        catch { return [id, null] as const }
      }))
      const locations = Object.fromEntries(share.manifest.fileIds.map(id => [id, share.manifest.fileFolders?.[id] || share.folderId]))
      return [`${share.ownerEmail}:${share.folderId}`, folderSizes(share.manifest.folders, locations, Object.fromEntries(entries))[share.folderId] ?? null] as const
    })).then(entries => { if (active) setReceivedSizes(Object.fromEntries(entries)) })
    return () => {active = false}
  }, [tab, token, folders])
  const rows = useMemo(() => {
    const result: Row[] = tab === "sent"
      ? [...sentFolders.map(folder => ({kind: "owned-folder" as const, folder, name: folder.name, size: ownedFolderSizes[folder.id]})), ...sent.map(file => ({kind: "owned-file" as const, file, name: file.name, size: file.size}))]
      : [...folders.map(share => ({kind: "received-folder" as const, share, name: share.manifest.folders.find(folder => folder.id === share.folderId)?.name || "Folder", size: receivedSizes[`${share.ownerEmail}:${share.folderId}`]})), ...received.map(file => ({kind: "received-file" as const, file, name: file.fileName || "File unavailable", size: file.originalSize ?? file.fileSize}))]
    const filtered = result.filter(row => row.name.toLowerCase().includes(search.toLowerCase()))
    return sortField ? filtered.sort((a, b) => compareFoldersFirst({...a, modified: "", isFolder: a.kind.endsWith("folder")}, {...b, modified: "", isFolder: b.kind.endsWith("folder")}, sortField, sortDirection)) : filtered
  }, [tab, sentFolders, sent, ownedFolderSizes, folders, received, receivedSizes, search, sortField, sortDirection])
  return <section className="space-y-4"><h1 className="text-2xl font-semibold">Shared</h1><div className="flex gap-4 border-b border-outline-variant"><button className={`p-2 ${tab === "sent" ? "border-b-2 border-primary text-secondary" : ""}`} onClick={() => setTab("sent")}>Shared by me</button><button className={`p-2 ${tab === "received" ? "border-b-2 border-primary text-secondary" : ""}`} onClick={() => setTab("received")}>Shared with me</button></div>{error && <div role="alert" className="rounded-xl border border-outline-variant bg-surface-container-low p-5 text-sm">{error}<button className="ml-3 text-secondary underline" onClick={onRefresh}>Retry</button></div>}{rows.length === 0 ? <div className="rounded-xl border border-outline-variant bg-surface-container-low p-10 text-center text-on-surface-variant"><span className="material-symbols-outlined text-3xl">group</span><p className="mt-2">{tab === "sent" ? "Files and folders you share will appear here." : "Files and folders shared with you will appear here."}</p></div> : <div className="overflow-x-auto rounded-xl border border-outline-variant bg-surface-container-low"><table className="w-full text-left text-sm"><thead><tr className="border-b border-outline-variant"><th scope="col" aria-sort={sortField === "name" ? (sortDirection === "asc" ? "ascending" : "descending") : "none"} className="p-3"><button type="button" className="inline-flex items-center gap-1.5" onClick={() => sortBy("name")}>Name {sortField === "name" && <span aria-hidden="true">{sortDirection === "desc" ? "↓" : "↑"}</span>}</button></th><th scope="col" className="p-3">Owner</th><th scope="col" aria-sort={sortField === "size" ? (sortDirection === "asc" ? "ascending" : "descending") : "none"} className="p-3"><button type="button" className="inline-flex items-center gap-1.5" onClick={() => sortBy("size")}>Size {sortField === "size" && <span aria-hidden="true">{sortDirection === "desc" ? "↓" : "↑"}</span>}</button></th><th scope="col" className="p-3">Actions</th></tr></thead><tbody className="divide-y divide-outline-variant">{rows.map(row => {
    if (row.kind === "owned-folder") return <tr key={`owned-folder:${row.folder.id}`}><td className="p-3"><button className="inline-flex items-center gap-2 text-secondary" onClick={() => onOpenOwnedFolder(row.folder)}><span aria-hidden="true" className="material-symbols-outlined">folder</span>{row.name}</button></td><td className="p-3">Me</td><td className="p-3">{row.size == null ? "Unavailable" : formatBytes(row.size)}</td><td className="p-3"><button className="text-secondary" onClick={() => onShareFolder(row.folder)}>Manage access</button></td></tr>
    if (row.kind === "received-folder") return <tr key={`${row.share.ownerEmail}:${row.share.folderId}`}><td className="p-3"><button className="inline-flex items-center gap-2 text-secondary" onClick={() => onOpenFolder?.(row.share)}><span aria-hidden="true" className="material-symbols-outlined">folder</span>{row.name}</button></td><td className="p-3">{row.share.ownerEmail}</td><td className="p-3">{row.size === undefined ? "Loading…" : row.size === null ? "Unavailable" : formatBytes(row.size)}</td><td className="p-3"><button className="text-secondary" onClick={() => onOpenFolder?.(row.share)}>Open folder</button></td></tr>
    if (row.kind === "owned-file") return <tr key={row.file.id}><td className="p-3">{row.name}</td><td className="p-3">Me</td><td className="p-3">{formatBytes(row.size)}</td><td className="whitespace-nowrap p-3"><button className="text-secondary" onClick={() => onShare(row.file)}>Manage access</button></td></tr>
    return <tr key={row.file.fileId}><td className="p-3">{row.name}</td><td className="p-3">{row.file.ownerEmail}</td><td className="p-3">{formatBytes(row.size)}</td><td className="whitespace-nowrap p-3"><div className="flex gap-3"><button className="text-secondary" onClick={() => onOpen(row.file)}>Preview</button>{canDownloadShare(row.file) && <button className="text-secondary" onClick={() => onDownload(row.file)}>Download</button>}</div></td></tr>
  })}</tbody></table></div>}</section>
}
