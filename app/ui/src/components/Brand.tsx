// The configurator's symbol: three tubes over a mouthpiece. Decorative (the name is written beside it).
export function Brand({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" focusable="false" className={className}>
      <rect x="1" y="1" width="30" height="30" rx="8" className="fill-primary" />
      <g className="fill-primary-foreground">
        <rect x="8.5" y="7" width="3.2" height="12" rx="1.6" />
        <rect x="14.4" y="5" width="3.2" height="14" rx="1.6" />
        <rect x="20.3" y="7" width="3.2" height="12" rx="1.6" />
        <rect x="7" y="20.5" width="18" height="5" rx="2.5" />
      </g>
    </svg>
  )
}
