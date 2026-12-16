"use client"

import { useState, useMemo, useEffect, useRef } from "react"
import { MoveFileDialog } from "@/components/move-file-dialog"
import { createPortal } from "react-dom"
import { type DetailsTarget } from "@/components/details-dialog"
import { cn } from "@/lib/utils"
import { formatBytes, type VaultFile } from "@/lib/mock-data"
import { compareItems, type SortField, type SortDirection } from "@/lib/sort-items"
import { ownedFolderSizes } from "@/lib/folder-store"
import { loadTrash } from "@/lib/trash-store"
import {
  type Folder,
  loadFolders,
  loadFileFolderMap,
  createFolder,
  renameFolder,
} from "@/lib/folder-store"

interface FileTableProps {
  scope?: "all-files" | "recent" | "starred" | "shared"
  currentFolderId: string | null
  onFolderChange: (id: string | null) => void
  files: (VaultFile & { iv?: string })[]
  searchQuery: string
  userEmail: string
  loading: boolean
  onDownloadFile: (id: string) => Promise<void>
  onPreviewFile: (id: string) => Promise<void>
  getGridThumbnail: (file: VaultFile) => Promise<string | null>
  starred: string[]
  opened: Record<string, string>
  onToggleStar: (id: string) => void
  onMoveFiles: (ids: string[], folderId: string | null) => void
  onMoveFolders: (ids: string[], folderId: string | null) => void
  onClipboardFile: (id: string, mode: "copy" | "move") => void
  onPaste: () => Promise<void>
  canPaste: boolean
  pasting: boolean
  onUpload: () => void
  onUploadFolder: () => void
  onShareFile: (id: string) => void
  onShareFolder: (id: string) => void
  onDeleteFile: (id: string) => Promise<void>
  onDeleteFolders: (ids: string[]) => void
  onRenameFile: (id: string, newName: string) => Promise<void>
  onRefresh: () => void
  onDetails: (target: DetailsTarget) => void
}

export function FileTable({
  scope = "all-files",
  currentFolderId,
  onFolderChange: setCurrentFolderId,
  files,
  searchQuery,
  userEmail,
  loading,
  onDownloadFile,
  onPreviewFile,
  getGridThumbnail,
  starred,
  opened,
  onToggleStar,
  onMoveFiles,
  onMoveFolders,
  onClipboardFile,
  onPaste,
  canPaste,
  pasting,
  onUpload,
  onUploadFolder,
  onShareFile,
  onShareFolder,
  onDeleteFile,
  onDeleteFolders,
  onRenameFile,
  onRefresh,
  onDetails,
}: FileTableProps) {
  const [sortField, setSortField] = useState<SortField>("modified")
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc")
  const [sharedTab, setSharedTab] = useState<"by" | "with">("by")
  const [typeFilter, setTypeFilter] = useState("all")
  const [viewMode, setViewMode] = useState<"list" | "grid">("list")
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedFiles, setSelectedFiles] = useState<string[]>([])
  const [selectedFolders, setSelectedFolders] = useState<string[]>([])
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null)
  const [menuPosition, setMenuPosition] = useState<{ top: number; left: number; maxHeight: number; transform?: string }>({ top: 0, left: 0, maxHeight: 0 })

  function toggleMenu(event: React.MouseEvent<HTMLButtonElement>, id: string, width: number, height: number) {
    event.stopPropagation()
    if (activeMenuId === id) { setActiveMenuId(null); return }
    const rect = event.currentTarget.getBoundingClientRect()
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))
    const below = window.innerHeight - rect.bottom - 8
    const above = rect.top - 8
    const openUp = below < height && above > below
    setMenuPosition({ top: openUp ? rect.top - 2 : rect.bottom + 2, left, maxHeight: Math.max(0, openUp ? above - 2 : below - 2), transform: openUp ? "translateY(-100%)" : undefined })
    setActiveMenuId(id)
  }

  useEffect(() => {
    if (!activeMenuId) return
    const close = () => setActiveMenuId(null)
    const onScroll = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(".qv-menu")) return
      close()
    }
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close() }
    window.addEventListener("scroll", onScroll, true)
    window.addEventListener("resize", close)
    window.addEventListener("keydown", onKey)
    return () => { window.removeEventListener("scroll", onScroll, true); window.removeEventListener("resize", close); window.removeEventListener("keydown", onKey) }
  }, [activeMenuId])

  // Dialog States
  const [renameTarget, setRenameTarget] = useState<{ id: string; name: string; isFolder: boolean } | null>(null)
  const [moveTarget, setMoveTarget] = useState<{ fileId: string; fileName: string } | null>(null)
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false)
  const [folderMoveTarget, setFolderMoveTarget] = useState<Folder | null>(null)
  const [newMenuOpen, setNewMenuOpen] = useState(false)
  const newMenuRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!newMenuOpen) return
    const closeOutside = (event: PointerEvent) => { if (!newMenuRef.current?.contains(event.target as Node)) setNewMenuOpen(false) }
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setNewMenuOpen(false) }
    document.addEventListener("pointerdown", closeOutside)
    document.addEventListener("keydown", closeOnEscape)
    return () => { document.removeEventListener("pointerdown", closeOutside); document.removeEventListener("keydown", closeOnEscape) }
  }, [newMenuOpen])
  const [newFolderOpen, setNewFolderOpen] = useState(false)
  const [newFolderName, setNewFolderName] = useState("")
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setBulkMoveOpen(false); setMoveTarget(null); setFolderMoveTarget(null); setRenameTarget(null); setNewFolderOpen(false) }
    }
    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  }, [])

  // Folders and mapping from store
  const folders = loadFolders(userEmail)
  const fileFolderMap = loadFileFolderMap(userEmail)
  const trashIds = new Set(loadTrash(userEmail).map(file => file.id))
  const sizesByFolder = ownedFolderSizes(folders, fileFolderMap, files, trashIds)

  const currentFolder = folders.find((f) => f.id === currentFolderId)
  const breadcrumbs: Folder[] = []
  const visited = new Set<string>()
  let crumb = currentFolder
  while (crumb && !visited.has(crumb.id)) {
    breadcrumbs.unshift(crumb)
    visited.add(crumb.id)
    crumb = folders.find(folder => folder.id === crumb?.parentId)
  }

  // Visible files in current view
  const visibleFiles = useMemo(() => {
    let result = files
    if (scope === "starred") result = files.filter(file => starred.includes(file.id))
    else if (scope === "shared") result = []

    // Filter by folder if not searching
    if (!searchQuery && scope === "all-files") {
      if (currentFolderId) {
        result = result.filter((f) => fileFolderMap[f.id] === currentFolderId)
      } else {
        result = result.filter((f) => !fileFolderMap[f.id])
      }
    }

    if (typeFilter !== "all") result = result.filter(file => file.type === typeFilter)

    // Filter by search query
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase()
      result = result.filter((f) => f.name.toLowerCase().includes(q))
    }

    return [...result].sort((a, b) => compareItems(
      {name: a.name, modified: a.modifiedAt || a.uploadedAt, size: a.size},
      {name: b.name, modified: b.modifiedAt || b.uploadedAt, size: b.size},
      sortField,
      sortDirection,
    ))
  }, [files, currentFolderId, fileFolderMap, searchQuery, scope, starred, typeFilter, sortField, sortDirection])

  const visibleFolders = useMemo(() => {
    let result = folders
    if (scope === "recent") result = result.filter(folder => opened[`folder:${folder.id}`])
    else if (scope === "starred") result = result.filter(folder => starred.includes(`folder:${folder.id}`))
    else if (scope !== "all-files") return []
    else if (!searchQuery.trim()) result = result.filter(folder => (folder.parentId ?? null) === currentFolderId)
    if (searchQuery.trim()) result = result.filter(folder => folder.name.toLowerCase().includes(searchQuery.trim().toLowerCase()))
    return [...result].sort((a, b) => compareItems(
      {name: a.name, modified: a.updatedAt || a.createdAt, size: sizesByFolder[a.id]},
      {name: b.name, modified: b.updatedAt || b.createdAt, size: sizesByFolder[b.id]},
      sortField,
      sortDirection,
    ))
  }, [folders, currentFolderId, searchQuery, scope, opened, starred, sizesByFolder, sortField, sortDirection])

  // Each group is already sorted; concatenating keeps folders above files.
  const itemOrder = new Map([
    ...visibleFolders.map(folder => `folder:${folder.id}`),
    ...visibleFiles.map(file => `file:${file.id}`),
  ].map((key, index) => [key, index]))
  const orderElements = (a: React.ReactElement, b: React.ReactElement) => (itemOrder.get(String(a.key)) ?? 0) - (itemOrder.get(String(b.key)) ?? 0)

  function getFileBadge(name: string) {
    const ext = name.split(".").pop()?.toUpperCase() ?? "FILE"
    if (["JPG", "JPEG", "PNG", "WEBP", "GIF", "SVG"].includes(ext)) {
      return (
        <span className="inline-flex items-center justify-center w-9 h-5 rounded-sm bg-jpg-badge text-on-primary font-mono text-label-sm shrink-0">
          {ext === "JPEG" ? "JPG" : ext}
        </span>
      )
    }
    if (ext === "PDF") {
      return (
        <span className="inline-flex items-center justify-center w-9 h-5 rounded-sm bg-pdf-badge text-on-primary font-mono text-label-sm shrink-0">
          PDF
        </span>
      )
    }
    if (["DOC", "DOCX", "TXT", "MD", "RTF"].includes(ext)) {
      return (
        <span className="inline-flex items-center justify-center w-9 h-5 rounded-sm bg-doc-badge text-on-primary font-mono text-label-sm shrink-0">
          {ext.slice(0, 4)}
        </span>
      )
    }
    if (["ZIP", "RAR", "7Z", "TAR", "GZ"].includes(ext)) {
      return (
        <span className="inline-flex items-center justify-center w-9 h-5 rounded-sm bg-info-badge text-on-primary font-mono text-label-sm shrink-0">
          {ext.slice(0, 4)}
        </span>
      )
    }
    return (
      <span className="inline-flex items-center justify-center w-9 h-5 rounded-sm bg-surface-container-highest text-on-surface-variant font-mono text-label-sm shrink-0">
        {ext.slice(0, 4)}
      </span>
    )
  }

  async function handleRenameSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!renameTarget || !renameTarget.name.trim()) return

    if (renameTarget.isFolder) {
      renameFolder(userEmail, renameTarget.id, renameTarget.name.trim())
    } else {
      await onRenameFile(renameTarget.id, renameTarget.name.trim())
    }
    setRenameTarget(null)
    onRefresh()
  }

  const ownerName = userEmail ? userEmail.split("@")[0] : "Me"
  function toggleSelection(id: string) {
    setSelectedFiles(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id])
    setSelectedId(id)
  }
  function previewOnDoubleClick(event: React.MouseEvent, file: VaultFile) {
    if ((event.target as HTMLElement).closest("button, input, a")) return
    if (file.type === "image" || /\.(pdf|txt)$/i.test(file.name) || file.mimeType?.startsWith("text/")) void onPreviewFile(file.id)
  }

  return (
    <section aria-label="Files" tabIndex={0} onKeyDown={event => {
      const target = event.target as HTMLElement
      if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable || renameTarget || moveTarget || folderMoveTarget || bulkMoveOpen || newFolderOpen) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") { event.preventDefault(); setSelectedFiles(visibleFiles.map(file => file.id)); setSelectedFolders(visibleFolders.map(folder => folder.id)) }
      if (event.key === "Delete" && (selectedFiles.length || selectedFolders.length)) { event.preventDefault(); for (const id of selectedFiles) void onDeleteFile(id); if (selectedFolders.length) onDeleteFolders(selectedFolders); setSelectedFiles([]); setSelectedFolders([]); setSelectedId(null) }
    }} className="flex flex-col gap-3 focus-visible:outline focus-visible:outline-primary">
      {/* Section Header */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex min-w-0 max-w-full items-center gap-3">
          {currentFolderId ? (
            <div className="flex min-w-0 max-w-full items-center gap-2 overflow-x-auto whitespace-nowrap">
              <button
                type="button"
                onClick={() => setCurrentFolderId(null)}
                className="inline-flex items-center gap-1 text-on-surface-variant hover:text-on-surface text-body-md"
              >
                <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>
                  arrow_back
                </span>
                <span>My files</span>
              </button>
              {breadcrumbs.map(folder => <span key={folder.id} className="flex items-center gap-2"><span className="text-outline-variant">/</span><button onClick={() => setCurrentFolderId(folder.id)} className="truncate text-sm hover:underline">{folder.name}</button></span>)}
            </div>
          ) : (
            <h2 id="suggested-files-heading" className="font-headline text-headline-md text-on-surface font-semibold">
              {searchQuery ? `Search Results for "${searchQuery}"` : ({"all-files": "My files", recent: "Recent", starred: "Starred", shared: "Shared"})[scope]}
            </h2>
          )}
        </div>

        {/* View Toggle & Folder Actions */}
        <div className="flex max-w-full flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 text-sm"><label>Type <select aria-label="Filter by type" className="rounded border border-outline-variant bg-surface-container-low p-1" value={typeFilter} onChange={event => setTypeFilter(event.target.value)}><option value="all">All</option><option value="image">Images</option><option value="document">Documents</option><option value="video">Video</option><option value="audio">Audio</option><option value="archive">Archives</option></select></label></div>

          <label className="flex items-center gap-1 text-sm">Sort By <select aria-label="Sort by" className="rounded border border-outline-variant bg-surface-container-low p-1" value={sortField} onChange={event => {const field = event.target.value as SortField; setSortField(field); setSortDirection(field === "name" ? "asc" : "desc")}}><option value="name">Name</option><option value="modified">Modified</option><option value="size">File Size</option></select></label>
          <button type="button" onClick={() => setSortDirection(value => value === "asc" ? "desc" : "asc")} aria-label={`Sort ${sortDirection === "asc" ? "ascending" : "descending"}; reverse order`} title="Reverse sort order" className="rounded border border-outline-variant bg-surface-container-low px-2 py-1 text-sm">{sortDirection === "asc" ? "↑" : "↓"}</button>

          <div className="inline-flex items-center rounded border border-outline-variant bg-surface-container-low p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("list")}
              aria-label="List view"
              title="List view"
              className={cn(
                "inline-flex items-center gap-1 px-2 py-1 rounded-sm transition-colors",
                viewMode === "list"
                  ? "bg-primary-container text-secondary font-medium"
                  : "text-on-surface-variant hover:text-on-surface"
              )}
            >
              {viewMode === "list" && <span className="w-1.5 h-1.5 rounded-full bg-secondary" />}
              <span className="material-symbols-outlined" style={{ fontSize: "16px" }} aria-hidden="true">
                format_list_bulleted
              </span>
              <span className="text-xs">List</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("grid")}
              aria-label="Grid view"
              title="Grid view"
              className={cn(
                "inline-flex items-center px-2 py-1 rounded-sm transition-colors",
                viewMode === "grid"
                  ? "bg-primary-container text-secondary font-medium"
                  : "text-on-surface-variant hover:text-on-surface"
              )}
            >
              {viewMode === "grid" && <span className="w-1.5 h-1.5 rounded-full bg-secondary mr-1" />}
              <span className="material-symbols-outlined" style={{ fontSize: "16px" }} aria-hidden="true">
                grid_view
              </span>
              <span className="text-xs">Grid</span>
            </button>
          </div>
        </div>
      </div>

      {scope === "all-files" && <div className="flex items-center gap-2">
        <div ref={newMenuRef} className="relative">
          <button type="button" aria-expanded={newMenuOpen} aria-controls="new-item-menu" onClick={() => setNewMenuOpen(open => !open)} className="inline-flex w-fit items-center gap-2 rounded-lg border border-outline-variant bg-surface-container-low px-3 py-2 text-sm hover:bg-surface-container"><span className="material-symbols-outlined text-secondary" aria-hidden="true" style={{fontSize: "18px"}}>add</span>New<span className="material-symbols-outlined" aria-hidden="true" style={{fontSize: "18px"}}>expand_more</span></button>
          {newMenuOpen && <div id="new-item-menu" className="absolute left-0 top-full z-30 mt-1 w-44 rounded-lg border border-outline-variant bg-surface-container-low p-1 shadow-xl">
            <button type="button" onClick={() => {setNewMenuOpen(false); setNewFolderOpen(true)}} className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm hover:bg-surface-container"><span className="material-symbols-outlined text-secondary" aria-hidden="true" style={{fontSize: "18px"}}>create_new_folder</span>New folder</button>
            <button type="button" onClick={() => {setNewMenuOpen(false); onUpload()}} className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm hover:bg-surface-container"><span className="material-symbols-outlined text-secondary" aria-hidden="true" style={{fontSize: "18px"}}>upload_file</span>Upload file</button>
            <button type="button" onClick={() => {setNewMenuOpen(false); onUploadFolder()}} className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm hover:bg-surface-container"><span className="material-symbols-outlined text-secondary" aria-hidden="true" style={{fontSize: "18px"}}>drive_folder_upload</span>Upload folder</button>
          </div>}
        </div>
        <button type="button" disabled={!canPaste} onClick={() => void onPaste()} className="inline-flex w-fit items-center gap-2 rounded-lg border border-outline-variant px-3 py-2 text-sm disabled:opacity-50"><span className="material-symbols-outlined" aria-hidden="true">content_paste</span>{pasting ? "Pasting…" : "Paste"}</button>
      </div>}
      {scope === "shared" && <div className="flex gap-4 border-b border-outline-variant"><button className={cn("p-2 text-sm", sharedTab === "by" && "border-b-2 border-primary text-secondary")} onClick={() => setSharedTab("by")}>Shared by me</button><button className={cn("p-2 text-sm", sharedTab === "with" && "border-b-2 border-primary text-secondary")} onClick={() => setSharedTab("with")}>Shared with me</button></div>}

      <p className="text-xs text-on-surface-variant">{visibleFiles.length} {visibleFiles.length === 1 ? "file" : "files"}</p>
      {(selectedFiles.length > 0 || selectedFolders.length > 0) && <div className="flex flex-wrap items-center gap-3 rounded-lg border border-outline-variant bg-surface-container-low p-3 text-sm">
        <span>{selectedFiles.length + selectedFolders.length} selected</span>
        <button className="text-secondary" onClick={() => {setSelectedFiles(visibleFiles.map(file => file.id)); setSelectedFolders(visibleFolders.map(folder => folder.id))}}>Select all</button>
        {selectedFiles.length > 0 && <><button className="text-secondary" onClick={() => { for (const id of selectedFiles) void onDownloadFile(id) }}>Download</button><button className="text-secondary" disabled={selectedFiles.length !== 1 || selectedFolders.length > 0} title="Share one file" onClick={() => onShareFile(selectedFiles[0])}>Share</button></>}
        <button className="text-secondary" onClick={() => setBulkMoveOpen(true)}>Move to folder</button>
        <button className="text-secondary" onClick={() => { for (const id of selectedFiles) if (!starred.includes(id)) onToggleStar(id); for (const id of selectedFolders) if (!starred.includes(`folder:${id}`)) onToggleStar(`folder:${id}`) }}>Star</button>
        <button className="text-error" onClick={() => { for (const id of selectedFiles) void onDeleteFile(id); if (selectedFolders.length) onDeleteFolders(selectedFolders); setSelectedFiles([]); setSelectedFolders([]); setSelectedId(null) }}>Move to trash</button>
        <button onClick={() => {setSelectedFiles([]); setSelectedFolders([]); setSelectedId(null)}}>Clear</button>
      </div>}

      {/* Loading State */}
      {loading ? (
        <div aria-label="Loading files" className="space-y-3 rounded-lg border border-outline-variant bg-surface-container-low p-4">{[1, 2, 3].map(row => <div key={row} className="h-10 animate-pulse rounded bg-surface-container-highest" />)}</div>
      ) : visibleFolders.length === 0 && visibleFiles.length === 0 ? (
        <div className="w-full h-48 rounded-lg border border-outline-variant bg-surface-container-low flex flex-col items-center justify-center gap-2 text-on-surface-variant">
          <span className="material-symbols-outlined text-outline" style={{ fontSize: "36px" }}>
            folder_off
          </span>
          <span className="font-body text-body-md text-on-surface">{scope === "shared" ? "Sharing is coming soon" : scope === "starred" ? "No starred files yet" : "No files or folders found"}</span>
          <span className="font-body text-body-sm">{scope === "shared" ? "Shared files will appear here when sharing is available." : "Upload files or create a folder to get started"}</span>
          {scope !== "shared" && <button className="rounded bg-primary px-3 py-1.5 text-sm text-white" onClick={onUpload}>Upload files</button>}
        </div>
      ) : viewMode === "list" ? (
        /* TABLE LIST VIEW */
        <div className="w-full overflow-x-auto rounded-lg border border-outline-variant bg-surface-container-low">
          <table className="w-full table-fixed border-collapse text-left md:table-auto">
            <thead>
              <tr className="border-b border-outline-variant text-on-surface-variant bg-surface-container select-none">
                <th scope="col" aria-sort={sortField === "name" ? (sortDirection === "asc" ? "ascending" : "descending") : "none"} className="py-3 px-4 font-label text-label-md"><button type="button" className="inline-flex items-center gap-1.5" onClick={() => {if (sortField === "name") setSortDirection(value => value === "asc" ? "desc" : "asc"); else {setSortField("name"); setSortDirection("asc")}}}>Name {sortField === "name" && <span aria-hidden="true">{sortDirection === "desc" ? "↓" : "↑"}</span>}</button></th>
                <th scope="col" className="hidden py-3 px-4 font-label text-label-md md:table-cell">
                  Owner
                </th>
                <th scope="col" aria-sort={sortField === "modified" ? (sortDirection === "asc" ? "ascending" : "descending") : "none"} className="hidden py-3 px-4 font-label text-label-md md:table-cell">
                  <button type="button" className="inline-flex items-center gap-1.5" onClick={() => {if (sortField === "modified") setSortDirection(value => value === "asc" ? "desc" : "asc"); else {setSortField("modified"); setSortDirection("desc")}}} aria-label={`Sort by modified${sortField === "modified" ? `, ${sortDirection === "desc" ? "newest first" : "oldest first"}` : ""}`}>Modified {sortField === "modified" && <span aria-hidden="true">{sortDirection === "desc" ? "↓" : "↑"}</span>}</button>
                </th>
                <th scope="col" aria-sort={sortField === "size" ? (sortDirection === "asc" ? "ascending" : "descending") : "none"} className="hidden py-3 px-4 font-label text-label-md md:table-cell">
                  <button type="button" className="inline-flex items-center gap-1.5" onClick={() => {if (sortField === "size") setSortDirection(value => value === "asc" ? "desc" : "asc"); else {setSortField("size"); setSortDirection("desc")}}}>File Size {sortField === "size" && <span aria-hidden="true">{sortDirection === "desc" ? "↓" : "↑"}</span>}</button>
                </th>
                <th scope="col" className="w-24 py-3 px-2 text-right md:w-10 md:px-3"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant/60">
              {[...visibleFolders.map((folder) => {
                const isSelected = selectedId === folder.id
                return (
                  <tr
                    key={`folder:${folder.id}`}
                    onClick={() => setCurrentFolderId(folder.id)}
                    onKeyDown={(event) => { if (event.target === event.currentTarget && event.key === "Enter") setCurrentFolderId(folder.id) }}
                    tabIndex={0}
                    aria-label={`Open folder ${folder.name}`}
                    className={cn(
                      "transition-colors duration-150 cursor-pointer select-none",
                      isSelected
                        ? "bg-primary-container/35 hover:bg-primary-container/50"
                        : "hover:bg-surface-container"
                    )}
                  >
                    <td className="min-w-0 py-2.5 px-3 md:px-4">
                      <div className="flex min-w-0 items-center gap-2 md:gap-3">
                        <input type="checkbox" aria-label={`Select folder ${folder.name}`} checked={selectedFolders.includes(folder.id)} onClick={event => event.stopPropagation()} onChange={() => setSelectedFolders(current => current.includes(folder.id) ? current.filter(id => id !== folder.id) : [...current, folder.id])} />
                        <span
                          className="material-symbols-outlined text-secondary shrink-0"
                          style={{ fontSize: "20px", fontVariationSettings: "'FILL' 1" }}
                          aria-hidden="true"
                        >
                          folder
                        </span>
                        <div className="min-w-0 flex-1"><span className="block truncate font-body text-body-md font-medium text-on-surface hover:underline">{folder.name}</span><span className="block truncate text-xs text-on-surface-variant md:hidden">{new Date(folder.updatedAt || folder.createdAt).toLocaleDateString()} · {sizesByFolder[folder.id] == null ? "Unavailable" : formatBytes(sizesByFolder[folder.id]!)}</span></div>
                      </div>
                    </td>
                    <td className="hidden py-2.5 px-4 md:table-cell">
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-full bg-surface-container-highest border border-outline-variant flex items-center justify-center text-xs font-medium text-secondary">
                          {ownerName.charAt(0).toUpperCase()}
                        </div>
                        <span className="font-body text-body-md text-on-surface-variant">Me</span>
                      </div>
                    </td>
                    <td className="hidden py-2.5 px-4 tabular-nums md:table-cell">
                      <span className="font-body text-body-md text-on-surface-variant">
                        {new Date(folder.updatedAt || folder.createdAt).toLocaleDateString()}
                      </span>
                    </td>
                    <td className="hidden py-2.5 px-4 tabular-nums md:table-cell">
                      <span className="font-mono text-mono-sm text-on-surface-variant">{sizesByFolder[folder.id] == null ? "Unavailable" : formatBytes(sizesByFolder[folder.id]!)}</span>
                    </td>
                    <td className="relative whitespace-nowrap px-2 py-2.5 text-right md:px-3">
                      <button type="button" aria-label={starred.includes(`folder:${folder.id}`) ? `Remove ${folder.name} from starred` : `Add ${folder.name} to starred`} title={starred.includes(`folder:${folder.id}`) ? "Remove from starred" : "Add to starred"} aria-pressed={starred.includes(`folder:${folder.id}`)} onClick={event => {event.stopPropagation(); onToggleStar(`folder:${folder.id}`)}} className="rounded p-1 text-secondary hover:bg-surface-container-high"><span aria-hidden="true" className="material-symbols-outlined" style={{fontSize: "18px", fontVariationSettings: starred.includes(`folder:${folder.id}`) ? "'FILL' 1" : "'FILL' 0"}}>star</span></button>
                      <button
                        type="button"
                        onClick={(e) => {
                          toggleMenu(e, folder.id, 176, 165)
                        }}
                        aria-label={`Options for folder ${folder.name}`}
                        aria-expanded={activeMenuId === folder.id}
                        className="text-on-surface-variant hover:text-on-surface p-1 rounded hover:bg-surface-container-high"
                      >
                        <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>
                          more_vert
                        </span>
                      </button>

                      {/* Dropdown Menu */}
                      {activeMenuId === folder.id && createPortal(
                        <>
                          <div className="fixed inset-0 z-30" onClick={event => {event.stopPropagation(); setActiveMenuId(null)}} />
                          <div style={menuPosition} onClick={event => event.stopPropagation()} className="qv-menu fixed overflow-y-auto w-44 rounded-lg border border-outline-variant bg-surface-container-high shadow-xl p-1 z-40 text-left flex flex-col gap-0.5"><button type="button" className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setActiveMenuId(null); onDetails({kind: "folder", item: folder})}}><span aria-hidden="true" className="material-symbols-outlined mr-2 align-middle text-secondary" style={{fontSize: "16px"}}>info</span>Details</button>
                            <button
                              type="button"
                              onClick={() => {
                                setActiveMenuId(null)
                                setCurrentFolderId(folder.id)
                              }}
                              className="flex items-center gap-2 px-3 py-1.5 rounded text-body-sm text-on-surface hover:bg-surface-container"
                            >
                              <span className="material-symbols-outlined text-secondary" style={{ fontSize: "16px" }}>
                                folder_open
                              </span>
                              Open folder
                            </button>
                            <button type="button" onClick={() => {setActiveMenuId(null); setFolderMoveTarget(folder)}} className="flex items-center gap-2 rounded px-3 py-1.5 text-body-sm hover:bg-surface-container"><span aria-hidden="true" className="material-symbols-outlined text-secondary">drive_file_move</span>Move to folder</button>
                            <button type="button" onClick={() => {setActiveMenuId(null); onShareFolder(folder.id)}} className="flex items-center gap-2 rounded px-3 py-1.5 text-body-sm hover:bg-surface-container"><span aria-hidden="true" className="material-symbols-outlined text-secondary">share</span>Share</button>
                            <button
                              type="button"
                              onClick={() => {
                                setActiveMenuId(null)
                                setRenameTarget({ id: folder.id, name: folder.name, isFolder: true })
                              }}
                              className="flex items-center gap-2 px-3 py-1.5 rounded text-body-sm text-on-surface hover:bg-surface-container"
                            >
                              <span className="material-symbols-outlined text-on-surface-variant" style={{ fontSize: "16px" }}>
                                edit
                              </span>
                              Rename
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setActiveMenuId(null)
                                onDeleteFolders([folder.id])
                              }}
                              className="flex items-center gap-2 px-3 py-1.5 rounded text-body-sm text-error hover:bg-error-container/30"
                            >
                              <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
                                delete
                              </span>
                              Move to trash
                            </button>
                          </div>
                        </>, document.body
                      )}
                    </td>
                  </tr>
                )
              }), ...visibleFiles.map((file) => {
                const isSelected = selectedId === file.id
                return (
                  <tr
                    key={`file:${file.id}`}
                    onClick={() => setSelectedId(file.id)}
                    onDoubleClick={(event) => previewOnDoubleClick(event, file)}
                    className={cn(
                      "transition-colors duration-150 cursor-pointer select-none",
                      isSelected
                        ? "bg-primary-container/35 hover:bg-primary-container/50"
                        : "hover:bg-surface-container"
                    )}
                  >
                    <td className="min-w-0 py-2.5 px-3 md:px-4">
                      <div className="flex min-w-0 items-center gap-2 md:gap-3">
                        <input type="checkbox" aria-label={`Select ${file.name}`} checked={selectedFiles.includes(file.id)} onClick={event => event.stopPropagation()} onChange={() => toggleSelection(file.id)} />
                        {getFileBadge(file.name)}
                        <div className="min-w-0 flex-1"><span className="block truncate font-body text-body-md text-on-surface">{file.name}</span><span className="block truncate text-xs text-on-surface-variant md:hidden">{new Date(file.modifiedAt || file.uploadedAt).toLocaleDateString()} · {formatBytes(file.size)}</span></div>
                      </div>
                    </td>
                    <td className="hidden py-2.5 px-4 md:table-cell">
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-full bg-surface-container-highest border border-outline-variant flex items-center justify-center text-xs font-medium text-secondary">
                          {ownerName.charAt(0).toUpperCase()}
                        </div>
                        <span className="font-body text-body-md text-on-surface-variant">Me</span>
                      </div>
                    </td>
                    <td className="hidden py-2.5 px-4 tabular-nums md:table-cell">
                      <span className="font-body text-body-md text-on-surface-variant">
                        {new Date(file.modifiedAt || file.uploadedAt).toLocaleDateString()}
                      </span>
                    </td>
                    <td className="hidden py-2.5 px-4 tabular-nums md:table-cell">
                      <span className="font-mono text-mono-sm text-on-surface-variant">
                        {formatBytes(file.size)}
                      </span>
                    </td>
                    <td className="relative whitespace-nowrap px-2 py-2.5 text-right md:px-3">
                      {scope !== "shared" && <><button type="button" aria-label={starred.includes(file.id) ? `Remove ${file.name} from starred` : `Add ${file.name} to starred`} title={starred.includes(file.id) ? "Remove from starred" : "Add to starred"} aria-pressed={starred.includes(file.id)} onClick={event => { event.stopPropagation(); onToggleStar(file.id) }} className="rounded p-1 text-secondary hover:bg-surface-container-high"><span aria-hidden="true" className="material-symbols-outlined" style={{fontSize: "18px", fontVariationSettings: starred.includes(file.id) ? "'FILL' 1" : "'FILL' 0"}}>star</span></button></>}
                      <button
                        type="button"
                        onClick={(e) => {
                          toggleMenu(e, file.id, 192, 280)
                        }}
                        aria-label={`Options for file ${file.name}`}
                        aria-expanded={activeMenuId === file.id}
                        className="text-on-surface-variant hover:text-on-surface p-1 rounded hover:bg-surface-container-high"
                      >
                        <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>
                          more_vert
                        </span>
                      </button>

                      {/* Dropdown Menu */}
                      {activeMenuId === file.id && createPortal(
                        <>
                          <div className="fixed inset-0 z-30" onClick={event => {event.stopPropagation(); setActiveMenuId(null)}} />
                          <div style={menuPosition} className="qv-menu fixed overflow-y-auto w-48 rounded-lg border border-outline-variant bg-surface-container-high shadow-xl p-1 z-40 text-left flex flex-col gap-0.5"><button type="button" className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setActiveMenuId(null); onDetails({kind: "file", item: file})}}><span aria-hidden="true" className="material-symbols-outlined mr-2 align-middle text-secondary" style={{fontSize: "16px"}}>info</span>Details</button>
                            <button type="button" onClick={() => { setActiveMenuId(null); void onPreviewFile(file.id) }} className="flex items-center gap-2 rounded px-3 py-1.5 text-body-sm hover:bg-surface-container"><span aria-hidden="true" className="material-symbols-outlined text-secondary">visibility</span>Preview</button>
                            <button type="button" onClick={() => { setActiveMenuId(null); onShareFile(file.id) }} className="flex items-center gap-2 rounded px-3 py-1.5 text-body-sm hover:bg-surface-container"><span aria-hidden="true" className="material-symbols-outlined text-secondary">share</span>Share</button>

                            <button
                              type="button"
                              onClick={() => {
                                setActiveMenuId(null)
                                onDownloadFile(file.id)
                              }}
                              className="flex items-center gap-2 px-3 py-1.5 rounded text-body-sm text-on-surface hover:bg-surface-container"
                            >
                              <span className="material-symbols-outlined text-secondary" style={{ fontSize: "16px" }}>
                                download
                              </span>
                              Download
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setActiveMenuId(null)
                                setRenameTarget({ id: file.id, name: file.name, isFolder: false })
                              }}
                              className="flex items-center gap-2 px-3 py-1.5 rounded text-body-sm text-on-surface hover:bg-surface-container"
                            >
                              <span className="material-symbols-outlined text-on-surface-variant" style={{ fontSize: "16px" }}>
                                edit
                              </span>
                              Rename
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setActiveMenuId(null)
                                setMoveTarget({ fileId: file.id, fileName: file.name })
                              }}
                              className="flex items-center gap-2 px-3 py-1.5 rounded text-body-sm text-on-surface hover:bg-surface-container"
                            >
                              <span className="material-symbols-outlined text-on-surface-variant" style={{ fontSize: "16px" }}>
                                drive_file_move
                              </span>
                              Move to folder
                            </button>{(["copy", "move"] as const).map(mode => <button key={mode} type="button" className="rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setActiveMenuId(null); onClipboardFile(file.id, mode)}}><span aria-hidden="true" className="material-symbols-outlined mr-2 align-middle text-secondary" style={{fontSize: "16px"}}>{mode === "copy" ? "content_copy" : "content_cut"}</span>{mode === "copy" ? "Copy" : "Cut"}</button>)}
                            <button
                              type="button"
                              onClick={() => {
                                setActiveMenuId(null)
                                onDeleteFile(file.id)
                              }}
                              className="flex items-center gap-2 px-3 py-1.5 rounded text-body-sm text-error hover:bg-error-container/30"
                            >
                              <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
                                delete
                              </span>
                              Delete file
                            </button>
                          </div>
                        </>, document.body
                      )}
                    </td>
                  </tr>
                )
              })].sort(orderElements)}
            </tbody>
          </table>
        </div>
      ) : (
        /* GRID VIEW */
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {[...visibleFolders.map(folder => <div key={`folder:${folder.id}`} role="button" tabIndex={0} aria-label={`Open folder ${folder.name}`} onClick={() => setCurrentFolderId(folder.id)} onKeyDown={event => { if (event.target === event.currentTarget && event.key === "Enter") setCurrentFolderId(folder.id) }} className={cn("group relative overflow-hidden rounded-xl border bg-surface-container-low transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary", selectedFolders.includes(folder.id) ? "border-secondary" : "border-outline-variant")}>
            <div className="absolute left-2 top-2 z-10 rounded bg-surface-container-low/90 p-1"><input type="checkbox" aria-label={`Select folder ${folder.name}`} checked={selectedFolders.includes(folder.id)} onClick={event => event.stopPropagation()} onChange={() => setSelectedFolders(current => current.includes(folder.id) ? current.filter(id => id !== folder.id) : [...current, folder.id])} /></div>
            <div className="absolute right-2 top-2 z-10 flex items-center rounded bg-surface-container-low/90"><button type="button" aria-label={starred.includes(`folder:${folder.id}`) ? `Remove ${folder.name} from starred` : `Add ${folder.name} to starred`} title={starred.includes(`folder:${folder.id}`) ? "Remove from starred" : "Add to starred"} aria-pressed={starred.includes(`folder:${folder.id}`)} onClick={event => {event.stopPropagation(); onToggleStar(`folder:${folder.id}`)}} className="rounded p-1 text-secondary"><span aria-hidden="true" className="material-symbols-outlined" style={{fontSize: "20px", fontVariationSettings: starred.includes(`folder:${folder.id}`) ? "'FILL' 1" : "'FILL' 0"}}>star</span></button><button type="button" aria-label={`Options for folder ${folder.name}`} aria-expanded={activeMenuId === folder.id} onClick={event => toggleMenu(event, folder.id, 176, 165)} className="rounded p-1 text-on-surface-variant hover:text-secondary"><span aria-hidden="true" className="material-symbols-outlined">more_vert</span></button></div>
            <div className="flex aspect-[4/3] items-center justify-center bg-surface-container"><span className="material-symbols-outlined text-secondary" style={{fontSize: "56px", fontVariationSettings: "'FILL' 1"}} aria-hidden="true">folder</span></div>
            <div className="border-t border-outline-variant px-4 py-3 text-center text-sm font-medium"><div className="truncate" title={folder.name}>{folder.name}</div><div className="mt-1 text-xs font-normal text-on-surface-variant">{sizesByFolder[folder.id] == null ? "Unavailable" : formatBytes(sizesByFolder[folder.id]!)}</div></div>
            {activeMenuId === folder.id && createPortal(<><div className="fixed inset-0 z-30" onClick={event => {event.stopPropagation(); setActiveMenuId(null)}} /><div style={menuPosition} className="qv-menu fixed overflow-y-auto z-40 w-44 rounded-lg border border-outline-variant bg-surface-container-high p-1 text-left shadow-xl" onClick={event => event.stopPropagation()}><button type="button" className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setActiveMenuId(null); onDetails({kind: "folder", item: folder})}}><span aria-hidden="true" className="material-symbols-outlined mr-2 align-middle text-secondary" style={{fontSize: "16px"}}>info</span>Details</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setActiveMenuId(null); setCurrentFolderId(folder.id)}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">folder_open</span>Open folder</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setActiveMenuId(null); setFolderMoveTarget(folder)}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">drive_file_move</span>Move to folder</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setActiveMenuId(null); onShareFolder(folder.id)}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">share</span>Share</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setActiveMenuId(null); setRenameTarget({id: folder.id, name: folder.name, isFolder: true})}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">edit</span>Rename</button><button className="block w-full rounded px-3 py-2 text-left text-sm text-error hover:bg-surface-container" onClick={() => {setActiveMenuId(null); onDeleteFolders([folder.id])}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">delete</span>Move to trash</button></div></>, document.body)}
          </div>), ...visibleFiles.map(file => <div key={`file:${file.id}`} onClick={() => setSelectedId(file.id)} onDoubleClick={event => previewOnDoubleClick(event, file)} className={cn("group relative overflow-hidden rounded-xl border bg-surface-container-low transition-colors", selectedFiles.includes(file.id) ? "border-secondary" : "border-outline-variant")}>
            <div className="absolute left-2 top-2 z-10 rounded bg-surface-container-low/90 p-1"><input type="checkbox" aria-label={`Select ${file.name}`} checked={selectedFiles.includes(file.id)} onClick={event => event.stopPropagation()} onChange={() => toggleSelection(file.id)} /></div>
            <div className="absolute right-2 top-2 z-10 flex items-center rounded bg-surface-container-low/90">
              {scope !== "shared" && <button type="button" aria-label={starred.includes(file.id) ? `Remove ${file.name} from starred` : `Add ${file.name} to starred`} title={starred.includes(file.id) ? "Remove from starred" : "Add to starred"} aria-pressed={starred.includes(file.id)} onClick={event => {event.stopPropagation(); onToggleStar(file.id)}} className="rounded p-1 text-secondary"><span className="material-symbols-outlined" aria-hidden="true" style={{fontSize: "20px", fontVariationSettings: starred.includes(file.id) ? "'FILL' 1" : "'FILL' 0"}}>star</span></button>}
              <button type="button" aria-label={`Options for file ${file.name}`} aria-expanded={activeMenuId === file.id} onClick={event => toggleMenu(event, file.id, 192, 280)} className="rounded p-1 text-on-surface-variant hover:text-secondary"><span className="material-symbols-outlined" aria-hidden="true">more_vert</span></button>
            </div>
            <div className="flex aspect-[4/3] items-center justify-center overflow-hidden bg-surface-container"><GridThumbnail file={file} getThumbnail={getGridThumbnail} fallback={<div className="flex flex-col items-center gap-2"><span className="material-symbols-outlined text-secondary" aria-hidden="true" style={{fontSize: "52px"}}>description</span>{getFileBadge(file.name)}</div>} /></div>
            <div className="truncate border-t border-outline-variant px-4 py-3 text-center text-sm font-medium" title={file.name}>{file.name}</div>
            {activeMenuId === file.id && createPortal(<><div className="fixed inset-0 z-30" onClick={() => setActiveMenuId(null)} /><div style={menuPosition} className="qv-menu fixed overflow-y-auto z-40 flex w-48 flex-col rounded-lg border border-outline-variant bg-surface-container-high p-1 text-left shadow-xl"><button type="button" className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setActiveMenuId(null); onDetails({kind: "file", item: file})}}><span aria-hidden="true" className="material-symbols-outlined mr-2 align-middle text-secondary" style={{fontSize: "16px"}}>info</span>Details</button>
              <button className="rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setActiveMenuId(null); void onPreviewFile(file.id)}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">visibility</span>Preview</button>
              <button className="rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setActiveMenuId(null); void onDownloadFile(file.id)}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">download</span>Download</button>
              <button className="rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setActiveMenuId(null); onShareFile(file.id)}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">share</span>Share</button>

              <button className="rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setActiveMenuId(null); setRenameTarget({id: file.id, name: file.name, isFolder: false})}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">edit</span>Rename</button>
              <button className="rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setActiveMenuId(null); setMoveTarget({fileId: file.id, fileName: file.name})}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">drive_file_move</span>Move to folder</button>{(["copy", "move"] as const).map(mode => <button key={mode} type="button" className="rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setActiveMenuId(null); onClipboardFile(file.id, mode)}}><span aria-hidden="true" className="material-symbols-outlined mr-2 align-middle text-secondary" style={{fontSize: "16px"}}>{mode === "copy" ? "content_copy" : "content_cut"}</span>{mode === "copy" ? "Copy" : "Cut"}</button>)}
              <button className="rounded px-3 py-2 text-left text-sm text-error hover:bg-surface-container" onClick={() => {setActiveMenuId(null); void onDeleteFile(file.id)}}><span aria-hidden="true" className="material-symbols-outlined text-secondary">delete</span>Delete</button>
            </div></>, document.body)}
          </div>)].sort(orderElements)}
        </div>
      )}

      {newFolderOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setNewFolderOpen(false)}><form role="dialog" aria-modal="true" aria-label="New folder" className="w-full max-w-sm space-y-4 rounded-xl border border-outline-variant bg-surface-container-low p-6" onClick={event => event.stopPropagation()} onSubmit={event => {event.preventDefault(); if (!newFolderName.trim()) return; createFolder(userEmail, newFolderName.trim(), "cyan", currentFolderId); setNewFolderName(""); setNewFolderOpen(false); onRefresh()}}><h2 className="text-lg font-semibold">New folder</h2><label className="block text-sm">Folder name<input autoFocus required value={newFolderName} onChange={event => setNewFolderName(event.target.value)} className="mt-2 w-full rounded-lg border border-outline-variant bg-surface-container px-3 py-2" /></label><div className="flex justify-end gap-3"><button type="button" onClick={() => setNewFolderOpen(false)}>Cancel</button><button type="submit" className="rounded-lg bg-primary px-4 py-2 text-sm text-white">Create folder</button></div></form></div>}
      {bulkMoveOpen && <MoveFileDialog title="Move selected items" folders={moveDestinations(folders, selectedFolders)} onClose={() => setBulkMoveOpen(false)} onMove={folderId => {if (selectedFiles.length) onMoveFiles(selectedFiles, folderId); if (selectedFolders.length) onMoveFolders(selectedFolders, folderId); setBulkMoveOpen(false); setSelectedFiles([]); setSelectedFolders([])}} />}
      {folderMoveTarget && <MoveFileDialog title={`Move “${folderMoveTarget.name}”`} folders={moveDestinations(folders, [folderMoveTarget.id])} onClose={() => setFolderMoveTarget(null)} onMove={folderId => {onMoveFolders([folderMoveTarget.id], folderId); setFolderMoveTarget(null)}} />}

      {/* MODAL: Rename */}
      {renameTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4"
          onClick={() => setRenameTarget(null)}
        >
          <div
            className="w-full max-w-sm rounded-xl border border-outline-variant bg-surface-container-low p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-headline text-headline-md text-on-surface font-semibold mb-2">
              Rename {renameTarget.isFolder ? "Folder" : "File"}
            </h3>
            <form onSubmit={handleRenameSubmit} className="flex flex-col gap-4">
              <input
                type="text"
                required
                autoFocus
                value={renameTarget.name}
                onChange={(e) => setRenameTarget({ ...renameTarget, name: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded border border-outline-variant bg-surface-container text-on-surface text-body-md focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRenameTarget(null)}
                  className="px-4 py-2 rounded text-on-surface-variant hover:text-on-surface font-label text-label-md"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded bg-primary hover:bg-secondary text-on-primary font-label text-label-md font-medium"
                >
                  Save
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {moveTarget && <MoveFileDialog title={`Move “${moveTarget.fileName}”`} folders={folders} onClose={() => setMoveTarget(null)} onMove={folderId => {onMoveFiles([moveTarget.fileId], folderId); setMoveTarget(null); onRefresh()}} />}

    </section>
  )
}


function GridThumbnail({ file, getThumbnail, fallback }: { file: VaultFile; getThumbnail: (file: VaultFile) => Promise<string | null>; fallback: React.ReactNode }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    let created: string | null = null
    void getThumbnail(file).then(value => { created = value; if (active) setUrl(value); else if (value) URL.revokeObjectURL(value) }).catch(() => {})
    return () => { active = false; if (created) URL.revokeObjectURL(created) }
  }, [file.id, file.name, getThumbnail])
  return url ? file.type === "video" ? <video src={url} muted playsInline preload="metadata" className="h-full w-full object-contain" onError={() => setUrl(null)} /> : <img src={url} alt="" className="h-full w-full object-contain" onError={() => setUrl(null)} /> : <>{fallback}</>
}

function moveDestinations(folders: Folder[], excludedIds: string[]): Folder[] {
  const excluded = new Set(excludedIds)
  let changed = true
  while (changed) {
    changed = false
    for (const folder of folders) if (folder.parentId && excluded.has(folder.parentId) && !excluded.has(folder.id)) { excluded.add(folder.id); changed = true }
  }
  return folders.filter(folder => !excluded.has(folder.id))
}
