"use client"
import { useState, useRef } from "react"
import { cn } from "@/lib/utils"

type Task = { id: string; file: File; progress: number; status: "preparing" | "uploading" | "done" | "error" | "cancelled"; error?: string }
export function UploadArea({ onUpload, uploadFile, fileInputRef, folderInputRef, compact = false, hideDropZone = false }: {
  onUpload: () => void; uploadFile: (file: File, onProgress: (pct: number) => void, signal: AbortSignal) => Promise<unknown>; fileInputRef?: React.RefObject<HTMLInputElement | null>; folderInputRef?: React.RefObject<HTMLInputElement | null>; compact?: boolean; hideDropZone?: boolean
}) {
  const [dragging, setDragging] = useState(false)
  const [tasks, setTasks] = useState<Task[]>([])
  const internalRef = useRef<HTMLInputElement>(null)
  const controllers = useRef(new Map<string, AbortController>())
  const inputRef = fileInputRef || internalRef
  async function run(task: Task) {
    const controller = new AbortController()
    controllers.current.set(task.id, controller)
    setTasks(current => current.map(item => item.id === task.id ? { ...item, status: "preparing", progress: 0, error: undefined } : item))
    try {
      await uploadFile(task.file, progress => setTasks(current => current.map(item => item.id === task.id ? { ...item, status: "uploading", progress } : item)), controller.signal)
      setTasks(current => current.map(item => item.id === task.id ? { ...item, status: "done", progress: 100 } : item))
      onUpload()
    } catch (error) {
      setTasks(current => current.map(item => item.id === task.id ? { ...item, status: controller.signal.aborted ? "cancelled" : "error", error: error instanceof Error ? error.message : "Upload failed" } : item))
    }
    finally { controllers.current.delete(task.id) }
  }
  async function addFiles(files: FileList | null) {
    if (!files?.length) return
    const added: Task[] = Array.from(files, file => ({ id: crypto.randomUUID(), file, progress: 0, status: "preparing" }))
    setTasks(current => [...current, ...added])
    for (const task of added) void run(task)
  }
  return <section aria-label="Upload files" className="space-y-3">
    <div role="button" tabIndex={0} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); inputRef.current?.click() } }} onClick={() => inputRef.current?.click()}
      onDragOver={event => {event.preventDefault(); setDragging(true)}} onDragLeave={() => setDragging(false)} onDrop={event => {event.preventDefault(); setDragging(false); void addFiles(event.dataTransfer.files)}}
      className={cn("flex cursor-pointer items-center gap-2 rounded-xl border border-dashed bg-surface-container-low px-6 text-center transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary", hideDropZone && "hidden", compact ? "justify-center py-3" : "flex-col py-10", dragging ? "border-secondary bg-surface-container" : "border-outline hover:border-primary hover:bg-surface-container")}>
      <span className="material-symbols-outlined text-2xl text-secondary" aria-hidden="true">cloud_upload</span><p className="text-sm font-medium">Drop files here to upload</p>{!compact && <p className="text-xs text-on-surface-variant">or click to choose files from your device · Up to 200 MB each</p>}
      <input ref={inputRef} type="file" multiple className="sr-only" tabIndex={-1} onClick={event => event.stopPropagation()} onChange={event => {void addFiles(event.target.files); event.target.value = ""}} />
      <input ref={folderInputRef} type="file" multiple {...{webkitdirectory: ""}} className="sr-only" tabIndex={-1} onClick={event => event.stopPropagation()} onChange={event => {void addFiles(event.target.files); event.target.value = ""}} />
    </div>
    {tasks.length > 0 && <div className="fixed bottom-4 right-4 z-40 w-[min(24rem,calc(100vw-2rem))] max-h-[50vh] overflow-y-auto space-y-3 rounded-xl border border-outline-variant bg-surface-container-low p-4 shadow-xl" aria-live="polite"><div className="flex justify-between"><span className="text-sm font-medium">Uploads</span><button className="text-xs text-on-surface-variant hover:text-on-surface" onClick={() => setTasks(current => current.filter(task => task.status !== "done" && task.status !== "cancelled"))}>Clear completed</button></div>
      {tasks.map(task => <div key={task.id} className="space-y-1"><div className="flex items-center justify-between gap-3 text-sm"><span className="truncate">{task.file.name}</span><span className={cn("shrink-0 text-xs", task.status === "error" ? "text-error" : "text-on-surface-variant")}>{task.status === "preparing" ? "Preparing…" : task.status === "uploading" ? `${task.progress}%` : task.status === "done" ? "Uploaded" : task.status === "cancelled" ? "Cancelled" : "Failed"}</span>{(task.status === "preparing" || (task.status === "uploading" && task.progress < 95)) && <button className="text-secondary" onClick={() => controllers.current.get(task.id)?.abort()}>Cancel</button>}</div>
        <div className="h-1 overflow-hidden rounded-full bg-surface-container-highest"><div className={cn("h-full rounded-full", task.status === "error" ? "bg-error" : "bg-primary")} style={{ width: `${task.progress}%` }} /></div>
        {task.status === "error" && <div className="flex justify-between gap-3 text-xs"><span className="text-error">{task.error}</span><button className="text-secondary underline" onClick={() => void run(task)}>Retry</button></div>}
      </div>)}
    </div>}
  </section>
}
