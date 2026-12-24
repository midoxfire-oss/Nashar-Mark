interface MersaaLogoProps {
  size?: number;
  variant?: 'badge' | 'mark';
  monochrome?: boolean;
  className?: string;
}

export function MersaaLogo({
  size = 36,
  variant = 'badge',
  monochrome = false,
  className = '',
}: MersaaLogoProps) {
  const accentStroke = monochrome ? 'currentColor' : 'var(--brand-gold, #d4a650)';
  const markSize = variant === 'badge' ? Math.round(size * 0.62) : size;

  const svg = (
    <svg
      width={markSize}
      height={markSize}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`mersaa-logo shrink-0 ${variant === 'mark' ? className : ''}`}
      aria-hidden="true"
    >
      {/* Geometric diamond dot for نشار (ن) */}
      <path
        d="M16 5L19.5 8.5L16 12L12.5 8.5Z"
        fill={accentStroke}
      />
      {/* Stylized sweeping Arabic ن bowl */}
      <path
        d="M7.5 13.8V16.4C7.5 21 11.3 23.8 16 23.8C20.7 23.8 24.5 21 24.5 16.4V13.8"
        stroke="currentColor"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Inner subtle poise bar */}
      <path
        d="M11 27.4H21"
        stroke={accentStroke}
        strokeWidth="1.9"
        strokeLinecap="round"
        opacity={monochrome ? 0.85 : 0.95}
      />
    </svg>
  );

  if (variant === 'mark') {
    return svg;
  }

  const sizeClassMap: Record<number, string> = {
    32: 'w-8 h-8 rounded-lg',
    34: 'w-[34px] h-[34px] rounded-lg',
    36: 'w-9 h-9 rounded-xl',
    38: 'w-[38px] h-[38px] rounded-xl',
    40: 'w-10 h-10 rounded-xl',
    42: 'w-[42px] h-[42px] rounded-xl',
    44: 'w-11 h-11 rounded-2xl',
    48: 'w-12 h-12 rounded-2xl',
  };
  const boxClass = sizeClassMap[size] ?? 'w-9 h-9 rounded-xl';

  return (
    <div
      className={`${boxClass} bg-[var(--brand-badge-bg)] text-white border border-white/15 flex items-center justify-center shrink-0 shadow-xs ${className}`}
    >
      {svg}
    </div>
  );
}
