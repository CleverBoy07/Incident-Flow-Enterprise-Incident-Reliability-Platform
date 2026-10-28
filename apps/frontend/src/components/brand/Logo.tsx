import { useId } from 'react';

/** IncidentFlow mark: a signal spike that resolves into a forward arrow. */
export function LogoMark({ size = 30 }: { size?: number }) {
  const gradient = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4C8DFF" />
          <stop offset="1" stopColor="#34C98B" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="14" fill="#0C1220" stroke="#263a54" />
      <path d="M8 36h10l5-14 8 24 6-16h7" fill="none" stroke={`url(#${gradient})`} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M44 30h12m-5-6 6 6-6 6" fill="none" stroke="#34C98B" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Wordmark({ byline = false }: { byline?: boolean }) {
  return (
    <span className="wordmark">
      <LogoMark />
      <span className="wordmark-text">
        <span className="brand-name">
          Incident<span className="brand-accent">Flow</span>
        </span>
        {byline ? <span className="brand-byline">by Chaitanya Batole</span> : null}
      </span>
    </span>
  );
}
