"use client"

import { cn } from "@/lib/utils"
import { formatBytes, STORAGE_LIMIT } from "@/lib/mock-data"
import { useState } from "react"
import { BrandMark } from "@/components/brand-mark"

export type NavView = "home" | "all-files" | "recent" | "shared" | "starred" | "deleted-files" | "profile" | "settings"

export function Sidebar({ view, onChange, used, open, onClose }: {
  view: NavView; onChange: (view: NavView) => void; used: number; open: boolean; onClose: () => void
}) {
  const [storageInfoOpen, setStorageInfoOpen] = useState(false)
  const items: { id: NavView; label: string; icon: string }[] = [
    { id: "home", label: "Home", icon: "home" },
    { id: "all-files", label: "My files", icon: "folder_open" },
    { id: "recent", label: "Recent", icon: "schedule" },
    { id: "shared", label: "Shared", icon: "group" },
    { id: "starred", label: "Starred", icon: "star" },
    { id: "deleted-files", label: "Trash", icon: "delete" },
    { id: "settings", label: "Settings", icon: "settings" },
  ]
  return <>
    {open && <button aria-label="Close navigation" className="fixed inset-0 z-30 bg-black/60 lg:hidden" onClick={onClose} />}
    <aside className={cn("fixed inset-y-0 left-0 z-40 flex w-60 flex-col overflow-y-auto border-r border-outline-variant bg-surface-container-lowest px-4 py-6 transition-transform lg:sticky lg:top-0 lg:h-screen lg:shrink-0 lg:translate-x-0", open ? "translate-x-0" : "-translate-x-full")}>
      <button onClick={() => { onChange("home"); onClose() }} className="mb-10 flex items-center gap-3 px-3 text-left font-headline text-lg font-semibold">
        <BrandMark />
        <span className="qv-brand-name">QuantumVault</span>
      </button>
      <nav aria-label="Main navigation" className="flex flex-col gap-1">
        {items.map(item => <button key={item.id} aria-current={view === item.id ? "page" : undefined} onClick={() => { onChange(item.id); onClose() }} className={cn("flex items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors", view === item.id ? "bg-primary-container text-on-surface font-medium" : "text-on-surface-variant hover:bg-surface-container hover:text-on-surface")}>
          <span className="material-symbols-outlined text-xl" aria-hidden="true">{item.icon}</span>{item.label}
        </button>)}
      </nav>
      <div className="mt-auto rounded-xl border border-outline-variant bg-surface-container-low p-4">
        <div className="mb-3 flex items-center gap-2 text-sm font-medium"><span className="material-symbols-outlined text-lg text-secondary">cloud</span>Storage</div>
        <div className="h-1.5 overflow-hidden rounded-full bg-surface-container-highest"><div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, used / STORAGE_LIMIT * 100)}%` }} /></div>
        <p className="mt-2 text-xs text-on-surface-variant">{formatBytes(used)} of {formatBytes(STORAGE_LIMIT)} used</p>
        <button type="button" className="mt-3 w-full rounded-lg bg-primary px-3 py-2 text-sm font-medium text-white hover:bg-secondary" onClick={() => setStorageInfoOpen(open => !open)} aria-expanded={storageInfoOpen}>Get more storage</button>
        {storageInfoOpen && <p role="status" className="mt-2 text-xs text-on-surface-variant">Additional storage is not available yet.</p>}
      </div>
    </aside>
  </>
}
