export interface LogoMarkProps {
  size?: number;
  /** Plays the draw-on animation (used by the intro splash). */
  animated?: boolean;
  className?: string;
}

/**
 * Brand mark: a flag (the feature flag) with a dry-run toggle dot.
 * Purely decorative: the product name is always rendered as text next to it.
 */
export function LogoMark({ size = 44, animated = false, className = "" }: LogoMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      aria-hidden="true"
      focusable="false"
      className={`logo-mark ${animated ? "logo-animated" : ""} ${className}`}
    >
      <rect className="logo-bg" width="64" height="64" rx="18" fill="#BAF91A" />
      <path
        className="logo-pole"
        d="M21 14v37"
        stroke="#101312"
        strokeWidth="5"
        strokeLinecap="round"
        fill="none"
        pathLength={1}
      />
      <path className="logo-flag" d="M21 16h25l-8 10 8 10H21z" fill="#101312" />
      <circle className="logo-ring" cx="47" cy="47" r="7" fill="#101312" />
      <circle className="logo-dot" cx="47" cy="47" r="4" fill="#876DFF" />
    </svg>
  );
}
