import { useMemo } from 'react';
import { encodeCode128B } from '../lib/barcodeUtils';

interface BarcodeSvgProps {
  value: string;
  height?: number;
  showText?: boolean;
  className?: string;
}

export function BarcodeSvg({
  value,
  height = 44,
  showText = true,
  className = '',
}: BarcodeSvgProps) {
  const { widths, totalModules, encoded } = useMemo(() => encodeCode128B(value || ''), [value]);

  if (!encoded || widths.length === 0 || totalModules === 0) {
    return (
      <div className={`text-[11px] text-slate-400 text-center py-2 ${className}`}>
        لا يوجد رمز باركود صالح للطباعة
      </div>
    );
  }

  const quietZone = 10;
  const viewWidth = totalModules + quietZone * 2;
  const bars: { x: number; w: number }[] = [];
  let cursor = quietZone;
  for (let i = 0; i < widths.length; i++) {
    const w = widths[i];
    if (i % 2 === 0) {
      bars.push({ x: cursor, w });
    }
    cursor += w;
  }

  return (
    <div className={`inline-flex flex-col items-center ${className}`}>
      <svg
        viewBox={`0 0 ${viewWidth} ${height}`}
        height={height}
        preserveAspectRatio="none"
        className="w-full max-w-[220px]"
        role="img"
        aria-label={`باركود ${encoded}`}
      >
        <rect x={0} y={0} width={viewWidth} height={height} fill="#ffffff" />
        {bars.map((b, idx) => (
          <rect key={idx} x={b.x} y={0} width={b.w} height={height} fill="#0f172a" />
        ))}
      </svg>
      {showText && (
        <div
          className="font-mono text-[11px] font-semibold tracking-wider text-slate-900 mt-0.5 select-all"
          dir="ltr"
        >
          {encoded}
        </div>
      )}
    </div>
  );
}
