"use client"
import { useEffect, useRef, useState } from "react"
import { cn } from "@/lib/utils"

export type ConflictChoice = (original: string, suggested: string, folder: boolean, canReplace: boolean) => Promise<{name: string; replace: boolean} | null>
type Task = { id: string; name: string; files: File[]; folder: boolean; destination: string | null; finalizeOnly?: boolean; progress: number; status: "preparing" | "uploading" | "done" | "error" | "cancelled"; error?: string }
export function UploadArea({ onUpload, onCreateFolders, onPrepareFiles, onFileSettled, onFileUploaded, onFolderUploaded, folderDestination, uploadFile, fileInputRef, folderInputRef, compact = false, hideDropZone = false }: {
  onUpload: () => void | Promise<void>; onCreateFolders: (paths: string[], choose: ConflictChoice) => Promise<Record<string, string>>; onPrepareFiles: (files: File[], choose: ConflictChoice) => Promise<File[] | null>; onFileSettled: (file: File, uploaded: boolean) => void; onFileUploaded: (file: File) => Promise<void>; onFolderUploaded: (name: string, destination: string | null) => Promise<void>; folderDestination: string | null; uploadFile: (file: File, onProgress: (pct: number) => void, signal: AbortSignal, folder: boolean) => Promise<unknown>; fileInputRef?: React.RefObject<HTMLInputElement | null>; folderInputRef?: React.RefObject<HTMLInputElement | null>; compact?: boolean; hideDropZone?: boolean
}) {
  const [dragging, setDragging] = useState(false)
  const [chooseUpload, setChooseUpload] = useState(false)
  const [conflict, setConflict] = useState<{original: string; suggested: string; folder: boolean; canReplace: boolean; resolve: (value: {name: string; replace: boolean} | null) => void} | null>(null)
  const [conflictName, setConflictName] = useState("")
  const conflictQueue = useRef(Promise.resolve())
  const preparationQueue = useRef(Promise.resolve())
  const [dropError, setDropError] = useState("")
  const [tasks, setTasks] = useState<Task[]>([])
  const [panelOpen, setPanelOpen] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const internalRef = useRef<HTMLInputElement>(null)
  const internalFolderRef = useRef<HTMLInputElement>(null)
  const controllers = useRef(new Map<string, AbortController>())
  const inputRef = fileInputRef || internalRef
  const directoryRef = folderInputRef || internalFolderRef
  useEffect(() => {
    if (!panelOpen) return
    const dismiss = (event: PointerEvent) => {
      if (panelRef.current?.contains(event.target as Node)) return
      setPanelOpen(false)
      setTasks(current => current.filter(task => task.status === "preparing" || task.status === "uploading"))
    }
    document.addEventListener("pointerdown", dismiss)
    return () => document.removeEventListener("pointerdown", dismiss)
  }, [panelOpen])
  function prepare<T>(operation: () => Promise<T>): Promise<T> {
    const result = preparationQueue.current.then(operation)
    preparationQueue.current = result.then(() => {}, () => {})
    return result
  }
  const chooseConflict: ConflictChoice = (original, suggested, folder, canReplace) => {
    const choice = conflictQueue.current.then(() => new Promise<{name: string; replace: boolean} | null>(resolve => {
      setConflictName(suggested)
      setConflict({original, suggested, folder, canReplace, resolve})
    }))
    conflictQueue.current = choice.then(() => {})
    return choice
  }
  function answerConflict(value: {name: string; replace: boolean} | null) {
    conflict?.resolve(value)
    setConflict(null)
  }
  async function run(task: Task) {
    const controller = new AbortController()
    controllers.current.set(task.id, controller)
    setTasks(current => current.map(item => item.id === task.id ? { ...item, status: "preparing", progress: 0, error: undefined } : item))
    const failed: File[] = []
    let lastError = "Upload failed"
    try {
      for (let index = 0; !task.finalizeOnly && index < task.files.length; index++) {
        if (controller.signal.aborted) break
        const file = task.files[index]
        let uploaded = false
        try {
          await uploadFile(file, progress => setTasks(current => current.map(item => item.id === task.id ? { ...item, status: "uploading", progress: Math.round((index * 100 + progress) / task.files.length) } : item)), controller.signal, task.folder)
          uploaded = true
          if (!task.folder) {
            try { await onFileUploaded(file) } catch { setDropError("The new file uploaded, but replacing the original did not finish. Check My Files and Trash before retrying.") }
          }
          await onUpload()
        } catch (error) {
          if (controller.signal.aborted) break
          failed.push(file)
          lastError = error instanceof Error ? error.message : "Upload failed"
        } finally { if (!task.folder) onFileSettled(file, uploaded) }
      }
      if (task.folder && !controller.signal.aborted && !failed.length) {
        try { await onFolderUploaded(task.name, task.destination) }
        catch {
          setTasks(current => current.map(item => item.id === task.id ? {...item, status: "error", finalizeOnly: true, error: "Files uploaded, but replacement did not finish. Retry to finish."} : item))
          return
        }
      }
      setTasks(current => current.map(item => item.id !== task.id ? item : controller.signal.aborted
        ? { ...item, status: "cancelled" }
        : failed.length ? { ...item, files: failed, status: "error", error: task.folder ? `${failed.length} ${failed.length === 1 ? "file" : "files"} failed. ${lastError}` : lastError }
        : { ...item, status: "done", progress: 100 }))
    } finally { controllers.current.delete(task.id) }
  }
  async function addFiles(files: FileList | File[] | null, folder = false) {
    if (!files?.length) return
    const selected = folder ? Array.from(files) : await prepare(() => onPrepareFiles(Array.from(files), chooseConflict))
    if (!selected?.length) return
    const added: Task[] = folder
      ? [{ id: crypto.randomUUID(), name: selected[0].webkitRelativePath.split("/")[0] || "Folder", files: selected, folder: true, destination: folderDestination, progress: 0, status: "preparing" }]
      : selected.map(file => ({ id: crypto.randomUUID(), name: file.name, files: [file], folder: false, destination: folderDestination, progress: 0, status: "preparing" }))
    setTasks(current => [...current.filter(task => task.status !== "done" && task.status !== "cancelled"), ...added])
    setPanelOpen(true)
    for (const task of added) void run(task)
  }
  async function addSelectedFolder(files: FileList | null) {
    if (!files?.length) return
    const selected = Array.from(files)
    const paths = [...new Set(selected.map(file => file.webkitRelativePath.split("/").slice(0, -1).join("/")).filter(Boolean))]
    try {
      setDropError("")
      const names = await prepare(() => onCreateFolders(paths, chooseConflict))
      await addFiles(renameFolderFiles(selected, names), true)
    } catch (error) { if (!(error instanceof DOMException && error.name === "AbortError")) setDropError("Could not upload the selected folder. Please try again.") }
  }
  async function handleDrop(items: { entry: FileSystemEntry | null; file: File | null }[]) {
    setDropError("")
    try {
      const files: File[] = [], folders: File[][] = [], paths: string[] = []
      for (const item of items) {
        if (item.entry?.isDirectory) {
          const selected: File[] = []
          await readDroppedEntry(item.entry, "", selected, paths)
          if (selected.length) folders.push(selected)
        } else if (item.file) files.push(item.file)
        else if (item.entry) await readDroppedEntry(item.entry, "", files, paths)
      }
      if (!files.length && !folders.length && !paths.length) throw new Error("This browser could not read the dropped items.")
      const names = paths.length ? await prepare(() => onCreateFolders(paths, chooseConflict)) : {}
      if (files.length) await addFiles(files)
      for (const folder of folders) await addFiles(renameFolderFiles(folder, names), true)
      const rootsWithFiles = new Set(folders.map(folder => folder[0].webkitRelativePath.split("/")[0]))
      for (const [root, name] of Object.entries(names)) if (!rootsWithFiles.has(root)) await onFolderUploaded(name, folderDestination)
    } catch (error) { if (!(error instanceof DOMException && error.name === "AbortError")) setDropError("Could not upload the dropped folder. Please try again.") }
  }
  return <section aria-label="Upload files" className="space-y-3">
    <div role="button" tabIndex={0} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setChooseUpload(true) } }} onClick={() => setChooseUpload(true)}
      onDragOver={event => {event.preventDefault(); setDragging(true)}} onDragLeave={() => setDragging(false)} onDrop={event => {event.preventDefault(); setDragging(false); const items = Array.from(event.dataTransfer.items, item => ({entry: item.webkitGetAsEntry?.() || null, file: item.getAsFile()})); if (items.length) void handleDrop(items); else void addFiles(Array.from(event.dataTransfer.files))}}
      className={cn("flex cursor-pointer items-center gap-2 rounded-xl border border-dashed bg-surface-container-low px-6 text-center transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary", hideDropZone && "hidden", compact ? "justify-center py-3" : "flex-col py-10", dragging ? "border-secondary bg-surface-container" : "border-outline hover:border-primary hover:bg-surface-container")}>
      <span className="material-symbols-outlined text-2xl text-secondary" aria-hidden="true">cloud_upload</span><p className="text-sm font-medium">Drop files or folders here to upload</p>{!compact && <p className="text-xs text-on-surface-variant">Up to 500 MB</p>}
    </div>
    <input ref={inputRef} type="file" multiple className="sr-only" tabIndex={-1} onChange={event => {const files = Array.from(event.target.files || []); void addFiles(files); event.target.value = ""}} />
    <input ref={directoryRef} type="file" multiple {...{webkitdirectory: ""}} className="sr-only" tabIndex={-1} onChange={event => {const files = event.target.files; void addSelectedFolder(files); event.target.value = ""}} />
    {dropError && <p role="alert" className="text-sm text-error">{dropError}</p>}
    {conflict && <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4" onKeyDown={event => {if (event.key === "Escape") answerConflict(null)}}>
      <div role="dialog" aria-modal="true" aria-label="Item already exists" className="w-full max-w-md space-y-4 rounded-xl border border-outline-variant bg-surface-container-low p-6 shadow-xl">
        <h2 className="text-lg font-semibold">{conflict.folder ? "Folder" : "File"} already exists</h2>
        <p className="text-sm text-on-surface-variant">“{conflict.original}” is already in this location. Replace it, or keep both with a different name.</p>
        <label className="block text-sm">Name for the new {conflict.folder ? "folder" : "file"}<input autoFocus value={conflictName} onChange={event => setConflictName(event.target.value)} className="mt-2 w-full rounded-lg border border-outline-variant bg-surface-container px-3 py-2" /></label>
        <div className="flex flex-wrap justify-end gap-2"><button type="button" className="rounded border border-outline-variant px-3 py-2 text-sm" onClick={() => answerConflict(null)}>Cancel</button><button type="button" disabled={!conflict.canReplace} className="rounded border border-outline-variant px-3 py-2 text-sm disabled:opacity-50" onClick={() => answerConflict({name: conflict.original, replace: true})}>Replace</button><button type="button" className="rounded bg-primary px-3 py-2 text-sm text-white" onClick={() => answerConflict({name: conflictName, replace: false})}>Keep both</button></div>
      </div>
    </div>}
    {chooseUpload && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setChooseUpload(false)} onKeyDown={event => {if (event.key === "Escape") setChooseUpload(false)}}>
      <div role="dialog" aria-modal="true" aria-label="Choose what to upload" className="w-full max-w-sm space-y-3 rounded-xl border border-outline-variant bg-surface-container-low p-6 shadow-xl" onClick={event => event.stopPropagation()}>
        <h2 className="font-semibold">Choose what to upload</h2>
        <button type="button" autoFocus className="block w-full rounded border border-outline-variant px-4 py-2 text-left hover:bg-surface-container" onClick={() => {setChooseUpload(false); inputRef.current?.click()}}>Upload file</button>
        <button type="button" className="block w-full rounded border border-outline-variant px-4 py-2 text-left hover:bg-surface-container" onClick={() => {setChooseUpload(false); directoryRef.current?.click()}}>Upload folder</button>
        <button type="button" className="block w-full rounded px-4 py-2 text-left hover:bg-surface-container" onClick={() => setChooseUpload(false)}>Cancel</button>
      </div>
    </div>}
    {panelOpen && tasks.length > 0 && <div ref={panelRef} className="fixed bottom-4 right-4 z-40 w-[min(24rem,calc(100vw-2rem))] max-h-[50vh] overflow-y-auto space-y-3 rounded-xl border border-outline-variant bg-surface-container-low p-4 shadow-xl" aria-live="polite"><div className="flex justify-between"><span className="text-sm font-medium">Uploads</span><button className="text-xs text-on-surface-variant hover:text-on-surface" onClick={() => setTasks(current => current.filter(task => task.status !== "done" && task.status !== "cancelled"))}>Clear completed</button></div>
      {tasks.map(task => <div key={task.id} className="space-y-1"><div className="flex items-center justify-between gap-3 text-sm"><span className="truncate">{task.name}{task.folder ? " (folder)" : ""}</span><span className={cn("shrink-0 text-xs", task.status === "error" ? "text-error" : "text-on-surface-variant")}>{task.status === "preparing" ? "Preparing…" : task.status === "uploading" ? `${task.progress}%` : task.status === "done" ? "Uploaded" : task.status === "cancelled" ? "Cancelled" : "Failed"}</span>{(task.status === "preparing" || (task.status === "uploading" && task.progress < 95)) && <button className="text-secondary" onClick={() => controllers.current.get(task.id)?.abort()}>Cancel</button>}</div>
        <div className="h-1 overflow-hidden rounded-full bg-surface-container-highest"><div className={cn("h-full rounded-full", task.status === "error" ? "bg-error" : "bg-primary")} style={{ width: `${task.progress}%` }} /></div>
        {task.status === "error" && <div className="flex justify-between gap-3 text-xs"><span className="text-error">{task.error}</span><button className="text-secondary underline" onClick={() => void run(task)}>Retry</button></div>}
      </div>)}
    </div>}
  </section>
}

/** Read every batch of entries, preserving paths for the existing folder upload flow. */
async function readDroppedEntry(entry: FileSystemEntry, parent: string, files: File[], folders: string[]): Promise<void> {
  const path = parent ? `${parent}/${entry.name}` : entry.name
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject))
    if (parent) Object.defineProperty(file, "webkitRelativePath", {value: path})
    files.push(file)
    return
  }
  if (!entry.isDirectory) throw new Error("Unsupported dropped item")
  const reader = (entry as FileSystemDirectoryEntry).createReader()
  folders.push(path)
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
    if (!batch.length) break
    for (const child of batch) await readDroppedEntry(child, path, files, folders)
  }
}

function renameFolderFiles(files: File[], names: Record<string, string>): File[] {
  return files.map(file => {
    const parts = file.webkitRelativePath.split("/")
    if (!names[parts[0]] || names[parts[0]] === parts[0]) return file
    parts[0] = names[parts[0]]
    const renamed = new File([file], file.name, {type: file.type, lastModified: file.lastModified})
    Object.defineProperty(renamed, "webkitRelativePath", {value: parts.join("/")})
    return renamed
  })
}
