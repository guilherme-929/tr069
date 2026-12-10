import { ReactNode } from 'react';
import { RX_LIMITS } from '../../lib/cpe';

/** Cartão compacto das telas do CPE. */
export function Panel({ title, aside, actions, children, className = '' }: {
  title: ReactNode; aside?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section className={`bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm p-5 flex flex-col ${className}`}>
      <header className="flex items-start justify-between gap-3 mb-3">
        <h3 className="text-base font-bold text-slate-900 dark:text-white">{title}</h3>
        <div className="flex items-center gap-2 shrink-0">
          {aside && <span className="text-[11px] text-slate-500">{aside}</span>}
          {actions}
        </div>
      </header>
      <div className="flex-1 flex flex-col">{children}</div>
    </section>
  );
}

/** Linha rótulo → valor; valor vazio vira "—". */
export function Row({ label, value, mono }: { label: string; value?: ReactNode; mono?: boolean }) {
  const empty = value === undefined || value === null || value === '';
  return (
    <div className="flex items-start justify-between gap-4 py-1.5 border-b border-slate-100 dark:border-slate-800 last:border-0 text-sm">
      <span className="text-slate-500 shrink-0">{label}</span>
      <span className={`text-right font-semibold text-slate-900 dark:text-white ${mono ? 'font-mono text-xs break-all' : 'break-words'}`}>
        {empty ? <span className="text-slate-400 font-normal">—</span> : value}
      </span>
    </div>
  );
}

/** Pequeno bloco número + rótulo (Últimos 7 dias). */
export function Tile({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'success' | 'danger' | 'warning' }) {
  const color = tone === 'success' ? 'text-success' : tone === 'danger' ? 'text-danger' : tone === 'warning' ? 'text-warning' : 'text-slate-900 dark:text-white';
  return (
    <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3 min-w-0">
      <p className="text-[11px] font-semibold text-slate-500 truncate">{label}</p>
      <p className={`text-xl font-black tabular-nums mt-0.5 ${color}`}>{value}</p>
      {hint && <p className="text-[11px] text-slate-500 truncate">{hint}</p>}
    </div>
  );
}

const GAUGE_MIN = -35;
const GAUGE_MAX = -3;
const pos = (v: number) => ((Math.min(Math.max(v, GAUGE_MIN), GAUGE_MAX) - GAUGE_MIN) / (GAUGE_MAX - GAUGE_MIN)) * 100;

/** Régua de sinal óptico: ruim | limite | ideal | forte demais, com o valor atual. */
export function RxGauge({ rx }: { rx: number }) {
  const zones = [
    { from: GAUGE_MIN, to: RX_LIMITS.bad, cls: 'bg-danger' },
    { from: RX_LIMITS.bad, to: RX_LIMITS.ideal, cls: 'bg-warning' },
    { from: RX_LIMITS.ideal, to: RX_LIMITS.strong, cls: 'bg-success' },
    { from: RX_LIMITS.strong, to: GAUGE_MAX, cls: 'bg-warning' },
  ];
  return (
    <div className="mt-3" role="img" aria-label={`Sinal ${rx} dBm na régua de -35 a -3 dBm`}>
      <div className="relative h-2.5">
        <div className="absolute inset-0 flex gap-0.5 rounded-full overflow-hidden">
          {zones.map((z) => <div key={z.from} className={z.cls} style={{ width: `${pos(z.to) - pos(z.from)}%` }} />)}
        </div>
        <div className="absolute -top-1 w-1 rounded-full bg-slate-900 dark:bg-white ring-2 ring-white dark:ring-slate-900"
          style={{ left: `calc(${pos(rx)}% - 2px)`, height: 18 }} />
      </div>
      <div className="relative h-4 mt-1 text-[10px] text-slate-500">
        <span className="absolute" style={{ left: 0 }}>ruim</span>
        <span className="absolute -translate-x-1/2" style={{ left: `${pos(-26)}%` }}>limite</span>
        <span className="absolute -translate-x-1/2" style={{ left: `${pos(-16.5)}%` }}>ideal (−8 a −25 dBm)</span>
      </div>
    </div>
  );
}
