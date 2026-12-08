"use client"
import { useState, useEffect } from "react"
import { type NavView } from "@/components/sidebar"

export function Topbar({ search, onSearch, userEmail, displayName, onOpenSidebar, onNavigate, onSignOut, onNewFolder, onUpload, onUploadFolder }: {
  search: string; onSearch: (q: string) => void; userEmail: string; displayName: string;
  onOpenSidebar: () => void; onNavigate: (view: NavView) => void; onSignOut: () => void;
  onNewFolder: () => void; onUpload: () => void; onUploadFolder: () => void
}) {
  const [menu, setMenu] = useState<"new" | "account" | null>(null)
  useEffect(() => {
    const close = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(null) }
    window.addEventListener("keydown", close); return () => window.removeEventListener("keydown", close)
  }, [])
  return <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-outline-variant bg-surface/95 px-4 py-3 backdrop-blur-md lg:px-7">
    <button aria-label="Open navigation" onClick={onOpenSidebar} className="rounded-lg p-2 text-on-surface-variant hover:bg-surface-container lg:hidden"><span className="material-symbols-outlined">menu</span></button>
    <div className="relative shrink-0">
      <button aria-expanded={menu === "new"} onClick={() => setMenu(menu === "new" ? null : "new")} className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-blue-500"><span className="material-symbols-outlined text-lg">add</span>New</button>
      {menu === "new" && <><button aria-label="Close menu" className="fixed inset-0 z-30 cursor-default" onClick={() => setMenu(null)} /><div className="absolute left-0 top-full z-40 mt-2 w-44 rounded-lg border border-outline-variant bg-surface-container-high p-1 shadow-xl">
        <button className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setMenu(null); onUpload()}}><span className="material-symbols-outlined text-lg">upload_file</span>Upload files</button>
        <button className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setMenu(null); onUploadFolder()}}><span className="material-symbols-outlined text-lg">drive_folder_upload</span>Upload folder</button>
        <button className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => {setMenu(null); onNewFolder()}}><span className="material-symbols-outlined text-lg">create_new_folder</span>New folder</button>
      </div></>}
    </div>
    <div role="search" className="relative mx-auto w-full max-w-xl"><span className="material-symbols-outlined pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant">search</span><input aria-label="Search files and folders" type="search" value={search} onChange={e => onSearch(e.target.value)} placeholder="Search files and folders" className="w-full rounded-lg border border-outline-variant bg-surface-container-low py-2 pl-10 pr-3 text-sm outline-none focus:border-primary" /></div>
    <div className="relative shrink-0"><button aria-label="Account menu" aria-expanded={menu === "account"} onClick={() => setMenu(menu === "account" ? null : "account")} className="flex size-10 items-center justify-center rounded-full bg-primary-container font-semibold text-secondary hover:ring-2 hover:ring-primary">{(displayName || userEmail).charAt(0).toUpperCase()}</button>
      {menu === "account" && <><button aria-label="Close menu" className="fixed inset-0 z-30 cursor-default" onClick={() => setMenu(null)} /><div className="absolute right-0 top-full z-40 mt-2 w-64 rounded-xl border border-outline-variant bg-surface-container-high p-2 shadow-xl"><div className="border-b border-outline-variant px-3 py-2"><p className="truncate text-sm font-medium">{displayName || "Your account"}</p><p className="truncate text-xs text-on-surface-variant">{userEmail}</p></div>{([{label:"Profile",view:"profile"},{label:"Settings",view:"settings"}] as const).map(item => <button key={item.view} className="mt-1 w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => { setMenu(null); onNavigate(item.view) }}>{item.label}</button>)}<button className="w-full rounded-lg px-3 py-2 text-left text-sm text-error hover:bg-surface-container" onClick={() => {setMenu(null); onSignOut()}}>Sign out</button></div></>}
    </div>
  </header>
}
