import Link from 'next/link'
import { SiteHeader, SiteFooter } from '@/components/site-chrome'
import '@/components/landing-page.css'
import '@/app/privacy-policy/privacy.css'
import './faq.css'

export const metadata = {
  title: 'Frequently asked questions | QuantumVault',
  description: 'Answers to common questions about QuantumVault, security, sharing and account recovery.',
}

const questions = [
  { question: 'What is QuantumVault?', answer: 'QuantumVault is a file storage and sharing project designed to encrypt your files in your browser before they are uploaded.' },
  { question: 'Can QuantumVault read my files?', answer: 'File contents are designed to be encrypted in your browser. The service stores encrypted files, but some information, such as account email addresses, encrypted file sizes, timestamps and sharing records, may still be visible to the operator.' },
  { question: 'How much storage do I have?', answer: 'The current free account offers up to 5 GB of storage. Stored encrypted data, files in Trash and pending uploads can affect your usage.' },
  { question: 'What is the maximum size for a single upload?', answer: 'A single file can be up to 500 MB (500 MiB). Your device also needs enough available memory to encrypt the file before uploading it.' },
  { question: 'What happens if I forget my password?', answer: 'For accounts with password recovery set up, you can use the recovery key saved during sign-up together with email verification to reset your password.' },
  { question: 'What if I lose my recovery key?', answer: 'Keep your recovery key somewhere private and safe outside QuantumVault. If you forget your password and lose the required recovery key, we may be unable to restore access to your encrypted files.' },
  { question: 'Can I enable two-step verification?', answer: 'Yes. In Settings, you can choose email verification, an authenticator app, both, or neither. Keep your authenticator backup codes safe; they are different from your file recovery key.' },
  { question: 'How do I share a file or folder?', answer: 'Choose Share from the item’s menu and enter the recipient’s QuantumVault email address. You can set an expiry date and manage access later.' },
  { question: 'Can I remove access to a shared file?', answer: 'Yes. You can remove a recipient’s access through Manage access. This cannot remove copies they have already downloaded or saved.' },
  { question: 'What happens when I delete my account?', answer: 'After you confirm deletion, account and file cleanup runs in the background. It is not necessarily immediate, and some backups and logs may remain separately. You may sign up again with the same email once the account cleanup permits it.' },
  { question: 'How do I contact support?', answer: 'Email quantumvault.project@gmail.com for help or privacy questions. Please do not send your password, recovery key, authenticator setup key or verification codes.' },
] as const

export default function FaqPage() {
  return <div className="qv-landing faq-page">
    <SiteHeader />
    <main className="landing-wrap privacy-main">
      <Link href="/" className="privacy-back">← Back to home</Link>
      <header className="privacy-intro"><h1>Frequently asked questions</h1><p>Find answers about your files, account and security.</p></header>
      <div className="faq-list">{questions.map(({question, answer}) => <details className="faq-item" key={question}>
        <summary>{question}<span className="faq-icon" aria-hidden="true">+</span></summary>
        <p>{answer}</p>
      </details>)}</div>
      <p className="faq-contact">Still have a question? <a href="mailto:quantumvault.project@gmail.com">Contact support</a>.</p>
    </main>
    <SiteFooter />
  </div>
}
