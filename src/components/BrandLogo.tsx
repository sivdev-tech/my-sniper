interface BrandLogoProps {
  size?: number;
  className?: string;
}

/**
 * QuantAxis geometric Q/A monogram incorporating an ascending chart axis vector.
 */
export function BrandLogo({ size = 28, className = '' }: BrandLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="qa-bg" x1="2" y1="2" x2="34" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#080E19" />
          <stop offset="100%" stopColor="#142238" />
        </linearGradient>
        <linearGradient id="qa-ring" x1="7" y1="7" x2="27" y2="27" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#14B8A6" />
          <stop offset="55%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#8B5CF6" />
        </linearGradient>
        <linearGradient id="qa-axis" x1="11" y1="24" x2="26" y2="9" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#14B8A6" />
          <stop offset="100%" stopColor="#10B981" />
        </linearGradient>
      </defs>
      {/* Container */}
      <rect x="1.25" y="1.25" width="33.5" height="33.5" rx="9" fill="url(#qa-bg)" />
      <rect
        x="1.25"
        y="1.25"
        width="33.5"
        height="33.5"
        rx="9"
        stroke="url(#qa-ring)"
        strokeOpacity="0.45"
        strokeWidth="1"
      />
      {/* Subtle coordinate crosshair */}
      <path d="M8.5 18H27.5M18 8.5V27.5" stroke="#94A3B8" strokeOpacity="0.16" strokeWidth="0.9" />
      {/* Geometric Q ring */}
      <circle cx="16.5" cy="18" r="8.1" stroke="url(#qa-ring)" strokeWidth="2.5" />
      {/* Q tail (angled vector) */}
      <path
        d="M21.2 22.8L26.8 28.2"
        stroke="#14B8A6"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      {/* Ascending A / chart breakout axis */}
      <path
        d="M11.6 22.2L24.8 9.2"
        stroke="url(#qa-axis)"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <path
        d="M19.8 9.2H24.8V14.2"
        stroke="#10B981"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Focal data vertex */}
      <circle cx="16.5" cy="17.5" r="1.7" fill="#E2E8F0" />
    </svg>
  );
}
