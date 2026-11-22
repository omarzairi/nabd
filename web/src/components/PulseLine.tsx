/** Decorative ECG trace — the visual signature of Nabd (« pouls »). Hidden from assistive technologies. */
export function PulseLine({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 600 100" fill="none" aria-hidden className={className} preserveAspectRatio="xMinYMid meet">
      <path
        d="M0 60h70l12-8 12 8h28l8 6 10-52 12 76 9-30h34l14-12 16 12h60l12-8 12 8h28l8 6 10-52 12 76 9-30h34l14-12 16 12h110"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
