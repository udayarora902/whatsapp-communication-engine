'use client';

import { useMemo } from 'react';
import { encodeQr } from './qr';

// Renders the code as one SVG path of unit squares with the four module quiet zone scanners need.
export function QrCode({ value, label, size = 192 }: { value: string; label: string; size?: number }) {
  const modules = useMemo(() => encodeQr(value), [value]);
  if (!modules) return null;
  const n = modules.length;
  const quiet = 4;
  let d = '';
  modules.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) d += `M${x + quiet} ${y + quiet}h1v1h-1z`;
    }),
  );
  const box = n + quiet * 2;
  return (
    <svg
      role="img"
      aria-label={label}
      data-testid="mfa-qr"
      width={size}
      height={size}
      viewBox={`0 0 ${box} ${box}`}
      shapeRendering="crispEdges"
      className="rounded-control border border-rule"
    >
      <rect width={box} height={box} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}
