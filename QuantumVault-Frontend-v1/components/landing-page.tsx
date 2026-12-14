"use client"

import Link from "next/link"
import { useEffect } from "react"
import { storagePlans } from "@/lib/storage-plans"
import { articles } from "@/lib/articles"
import { SiteHeader, SiteFooter } from "@/components/site-chrome"
import { BrandMark } from "@/components/brand-mark"
import "./articles.css"
import "./landing-page.css"

type AuthMode = "signin" | "signup"
const features = [
  ["folder", "File & folder organization", "Keep everything in its place with folders and a workspace that makes sense to you."],
  ["visibility", "File previews", "Open supported files in your browser and find what you need at a glance."],
  ["star", "Starred files", "Keep important files and folders close by for quick access."],
  ["search", "Fast search", "Find the files and folders you are looking for without the clutter."],
  ["group", "Share directly by email", "Share files with other QuantumVault users using their email address."],
] as const
function Icon({name}: {name: string}) { return <span aria-hidden="true" className="material-symbols-outlined">{name}</span> }

const previewFiles = [
  ['DOCX', 'Team_Offsite_Notes.docx', '12/9/2026', '151 KB'],
  ['PDF', 'Q4_Budget_Overview.pdf', '12/9/2026', '147 KB'],
  ['JPG', 'Studio Portrait.jpg', '12/9/2026', '30.1 KB'],
  ['PNG', 'Home.png', '12/8/2026', '1.4 KB'],
] as const

function DashboardPreview() {
  return <div className="landing-mockup dashboard-preview" role="img" aria-label="QuantumVault dashboard preview with storage, folders, and recent files">
    <aside className="preview-sidebar">
      <div className="preview-brand"><BrandMark className="preview-brand-mark" /><strong className="qv-brand-name">QuantumVault</strong></div>
      <div className="preview-navigation">{[['home', 'Home'], ['folder_open', 'My files'], ['schedule', 'Recent'], ['group', 'Shared'], ['star', 'Starred'], ['delete', 'Trash'], ['settings', 'Settings']].map(([icon, label], index) => <div key={label} className={index === 0 ? 'preview-active' : ''}><Icon name={icon} /><span>{label}</span></div>)}</div>
      <div className="preview-storage"><div><Icon name="cloud" /> <strong>Storage</strong></div><div className="preview-progress" /><small>373 KB of 5.0 GB used</small><span className="preview-upgrade">Get more storage</span></div>
    </aside>
    <div className="preview-workspace">
      <div className="preview-header"><div className="preview-search"><Icon name="search" /><span>Search files and folders</span></div><Icon name="light_mode" /><span className="preview-avatar">H</span></div>
      <div className="preview-content">
        <div className="preview-upload"><Icon name="cloud_upload" /><strong>Drop files here to upload</strong><small>or click to choose files from your device · Up to 200 MB each</small></div>
        <div className="preview-panel"><strong>Storage by type</strong><div className="preview-storage-layout"><div className="preview-chart"><div><strong>373 KB</strong><small>in files</small></div></div><div className="preview-types">{[['Images', '50.3 KB'], ['Documents', '322 KB'], ['Video', '0 B'], ['Other', '0 B']].map(([label, amount], index) => <div key={label}><span><i style={{backgroundColor: ['#60a5fa', '#3b82f6', '#2563eb', '#1e40af'][index]}} />{label}</span><strong>{amount}</strong></div>)}</div></div><small className="preview-trash">Storage in Trash: 0 B</small></div>
        <div className="preview-panel"><div className="preview-panel-heading"><strong>Folders</strong><span>View all</span></div><div className="preview-folders">{['Client Work', 'Design Asset', 'Reciepts'].map(name => <div key={name}><Icon name="folder" /><span>{name}</span><Icon name="star" /><Icon name="more_vert" /></div>)}</div></div>
        <div className="preview-panel"><div className="preview-panel-heading"><strong>Recent files</strong><span>View all</span></div><div className="preview-files">{previewFiles.map(([ext, name, date, size]) => <div key={name}><span className="preview-extension">{ext}</span><span className="preview-filename">{name}</span><small>{date}</small><small>{size}</small><Icon name="star" /><Icon name="more_vert" /></div>)}</div></div>
      </div>
    </div>
  </div>
}

export function LandingPage({onAuth}: {onAuth: (mode: AuthMode) => void}) {
  useEffect(() => {
    const scrollToSection = () => {
      const section = window.location.hash.slice(1)
      if (['features', 'security', 'articles', 'pricing'].includes(section)) document.getElementById(section)?.scrollIntoView()
    }
    const frame = requestAnimationFrame(scrollToSection)
    window.addEventListener('hashchange', scrollToSection)
    return () => { cancelAnimationFrame(frame); window.removeEventListener('hashchange', scrollToSection) }
  }, [])
  return <div className="qv-landing">
    <SiteHeader onAuth={onAuth} />
    <main id="top">
      <section className="landing-hero landing-wrap"><div className="landing-hero-copy"><span className="landing-badge"><span />Cloud storage with post-quantum cryptography</span><h1>Your files, protected for what’s next.</h1><p>Keep your photos, documents, and other files together in one simple place, protected and easy to share.</p><div className="landing-hero-actions"><button className="landing-button landing-button-primary" onClick={() => onAuth("signup")}>Get started <Icon name="arrow_forward" /></button><button className="landing-button landing-button-secondary" onClick={() => onAuth("signin")}>Sign in</button></div></div>
        <DashboardPreview />
      </section>
      <section id="features" className="landing-section landing-muted"><div className="landing-wrap"><div className="landing-section-heading"><span>FEATURES</span><h2>Everything you need, right where you need it.</h2><p>A simpler way to manage your files, with the tools you use every day.</p></div><div className="landing-features">{features.map(([icon,title,description]) => <article className="landing-feature" key={title}><span className="landing-feature-icon"><Icon name={icon} /></span><h3>{title}</h3><p>{description}</p></article>)}</div></div></section>
      <section id="pricing" className="landing-section"><div className="landing-wrap">
        <div className="landing-section-heading"><span>PRICING</span><h2>Space for the files that matter.</h2><p>Start with 5 GB free. Explore more room for your growing collection.</p></div>
        <div className="landing-pricing-grid">
          <article className="landing-pricing-card"><span className="landing-pricing-icon"><Icon name="cloud" /></span><h3>Free</h3><div className="landing-pricing-storage">5 GB</div><p>Get started with space for your essentials.</p><div className="landing-pricing-price">€0 <small>/ month</small></div><button className="landing-button landing-button-primary" onClick={() => onAuth("signup")}>Get started</button></article>
          {storagePlans.map(plan => <article className="landing-pricing-card" key={plan.name}><span className="landing-pricing-icon"><Icon name={plan.icon} /></span><h3>{plan.name}</h3><div className="landing-pricing-storage">{plan.storage}</div><p>{plan.description}</p><div className="landing-pricing-price">€{plan.price} <small>/ month</small></div><button className="landing-button landing-button-secondary" disabled>Coming soon</button></article>)}
        </div><p className="landing-pricing-note">Paid upgrades and payments are coming soon. Prices shown are proposed monthly prices.</p>
      </div></section>
      <section id="security" className="landing-section landing-muted"><div className="landing-wrap landing-security"><div><span className="landing-eyebrow">SECURITY</span><h2>Built with the future in mind.</h2><p>Your files deserve protection that looks ahead. QuantumVault uses post-quantum cryptography as part of its approach to protecting stored files.</p><Link href="/how-it-works/">See how QuantumVault works <Icon name="arrow_forward" /></Link></div><div className="landing-security-card"><span className="landing-shield"><Icon name="shield_lock" /></span><h3>A zero-knowledge approach to your files.</h3><p>QuantumVault is designed to encrypt file contents in your browser before upload, so the storage service does not need access to their contents.</p></div></div></section>
      <section id="articles" className="landing-section"><div className="landing-wrap"><div className="landing-section-heading"><span>EXPLORE</span><h2>Learn more about your digital world.</h2><p>Clear, practical guides to cloud storage and the technology behind QuantumVault.</p></div><div className="article-grid">{articles.map(article => <article className="article-card" key={article.slug}><Link className="article-card-art" href={`/blog/${article.slug}/`} aria-label={`Read ${article.title}`}><span className="article-art-cloud"><Icon name={article.icon} /></span></Link><span className="article-card-label">{article.category}</span><h3><Link href={`/blog/${article.slug}/`}>{article.title}</Link></h3><p>{article.summary}</p><Link className="article-card-link" href={`/blog/${article.slug}/`}>Read article <Icon name="arrow_forward" /></Link></article>)}</div></div></section>
      <section className="landing-section landing-wrap landing-final-cta"><div className="landing-cta"><h2>Ready to bring your files together?</h2><p>Create your QuantumVault account to start uploading, organizing, and sharing your files in one calm workspace.</p><div className="landing-hero-actions"><button className="landing-button landing-cta-primary" onClick={() => onAuth("signup")}>Get started</button><button className="landing-button landing-cta-secondary" onClick={() => onAuth("signin")}>Sign in</button></div></div></section>
    </main>
    <SiteFooter />
  </div>
}
