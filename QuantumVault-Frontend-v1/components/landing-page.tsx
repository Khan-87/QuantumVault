"use client"

import Link from "next/link"
import { articles } from "@/lib/articles"
import { SiteHeader, SiteFooter } from "@/components/site-chrome"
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
const sampleFiles = [["PDF", "Q4_Budget_Overview.pdf", "2.4 MB"], ["DOC", "Team_Offsite_Notes.docx", "840 KB"], ["JPG", "Studio_Portrait.jpg", "4.1 MB"]] as const
function Icon({name}: {name: string}) { return <span aria-hidden="true" className="material-symbols-outlined">{name}</span> }

export function LandingPage({onAuth}: {onAuth: (mode: AuthMode) => void}) {
  return <div className="qv-landing">
    <SiteHeader onAuth={onAuth} />
    <main id="top">
      <section className="landing-hero landing-wrap"><div className="landing-hero-copy"><span className="landing-badge"><span />Cloud storage with post-quantum cryptography</span><h1>Your files, protected for what’s next.</h1><p>Store, organize, and share your documents and photos in a clean, approachable workspace built to keep everyday work simple.</p><div className="landing-hero-actions"><button className="landing-button landing-button-primary" onClick={() => onAuth("signup")}>Get started <Icon name="arrow_forward" /></button><button className="landing-button landing-button-secondary" onClick={() => onAuth("signin")}>Sign in</button></div></div>
        <div className="landing-mockup" aria-label="Illustration of the QuantumVault file dashboard"><div className="mock-top"><span><span className="mock-cloud"><Icon name="cloud" /></span> QuantumVault</span><span className="mock-avatar">JD</span></div><div className="mock-body"><div className="mock-sidebar">{[["home", "Home"], ["folder", "My files"], ["schedule", "Recent"], ["group", "Shared"], ["star", "Starred"], ["delete", "Trash"]].map(([icon, label], i) => <div key={label} className={i === 0 ? "mock-active" : ""}><Icon name={icon} />{label}</div>)}<div className="mock-storage"><Icon name="cloud_queue" /> Storage <div className="mock-progress"><span /></div><small>2.4 GB of 5 GB</small></div></div><div className="mock-content"><div className="mock-heading"><strong>Home</strong><span>Welcome back</span></div><div className="mock-upload"><Icon name="cloud_upload" /><strong>Drag and drop files here</strong><span>or click to upload</span></div><div className="mock-title">Folders <span>View all</span></div><div className="mock-folders">{["Client Work", "Design Assets", "Receipts"].map(name => <div key={name}><Icon name="folder" />{name}</div>)}</div><div className="mock-title">Recent files <span>View all</span></div><div className="mock-files">{sampleFiles.map(([ext,name,size]) => <div key={name}><span className="mock-ext">{ext}</span><span className="mock-filename">{name}</span><small>{size}</small><Icon name="star" /></div>)}</div></div></div></div>
      </section>
      <section id="features" className="landing-section landing-muted"><div className="landing-wrap"><div className="landing-section-heading"><span>FEATURES</span><h2>Everything you need, right where you need it.</h2><p>A simpler way to manage your files, with the tools you use every day.</p></div><div className="landing-features">{features.map(([icon,title,description]) => <article className="landing-feature" key={title}><span className="landing-feature-icon"><Icon name={icon} /></span><h3>{title}</h3><p>{description}</p></article>)}</div></div></section>
      <section id="security" className="landing-section"><div className="landing-wrap landing-security"><div><span className="landing-eyebrow">SECURITY</span><h2>Built with the future in mind.</h2><p>Your files deserve protection that looks ahead. QuantumVault uses post-quantum cryptography as part of its approach to protecting stored files.</p><a href="#how-it-works">See how QuantumVault works <Icon name="arrow_forward" /></a></div><div className="landing-security-card"><span className="landing-shield"><Icon name="shield_lock" /></span><h3>Simple on the surface, thoughtful underneath.</h3><p>Upload, organize, and share in a familiar workspace, with file protection working in the background.</p></div></div></section>
      <section id="how-it-works" className="landing-section landing-muted"><div className="landing-wrap"><div className="landing-section-heading"><span>HOW IT WORKS</span><h2>Three simple steps.</h2><p>Start storing and sharing in your own workspace.</p></div><div className="landing-steps">{[["01", "Create an account", "Sign up with your email and open your personal workspace."], ["02", "Upload and organize files", "Add files, sort them into folders, and star your favorites."], ["03", "Access or share them", "Preview supported files or share them with others by email."]].map(([number,title,description]) => <article key={number}><span>{number}</span><h3>{title}</h3><p>{description}</p></article>)}</div></div></section>
      <section id="articles" className="landing-section"><div className="landing-wrap"><div className="landing-section-heading"><span>EXPLORE</span><h2>Learn more about your digital world.</h2><p>Clear, practical guides to cloud storage and the technology behind QuantumVault.</p></div><div className="article-grid">{articles.map(article => <article className="article-card" key={article.slug}><Link className="article-card-art" href={`/blog/${article.slug}/`} aria-label={`Read ${article.title}`}><span className="article-art-cloud"><Icon name={article.icon} /></span></Link><span className="article-card-label">{article.category}</span><h3><Link href={`/blog/${article.slug}/`}>{article.title}</Link></h3><p>{article.summary}</p><Link className="article-card-link" href={`/blog/${article.slug}/`}>Read article <Icon name="arrow_forward" /></Link></article>)}</div></div></section>
      <section className="landing-section landing-wrap"><div className="landing-cta"><h2>Ready to bring your files together?</h2><p>Create your QuantumVault account to start uploading, organizing, and sharing your files in one calm workspace.</p><div className="landing-hero-actions"><button className="landing-button landing-cta-primary" onClick={() => onAuth("signup")}>Get started</button><button className="landing-button landing-cta-secondary" onClick={() => onAuth("signin")}>Sign in</button></div></div></section>
    </main>
    <SiteFooter />
  </div>
}
