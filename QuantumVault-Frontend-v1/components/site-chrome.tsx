"use client"
import {useEffect, useState} from 'react'
import Link from 'next/link'
import { BrandMark } from '@/components/brand-mark'

type AuthMode = 'signin' | 'signup'
const links = [['Features', '/#features'], ['Security', '/#security'], ['Pricing', '/#pricing'], ['How it works', '/how-it-works/'], ['Articles', '/articles/']] as const
function Icon({name}: {name: string}) {return <span aria-hidden="true" className="material-symbols-outlined">{name}</span>}
export function SiteHeader({onAuth}: {onAuth?: (mode: AuthMode) => void}) {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark')
  const [menuOpen, setMenuOpen] = useState(false)
  useEffect(() => {setTheme(document.documentElement.classList.contains('light') ? 'light' : 'dark')}, [])
  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark'
    document.documentElement.classList.remove('dark', 'light'); document.documentElement.classList.add(next)
    try {localStorage.setItem('qv-theme', next)} catch { /* Continue with the current session. */ }
    setTheme(next)
  }
  const auth = (mode: AuthMode, className: string, label: string) => onAuth
    ? <button className={className} onClick={() => onAuth(mode)}>{label}</button>
    : <Link className={className} href={`/?auth=${mode}`}>{label}</Link>
  return <header className="landing-header"><div className="landing-nav landing-wrap">
    <Link className="landing-logo" href="/"><BrandMark /><span className="qv-brand-name">QuantumVault</span></Link>
    <nav className="landing-nav-links" aria-label="Primary navigation">{links.map(([label, href]) => <Link key={href} href={href}>{label}</Link>)}</nav>
    <div className="landing-actions"><button className="landing-theme" onClick={toggleTheme} aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}><Icon name={theme === 'dark' ? 'light_mode' : 'dark_mode'} /></button>{auth('signin', 'landing-button landing-button-secondary landing-nav-signin', 'Sign in')}{auth('signup', 'landing-button landing-button-primary', 'Get started')}<button className="landing-mobile-toggle" aria-label={menuOpen ? 'Close navigation' : 'Open navigation'} aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}><Icon name={menuOpen ? 'close' : 'menu'} /></button></div>
  </div>{menuOpen && <nav className="landing-mobile-nav landing-wrap" aria-label="Mobile navigation">{links.map(([label,href]) => <Link key={href} href={href} onClick={() => setMenuOpen(false)}>{label}</Link>)}{auth('signin', 'landing-mobile-signin', 'Sign in')}</nav>}</header>
}
export function SiteFooter() {
  return <footer className="landing-footer"><div className="landing-wrap"><div className="site-footer-main"><div className="site-footer-brand"><Link className="landing-logo" href="/"><BrandMark /><span className="qv-brand-name">QuantumVault</span></Link><p>A simple place for the files that matter.</p><span className="site-footer-note"><Icon name="shield_lock" /> Thoughtful storage, built for what’s next.</span></div><nav className="site-footer-links" aria-label="Footer navigation"><div><strong>EXPLORE</strong><Link href="/#features">Features</Link><Link href="/#security">Security</Link><Link href="/#pricing">Pricing</Link><Link href="/how-it-works/">How it works</Link></div><div><strong>LEARN</strong><Link href="/articles/">All articles</Link><Link href="/blog/why-cloud-storage/">Cloud storage</Link><Link href="/blog/what-is-post-quantum-cryptography/">Post-quantum cryptography</Link></div><div><strong>MORE</strong><Link href="/privacy-policy/">Privacy policy</Link><Link href="/faq/">FAQ</Link></div></nav></div><div className="site-footer-bottom"><small>© {new Date().getFullYear()} QuantumVault</small><span>Made for the files that matter.</span></div></div></footer>
}
