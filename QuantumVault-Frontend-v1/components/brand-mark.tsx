/** Lattice Lock mark supplied in the QuantumVault brand reference. */
export function BrandMark({ className = '' }: { className?: string }) {
  return <svg className={`qv-brand-mark ${className}`} viewBox="0 0 120 120" aria-hidden="true" focusable="false">
    <path d="M60 14 L99.8 37 V83 L60 106 L20.2 83 V37 Z" fill="none" stroke="currentColor" strokeWidth="7" strokeLinejoin="round" />
    <g className="qv-brand-dots" fill="currentColor"><circle cx="60" cy="33" r="4" /><circle cx="38" cy="46" r="4" /><circle cx="82" cy="46" r="4" /><circle cx="38" cy="74" r="4" /><circle cx="82" cy="74" r="4" /><circle cx="60" cy="87" r="4" /></g>
    <circle cx="60" cy="55" r="8" fill="currentColor" /><path d="M55.5 59 L64.5 59 L66 74 L54 74 Z" fill="currentColor" />
  </svg>
}
