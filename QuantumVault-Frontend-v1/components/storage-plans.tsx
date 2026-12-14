"use client"

import { useEffect, useRef } from "react"
import { createPortal } from "react-dom"

import { storagePlans } from "@/lib/storage-plans"

export function StoragePlans({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = dialogRef.current
    dialog?.showModal()
    return () => { if (dialog?.open) dialog.close() }
  }, [])

  return createPortal(<dialog ref={dialogRef} onCancel={event => {event.preventDefault(); onClose()}}
    onClick={event => {if (event.target === event.currentTarget) onClose()}}
    aria-labelledby="storage-plans-title" aria-describedby="storage-plans-description"
    className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-5xl overflow-y-auto rounded-[28px] border border-outline-variant bg-surface-container-low p-0 text-on-surface shadow-2xl backdrop:bg-black/40">
    <div className="p-6 sm:p-8">
      <div className="flex justify-end"><button type="button" autoFocus onClick={onClose} aria-label="Close storage plans" className="rounded-lg p-2 text-on-surface-variant hover:bg-surface-container"><span aria-hidden="true" className="material-symbols-outlined">close</span></button></div>
      <div className="mx-auto mb-8 max-w-xl text-center">
        <p className="text-xs font-semibold uppercase tracking-widest text-secondary">More space for what matters</p>
        <h2 id="storage-plans-title" className="mt-3 text-2xl font-semibold sm:text-3xl">Find the space that fits you</h2>
        <p id="storage-plans-description" className="mt-3 text-sm leading-6 text-on-surface-variant">Explore our planned storage options. Your current plan includes 5 GB.</p>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {storagePlans.map(plan => <section key={plan.name} className="flex flex-col rounded-[24px] border border-outline-variant bg-surface-container p-6">
          <span aria-hidden="true" className="material-symbols-outlined mb-4 w-fit rounded-lg bg-primary-container p-2 text-secondary">{plan.icon}</span>
          <h3 className="text-lg font-semibold">{plan.name}</h3>
          <p className="mt-2 text-3xl font-semibold">{plan.storage}</p>
          <p className="mt-3 text-sm leading-6 text-on-surface-variant">{plan.description}</p>
          <p className="mt-6"><span className="text-3xl font-semibold">€{plan.price}</span><span className="text-sm text-on-surface-variant"> / month</span></p>
          <button type="button" disabled className="mt-6 w-full rounded-xl bg-primary px-4 py-3 text-sm font-medium text-white opacity-60">Coming soon</button>
        </section>)}
      </div>
      <p className="mt-6 text-center text-sm text-on-surface-variant">Upgrades and payments are not available yet. Prices shown are proposed monthly prices.</p>
    </div>
  </dialog>, document.body)
}
