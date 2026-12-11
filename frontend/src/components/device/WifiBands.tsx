import { Area, AreaChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { dateTime } from '../../lib/format';
import { CpeSnapshot, seriesColors } from '../../lib/cpe';
import type { DeviceHistoryData } from './DeviceSummary';
import { Panel } from './parts';

const AXIS = { fontSize: 11, fill: '#94a3b8' };
const fmt1 = (v: number | null | undefined) => (v === null || v === undefined ? '—' : v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }));

/**
 * Clientes Wi-Fi por banda: divisão de agora (2,4 × 5 GHz) e evolução no período.
 * "Agora" usa a lista de hosts lida do roteador; sem ela, a última coleta.
 */
export default function WifiBands({ hosts, snapshot, history, ssid24, ssid5 }: {
  hosts: any[];
  snapshot: CpeSnapshot;
  history: DeviceHistoryData | null;
  ssid24?: string;
  ssid5?: string;
}) {
  const colors = seriesColors();
  const wifiHosts = hosts.filter((h) => h.active !== false && h.connection === 'wifi' && h.band);
  const fromHosts = wifiHosts.length > 0;
  const now24 = fromHosts ? wifiHosts.filter((h) => String(h.band).startsWith('2.4')).length : snapshot.wifi24 ?? null;
  const now5 = fromHosts ? wifiHosts.filter((h) => String(h.band).startsWith('5')).length : snapshot.wifi5 ?? null;
  const total = (now24 ?? 0) + (now5 ?? 0);
  const share24 = total ? (now24 ?? 0) / total : null;

  // Pico de cada hora (as coletas de 15 min deixariam o gráfico ilegível em 7 dias)
  const hourly = new Map<number, { t: string; wifi24: number; wifi5: number }>();
  for (const s of history?.samples || []) {
    if (s.wifi24 == null && s.wifi5 == null) continue;
    const hour = Math.floor(new Date(s.t).getTime() / 3_600_000) * 3_600_000;
    const cur = hourly.get(hour) || { t: new Date(hour).toISOString(), wifi24: 0, wifi5: 0 };
    cur.wifi24 = Math.max(cur.wifi24, s.wifi24 ?? 0);
    cur.wifi5 = Math.max(cur.wifi5, s.wifi5 ?? 0);
    hourly.set(hour, cur);
  }
  const series = [...hourly.entries()].sort(([a], [b]) => a - b).map(([, v]) => v);
  const bands = history?.bands;

  const bandBox = (label: string, value: number | null, share: number | null, color: string, ssid?: string) => (
    <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
        <span className="w-2.5 h-2.5 rounded-sm" style={{ background: color }} aria-hidden /> {label}
      </p>
      <p className="mt-1 text-3xl font-black tabular-nums text-slate-900 dark:text-white">
        {value ?? '—'} <span className="text-sm font-semibold text-slate-500">{share === null ? '' : `${Math.round(share * 100)}%`}</span>
      </p>
      {ssid && <p className="text-[11px] text-slate-500 truncate" title={ssid}>{ssid}</p>}
    </div>
  );

  return (
    <Panel title="Clientes Wi-Fi por banda" aside={`agora: ${fromHosts ? 'lista do roteador' : 'última coleta'} · gráfico: pico por hora`}>
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(240px,1fr)_2fr] gap-5">
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            {bandBox('2,4 GHz', now24, share24, colors.a, ssid24)}
            {bandBox('5 GHz', now5, share24 === null ? null : 1 - share24, colors.b, ssid5)}
          </div>
          {total > 0 && (
            <div className="flex h-2.5 gap-0.5 rounded-full overflow-hidden" role="img"
              aria-label={`${now24} cliente(s) em 2,4 GHz e ${now5} em 5 GHz`}>
              {!!now24 && <div style={{ width: `${(share24 ?? 0) * 100}%`, background: colors.a }} />}
              {!!now5 && <div style={{ width: `${(1 - (share24 ?? 0)) * 100}%`, background: colors.b }} />}
            </div>
          )}
          {bands && bands.samples > 0 && (
            <p className="text-xs text-slate-500">
              Média em {history!.days} dias: 2,4 GHz <strong className="text-slate-700 dark:text-slate-200">{fmt1(bands.band24.avg)}</strong> (pico {bands.band24.peak ?? '—'})
              · 5 GHz <strong className="text-slate-700 dark:text-slate-200">{fmt1(bands.band5.avg)}</strong> (pico {bands.band5.peak ?? '—'})
            </p>
          )}
          {share24 !== null && share24 >= 0.7 && total >= 3 && (
            <p className="text-xs text-warning font-semibold">
              A maioria está no 2,4 GHz, que é mais lento e congestionado. Vale conferir se os aparelhos aceitam 5 GHz (rede separada ou band steering).
            </p>
          )}
        </div>

        <div className="h-48">
          {series.length > 1 ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} vertical={false} />
                <XAxis dataKey="t" tick={AXIS} minTickGap={50}
                  tickFormatter={(v) => new Date(v).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit' })} />
                <YAxis tick={AXIS} allowDecimals={false} width={28} />
                <Tooltip labelFormatter={(l) => `${dateTime(String(l))} (pico da hora)`} formatter={(v: number, name) => [`${v} cliente(s)`, name]} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Area type="stepAfter" dataKey="wifi24" name="2,4 GHz" stackId="b" stroke={colors.a} strokeWidth={2} fill={colors.a} fillOpacity={0.25} isAnimationActive={false} />
                <Area type="stepAfter" dataKey="wifi5" name="5 GHz" stackId="b" stroke={colors.b} strokeWidth={2} fill={colors.b} fillOpacity={0.25} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-full flex items-center justify-center rounded-xl border border-dashed border-slate-200 dark:border-slate-700 px-6 text-center">
              <p className="text-sm text-slate-500">O gráfico por banda aparece depois das primeiras coletas (a cada {history?.collectMinutes ?? 15} min).</p>
            </div>
          )}
        </div>
      </div>
    </Panel>
  );
}
