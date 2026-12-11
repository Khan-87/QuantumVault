"use client"

import { useEffect, useRef, useState } from "react"
import { type Folder } from "@/lib/folder-store"

export function MoveFileDialog({ title, folders, onClose, onMove }: {
  title: string
  folders: Folder[]
  onClose: () => void
  onMove: (folderId: string | null) => void
}) {
  const [folderId, setFolderId] = useState<string | null>(null)
  const dialog = useRef<HTMLDivElement>(null)
  const current = folders.find(folder => folder.id === folderId)
  const children = folders.filter(folder => (folder.parentId ?? null) === folderId)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true, sensitivity: "base"}))
  const path: Folder[] = []
  const visited = new Set<string>()
  let ancestor = current
  while (ancestor && !visited.has(ancestor.id)) {
    visited.add(ancestor.id)
    path.unshift(ancestor)
    ancestor = folders.find(folder => folder.id === ancestor?.parentId)
  }
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    dialog.current?.focus()
    return () => previous?.focus()
  }, [])

  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
    <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}
      className="w-full max-w-md space-y-4 rounded-xl border border-outline-variant bg-surface-container-low p-6 shadow-xl"
      onClick={event => event.stopPropagation()} onKeyDown={event => {
        if (event.key === "Escape") { event.stopPropagation(); onClose() }
        if (event.key === "Tab") {
          const buttons = dialog.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")
          if (!buttons?.length) return
          const first = buttons[0], last = buttons[buttons.length - 1]
          if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {event.preventDefault(); last.focus()}
          else if (!event.shiftKey && document.activeElement === last) {event.preventDefault(); first.focus()}
        }
      }}>
      <h2 className="font-semibold">{title}</h2>
      <p className="text-sm text-on-surface-variant">Open a folder, then choose Move here.</p>
      <nav aria-label="Destination folder" className="flex flex-wrap items-center gap-2 text-sm">
        <button type="button" className="text-secondary hover:underline" onClick={() => setFolderId(null)}>My Files</button>
        {path.map(folder => <span key={folder.id} className="inline-flex items-center gap-2"><span aria-hidden="true">/</span><button type="button" className="break-all text-secondary hover:underline" onClick={() => setFolderId(folder.id)}>{folder.name}</button></span>)}
      </nav>
      {folderId && <button type="button" className="flex items-center gap-2 text-sm text-secondary" onClick={() => setFolderId(current?.parentId ?? null)}><span aria-hidden="true" className="material-symbols-outlined">arrow_back</span>Back</button>}
      <div className="max-h-60 min-h-24 overflow-y-auto rounded-lg border border-outline-variant p-2">
        {children.length ? children.map(folder => <button key={folder.id} type="button" className="flex w-full items-center gap-3 rounded p-3 text-left hover:bg-surface-container" onClick={() => setFolderId(folder.id)}>
          <span aria-hidden="true" className="material-symbols-outlined text-secondary">folder</span><span className="min-w-0 flex-1 break-all">{folder.name}</span><span aria-hidden="true" className="material-symbols-outlined">chevron_right</span>
        </button>) : <p className="p-3 text-sm text-on-surface-variant">No subfolders. You can move your files here.</p>}
      </div>
      <div className="flex justify-end gap-3">
        <button type="button" className="rounded border border-outline-variant px-4 py-2" onClick={onClose}>Cancel</button>
        <button type="button" className="rounded bg-primary px-4 py-2 text-white" disabled={folderId !== null && !current} onClick={() => onMove(folderId)}>Move here</button>
      </div>
    </div>
  </div>
}
