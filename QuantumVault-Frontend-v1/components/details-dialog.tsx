"use client"

import { useEffect } from "react"
import { formatBytes, type VaultFile } from "@/lib/mock-data"
import { type Folder } from "@/lib/folder-store"

const fileTypes: Record<string, [string, string]> = {
  png: ["Portable Network Graphics (PNG)", "image/png"], jpg: ["JPEG image (JPG)", "image/jpeg"], jpeg: ["JPEG image (JPEG)", "image/jpeg"],
  gif: ["GIF image", "image/gif"], webp: ["WebP image", "image/webp"], svg: ["SVG image", "image/svg+xml"],
  pdf: ["PDF document", "application/pdf"], txt: ["Text file", "text/plain"], csv: ["CSV file", "text/csv"],
  docx: ["Word document", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  xlsx: ["Excel spreadsheet", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  mp4: ["MP4 video", "video/mp4"], webm: ["WebM video", "video/webm"], mp3: ["MP3 audio", "audio/mpeg"],
  zip: ["ZIP archive", "application/zip"], json: ["JSON file", "application/json"], ts: ["TypeScript file", "text/typescript"],
}

export type DetailsTarget = { kind: "file"; item: VaultFile } | { kind: "folder"; item: Folder }

export function DetailsDialog({ target, email, folders, fileFolders, sharedFileIds, folderSize, onClose }: { target: DetailsTarget; email: string; folders: Folder[]; fileFolders: Record<string, string>; sharedFileIds: string[]; folderSize?: number | null; onClose: () => void }) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") onClose() }
    window.addEventListener("keydown", closeOnEscape)
    return () => window.removeEventListener("keydown", closeOnEscape)
  }, [onClose])
  const item = target.item
  let parentId = target.kind === "file" ? fileFolders[item.id] : target.item.parentId
  const parts: string[] = []
  const seen = new Set<string>()
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId)
    const parent = folders.find(folder => folder.id === parentId)
    if (!parent) break
    parts.unshift(parent.name)
    parentId = parent.parentId
  }
  const created = target.kind === "file" ? target.item.uploadedAt : target.item.createdAt
  const modified = target.kind === "file" ? target.item.modifiedAt : target.item.updatedAt
  const rows: [string, string][] = [
    ["Name", item.name], ["Location", `/My files${parts.map(part => `/${part}`).join("")}`],
    ["Created by", email], [target.kind === "file" ? "Uploaded" : "Created", new Date(created).toLocaleString()],
    ["Modified", modified ? new Date(modified).toLocaleString() : "Not recorded"],
    ["Shared", target.kind === "file" && sharedFileIds.includes(item.id) ? "Yes" : "No"],
  ]
  if (target.kind === "file") {
    const ext = target.item.name.includes(".") ? target.item.name.split(".").pop()!.toLowerCase() : ""
    const known = fileTypes[ext]
    const type = known?.[0] || (ext ? `${ext.toUpperCase()} file` : "File")
    const mimeType = target.item.mimeType && target.item.mimeType !== "application/octet-stream" ? target.item.mimeType : known?.[1] || target.item.mimeType || "Unknown"
    rows.splice(rows.length - 1, 0, ["Type", type], ["Media type", mimeType], ["Size", target.item.storageSize === undefined ? "Not available" : formatBytes(target.item.storageSize)], ["Original size", formatBytes(target.item.size)])
  }
  else rows.splice(rows.length - 1, 0, ["Size", folderSize == null ? "Unavailable" : formatBytes(folderSize)])
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
    <section role="dialog" aria-modal="true" aria-label={`${target.kind === "file" ? "File" : "Folder"} details`} className="max-h-[calc(100vh-2rem)] w-full max-w-lg overflow-y-auto rounded-xl border border-outline-variant bg-surface-container-low p-6 shadow-xl" onClick={event => event.stopPropagation()}>
      <div className="flex items-center justify-between gap-4"><h2 className="text-xl font-semibold">{target.kind === "file" ? "File" : "Folder"} details</h2><button type="button" aria-label="Close details" onClick={onClose} className="rounded p-1 hover:bg-surface-container"><span className="material-symbols-outlined" aria-hidden="true">close</span></button></div>
      <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 text-sm">{rows.map(([label, value]) => <div key={label} className="contents"><dt className="text-on-surface-variant">{label}</dt><dd className="break-words font-medium">{value}</dd></div>)}</dl>
      <button type="button" onClick={onClose} className="mt-6 rounded-lg border border-outline-variant px-4 py-2 text-sm hover:bg-surface-container">Close</button>
    </section>
  </div>
}
