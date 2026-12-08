"use client"
import { useState, useRef } from "react"
import { cn } from "@/lib/utils"

type Task = { id: string; file: File; progress: number; status: "preparing" | "uploading" | "done" | "error"; error?: string }
export function UploadArea({ onUpload, uploadFile, fileInputRef }: {
  onUpload: () => void; uploadFile: (file: File, onProgress: (pct: number) => void) => Promise<unknown>; fileInputRef?: React.RefObject<HTMLInputElement | null>
}) {
  const [dragging, setDragging] = useState(false)
  const [tasks, setTasks] = useState<Task[]>([])
  const internalRef = useRef<HTMLInputElement>(null)
  const inputRef = fileInputRef || internalRef
  async function run(task: Task) {
    setTasks(current => current.map(item => item.id === task.id ? { ...item, status: "preparing", progress: 0, error: undefined } : item))
    try {
      await uploadFile(task.file, progress => setTasks(current => current.map(item => item.id === task.id ? { ...item, status: "uploading", progress } : item)))
      setTasks(current => current.map(item => item.id === task.id ? { ...item, status: "done", progress: 100 } : item))
      onUpload()
    } catch (error) {
      setTasks(current => current.map(item => item.id === task.id ? { ...item, status: "error", error: error instanceof Error ? error.message : "Upload failed" } : item))
    }
  }
  async function addFiles(files: FileList | null) {
    if (!files?.length) return
    const added: Task[] = Array.from(files, file => ({ id: crypto.randomUUID(), file, progress: 0, status: "preparing" }))
    setTasks(current => [...current, ...added])
    for (const task of added) await run(task)
  }
  return <section aria-label="Upload files" className="space-y-3">
    <div role="button" tabIndex={0} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); inputRef.current?.click() } }} onClick={() => inputRef.current?.click()}
      onDragOver={event => {event.preventDefault(); setDragging(true)}} onDragLeave={() => setDragging(false)} onDrop={event => {event.preventDefault(); setDragging(false); void addFiles(event.dataTransfer.files)}}
      className={cn("flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-dashed bg-surface-container-low px-6 py-5 text-center transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary", dragging ? "border-secondary bg-surface-container" : "border-outline hover:border-primary hover:bg-surface-container")}>
      <span className="material-symbols-outlined text-2xl text-secondary" aria-hidden="true">cloud_upload</span><p className="text-sm font-medium">Drop files here to upload</p><p className="text-xs text-on-surface-variant">or click to choose files from your device · Up to 200 MB each</p>
      <input ref={inputRef} type="file" multiple className="sr-only" tabIndex={-1} onClick={event => event.stopPropagation()} onChange={event => {void addFiles(event.target.files); event.target.value = ""}} />
    </div>
    {tasks.length > 0 && <div className="space-y-3 rounded-xl border border-outline-variant bg-surface-container-low p-4" aria-live="polite"><div className="flex justify-between"><span className="text-sm font-medium">Uploads</span><button className="text-xs text-on-surface-variant hover:text-on-surface" onClick={() => setTasks(current => current.filter(task => task.status !== "done"))}>Clear completed</button></div>
      {tasks.map(task => <div key={task.id} className="space-y-1"><div className="flex items-center justify-between gap-3 text-sm"><span className="truncate">{task.file.name}</span><span className={cn("shrink-0 text-xs", task.status === "error" ? "text-error" : "text-on-surface-variant")}>{task.status === "preparing" ? "Preparing…" : task.status === "uploading" ? `${task.progress}%` : task.status === "done" ? "Uploaded" : "Failed"}</span></div>
        <div className="h-1 overflow-hidden rounded-full bg-surface-container-highest"><div className={cn("h-full rounded-full", task.status === "error" ? "bg-error" : "bg-primary")} style={{ width: `${task.progress}%` }} /></div>
        {task.status === "error" && <div className="flex justify-between gap-3 text-xs"><span className="text-error">{task.error}</span><button className="text-secondary underline" onClick={() => void run(task)}>Retry</button></div>}
      </div>)}
    </div>}
  </section>
}
