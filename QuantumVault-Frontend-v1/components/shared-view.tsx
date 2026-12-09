"use client"
import { useEffect, useState } from "react"
import { formatBytes, type VaultFile } from "@/lib/mock-data"
import { type SharedFile } from "@/lib/api"
import { fetchFolderFileRecord, type ReceivedFolderShare } from "@/lib/folder-share-api"
import { folderSizes } from "@/lib/folder-size"
import { canDownloadShare } from "@/lib/share-permissions"
import type { Folder } from "@/lib/folder-store"

function SharedFolderSize({ token, share }: { token: string; share: ReceivedFolderShare }) {
  const [size, setSize] = useState<number | null | undefined>(undefined)
  useEffect(() => {
    let active = true
    setSize(undefined)
    void Promise.all(share.manifest.fileIds.map(async id => {
      try { const file = await fetchFolderFileRecord(token, share, id); return [id, file.originalSize ?? file.fileSize] as const }
      catch { return [id, null] as const }
    })).then(entries => {
      if (!active) return
      const locations = Object.fromEntries(share.manifest.fileIds.map(id => [id, share.manifest.fileFolders?.[id] || share.folderId]))
      setSize(folderSizes(share.manifest.folders, locations, Object.fromEntries(entries))[share.folderId] ?? null)
    })
    return () => { active = false }
  }, [token, share])
  return <>{size === undefined ? "Loading…" : size === null ? "Unavailable" : formatBytes(size)}</>
}

export function SharedView({ token, sent, sentFolders, folderSizes: ownedFolderSizes, received, folders = [], search, error, onRefresh, onShare, onShareFolder, onOpenOwnedFolder, onOpen, onDownload, onOpenFolder }: {
  token: string; sent: VaultFile[]; sentFolders: Folder[]; folderSizes: Record<string, number | null>; received: SharedFile[]; folders?: ReceivedFolderShare[]; search: string; error: string | null; onRefresh: () => void; onShare: (file: VaultFile) => void; onShareFolder: (folder: Folder) => void; onOpenOwnedFolder: (folder: Folder) => void; onOpen: (file: SharedFile) => void; onDownload: (file: SharedFile) => void; onOpenFolder?: (folder: ReceivedFolderShare) => void
}) {
  const [tab, setTab] = useState<"sent" | "received">("sent")
  const items = (tab === "sent" ? sent : received).filter(item => ("name" in item ? item.name : item.fileName || "").toLowerCase().includes(search.toLowerCase()))
  const visibleSentFolders = tab === "sent" ? sentFolders.filter(folder => folder.name.toLowerCase().includes(search.toLowerCase())) : []
  const visibleFolders = tab === "received" ? folders.filter(share => (share.manifest.folders.find(folder => folder.id === share.folderId)?.name || "").toLowerCase().includes(search.toLowerCase())) : []
  return <section className="space-y-4"><h1 className="text-2xl font-semibold">Shared</h1><div className="flex gap-4 border-b border-outline-variant"><button className={`p-2 ${tab === "sent" ? "border-b-2 border-primary text-secondary" : ""}`} onClick={() => setTab("sent")}>Shared by me</button><button className={`p-2 ${tab === "received" ? "border-b-2 border-primary text-secondary" : ""}`} onClick={() => setTab("received")}>Shared with me</button></div>{error && <div role="alert" className="rounded-xl border border-outline-variant bg-surface-container-low p-5 text-sm">{error}<button className="ml-3 text-secondary underline" onClick={onRefresh}>Retry</button></div>}{items.length === 0 && visibleFolders.length === 0 && visibleSentFolders.length === 0 ? <div className="rounded-xl border border-outline-variant bg-surface-container-low p-10 text-center text-on-surface-variant"><span className="material-symbols-outlined text-3xl">group</span><p className="mt-2">{tab === "sent" ? "Files and folders you share will appear here." : "Files and folders shared with you will appear here."}</p></div> : <div className="overflow-x-auto rounded-xl border border-outline-variant bg-surface-container-low"><table className="w-full text-left text-sm"><thead><tr className="border-b border-outline-variant"><th className="p-3">Name</th><th className="p-3">Owner</th><th className="p-3">Size</th><th className="p-3">Actions</th></tr></thead><tbody className="divide-y divide-outline-variant">{visibleSentFolders.map(folder => <tr key={`owned-folder:${folder.id}`}><td className="p-3"><button className="inline-flex items-center gap-2 text-secondary" onClick={() => onOpenOwnedFolder(folder)}><span aria-hidden="true" className="material-symbols-outlined">folder</span>{folder.name}</button></td><td className="p-3">Me</td><td className="p-3">{ownedFolderSizes[folder.id] == null ? "Unavailable" : formatBytes(ownedFolderSizes[folder.id]!)}</td><td className="p-3"><button className="text-secondary" onClick={() => onShareFolder(folder)}>Manage access</button></td></tr>)}{visibleFolders.map(share => <tr key={`${share.ownerEmail}:${share.folderId}`}><td className="p-3"><button className="inline-flex items-center gap-2 text-secondary" onClick={() => onOpenFolder?.(share)}><span aria-hidden="true" className="material-symbols-outlined">folder</span>{share.manifest.folders.find(folder => folder.id === share.folderId)?.name || "Folder"}</button></td><td className="p-3">{share.ownerEmail}</td><td className="p-3"><SharedFolderSize token={token} share={share} /></td><td className="p-3"><button className="text-secondary" onClick={() => onOpenFolder?.(share)}>Open folder</button></td></tr>)}{items.map(item => {const owned = "name" in item; const name = owned ? item.name : item.fileName || "File unavailable"; const id = owned ? item.id : item.fileId; return <tr key={id}><td className="p-3">{name}</td><td className="p-3">{owned ? "Me" : item.ownerEmail}</td><td className="p-3">{formatBytes(owned ? item.size : item.originalSize ?? item.fileSize)}</td><td className="whitespace-nowrap p-3">{owned ? <button className="text-secondary" onClick={() => onShare(item)}>Manage access</button> : <div className="flex gap-3"><button className="text-secondary" onClick={() => onOpen(item)}>Preview</button>{canDownloadShare(item) && <button className="text-secondary" onClick={() => onDownload(item)}>Download</button>}</div>}</td></tr>})}</tbody></table></div>}</section>
}
