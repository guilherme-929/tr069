import { useEffect, useMemo, useState } from 'react';
import {
  Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import api from '../../lib/api';
import { Spinner } from '../ui';
import { dateTime } from '../../lib/format';
import { RX_LIMITS, bytes, dbm, seriesColors } from '../../lib/cpe';
import type { DeviceHistoryData } from './DeviceSummary';
import { Panel } from './parts';

const RANGES = [1, 7, 14, 30];
const AXIS = { fontSize: 11, fill: '#94a3b8' };
const shortDate = (v: string | number) => new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const dayLabel = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

const EVENT_LABEL: Record<string, string> = {
  reboot: 'Reiniciou', bootstrap: 'Registrado / reset de fábrica', drop: 'Ficou sem contato', firmware: 'Firmware alterado',
};

export default function DeviceHistory({ deviceId, initial }: { deviceId: string; initial: DeviceHistoryData | null }) {
  const [days, setDays] = useState(initial?.days ?? 7);
  const [data, setData] = useState<DeviceHistoryData | null>(initial);
  const [loading, setLoading] = useState(!initial);
  const colors = seriesColors();

  useEffect(() => {
    if (initial && days === initial.days && data === initial) return;
    setLoading(true);
    api.get(`/metrics/devices/${deviceId}`, { params: { days } })
      .then(({ data }) => setData(data))
      .catch(() => setData(null))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceId, days]);

  // Grade de disponibilidade: uma linha por dia, um quadrinho por coleta
  const grid = useMemo(() => {
    if (!data) return [];
    const boots = data.events.filter((e) => e.kind === 'reboot' || e.kind === 'bootstrap').map((e) => new Date(e.at).getTime());
    const rows = new Map<string, { t: string; state: 'online' | 'offline' | 'reboot' }[]>();
    let prevT = 0;
    for (const s of data.samples) {
      const t = new Date(s.t).getTime();
      const rebooted = boots.some((b) => b > prevT && b <= t);
      prevT = t;
      const key = new Date(s.t).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit' });
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key)!.push({ t: s.t, state: !s.online ? 'offline' : rebooted ? 'reboot' : 'online' });
    }
    return [...rows.entries()];
  }, [data]);

  if (loading && !data) return <Spinner label="Carregando histórico..." />;

  const rangeButtons = (
    <div className="flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden" role="group" aria-label="Período">
      {RANGES.map((d) => (
        <button key={d} onClick={() => setDays(d)} aria-pressed={days === d}
          className={`px-3 py-1.5 text-xs font-semibold ${days === d ? 'bg-primary text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'}`}>
          {d === 1 ? '24 h' : `${d} dias`}
        </button>
      ))}
    </div>
  );

  if (!data || data.samples.length === 0) {
    return (
      <div className="space-y-4">
        <div className="flex justify-end">{rangeButtons}</div>
        <Panel title="Histórico">
          <p className="text-sm text-slate-500">
            Ainda não há coletas para este equipamento no período. O sistema registra sinal, tráfego, hosts e disponibilidade a cada {data?.collectMinutes ?? 15} minutos.
          </p>
        </Panel>
      </div>
    );
  }

  const rxData = data.samples.filter((s) => s.rx !== null || s.tx !== null);
  const hostData = data.samples.filter((s) => s.hosts !== null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          {data.lastCollectAt ? `Última coleta ${dateTime(data.lastCollectAt)} · ` : ''}coleta a cada {data.collectMinutes} min
        </p>
        {rangeButtons}
      </div>

      <Panel title="Uso de dados" aside="pela diferença dos contadores da WAN entre coletas; reinícios e estouro de contador são tratados">
        <div className="flex gap-6 mb-2">
          <div><p className="text-[11px] font-semibold text-slate-500">Download</p><p className="text-xl font-black tabular-nums text-slate-900 dark:text-white">{bytes(data.totals.download)}</p></div>
          <div><p className="text-[11px] font-semibold text-slate-500">Upload</p><p className="text-xl font-black tabular-nums text-slate-900 dark:text-white">{bytes(data.totals.upload)}</p></div>
        </div>
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.usage} barGap={2}>
              <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} vertical={false} />
              <XAxis dataKey="day" tick={AXIS} tickFormatter={dayLabel} />
              <YAxis tick={AXIS} tickFormatter={(v) => bytes(v)} width={64} />
              <Tooltip labelFormatter={(d) => dayLabel(String(d))} formatter={(v: number, name) => [bytes(v), name]} cursor={{ fillOpacity: 0.08 }} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="download" name="Download" fill={colors.a} radius={[4, 4, 0, 0]} maxBarSize={28} />
              <Bar dataKey="upload" name="Upload" fill={colors.b} radius={[4, 4, 0, 0]} maxBarSize={28} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Panel>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Panel title="Sinal óptico" aside="dBm">
          {rxData.length === 0 ? <p className="text-sm text-slate-500">Sem leituras de sinal no período.</p> : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={rxData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                  <XAxis dataKey="t" tick={AXIS} tickFormatter={shortDate} minTickGap={40} />
                  <YAxis tick={AXIS} width={40} domain={['auto', 'auto']} />
                  <Tooltip labelFormatter={(t) => dateTime(String(t))} formatter={(v: number, name) => [`${dbm(v)} dBm`, name]} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <ReferenceLine y={RX_LIMITS.bad} stroke="#ef4444" strokeDasharray="4 4" label={{ value: 'ruim', position: 'insideBottomRight', fontSize: 10, fill: '#94a3b8' }} />
                  <Line type="monotone" dataKey="rx" name="RX" stroke={colors.a} strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
                  <Line type="monotone" dataKey="tx" name="TX" stroke={colors.b} strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>

        <Panel title="Hosts conectados">
          {hostData.length === 0 ? <p className="text-sm text-slate-500">Sem contagem de hosts no período.</p> : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={hostData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                  <XAxis dataKey="t" tick={AXIS} tickFormatter={shortDate} minTickGap={40} />
                  <YAxis tick={AXIS} width={32} allowDecimals={false} />
                  <Tooltip labelFormatter={(t) => dateTime(String(t))} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Line type="stepAfter" dataKey="hosts" name="Total" stroke={colors.a} strokeWidth={2} dot={false} isAnimationActive={false} />
                  <Line type="stepAfter" dataKey="hostsWifi" name="Wi-Fi" stroke={colors.b} strokeWidth={2} dot={false} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[2fr_1fr] gap-4">
        <Panel title="Disponibilidade" aside={`cada quadrinho é uma coleta · ${data.availability.pct === null ? '—' : `${(data.availability.pct * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`}`}>
          <div className="space-y-1 overflow-x-auto">
            {grid.map(([day, cells]) => (
              <div key={day} className="flex items-center gap-2">
                <span className="w-14 shrink-0 text-[11px] text-slate-500">{day}</span>
                <div className="flex gap-px">
                  {cells.map((c) => (
                    <span key={c.t} title={`${dateTime(c.t)} · ${c.state === 'online' ? 'online' : c.state === 'offline' ? 'offline' : 'reiniciou'}`}
                      className={`w-1.5 h-3.5 rounded-[1px] ${c.state === 'online' ? 'bg-success' : c.state === 'offline' ? 'bg-danger' : 'bg-primary'}`} />
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-4 mt-3 text-[11px] text-slate-500">
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-success" /> online</span>
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-danger" /> offline</span>
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-primary" /> reinício</span>
            <span>{data.availability.online} de {data.availability.total} coletas com o CPE online · {data.reboots} reinicialização(ões)</span>
          </div>
        </Panel>

        <Panel title="Eventos do CPE">
          {data.events.length === 0 ? <p className="text-sm text-slate-500">Nenhuma queda, reinício ou troca de firmware no período.</p> : (
            <ul className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {data.events.map((e, i) => (
                <li key={i} className="py-2">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">{EVENT_LABEL[e.kind] || e.kind}</p>
                  <p className="text-[11px] text-slate-500">{dateTime(e.at)}{e.detail ? ` · ${e.detail}` : ''}</p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
