import Link from 'next/link'
import { SiteHeader, SiteFooter } from '@/components/site-chrome'
import { articles } from '@/lib/articles'
import '@/components/landing-page.css'
import '@/components/articles.css'
import './articles-page.css'

export const metadata = {
  title: 'Articles | QuantumVault',
  description: 'Explore practical guides to cloud storage, post-quantum cryptography, and QuantumVault security.',
}

export default function ArticlesPage() {
  return <div className="qv-landing articles-page">
    <SiteHeader />
    <main className="landing-wrap articles-main">
      <Link href="/" className="articles-back">← Back to home</Link>
      <div className="articles-intro">
        <span className="landing-eyebrow">EXPLORE</span>
        <h1>Learn more about your digital world.</h1>
        <p>Clear, practical guides to cloud storage and the technology behind QuantumVault.</p>
      </div>
      <div className="article-grid">{articles.map(article => <article className="article-card" key={article.slug}>
        <Link className="article-card-art" href={`/blog/${article.slug}/`} aria-label={`Read ${article.title}`}><span className="article-art-cloud"><span className="material-symbols-outlined" aria-hidden="true">{article.icon}</span></span></Link>
        <span className="article-card-label">{article.category}</span>
        <h2><Link href={`/blog/${article.slug}/`}>{article.title}</Link></h2>
        <p>{article.summary}</p>
        <Link className="article-card-link" href={`/blog/${article.slug}/`}>Read article <span className="material-symbols-outlined" aria-hidden="true">arrow_forward</span></Link>
      </article>)}</div>
    </main>
    <SiteFooter />
  </div>
}
