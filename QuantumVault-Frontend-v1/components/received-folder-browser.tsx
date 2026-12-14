"use client"

import { useEffect, useState } from "react"
import { fetchFolderFileRecord, type ReceivedFolderShare } from "@/lib/folder-share-api"
import { formatBytes } from "@/lib/mock-data"
import { type FileRecord } from "@/lib/api"
import { folderSizes } from "@/lib/folder-store"
import { canDownloadShare } from "@/lib/share-permissions"

/** Displays only the folders and files in the decrypted share manifest. */
export function ReceivedFolderBrowser({ token, share, onBack, onOpen, onDownload }: {
  token: string
  share: ReceivedFolderShare
  onBack: () => void
  onOpen: (file: FileRecord, share: ReceivedFolderShare) => void
  onDownload: (file: FileRecord, share: ReceivedFolderShare) => void
}) {
  const [folderId, setFolderId] = useState(share.folderId)
  const [records, setRecords] = useState<Record<string, FileRecord>>({})
  const [unavailable, setUnavailable] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const manifest = share.manifest
  const root = manifest.folders.find(folder => folder.id === share.folderId)
  const current = manifest.folders.find(folder => folder.id === folderId)
  const subfolders = manifest.folders.filter(folder => folder.id !== share.folderId && folder.parentId === folderId)
  const fileIds = manifest.fileIds.filter(id => (manifest.fileFolders?.[id] || share.folderId) === folderId)
  const locations = Object.fromEntries(manifest.fileIds.map(id => [id, manifest.fileFolders?.[id] || share.folderId]))
  const totals = folderSizes(manifest.folders, locations, Object.fromEntries(manifest.fileIds.map(id => [id, records[id] ? records[id].originalSize ?? records[id].fileSize : null])))

  useEffect(() => {
    let active = true
    setLoading(true)
    void Promise.all(manifest.fileIds.map(async id => {
      try { return { id, record: await fetchFolderFileRecord(token, share, id) } }
      catch { return { id, record: null } }
    })).then(results => {
      if (!active) return
      setRecords(Object.fromEntries(results.flatMap(result => result.record ? [[result.id, result.record]] : [])))
      setUnavailable(results.filter(result => !result.record).map(result => result.id))
      setLoading(false)
    })
    return () => { active = false }
  }, [token, share])

  if (!root || !current) return <div role="alert" className="p-4">This shared folder is unavailable. <button className="text-secondary underline" onClick={onBack}>Back</button></div>
  const parent = current.id === share.folderId ? null : manifest.folders.find(folder => folder.id === current.parentId)
  return <section className="space-y-4">
    <div className="flex items-center gap-3"><button className="text-secondary" onClick={() => parent ? setFolderId(parent.id) : onBack()}>Back</button><h2 className="text-xl font-semibold">{current.name}</h2></div>
    <p className="text-sm text-on-surface-variant">Shared by {share.ownerEmail}</p>
    {loading && <p role="status">Loading files…</p>}
    {unavailable.length > 0 && <p role="alert" className="text-sm text-error">Some files are unavailable or their access has been removed.</p>}
    {!loading && subfolders.length === 0 && fileIds.length === 0 && <p className="text-sm text-on-surface-variant">This folder is empty.</p>}
    <ul className="divide-y divide-outline-variant rounded-xl border border-outline-variant bg-surface-container-low">
      {subfolders.map(folder => <li key={folder.id} className="flex items-center gap-3 p-3"><button className="flex min-w-0 flex-1 items-center gap-2 text-left hover:text-secondary" onClick={() => setFolderId(folder.id)}><span className="material-symbols-outlined text-secondary" aria-hidden="true">folder</span>{folder.name}</button><span className="text-sm text-on-surface-variant">{loading ? "Loading…" : totals[folder.id] == null ? "Unavailable" : formatBytes(totals[folder.id]!)}</span></li>)}
      {fileIds.map(id => { const file = records[id]; return file ? <li key={id} className="flex items-center gap-3 p-3"><button className="min-w-0 flex-1 truncate text-left hover:text-secondary" onClick={() => onOpen(file, share)}>{file.fileName}</button><span className="text-sm text-on-surface-variant">{formatBytes(file.originalSize ?? file.fileSize)}</span>{canDownloadShare(share) && <button className="text-secondary" onClick={() => onDownload(file, share)}>Download</button>}</li> : null })}
    </ul>

  </section>
}
