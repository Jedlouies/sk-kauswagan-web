import type { ReactNode } from 'react';

export const CHART_COLORS = ['#2563eb', '#059669', '#f59e0b', '#7c3aed', '#e11d48', '#0891b2', '#64748b', '#db2777'];

export function ChartCard({ title, subtitle, children, className = '' }: { title: string; subtitle?: string; children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-xl border border-slate-200 bg-white p-4 shadow-sm ${className}`}>
      <div className="mb-3">
        <h3 className="text-sm font-bold text-slate-800">{title}</h3>
        {subtitle && <p className="text-[11px] text-slate-500">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

const Empty = () => <div className="flex h-36 items-center justify-center text-xs text-slate-400">No data available yet</div>;

/** Donut chart with a centre label and legend. */
export function DonutChart({ slices, centerLabel, centerValue }: { slices: Array<{ label: string; value: number; color: string }>; centerLabel: string; centerValue: string }) {
  const total = slices.reduce((sum, s) => sum + s.value, 0);
  if (!total) return <Empty />;
  const R = 52; const C = 2 * Math.PI * R;
  let offset = 0;
  return (
    <div className="flex items-center gap-4">
      <svg viewBox="0 0 140 140" className="h-36 w-36 shrink-0 -rotate-90">
        <circle cx="70" cy="70" r={R} fill="none" stroke="#f1f5f9" strokeWidth="18" />
        {slices.filter((s) => s.value > 0).map((s) => {
          const len = (s.value / total) * C;
          const el = <circle key={s.label} cx="70" cy="70" r={R} fill="none" stroke={s.color} strokeWidth="18" strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-offset} />;
          offset += len;
          return el;
        })}
        <g transform="rotate(90 70 70)">
          <text x="70" y="68" textAnchor="middle" className="fill-slate-900" fontSize="22" fontWeight="700">{centerValue}</text>
          <text x="70" y="84" textAnchor="middle" className="fill-slate-500" fontSize="9">{centerLabel}</text>
        </g>
      </svg>
      <ul className="min-w-0 flex-1 space-y-1.5 text-xs">
        {slices.map((s) => (
          <li key={s.label} className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-2 text-slate-600"><i className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: s.color }} /><span className="truncate">{s.label}</span></span>
            <b className="tabular-nums text-slate-800">{s.value}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Horizontal bar list. */
export function BarList({ items, color = '#2563eb' }: { items: Array<[string, number]>; color?: string }) {
  const rows = items.filter(([, v]) => v > 0);
  if (!rows.length) return <Empty />;
  const max = Math.max(...rows.map(([, v]) => v), 1);
  return (
    <ul className="space-y-2">
      {rows.map(([label, value]) => (
        <li key={label} className="text-xs">
          <div className="mb-0.5 flex justify-between gap-2"><span className="truncate font-medium text-slate-700" title={label}>{label}</span><b className="tabular-nums text-slate-800">{value.toLocaleString()}</b></div>
          <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full" style={{ width: `${Math.max(3, (value / max) * 100)}%`, background: color }} /></div>
        </li>
      ))}
    </ul>
  );
}

/** Area/line chart for a series of buckets. */
export function AreaChart({ points, color = '#2563eb', series2, color2 = '#e11d48', label1 = 'Requests', label2 = 'Errors' }: { points: Array<{ label: string; value: number }>; color?: string; series2?: number[]; color2?: string; label1?: string; label2?: string }) {
  if (!points.length || points.every((p) => p.value === 0)) return <Empty />;
  const w = 520; const h = 170; const padL = 30; const padR = 8; const padT = 10; const padB = 22;
  const max = Math.max(...points.map((p) => p.value), 1);
  const x = (i: number) => padL + (points.length === 1 ? (w - padL - padR) / 2 : (i / (points.length - 1)) * (w - padL - padR));
  const y = (v: number) => padT + (1 - v / max) * (h - padT - padB);
  const line = (vals: number[]) => vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const main = points.map((p) => p.value);
  const area = `${line(main)} L${x(points.length - 1).toFixed(1)},${h - padB} L${x(0).toFixed(1)},${h - padB} Z`;
  const gid = `ag-${color.replace('#', '')}`;
  const ticks = [0, 0.5, 1].map((t) => Math.round(max * t));
  return (
    <div>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-44 w-full">
        <defs><linearGradient id={gid} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity="0.28" /><stop offset="100%" stopColor={color} stopOpacity="0.02" /></linearGradient></defs>
        {ticks.map((t) => <g key={t}><line x1={padL} x2={w - padR} y1={y(t)} y2={y(t)} stroke="#e2e8f0" strokeDasharray="3 3" /><text x={padL - 5} y={y(t) + 3} textAnchor="end" fontSize="9" fill="#94a3b8">{t}</text></g>)}
        <path d={area} fill={`url(#${gid})`} />
        <path d={line(main)} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
        {series2 && series2.some((v) => v > 0) && <path d={line(series2)} fill="none" stroke={color2} strokeWidth="2" strokeDasharray="4 3" strokeLinejoin="round" />}
        {main.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r="2.5" fill="#fff" stroke={color} strokeWidth="1.5" />)}
        <text x={padL} y={h - 6} fontSize="9" fill="#94a3b8">{points[0].label}</text>
        <text x={w - padR} y={h - 6} textAnchor="end" fontSize="9" fill="#94a3b8">{points[points.length - 1].label}</text>
      </svg>
      <div className="mt-1 flex gap-4 text-[11px] text-slate-500">
        <span className="flex items-center gap-1.5"><i className="h-0.5 w-4" style={{ background: color }} />{label1}</span>
        {series2 && series2.some((v) => v > 0) && <span className="flex items-center gap-1.5"><i className="h-0.5 w-4 border-t-2 border-dashed" style={{ borderColor: color2 }} />{label2}</span>}
      </div>
    </div>
  );
}

/** Vertical column chart (e.g. activity by hour). */
export function ColumnChart({ items, color = '#7c3aed' }: { items: Array<[string, number]>; color?: string }) {
  if (!items.length || items.every(([, v]) => v === 0)) return <Empty />;
  const max = Math.max(...items.map(([, v]) => v), 1);
  return (
    <div className="flex h-40 items-end gap-1.5">
      {items.map(([label, value]) => (
        <div key={label} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`${label}: ${value}`}>
          <span className="text-[9px] tabular-nums text-slate-500">{value || ''}</span>
          <div className="w-full rounded-t-md" style={{ height: `${Math.max(value ? 4 : 0, (value / max) * 100)}%`, background: color }} />
          <span className="w-full truncate text-center text-[9px] text-slate-400">{label}</span>
        </div>
      ))}
    </div>
  );
}
