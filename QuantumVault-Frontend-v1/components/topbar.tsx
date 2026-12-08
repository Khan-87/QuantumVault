"use client"
import { useState, useEffect } from "react"
import { type NavView } from "@/components/sidebar"

export function Topbar({ search, onSearch, userEmail, displayName, onOpenSidebar, onNavigate, onSignOut, searchResults, showSearchResults, onSelectResult }: {
  search: string; onSearch: (q: string) => void; userEmail: string; displayName: string;
  onOpenSidebar: () => void; onNavigate: (view: NavView) => void; onSignOut: () => void;
  searchResults: { id: string; name: string; kind: "file" | "folder" }[]; showSearchResults: boolean; onSelectResult: (result: { id: string; kind: "file" | "folder" }) => void;
}) {
  const [menu, setMenu] = useState<"account" | null>(null)
  const [theme, setTheme] = useState<"dark" | "light">("dark")
  useEffect(() => { setTheme(document.documentElement.classList.contains("light") ? "light" : "dark") }, [])
  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark"
    document.documentElement.classList.toggle("light", next === "light")
    document.documentElement.classList.toggle("dark", next === "dark")
    setTheme(next)
    try { localStorage.setItem("qv-theme", next) } catch { /* Theme still applies for this session. */ }
  }
  useEffect(() => {
    const close = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(null) }
    window.addEventListener("keydown", close); return () => window.removeEventListener("keydown", close)
  }, [])
  return <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-outline-variant bg-surface/95 px-4 py-3 backdrop-blur-md lg:px-7">
    <button aria-label="Open navigation" onClick={onOpenSidebar} className="rounded-lg p-2 text-on-surface-variant hover:bg-surface-container lg:hidden"><span className="material-symbols-outlined">menu</span></button>
    <div role="search" className="relative mx-auto w-full max-w-xl"><span className="material-symbols-outlined pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant">search</span><input aria-label="Search files and folders" type="search" value={search} onChange={e => onSearch(e.target.value)} placeholder="Search files and folders" className="w-full rounded-lg border border-outline-variant bg-surface-container-low py-2 pl-10 pr-3 text-sm outline-none focus:border-primary" />{showSearchResults && search.trim() && <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-80 overflow-y-auto rounded-lg border border-outline-variant bg-surface-container-high p-1 shadow-xl" aria-label="Search results">{searchResults.length ? searchResults.map(result => <button key={`${result.kind}:${result.id}`} type="button" className="flex w-full items-center gap-3 rounded px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => onSelectResult(result)}><span aria-hidden="true" className="material-symbols-outlined text-secondary" style={{fontSize: "20px"}}>{result.kind === "folder" ? "folder" : "description"}</span><span className="min-w-0 flex-1 truncate">{result.name}</span><span className="text-xs text-on-surface-variant">{result.kind === "folder" ? "Folder" : "File"}</span></button>) : <p className="px-3 py-2 text-sm text-on-surface-variant">No matching files or folders</p>}</div>}</div>
    <button type="button" aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"} title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"} onClick={toggleTheme} className="flex size-10 shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container hover:text-secondary"><span className="material-symbols-outlined" aria-hidden="true">{theme === "dark" ? "light_mode" : "dark_mode"}</span></button>
    <div className="relative shrink-0"><button aria-label="Account menu" aria-expanded={menu === "account"} onClick={() => setMenu(menu === "account" ? null : "account")} className="flex size-10 items-center justify-center rounded-full bg-primary-container font-semibold text-secondary hover:ring-2 hover:ring-primary">{(displayName || userEmail).charAt(0).toUpperCase()}</button>
      {menu === "account" && <><button aria-label="Close menu" className="fixed inset-0 z-30 cursor-default" onClick={() => setMenu(null)} /><div className="absolute right-0 top-full z-40 mt-2 w-64 rounded-xl border border-outline-variant bg-surface-container-high p-2 shadow-xl"><div className="border-b border-outline-variant px-3 py-2"><p className="truncate text-sm font-medium">{displayName || "Your account"}</p><p className="truncate text-xs text-on-surface-variant">{userEmail}</p></div>{([{label:"Profile",view:"profile"},{label:"Settings",view:"settings"}] as const).map(item => <button key={item.view} className="mt-1 w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-surface-container" onClick={() => { setMenu(null); onNavigate(item.view) }}>{item.label}</button>)}<button className="w-full rounded-lg px-3 py-2 text-left text-sm text-error hover:bg-surface-container" onClick={() => {setMenu(null); onSignOut()}}>Sign out</button></div></>}
    </div>
  </header>
}
