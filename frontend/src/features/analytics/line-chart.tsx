'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { formatNumber } from '@/lib/utils';

export interface Series {
  key: string;
  label: string;
  color: string;
  values: number[];
}

const H = 240;
const PAD = { top: 12, right: 72, bottom: 28, left: 44 };

function niceMax(v: number): number {
  if (v <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(v));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * pow * 4 >= v) ?? 10;
  return step * pow * 4;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => entry && setWidth(Math.max(280, Math.round(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

// One y scale, 2px lines, recessive grid, a legend plus end labels so identity never relies on
// colour alone, a crosshair tooltip on hover or arrow keys, and a table view of the same numbers.
export function LineChart({ title, labels, series }: { title: string; labels: string[]; series: Series[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const n = labels.length;
  const max = niceMax(Math.max(0, ...series.flatMap((s) => s.values)));
  const plotW = width - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const y = (v: number) => PAD.top + plotH - (v / max) * plotH;
  const ticks = [0, 1, 2, 3, 4].map((t) => (max / 4) * t);
  const labelEvery = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(plotW / 80))));
  // End labels are nudged apart so equal or close final values never print on top of each other.
  const endY = new Map<string, number>();
  [...series].sort((a, b) => y(b.values[n - 1] ?? 0) - y(a.values[n - 1] ?? 0)).forEach((s) => {
    const above = Math.min(Infinity, ...endY.values());
    endY.set(s.key, Math.min(y(s.values[n - 1] ?? 0), above - 13));
  });
  const onMove = (clientX: number, rect: DOMRect) => {
    const rel = ((clientX - rect.left) / rect.width) * width - PAD.left;
    setHover(Math.min(n - 1, Math.max(0, Math.round((rel / plotW) * (n - 1)))));
  };

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ul className="flex gap-4 text-sm text-ink-soft" aria-label="Legend">
          {series.map((s) => (
            <li key={s.key} className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded-full" style={{ backgroundColor: s.color }} aria-hidden />{s.label}</li>
          ))}
        </ul>
        <Button size="sm" variant="ghost" aria-pressed={table} onClick={() => setTable((t) => !t)}>{table ? 'Show chart' : 'Show data table'}</Button>
      </div>
      {table ? (
        <Table>
          <THead><tr><Th>Day</Th>{series.map((s) => <Th key={s.key} className="text-right">{s.label}</Th>)}</tr></THead>
          <TBody>
            {labels.map((l, i) => (
              <Tr key={l}><Td className="tabular-nums">{l}</Td>{series.map((s) => <Td key={s.key} className="text-right tabular-nums">{formatNumber(s.values[i])}</Td>)}</Tr>
            ))}
          </TBody>
        </Table>
      ) : (
        <div ref={ref} className="relative w-full min-w-0 overflow-hidden">
          <svg
            role="img"
            aria-label={`${title}. Use the data table for exact values.`}
            tabIndex={0}
            width={width}
            height={H}
            className="block touch-pan-y outline-none focus-visible:ring-2 focus-visible:ring-spot/40"
            onPointerMove={(e) => onMove(e.clientX, e.currentTarget.getBoundingClientRect())}
            onPointerLeave={() => setHover(null)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') setHover((h) => Math.min(n - 1, (h ?? -1) + 1));
              if (e.key === 'ArrowLeft') setHover((h) => Math.max(0, (h ?? n) - 1));
              if (e.key === 'Escape') setHover(null);
            }}
          >
            {ticks.map((t) => (
              <g key={t}>
                <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--color-rule)" strokeWidth={1} />
                <text x={PAD.left - 6} y={y(t)} dy="0.32em" textAnchor="end" className="fill-ink-muted text-[10px] tabular-nums">{formatNumber(t, { compact: true })}</text>
              </g>
            ))}
            {labels.map((l, i) =>
              i % labelEvery === 0 ? (
                <text key={l} x={x(i)} y={H - 8} textAnchor="middle" className="fill-ink-muted text-[10px] tabular-nums">{l.slice(5)}</text>
              ) : null,
            )}
            {series.map((s) => {
              const d = s.values.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
              return (
                <g key={s.key}>
                  <path d={d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                  {n > 0 ? <text x={x(n - 1) + 8} y={endY.get(s.key)} dy="0.32em" className="fill-ink-soft text-[11px]">{s.label}</text> : null}
                </g>
              );
            })}
            {hover !== null && n > 0 ? (
              <g aria-hidden>
                <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + plotH} stroke="var(--color-ink-muted)" strokeWidth={1} strokeDasharray="2 3" />
                {series.map((s) => (
                  <circle key={s.key} cx={x(hover)} cy={y(s.values[hover] ?? 0)} r={4} fill={s.color} stroke="var(--color-sheet)" strokeWidth={2} />
                ))}
              </g>
            ) : null}
          </svg>
          {hover !== null && labels[hover] ? (
            <div
              role="status"
              className="pointer-events-none absolute top-2 z-10 grid min-w-36 gap-0.5 rounded-control border border-rule bg-sheet px-2.5 py-1.5 text-sm shadow-pop"
              style={x(hover) > width / 2 ? { right: width - x(hover) + 10 } : { left: x(hover) + 10 }}
            >
              <span className="label-caps">{labels[hover]}</span>
              {series.map((s) => (
                <span key={s.key} className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-1.5 text-ink-soft"><span className="size-2 rounded-full" style={{ backgroundColor: s.color }} aria-hidden />{s.label}</span>
                  <span className="font-semibold tabular-nums">{formatNumber(s.values[hover])}</span>
                </span>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
