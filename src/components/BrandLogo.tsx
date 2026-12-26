interface BrandLogoProps {
  size?: number;
  className?: string;
}

/**
 * Clean geometric 4-point prism/spark mark inspired by modern developer studio logos.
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
        <linearGradient id="nd-prism-bg" x1="2" y1="2" x2="34" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0D1321" />
          <stop offset="100%" stopColor="#1B2541" />
        </linearGradient>
        <linearGradient id="nd-spark-main" x1="8" y1="6" x2="28" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#00E5AD" />
          <stop offset="52%" stopColor="#3B82F6" />
          <stop offset="100%" stopColor="#8B5CF6" />
        </linearGradient>
        <linearGradient id="nd-spark-inner" x1="12" y1="12" x2="24" y2="24" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.98" />
          <stop offset="100%" stopColor="#D8F8F0" stopOpacity="0.88" />
        </linearGradient>
      </defs>
      <rect x="1.5" y="1.5" width="33" height="33" rx="10" fill="url(#nd-prism-bg)" />
      <rect x="1.5" y="1.5" width="33" height="33" rx="10" stroke="url(#nd-spark-main)" strokeOpacity="0.38" strokeWidth="1" />
      <path
        d="M18 6.5C18.6 12.6 23.4 17.4 29.5 18C23.4 18.6 18.6 23.4 18 29.5C17.4 23.4 12.6 18.6 6.5 18C12.6 17.4 17.4 12.6 18 6.5Z"
        fill="url(#nd-spark-main)"
      />
      <path
        d="M18 12.8L20.1 15.9L23.2 18L20.1 20.1L18 23.2L15.9 20.1L12.8 18L15.9 15.9L18 12.8Z"
        fill="url(#nd-spark-inner)"
      />
      <circle cx="26.5" cy="9.5" r="1.4" fill="#00E5AD" />
    </svg>
  );
}
