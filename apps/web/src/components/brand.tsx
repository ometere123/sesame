import Link from 'next/link';

/** Two routes that cross: the mixing is the mark. */
export function Mark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="8" style={{ fill: 'var(--brand-tile)' }} />
      <path d="M8 11h6c4 0 4 10 8 10h2M8 21h6c1.6 0 2.5-1.6 3.3-3.4M24 11h-2c-1.5 0-2.4 1.4-3.2 3.1" fill="none" stroke="#d2f562" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

export function Brand() {
  return (
    <Link href="/" className="brand">
      <Mark /> Saesame
    </Link>
  );
}
