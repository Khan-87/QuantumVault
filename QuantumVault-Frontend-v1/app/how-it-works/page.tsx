import Link from 'next/link'
import { SiteHeader, SiteFooter } from '@/components/site-chrome'
import '@/components/landing-page.css'
import './guide.css'

export const metadata = {
  title: 'How it works | QuantumVault',
  description: 'Learn how to store, organize, preview, and share files with QuantumVault.',
}

const steps = [
  { icon: 'person_add', number: '01', title: 'Create your account', description: 'Choose Get started, enter your name and email address, and create a password. Use that email and password to sign in on your devices.', note: 'Keep your password safe: it unlocks the keys used to access your files.' },
  { icon: 'cloud_upload', number: '02', title: 'Upload your files', description: 'On Home or My files, drag files into the upload area or click it to choose files from your device. You can also use My files to upload a folder.', note: 'Files are encrypted in your browser before they are uploaded.' },
  { icon: 'folder_open', number: '03', title: 'Organize your workspace', description: 'Create folders in My files, move or rename items using their three-dot menu, and use the star to keep important items close. Search from the top of the workspace.' },
  { icon: 'visibility', number: '04', title: 'Open and download', description: 'Open a folder to browse its contents. Double-click a supported file to preview it, or use its three-dot menu to download a copy.' },
  { icon: 'share', number: '05', title: 'Share with another user', description: 'Choose Share from a file or folder’s three-dot menu and enter the email address the recipient uses for QuantumVault. You can set an optional expiry date and remove access later from Manage access.', note: 'Recipients can view and download shared items. Removing access cannot remove copies they already downloaded.' },
  { icon: 'restore_from_trash', number: '06', title: 'Find recent or deleted items', description: 'Use Recent to return to items you have opened, Starred for your favorites, and Trash to restore items you have removed.' },
] as const

export default function HowItWorksPage() {
  return <div className="qv-landing guide-page">
    <SiteHeader />
    <main className="landing-wrap guide-main">
      <Link href="/" className="guide-back">← Back to home</Link>
      <div className="guide-intro"><span className="landing-eyebrow">A SIMPLE GUIDE</span><h1>How QuantumVault works</h1><p>From your first upload to sharing with someone you trust, here’s how to make the most of your workspace.</p></div>
      <div className="guide-steps">{steps.map(step => <section className="guide-step" key={step.number}>
        <div className="guide-step-icon"><span className="material-symbols-outlined" aria-hidden="true">{step.icon}</span></div>
        <div><span className="guide-step-number">STEP {step.number}</span><h2>{step.title}</h2><p>{step.description}</p>{'note' in step && <p className="guide-note">{step.note}</p>}</div>
      </section>)}</div>
      <div className="guide-download"><p>Want the full guide? Keep a copy to refer to whenever you need it.</p><a className="landing-button landing-button-primary" href="/QuantumVault-user-manual.pdf" download><span className="material-symbols-outlined" aria-hidden="true">download</span>Download user manual</a></div>
      <div className="guide-cta"><h2>Ready to get started?</h2><p>Bring your files together in your QuantumVault workspace.</p><div className="landing-hero-actions"><Link className="landing-button landing-button-primary" href="/?auth=signup">Get started <span className="material-symbols-outlined" aria-hidden="true">arrow_forward</span></Link><Link className="landing-button landing-button-secondary" href="/?auth=signin">Sign in</Link></div></div>
    </main>
    <SiteFooter />
  </div>
}
