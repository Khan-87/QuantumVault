"use client"

import { useState, useMemo, useEffect } from "react"
import { createPortal } from "react-dom"
import { cn } from "@/lib/utils"
import { formatBytes, type VaultFile } from "@/lib/mock-data"
import {
  type Folder,
  loadFolders,
  loadFileFolderMap,
  createFolder,
  renameFolder,
  deleteFolder,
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
  onUpload: () => void
  onShareFile: (id: string) => void
  onDeleteFile: (id: string) => Promise<void>
  onRenameFile: (id: string, newName: string) => Promise<void>
  onRefresh: () => void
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
  onUpload,
  onShareFile,
  onDeleteFile,
  onRenameFile,
  onRefresh,
}: FileTableProps) {
  const [sortBy, setSortBy] = useState<"name" | "date" | "size">(scope === "recent" ? "date" : "name")
  const [sharedTab, setSharedTab] = useState<"by" | "with">("by")
  const [typeFilter, setTypeFilter] = useState("all")
  const [dateFilter, setDateFilter] = useState("all")
  const [sizeFilter, setSizeFilter] = useState("all")
  const [viewMode, setViewMode] = useState<"list" | "grid">("list")
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedFiles, setSelectedFiles] = useState<string[]>([])
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null)
  const [menuPosition, setMenuPosition] = useState({ top: 0, left: 0 })

  function toggleMenu(event: React.MouseEvent<HTMLButtonElement>, id: string, width: number, height: number) {
    event.stopPropagation()
    if (activeMenuId === id) { setActiveMenuId(null); return }
    const rect = event.currentTarget.getBoundingClientRect()
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))
    const below = rect.bottom + 4
    const top = below + height <= window.innerHeight - 8 ? below : Math.max(8, rect.top - height - 4)
    setMenuPosition({ top, left })
    setActiveMenuId(id)
  }

  useEffect(() => {
    if (!activeMenuId) return
    const close = () => setActiveMenuId(null)
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close() }
    window.addEventListener("scroll", close, true)
    window.addEventListener("resize", close)
    window.addEventListener("keydown", onKey)
    return () => { window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close); window.removeEventListener("keydown", onKey) }
  }, [activeMenuId])

  // Dialog States
  const [renameTarget, setRenameTarget] = useState<{ id: string; name: string; isFolder: boolean } | null>(null)
  const [newFolderModalOpen, setNewFolderModalOpen] = useState(false)
  const [newFolderName, setNewFolderName] = useState("")
  const [moveTarget, setMoveTarget] = useState<{ fileId: string; fileName: string } | null>(null)
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false)
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setBulkMoveOpen(false); setMoveTarget(null); setRenameTarget(null); setNewFolderModalOpen(false) }
    }
    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  }, [])

  // Folders and mapping from store
  const folders = loadFolders(userEmail)
  const fileFolderMap = loadFileFolderMap(userEmail)

  const currentFolder = folders.find((f) => f.id === currentFolderId)
  const breadcrumbs: Folder[] = []
  const visited = new Set<string>()
  let crumb = currentFolder
  while (crumb && !visited.has(crumb.id)) { breadcrumbs.unshift(crumb); visited.add(crumb.id); crumb = folders.find(folder => folder.id === crumb?.parentId) }

  // Visible files in current view
  const visibleFiles = useMemo(() => {
    let result = scope === "starred" ? files.filter(file => starred.includes(file.id)) : scope === "shared" ? [] : files

    // Filter by folder if not searching
    if (!searchQuery && scope === "all-files") {
      if (currentFolderId) {
        result = result.filter((f) => fileFolderMap[f.id] === currentFolderId)
      } else {
        result = result.filter((f) => !fileFolderMap[f.id])
      }
    }

    if (typeFilter !== "all") result = result.filter(file => file.type === typeFilter)
    if (dateFilter !== "all") result = result.filter(file => Date.now() - Date.parse(file.uploadedAt) <= Number(dateFilter) * 86400000)
    if (sizeFilter === "small") result = result.filter(file => file.size < 1024 * 1024)
    if (sizeFilter === "large") result = result.filter(file => file.size >= 1024 * 1024)

    // Filter by search query
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase()
      result = result.filter((f) => f.name.toLowerCase().includes(q))
    }

    const recentTime = (file: VaultFile) => Math.max(Date.parse(file.uploadedAt), Date.parse(opened[file.id] || file.uploadedAt))
    return [...result].sort((a, b) => sortBy === "name" ? a.name.localeCompare(b.name) : sortBy === "date" ? (scope === "recent" ? recentTime(b) - recentTime(a) : Date.parse(b.uploadedAt) - Date.parse(a.uploadedAt)) : b.size - a.size)
  }, [files, currentFolderId, fileFolderMap, searchQuery, sortBy, scope, starred, opened, typeFilter, dateFilter, sizeFilter])

  // Visible folders (only at root when not searching)
  const visibleFolders = useMemo(() => {
    if (scope === "recent") return folders.filter(folder => opened[`folder:${folder.id}`] && (!searchQuery.trim() || folder.name.toLowerCase().includes(searchQuery.trim().toLowerCase()))).sort((a, b) => Date.parse(opened[`folder:${b.id}`]) - Date.parse(opened[`folder:${a.id}`]))
    if (scope === "starred") return folders.filter(folder => starred.includes(`folder:${folder.id}`) && (!searchQuery.trim() || folder.name.toLowerCase().includes(searchQuery.trim().toLowerCase()))).sort((a, b) => a.name.localeCompare(b.name))
    if (scope !== "all-files") return []
    if (searchQuery.trim()) return folders.filter(folder => folder.name.toLowerCase().includes(searchQuery.trim().toLowerCase()))
    return folders.filter(folder => (folder.parentId ?? null) === currentFolderId).sort((a, b) => a.name.localeCompare(b.name))
  }, [folders, currentFolderId, searchQuery, scope, opened, starred])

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

  function handleCreateFolderSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!newFolderName.trim()) return
    createFolder(userEmail, newFolderName.trim(), "cyan", currentFolderId)
    setNewFolderName("")
    setNewFolderModalOpen(false)
    onRefresh()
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
  const selectedFile = files.find(file => file.id === selectedId)
  function toggleSelection(id: string) {
    setSelectedFiles(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id])
    setSelectedId(id)
  }
  function previewOnDoubleClick(event: React.MouseEvent, file: VaultFile) {
    if ((event.target as HTMLElement).closest("button, input, a")) return
    if (file.type === "image" || /\.pdf$/i.test(file.name)) void onPreviewFile(file.id)
  }

  return (
    <section aria-label="Files" tabIndex={0} onKeyDown={event => {
      const target = event.target as HTMLElement
      if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable || renameTarget || moveTarget || bulkMoveOpen || newFolderModalOpen) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") { event.preventDefault(); setSelectedFiles(visibleFiles.map(file => file.id)) }
      if (event.key === "Delete" && selectedFiles.length) { event.preventDefault(); for (const id of selectedFiles) void onDeleteFile(id); setSelectedFiles([]); setSelectedId(null) }
    }} className="flex flex-col gap-3 focus-visible:outline focus-visible:outline-primary">
      {/* Section Header */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3 min-w-0">
          {currentFolderId ? (
            <div className="flex items-center gap-2">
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
        <div className="flex items-center gap-2">
          <label className="sr-only" htmlFor="file-sort">Sort files</label><select id="file-sort" value={sortBy} onChange={event => setSortBy(event.target.value as "name" | "date" | "size")} className="rounded border border-outline-variant bg-surface-container-low px-2 py-1.5 text-sm text-on-surface"><option value="name">Name</option><option value="date">Newest</option><option value="size">Size</option></select>
          {scope === "all-files" && (
            <button
              type="button"
              onClick={() => setNewFolderModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-outline-variant bg-surface-container-low text-on-surface hover:bg-surface-container text-body-sm font-medium transition-colors"
            >
              <span className="material-symbols-outlined text-secondary" style={{ fontSize: "16px" }}>
                create_new_folder
              </span>
              <span>New Folder</span>
            </button>
          )}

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

      {scope === "shared" && <div className="flex gap-4 border-b border-outline-variant"><button className={cn("p-2 text-sm", sharedTab === "by" && "border-b-2 border-primary text-secondary")} onClick={() => setSharedTab("by")}>Shared by me</button><button className={cn("p-2 text-sm", sharedTab === "with" && "border-b-2 border-primary text-secondary")} onClick={() => setSharedTab("with")}>Shared with me</button></div>}
      <div className="flex flex-wrap gap-2 text-sm"><label>Type <select aria-label="Filter by type" className="rounded border border-outline-variant bg-surface-container-low p-1" value={typeFilter} onChange={event => setTypeFilter(event.target.value)}><option value="all">All</option><option value="image">Images</option><option value="document">Documents</option><option value="video">Video</option><option value="audio">Audio</option><option value="archive">Archives</option></select></label><label>Date <select aria-label="Filter by date" className="rounded border border-outline-variant bg-surface-container-low p-1" value={dateFilter} onChange={event => setDateFilter(event.target.value)}><option value="all">Any time</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option></select></label><label>Size <select aria-label="Filter by size" className="rounded border border-outline-variant bg-surface-container-low p-1" value={sizeFilter} onChange={event => setSizeFilter(event.target.value)}><option value="all">Any size</option><option value="small">Under 1 MB</option><option value="large">1 MB or more</option></select></label></div>

      <p className="text-xs text-on-surface-variant">{visibleFiles.length} {visibleFiles.length === 1 ? "file" : "files"}</p>
      {selectedFiles.length > 0 && <div className="flex flex-wrap items-center gap-3 rounded-lg border border-outline-variant bg-surface-container-low p-3 text-sm"><span>{selectedFiles.length} selected</span><button className="text-secondary" onClick={() => { for (const id of selectedFiles) void onDownloadFile(id) }}>Download</button><button className="text-secondary" disabled={selectedFiles.length !== 1} title={selectedFiles.length !== 1 ? "Select one file to share" : "Share file"} onClick={() => onShareFile(selectedFiles[0])}>Share</button><button className="text-secondary" onClick={() => setBulkMoveOpen(true)}>Move</button><button className="text-secondary" onClick={() => { for (const id of selectedFiles) if (!starred.includes(id)) onToggleStar(id) }}>Star</button><button className="text-error" onClick={() => { for (const id of selectedFiles) void onDeleteFile(id); setSelectedFiles([]); setSelectedId(null) }}>Move to trash</button><button onClick={() => { setSelectedFiles([]); setSelectedId(null) }}>Clear</button></div>}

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
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-outline-variant text-on-surface-variant bg-surface-container select-none">
                <th scope="col" className="py-3 px-4 font-label text-label-md">
                  <button onClick={() => setSortBy("name")}>Name</button>
                </th>
                <th scope="col" className="py-3 px-4 font-label text-label-md">
                  Owner
                </th>
                <th scope="col" className="py-3 px-4 font-label text-label-md">
                  <div className="inline-flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-secondary" style={{ fontSize: "16px" }} aria-hidden="true">
                      arrow_drop_down
                    </span>
                    <button onClick={() => setSortBy("date")}>Date Added</button>
                  </div>
                </th>
                <th scope="col" className="py-3 px-4 font-label text-label-md">
                  <div className="inline-flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-on-surface-variant" style={{ fontSize: "15px" }} aria-hidden="true">
                      swap_vert
                    </span>
                    <button onClick={() => setSortBy("size")}>File Size</button>
                  </div>
                </th>
                <th scope="col" className="py-3 px-3 w-10 text-right">
                  <span className="material-symbols-outlined text-on-surface-variant" style={{ fontSize: "18px" }}>
                    more_vert
                  </span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant/60">
              {/* Folders */}
              {visibleFolders.map((folder) => {
                const isSelected = selectedId === folder.id
                return (
                  <tr
                    key={folder.id}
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
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-3">
                        <span
                          className="material-symbols-outlined text-secondary shrink-0"
                          style={{ fontSize: "20px", fontVariationSettings: "'FILL' 1" }}
                          aria-hidden="true"
                        >
                          folder
                        </span>
                        <span className="font-body text-body-md text-on-surface font-medium hover:underline">
                          {folder.name}
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-full bg-surface-container-highest border border-outline-variant flex items-center justify-center text-xs font-medium text-secondary">
                          {ownerName.charAt(0).toUpperCase()}
                        </div>
                        <span className="font-body text-body-md text-on-surface-variant">Me</span>
                      </div>
                    </td>
                    <td className="py-2.5 px-4 tabular-nums">
                      <span className="font-body text-body-md text-on-surface-variant">
                        {new Date(folder.createdAt).toLocaleDateString()}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 tabular-nums">
                      <span className="font-mono text-mono-sm text-on-surface-variant">—</span>
                    </td>
                    <td className="whitespace-nowrap py-2.5 px-3 text-right relative">
                      <button type="button" aria-label={starred.includes(`folder:${folder.id}`) ? `Remove ${folder.name} from starred` : `Add ${folder.name} to starred`} title={starred.includes(`folder:${folder.id}`) ? "Remove from starred" : "Add to starred"} aria-pressed={starred.includes(`folder:${folder.id}`)} onClick={event => {event.stopPropagation(); onToggleStar(`folder:${folder.id}`)}} className="rounded p-1 text-secondary hover:bg-surface-container-high"><span aria-hidden="true" className="material-symbols-outlined" style={{fontSize: "18px", fontVariationSettings: starred.includes(`folder:${folder.id}`) ? "'FILL' 1" : "'FILL' 0"}}>star</span></button>
                      <button
                        type="button"
                        onClick={(e) => {
                          toggleMenu(e, folder.id, 176, 120)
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
                          <div className="fixed inset-0 z-30" onClick={() => setActiveMenuId(null)} />
                          <div style={menuPosition} className="fixed w-44 rounded-lg border border-outline-variant bg-surface-container-high shadow-xl p-1 z-40 text-left flex flex-col gap-0.5">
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
                              Open Folder
                            </button>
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
                                deleteFolder(userEmail, folder.id)
                                onRefresh()
                              }}
                              className="flex items-center gap-2 px-3 py-1.5 rounded text-body-sm text-error hover:bg-error-container/30"
                            >
                              <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
                                delete
                              </span>
                              Delete Folder
                            </button>
                          </div>
                        </>, document.body
                      )}
                    </td>
                  </tr>
                )
              })}

              {/* Files */}
              {visibleFiles.map((file) => {
                const isSelected = selectedId === file.id
                return (
                  <tr
                    key={file.id}
                    onClick={() => setSelectedId(file.id)}
                    onDoubleClick={(event) => previewOnDoubleClick(event, file)}
                    className={cn(
                      "transition-colors duration-150 cursor-pointer select-none",
                      isSelected
                        ? "bg-primary-container/35 hover:bg-primary-container/50"
                        : "hover:bg-surface-container"
                    )}
                  >
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-3">
                        <input type="checkbox" aria-label={`Select ${file.name}`} checked={selectedFiles.includes(file.id)} onClick={event => event.stopPropagation()} onChange={() => toggleSelection(file.id)} />
                        {getFileBadge(file.name)}
                        <span className="font-body text-body-md text-on-surface truncate max-w-xs md:max-w-md">
                          {file.name}
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-full bg-surface-container-highest border border-outline-variant flex items-center justify-center text-xs font-medium text-secondary">
                          {ownerName.charAt(0).toUpperCase()}
                        </div>
                        <span className="font-body text-body-md text-on-surface-variant">Me</span>
                      </div>
                    </td>
                    <td className="py-2.5 px-4 tabular-nums">
                      <span className="font-body text-body-md text-on-surface-variant">
                        {new Date(file.uploadedAt).toLocaleDateString()}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 tabular-nums">
                      <span className="font-mono text-mono-sm text-on-surface-variant">
                        {formatBytes(file.size)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap py-2.5 px-3 text-right relative">
                      {scope !== "shared" && <><button type="button" aria-label={starred.includes(file.id) ? `Remove ${file.name} from starred` : `Add ${file.name} to starred`} title={starred.includes(file.id) ? "Remove from starred" : "Add to starred"} aria-pressed={starred.includes(file.id)} onClick={event => { event.stopPropagation(); onToggleStar(file.id) }} className="rounded p-1 text-secondary hover:bg-surface-container-high"><span aria-hidden="true" className="material-symbols-outlined" style={{fontSize: "18px", fontVariationSettings: starred.includes(file.id) ? "'FILL' 1" : "'FILL' 0"}}>star</span></button></>}
                      <button
                        type="button"
                        onClick={(e) => {
                          toggleMenu(e, file.id, 192, 275)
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
                          <div className="fixed inset-0 z-30" onClick={() => setActiveMenuId(null)} />
                          <div style={menuPosition} className="fixed w-48 rounded-lg border border-outline-variant bg-surface-container-high shadow-xl p-1 z-40 text-left flex flex-col gap-0.5">
                            <button type="button" onClick={() => { setActiveMenuId(null); void onPreviewFile(file.id) }} className="flex items-center gap-2 rounded px-3 py-1.5 text-body-sm hover:bg-surface-container"><span className="material-symbols-outlined text-secondary" style={{fontSize: "16px"}}>visibility</span>Preview</button>
                            <button type="button" onClick={() => { setActiveMenuId(null); onShareFile(file.id) }} className="flex items-center gap-2 rounded px-3 py-1.5 text-body-sm hover:bg-surface-container"><span className="material-symbols-outlined text-secondary" style={{fontSize: "16px"}}>share</span>Share</button>
                            <button type="button" aria-label={starred.includes(file.id) ? "Remove from starred" : "Add to starred"} title={starred.includes(file.id) ? "Remove from starred" : "Add to starred"} aria-pressed={starred.includes(file.id)} onClick={() => { setActiveMenuId(null); onToggleStar(file.id) }} className="flex items-center rounded px-3 py-1.5 hover:bg-surface-container"><span aria-hidden="true" className="material-symbols-outlined text-secondary" style={{fontSize: "20px", fontVariationSettings: starred.includes(file.id) ? "'FILL' 1" : "'FILL' 0"}}>star</span></button>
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
                              Move to Folder
                            </button>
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
                              Delete File
                            </button>
                          </div>
                        </>, document.body
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : (
        /* GRID VIEW */
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {visibleFolders.map(folder => <div key={folder.id} role="button" tabIndex={0} aria-label={`Open folder ${folder.name}`} onClick={() => setCurrentFolderId(folder.id)} onKeyDown={event => { if (event.target === event.currentTarget && event.key === "Enter") setCurrentFolderId(folder.id) }} className="group relative overflow-hidden rounded-xl border border-outline-variant bg-surface-container-low transition-colors hover:border-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
            <div className="absolute right-2 top-2 z-10 flex items-center rounded bg-surface-container-low/90"><button type="button" aria-label={starred.includes(`folder:${folder.id}`) ? `Remove ${folder.name} from starred` : `Add ${folder.name} to starred`} title={starred.includes(`folder:${folder.id}`) ? "Remove from starred" : "Add to starred"} aria-pressed={starred.includes(`folder:${folder.id}`)} onClick={event => {event.stopPropagation(); onToggleStar(`folder:${folder.id}`)}} className="rounded p-1 text-secondary"><span aria-hidden="true" className="material-symbols-outlined" style={{fontSize: "20px", fontVariationSettings: starred.includes(`folder:${folder.id}`) ? "'FILL' 1" : "'FILL' 0"}}>star</span></button><button type="button" aria-label={`Options for folder ${folder.name}`} aria-expanded={activeMenuId === folder.id} onClick={event => toggleMenu(event, folder.id, 176, 120)} className="rounded p-1 text-on-surface-variant hover:text-secondary"><span aria-hidden="true" className="material-symbols-outlined">more_vert</span></button></div>
            <div className="flex aspect-[4/3] items-center justify-center bg-surface-container"><span className="material-symbols-outlined text-secondary" style={{fontSize: "56px", fontVariationSettings: "'FILL' 1"}} aria-hidden="true">folder</span></div>
            <div className="truncate border-t border-outline-variant px-4 py-3 text-center text-sm font-medium" title={folder.name}>{folder.name}</div>
            {activeMenuId === folder.id && createPortal(<><div className="fixed inset-0 z-30" onClick={event => {event.stopPropagation(); setActiveMenuId(null)}} /><div style={menuPosition} className="fixed z-40 w-44 rounded-lg border border-outline-variant bg-surface-container-high p-1 text-left shadow-xl" onClick={event => event.stopPropagation()}><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setActiveMenuId(null); setCurrentFolderId(folder.id)}}>Open folder</button><button className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setActiveMenuId(null); setRenameTarget({id: folder.id, name: folder.name, isFolder: true})}}>Rename</button><button className="block w-full rounded px-3 py-2 text-left text-sm text-error hover:bg-surface-container" onClick={() => {setActiveMenuId(null); deleteFolder(userEmail, folder.id); onRefresh()}}>Delete folder</button></div></>, document.body)}
          </div>)}
          {visibleFiles.map(file => <div key={file.id} onClick={() => setSelectedId(file.id)} onDoubleClick={event => previewOnDoubleClick(event, file)} className={cn("group relative overflow-hidden rounded-xl border bg-surface-container-low transition-colors", selectedId === file.id ? "border-secondary" : "border-outline-variant hover:border-secondary")}>
            <div className="absolute left-2 top-2 z-10 rounded bg-surface-container-low/90 p-1"><input type="checkbox" aria-label={`Select ${file.name}`} checked={selectedFiles.includes(file.id)} onClick={event => event.stopPropagation()} onChange={() => toggleSelection(file.id)} /></div>
            <div className="absolute right-2 top-2 z-10 flex items-center rounded bg-surface-container-low/90">
              {scope !== "shared" && <button type="button" aria-label={starred.includes(file.id) ? `Remove ${file.name} from starred` : `Add ${file.name} to starred`} title={starred.includes(file.id) ? "Remove from starred" : "Add to starred"} aria-pressed={starred.includes(file.id)} onClick={event => {event.stopPropagation(); onToggleStar(file.id)}} className="rounded p-1 text-secondary"><span className="material-symbols-outlined" aria-hidden="true" style={{fontSize: "20px", fontVariationSettings: starred.includes(file.id) ? "'FILL' 1" : "'FILL' 0"}}>star</span></button>}
              <button type="button" aria-label={`Options for file ${file.name}`} aria-expanded={activeMenuId === file.id} onClick={event => toggleMenu(event, file.id, 192, 275)} className="rounded p-1 text-on-surface-variant hover:text-secondary"><span className="material-symbols-outlined" aria-hidden="true">more_vert</span></button>
            </div>
            <div className="flex aspect-[4/3] items-center justify-center overflow-hidden bg-surface-container"><GridThumbnail file={file} getThumbnail={getGridThumbnail} fallback={<div className="flex flex-col items-center gap-2"><span className="material-symbols-outlined text-secondary" aria-hidden="true" style={{fontSize: "52px"}}>description</span>{getFileBadge(file.name)}</div>} /></div>
            <div className="truncate border-t border-outline-variant px-4 py-3 text-center text-sm font-medium" title={file.name}>{file.name}</div>
            {activeMenuId === file.id && createPortal(<><div className="fixed inset-0 z-30" onClick={() => setActiveMenuId(null)} /><div style={menuPosition} className="fixed z-40 flex w-48 flex-col rounded-lg border border-outline-variant bg-surface-container-high p-1 text-left shadow-xl">
              <button className="rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setActiveMenuId(null); void onPreviewFile(file.id)}}>Preview</button>
              <button className="rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setActiveMenuId(null); void onDownloadFile(file.id)}}>Download</button>
              <button className="rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setActiveMenuId(null); onShareFile(file.id)}}>Share</button>
              <button aria-label={starred.includes(file.id) ? "Remove from starred" : "Add to starred"} title={starred.includes(file.id) ? "Remove from starred" : "Add to starred"} aria-pressed={starred.includes(file.id)} className="rounded px-3 py-2 text-left hover:bg-surface-container" onClick={() => {setActiveMenuId(null); onToggleStar(file.id)}}><span className="material-symbols-outlined text-secondary" aria-hidden="true" style={{fontSize: "20px", fontVariationSettings: starred.includes(file.id) ? "'FILL' 1" : "'FILL' 0"}}>star</span></button>
              <button className="rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setActiveMenuId(null); setRenameTarget({id: file.id, name: file.name, isFolder: false})}}>Rename</button>
              <button className="rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setActiveMenuId(null); setMoveTarget({fileId: file.id, fileName: file.name})}}>Move</button>
              <button className="rounded px-3 py-2 text-left text-sm text-error hover:bg-surface-container" onClick={() => {setActiveMenuId(null); void onDeleteFile(file.id)}}>Delete</button>
            </div></>, document.body)}
          </div>)}
        </div>
      )}

      {selectedFile && <aside aria-label="File details" className="rounded-xl border border-outline-variant bg-surface-container-low p-5 lg:fixed lg:right-4 lg:top-24 lg:z-20 lg:w-72 lg:shadow-xl"><div className="flex items-start justify-between gap-3"><h3 className="break-all font-semibold">{selectedFile.name}</h3><button aria-label="Close file details" onClick={() => setSelectedId(null)}><span className="material-symbols-outlined">close</span></button></div><dl className="mt-4 grid grid-cols-2 gap-3 text-sm"><dt className="text-on-surface-variant">Type</dt><dd>{selectedFile.name.includes(".") ? selectedFile.name.split(".").pop()?.toUpperCase() : "File"}</dd><dt className="text-on-surface-variant">Size</dt><dd>{formatBytes(selectedFile.size)}</dd><dt className="text-on-surface-variant">Owner</dt><dd>Me</dd><dt className="text-on-surface-variant">Date added</dt><dd>{new Date(selectedFile.uploadedAt).toLocaleDateString()}</dd><dt className="text-on-surface-variant">Location</dt><dd>{folders.find(folder => folder.id === fileFolderMap[selectedFile.id])?.name || "My files"}</dd></dl><div className="mt-4 flex gap-3"><button className="rounded-lg bg-primary px-4 py-2 text-sm text-white" onClick={() => void onDownloadFile(selectedFile.id)}>Download</button><button className="text-sm text-secondary" onClick={() => onShareFile(selectedFile.id)}>Share</button></div><div className="mt-3 flex flex-wrap gap-3 text-sm"><button onClick={() => void onPreviewFile(selectedFile.id)}>Preview</button><button onClick={() => setRenameTarget({id: selectedFile.id, name: selectedFile.name, isFolder: false})}>Rename</button><button onClick={() => setMoveTarget({fileId: selectedFile.id, fileName: selectedFile.name})}>Move</button><button aria-label={starred.includes(selectedFile.id) ? "Remove from starred" : "Add to starred"} title={starred.includes(selectedFile.id) ? "Remove from starred" : "Add to starred"} aria-pressed={starred.includes(selectedFile.id)} onClick={() => onToggleStar(selectedFile.id)}><span aria-hidden="true" className="material-symbols-outlined text-secondary" style={{fontSize: "18px", fontVariationSettings: starred.includes(selectedFile.id) ? "'FILL' 1" : "'FILL' 0"}}>star</span></button><button className="text-error" onClick={() => { void onDeleteFile(selectedFile.id); setSelectedId(null) }}>Delete</button></div></aside>}
      {bulkMoveOpen && <div role="dialog" aria-modal="true" aria-label="Move selected files" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"><div className="w-full max-w-md space-y-3 rounded-xl border border-outline-variant bg-surface-container-low p-6"><h2 className="font-semibold">Move selected files</h2>{[{id: "", name: "My files"}, ...folders].map(folder => <button key={folder.id} className="block w-full rounded p-2 text-left hover:bg-surface-container" onClick={() => { onMoveFiles(selectedFiles, folder.id || null); setBulkMoveOpen(false); setSelectedFiles([]) }}>{folder.name}</button>)}<button onClick={() => setBulkMoveOpen(false)}>Cancel</button></div></div>}

      {/* MODAL: Create New Folder */}
      {newFolderModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4"
          onClick={() => setNewFolderModalOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-xl border border-outline-variant bg-surface-container-low p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-headline text-headline-md text-on-surface font-semibold mb-2">
              Create New Folder
            </h3>
            <form onSubmit={handleCreateFolderSubmit} className="flex flex-col gap-4">
              <input
                type="text"
                placeholder="Folder name"
                required
                autoFocus
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded border border-outline-variant bg-surface-container text-on-surface text-body-md focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setNewFolderModalOpen(false)}
                  className="px-4 py-2 rounded text-on-surface-variant hover:text-on-surface font-label text-label-md"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded bg-primary hover:bg-secondary text-on-primary font-label text-label-md font-medium"
                >
                  Create
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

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

      {/* MODAL: Move to Folder */}
      {moveTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4"
          onClick={() => setMoveTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-outline-variant bg-surface-container-low p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-headline text-headline-md text-on-surface font-semibold mb-2">
              Move &ldquo;{moveTarget.fileName}&rdquo;
            </h3>
            <p className="font-body text-body-sm text-on-surface-variant mb-4">
              Choose a folder to place this file in:
            </p>
            <div className="flex flex-col gap-1 max-h-60 overflow-y-auto mb-4">
              <button
                type="button"
                onClick={() => {
                  onMoveFiles([moveTarget.fileId], null)
                  setMoveTarget(null)
                  onRefresh()
                }}
                className="flex items-center gap-2.5 px-3 py-2 rounded text-left hover:bg-surface-container font-label text-label-md text-on-surface"
              >
                <span className="material-symbols-outlined text-secondary" style={{ fontSize: "18px" }}>
                  home
                </span>
                Root / All Files
              </button>
              {folders.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    onMoveFiles([moveTarget.fileId], f.id)
                    setMoveTarget(null)
                    onRefresh()
                  }}
                  className="flex items-center gap-2.5 px-3 py-2 rounded text-left hover:bg-surface-container font-label text-label-md text-on-surface"
                >
                  <span className="material-symbols-outlined text-secondary" style={{ fontSize: "18px" }}>
                    folder
                  </span>
                  {f.name}
                </button>
              ))}
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setMoveTarget(null)}
                className="px-4 py-2 rounded text-on-surface-variant hover:text-on-surface font-label text-label-md"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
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
  return url ? <img src={url} alt="" className="h-full w-full object-contain" /> : <>{fallback}</>
}
