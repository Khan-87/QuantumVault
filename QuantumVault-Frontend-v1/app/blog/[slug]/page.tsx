import Link from 'next/link'
import { notFound } from 'next/navigation'
import { articles } from '@/lib/articles'
import { SiteHeader, SiteFooter } from '@/components/site-chrome'
import '@/components/landing-page.css'
import '@/components/articles.css'

export function generateStaticParams() { return articles.map(({slug}) => ({slug})) }
export async function generateMetadata({params}: {params: Promise<{slug: string}>}) {
  const {slug} = await params
  const article = articles.find(item => item.slug === slug)
  return {title: article ? `${article.title} | QuantumVault` : 'Article | QuantumVault', description: article?.summary}
}
export default async function ArticlePage({params}: {params: Promise<{slug: string}>}) {
  const {slug} = await params
  const article = articles.find(item => item.slug === slug)
  if (!article) notFound()
  return <div className="qv-landing article-page"><SiteHeader />
    <main className="article-wrap"><div className="article-breadcrumb"><Link href="/">Home</Link><span>/</span><Link href="/#articles">Articles</Link></div><div className="article-label">{article.category}</div><h1>{article.title}</h1><p className="article-intro">{article.intro}</p><div className="article-hero-art"><span className="material-symbols-outlined" aria-hidden="true">{article.icon}</span></div><article className="article-content">{article.sections.map(section => <section key={section.heading}><h2>{section.heading}</h2>{section.paragraphs.map(paragraph => <p key={paragraph}>{paragraph}</p>)}</section>)}{article.sources && <section><h2>Further reading</h2><ul>{article.sources.map(source => <li key={source.href}><a href={source.href} target="_blank" rel="noreferrer">{source.label} ↗</a></li>)}</ul></section>}</article><div className="article-more"><h2>Keep exploring</h2><div className="article-grid">{articles.filter(item => item.slug !== article.slug).map(item => <Link className="article-related" key={item.slug} href={`/blog/${item.slug}/`}><span>{item.category}</span><strong>{item.title}</strong><span>Read article →</span></Link>)}</div></div></main><SiteFooter /></div>
}
