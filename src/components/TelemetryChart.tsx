import React, { useMemo, useState } from 'react';
import type { TelemetryPoint } from '../shared/types';
import { useTheme } from './ThemeProvider';

export type ChartMetric = 'hashrate' | 'power' | 'temp';

interface TelemetryChartProps {
  samples: TelemetryPoint[];
  metric: ChartMetric;
  height?: number;
  aggregateByTimestamp?: boolean;
  emptyLabel?: string;
}

function formatTimeShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export const TelemetryChart: React.FC<TelemetryChartProps> = ({
  samples,
  metric,
  height = 240,
  aggregateByTimestamp = false,
  emptyLabel = 'Noch keine Telemetriedaten erfasst.',
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const series = useMemo(() => {
    if (samples.length === 0) return [];

    if (!aggregateByTimestamp) {
      return samples.slice(-60).map((s) => ({
        timestamp: s.timestamp,
        value:
          metric === 'hashrate'
            ? s.hashrateThs
            : metric === 'power'
              ? s.powerW
              : s.tempChipC,
        secondary: s.powerW,
      }));
    }

    const buckets = new Map<string, { ts: string; byMiner: Map<number, TelemetryPoint> }>();
    for (const s of samples) {
      const ms = Date.parse(s.timestamp);
      const bucketMs = Math.floor(ms / 4000) * 4000;
      const key = String(bucketMs);
      let entry = buckets.get(key);
      if (!entry) {
        entry = { ts: new Date(bucketMs).toISOString(), byMiner: new Map() };
        buckets.set(key, entry);
      }
      entry.byMiner.set(s.minerId, s);
    }

    const sorted = Array.from(buckets.values())
      .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))
      .slice(-60);

    return sorted.map((b) => {
      const points = Array.from(b.byMiner.values());
      if (metric === 'temp') {
        const avgTemp = points.reduce((acc, p) => acc + p.tempChipC, 0) / Math.max(1, points.length);
        return { timestamp: b.ts, value: Math.round(avgTemp * 10) / 10, secondary: 0 };
      }
      if (metric === 'power') {
        const sumPower = points.reduce((acc, p) => acc + p.powerW, 0);
        return { timestamp: b.ts, value: Math.round(sumPower), secondary: 0 };
      }
      const sumHr = points.reduce((acc, p) => acc + p.hashrateThs, 0);
      return { timestamp: b.ts, value: Math.round(sumHr * 100) / 100, secondary: 0 };
    });
  }, [samples, metric, aggregateByTimestamp]);

  if (series.length === 0) {
    return (
      <div
        className="flex items-center justify-center rounded-lg border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-sm text-slate-500 dark:text-slate-400"
        style={{ height }}
      >
        {emptyLabel}
      </div>
    );
  }

  const width = 800;
  const padLeft = 56;
  const padRight = 16;
  const padTop = 16;
  const padBottom = 28;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;

  const values = series.map((p) => p.value);
  const rawMax = Math.max(...values);
  const rawMin = Math.min(...values);
  const yMin = metric === 'temp' ? Math.max(0, Math.floor(rawMin - 5)) : 0;
  const yMax = Math.max(yMin + 10, Math.ceil(rawMax * 1.12));

  const coords = series.map((p, i) => {
    const x = series.length === 1 ? padLeft + innerW / 2 : padLeft + (i / (series.length - 1)) * innerW;
    const normY = (p.value - yMin) / Math.max(1, yMax - yMin);
    const y = padTop + innerH - normY * innerH;
    return { x, y, ...p };
  });

  const linePath = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padTop + innerH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padTop + innerH).toFixed(1)} Z`;

  // Light Mode: Yellow-Orange accents (#f59e0b / #ea580c)
  // Dark Mode: Light-Blue accents (#38bdf8 / #60a5fa)
  const strokeColor = isDark
    ? metric === 'hashrate'
      ? '#38bdf8'
      : metric === 'power'
        ? '#60a5fa'
        : '#7dd3fc'
    : metric === 'hashrate'
      ? '#ea580c'
      : metric === 'power'
        ? '#d97706'
        : '#f59e0b';

  const gridColor = isDark ? '#1e293b' : '#e2e8f0';
  const crosshairColor = isDark ? '#64748b' : '#94a3b8';
  const dotOutlineColor = isDark ? '#0f172a' : '#ffffff';
  const fillId = `grad-${metric}-${theme}`;

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const val = yMin + (yMax - yMin) * t;
    const y = padTop + innerH - t * innerH;
    return { val: Math.round(val), y };
  });

  const xTickIndices =
    coords.length === 1
      ? [0]
      : coords.length === 2
        ? [0, 1]
        : [0, Math.floor((coords.length - 1) / 2), coords.length - 1];
  const activePoint = hoverIdx !== null && coords[hoverIdx] ? coords[hoverIdx] : null;
  const unit = metric === 'hashrate' ? 'TH/s' : metric === 'power' ? 'W' : '°C';

  return (
    <div className="relative w-full select-none">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full overflow-visible"
        role="img"
        aria-label={`Telemetrie-Verlauf für ${metric}`}
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / rect.width) * width;
          const ratio = Math.max(0, Math.min(1, (relX - padLeft) / innerW));
          const idx = Math.round(ratio * (coords.length - 1));
          setHoverIdx(idx);
        }}
      >
        <defs>
          <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity={isDark ? '0.22' : '0.18'} />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {yTicks.map((tick, i) => (
          <g key={i}>
            <line
              x1={padLeft}
              y1={tick.y}
              x2={width - padRight}
              y2={tick.y}
              stroke={gridColor}
              strokeDasharray="3 3"
              strokeWidth="1"
            />
            <text
              x={padLeft - 8}
              y={tick.y + 4}
              textAnchor="end"
              className="fill-slate-400 dark:fill-slate-500 font-mono text-[11px]"
            >
              {tick.val}
            </text>
          </g>
        ))}

        {xTickIndices.map((idx, i) => {
          const pt = coords[idx];
          if (!pt) return null;
          return (
            <text
              key={i}
              x={pt.x}
              y={height - 6}
              textAnchor={
                xTickIndices.length === 1
                  ? 'middle'
                  : i === 0
                    ? 'start'
                    : i === xTickIndices.length - 1
                      ? 'end'
                      : 'middle'
              }
              className="fill-slate-400 dark:fill-slate-500 font-mono text-[11px]"
            >
              {formatTimeShort(pt.timestamp)}
            </text>
          );
        })}

        {coords.length > 1 ? (
          <>
            <path d={areaPath} fill={`url(#${fillId})`} />
            <path d={linePath} fill="none" stroke={strokeColor} strokeWidth="2.2" strokeLinejoin="round" />
          </>
        ) : (
          <circle
            cx={coords[0].x}
            cy={coords[0].y}
            r="4.5"
            fill={strokeColor}
            stroke={dotOutlineColor}
            strokeWidth="2"
          />
        )}

        {activePoint && (
          <g>
            <line
              x1={activePoint.x}
              y1={padTop}
              x2={activePoint.x}
              y2={padTop + innerH}
              stroke={crosshairColor}
              strokeDasharray="3 3"
              strokeWidth="1"
            />
            <circle
              cx={activePoint.x}
              cy={activePoint.y}
              r="4.5"
              fill={strokeColor}
              stroke={dotOutlineColor}
              strokeWidth="2"
            />
          </g>
        )}
      </svg>

      {activePoint && (
        <div className="pointer-events-none absolute top-2 right-3 rounded-md border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 px-2.5 py-1.5 text-xs shadow-sm">
          <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
            {activePoint.value} {unit}
          </span>
          <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {formatTimeShort(activePoint.timestamp)}
          </span>
        </div>
      )}
    </div>
  );
};
