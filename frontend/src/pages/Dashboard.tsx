import { ReactNode, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Router, Wifi, WifiOff, AlertTriangle, Radio, RefreshCw, ArrowRight } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import api from '../lib/api';
import { Card, EmptyState, PageHeader, Pill, StatCard, Spinner } from '../components/ui';
import { dateTime, number, relativeTime } from '../lib/format';
import { seriesColors } from '../lib/cpe';

interface Park {
  days: number;
  collectMinutes: number;
  lastCollectAt: string | null;
  totals: { total: number; online: number; offline: number; newSince: number; dropped24h: number; badSignal: number };
  offline: { now: number; peak: { offline: number; t: string } | null; availability: number | null; series: { t: string; offline: number; total: number }[] };
  attention: { massDrop: { count: number; at: string } | null; openAlerts: number; badSignal: number; frequent: number; duplicatePppoe: number };
  signal: { strong: number; ideal: number; limit: number; bad: number; none: number };
  models: { model: string; count: number }[];
  firmware: { model: string; firmware: string; count: number }[];
  wifi: { band24: { total: number; clean: number; channels: { channel: number; count: number }[] }; band5: { total: number; channels: { channel: number; count: number }[] } };
  events: { drops: number; reboots: number; resets: number; signalWorse: number; firmwareChanges: number };
  recent: { at: string; kind: string; detail: string | null; deviceId: string; serial: string | null; pppoe: string | null; client: string | null }[];
}

interface Stats { pendingTasks: number; failedTasks24h: number; completedTasks24h: number }
interface LiveEvent { id: string; at: string; tone: 'success' | 'danger' | 'info' | 'neutral'; text: string }

const RANGES = [{ days: 1, label: '24 h' }, { days: 7, label: '7 dias' }, { days: 30, label: '30 dias' }];

const EVENT_KIND: Record<string, { label: string; tone: 'danger' | 'warning' | 'info' | 'neutral' }> = {
  drop: { label: 'Caiu', tone: 'danger' },
  reboot: { label: 'Reiniciou', tone: 'info' },
  bootstrap: { label: 'Registro / reset', tone: 'neutral' },
  firmware: { label: 'Firmware', tone: 'neutral' },
  signal: { label: 'Sinal óptico ruim', tone: 'warning' },
};

/** Traduz um evento do WebSocket/log para uma linha legível. */
function describe(ev: any): LiveEvent | null {
  const id = `${ev.timestamp || ev.createdAt || Date.now()}-${Math.random()}`;
  const at = ev.timestamp || ev.createdAt || new Date().toISOString();
  const d = ev.data || {};
  switch (ev.event) {
    case 'device:inform': return { id, at, tone: 'success', text: `${d.serial} conectou (${d.event || 'Inform'})` };
    case 'device:updated': return { id, at, tone: 'info', text: `${d.serial}: parâmetros atualizados` };
    case 'task:completed': return { id, at, tone: 'success', text: `Comando ${d.type} concluído` };
    case 'task:failed': return { id, at, tone: 'danger', text: `Comando ${d.type} falhou: ${d.error || ''}` };
    case 'device:command': return { id, at, tone: 'neutral', text: `Comando ${d.command} enfileirado` };
    case 'log:new': return d.detail ? { id, at, tone: 'neutral', text: d.detail } : null;
    default:
      if (ev.action && ev.detail) return { id: ev.id || id, at, tone: /FAIL|ERROR/.test(ev.action) ? 'danger' : 'neutral', text: ev.detail };
      return null;
  }
}

const pct = (v: number | null | undefined, digits = 1) =>
  v === null || v === undefined ? '—' : `${(v * 100).toLocaleString('pt-BR', { maximumFractionDigits: digits })}%`;

/** Barra horizontal com rótulo, valor e link opcional. */
function BarRow({ label, hint, value, max, color, to }: { label: ReactNode; hint?: ReactNode; value: number; max: number; color: string; to?: string }) {
  const body = (
    <div className="py-2">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-semibold text-slate-900 dark:text-white truncate">{label} {hint && <span className="font-normal text-xs text-slate-500">{hint}</span>}</span>
        <span className="font-bold tabular-nums text-slate-900 dark:text-white">{number(value)}</span>
      </div>
      <div className="mt-1.5 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${max ? Math.max((value / max) * 100, value ? 2 : 0) : 0}%` }} />
      </div>
    </div>
  );
  return to ? <Link to={to} className="block rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/50 -mx-2 px-2">{body}</Link> : body;
}

function Attention({ tone, title, text, to, cta }: { tone: 'danger' | 'warning' | 'info'; title: string; text: string; to: string; cta: string }) {
  const border = tone === 'danger' ? 'border-l-danger bg-danger/5' : tone === 'warning' ? 'border-l-warning bg-warning/5' : 'border-l-primary bg-primary/5';
  return (
    <li className={`rounded-lg border-l-4 ${border} p-3`}>
      <p className="text-sm font-bold text-slate-900 dark:text-white">{title}</p>
      <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">{text}</p>
      <Link to={to} className="inline-block mt-1 text-xs font-bold text-primary hover:underline">{cta} →</Link>
    </li>
  );
}

export default function Dashboard() {
  const navigate = useNavigate();
  const [days, setDays] = useState(7);
  const [park, setPark] = useState<Park | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(false);
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [live, setLive] = useState(false);
  const colors = seriesColors();

  const load = (d = days) => {
    setLoading(true);
    api.get('/metrics/park', { params: { days: d } }).then(({ data }) => setPark(data)).catch(() => undefined).finally(() => setLoading(false));
    api.get('/acs/stats').then(({ data }) => setStats(data)).catch(() => undefined);
  };

  useEffect(() => {
    load(days);
    const t = setInterval(() => load(days), 60_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days]);

  useEffect(() => {
    api.get('/logs', { params: { limit: 15 } })
      .then(({ data }) => setEvents((data.data || []).map(describe).filter(Boolean) as LiveEvent[]))
      .catch(() => undefined);
  }, []);

  // Eventos ao vivo (WebSocket)
  useEffect(() => {
    const url = `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws`;
    let ws: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let closed = false;
    const connect = () => {
      ws = new WebSocket(url);
      ws.onopen = () => setLive(true);
      ws.onmessage = (msg) => {
        try {
          const ev = describe(JSON.parse(msg.data));
          if (ev) setEvents((prev) => [ev, ...prev].slice(0, 50));
        } catch { /* mensagem não-JSON */ }
      };
      ws.onclose = () => {
        setLive(false);
        if (!closed) retry = setTimeout(connect, 5000);
      };
      ws.onerror = () => ws?.close();
    };
    connect();
    return () => { closed = true; ws?.close(); if (retry) clearTimeout(retry); };
  }, []);

  if (!park) return <Spinner />;

  const t = park.totals;
  const periodLabel = days === 1 ? '24 h' : `${days} dias`;
  const signalMax = Math.max(park.signal.ideal, park.signal.limit, park.signal.bad, park.signal.none, park.signal.strong, 1);
  const topModels = park.models.slice(0, 5);
  const otherModels = park.models.slice(5);
  const firmwareMax = Math.max(...park.firmware.map((f) => f.count), 1);
  const series = park.offline.series;
  const ch5Top = park.wifi.band5.channels.slice(0, 3);

  const attention: ReactNode[] = [];
  if (park.attention.massDrop) {
    attention.push(<Attention key="mass" tone="danger" title="Queda em massa"
      text={`${park.attention.massDrop.count} CPEs caíram juntos às ${new Date(park.attention.massDrop.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} (${relativeTime(park.attention.massDrop.at)}). Verifique fibra, energia ou OLT.`}
      to="/devices?status=OFFLINE" cta="Ver CPEs offline" />);
  }
  if (park.attention.openAlerts) attention.push(<Attention key="alerts" tone="warning" title="Alertas abertos" text={`${park.attention.openAlerts} alerta(s) aguardando tratamento no painel.`} to="/alerts" cta="Ver alertas" />);
  if (park.attention.badSignal) attention.push(<Attention key="signal" tone="warning" title="Sinal óptico ruim" text={`${park.attention.badSignal} CPE(s) com RX abaixo de −27 dBm na última leitura.`} to="/devices?signal=bad" cta="Ver CPEs" />);
  if (park.attention.frequent) attention.push(<Attention key="freq" tone="warning" title="Caem com frequência" text={`${park.attention.frequent} CPE(s) com 3 ou mais quedas ou reinícios em ${periodLabel}: candidatos a visita técnica.`} to="/alerts" cta="Ver alertas" />);
  if (stats?.failedTasks24h) attention.push(<Attention key="tasks" tone="warning" title="Comandos com falha" text={`${stats.failedTasks24h} comando(s) falharam nas últimas 24 h (${stats.pendingTasks} na fila).`} to="/logs" cta="Ver registros" />);
  if (park.attention.duplicatePppoe) attention.push(<Attention key="pppoe" tone="info" title="Higienização da base" text={`${park.attention.duplicatePppoe} login(s) PPPoE em mais de um CPE.`} to="/devices?sort=login" cta="Ver por login" />);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Painel do parque"
        subtitle={park.lastCollectAt
          ? `Última coleta ${relativeTime(park.lastCollectAt)} (a cada ${park.collectMinutes} min)`
          : `O histórico começa na primeira coleta (a cada ${park.collectMinutes} min)`}
        actions={
          <>
            <div className="flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden" role="group" aria-label="Período">
              {RANGES.map((r) => (
                <button key={r.days} onClick={() => setDays(r.days)} aria-pressed={days === r.days}
                  className={`px-3 py-2 text-sm font-semibold ${days === r.days ? 'bg-primary text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'}`}>
                  {r.label}
                </button>
              ))}
            </div>
            <button onClick={() => load()} aria-label="Atualizar" className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800">
              <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard label="Total de CPEs" value={number(t.total)} hint={`+${number(t.newSince)} novos em ${periodLabel}`} icon={Router} tone="info" to="/devices" />
        <StatCard label="Online" value={number(t.online)} hint={`${t.total ? pct(t.online / t.total) : '—'} do parque`} icon={Wifi} tone="success" to="/devices?status=ONLINE" />
        <StatCard label="Offline" value={number(t.offline)} hint={`${number(t.dropped24h)} caíram nas últimas 24 h`} icon={WifiOff} tone={t.offline ? 'warning' : 'neutral'} to="/devices?status=OFFLINE" />
        <StatCard label="Sinal óptico ruim" value={number(t.badSignal)} hint="RX abaixo de −27 dBm agora" icon={AlertTriangle} tone={t.badSignal ? 'danger' : 'neutral'} to="/devices?signal=bad" />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <Card className="xl:col-span-2" title="CPEs offline" subtitle="Quantos CPEs ficaram sem contato em cada coleta do período">
          <div className="flex flex-wrap gap-3 mb-3">
            <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 px-3 py-2"><p className="text-[11px] text-slate-500">Agora</p><p className="font-black text-lg tabular-nums">{number(park.offline.now)}</p></div>
            <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 px-3 py-2"><p className="text-[11px] text-slate-500">Pico</p>
              <p className="font-black text-lg tabular-nums">{park.offline.peak ? number(park.offline.peak.offline) : '—'} {park.offline.peak && <span className="text-[11px] font-normal text-slate-500">{dateTime(park.offline.peak.t)}</span>}</p></div>
            <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 px-3 py-2"><p className="text-[11px] text-slate-500">Disponibilidade média</p><p className="font-black text-lg tabular-nums text-success">{pct(park.offline.availability)}</p></div>
          </div>
          <div className="h-[220px]">
            {series.length > 1 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} vertical={false} />
                  <XAxis dataKey="t" tick={{ fontSize: 11, fill: '#94a3b8' }} minTickGap={50}
                    tickFormatter={(v) => new Date(v).toLocaleString('pt-BR', days === 1 ? { hour: '2-digit', minute: '2-digit' } : { weekday: 'short', day: '2-digit' })} />
                  <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} allowDecimals={false} width={32} />
                  <Tooltip labelFormatter={(l) => dateTime(String(l))} formatter={(v: number) => [`${v} CPE(s) offline`, '']} separator="" />
                  <Area type="stepAfter" dataKey="offline" stroke={colors.a} strokeWidth={2} fill={colors.a} fillOpacity={0.12} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <EmptyState icon={WifiOff} title="Ainda sem histórico" description={`O gráfico aparece depois das primeiras coletas (a cada ${park.collectMinutes} min).`} />
            )}
          </div>
        </Card>

        <Card title="Pede atenção agora" subtitle="Detectado pelo coletor na última rodada">
          {attention.length === 0
            ? <EmptyState icon={Wifi} title="Nada pedindo atenção" description="Sem quedas em massa, alertas abertos ou sinal ruim." />
            : <ul className="space-y-2">{attention}</ul>}
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card title="Sinal óptico do parque" subtitle="RX de cada CPE na última leitura">
          {park.signal.strong > 0 && <BarRow label="Forte demais" hint="acima de −8" value={park.signal.strong} max={signalMax} color="bg-warning" />}
          <BarRow label="Ideal" hint="−8 a −25 dBm" value={park.signal.ideal} max={signalMax} color="bg-success" />
          <BarRow label="No limite" hint="−25 a −27" value={park.signal.limit} max={signalMax} color="bg-warning" />
          <BarRow label="Ruim" hint="abaixo de −27" value={park.signal.bad} max={signalMax} color="bg-danger" to="/devices?signal=bad" />
          <BarRow label="Sem leitura" hint="offline ou sem o parâmetro" value={park.signal.none} max={signalMax} color="bg-slate-400" />
        </Card>

        <Card title="CPEs por modelo" subtitle="Do maior para o menor parque">
          {topModels.length === 0 ? <EmptyState icon={Router} title="Sem CPEs" /> : (
            <>
              {topModels.map((m) => (
                <BarRow key={m.model} label={m.model} value={m.count} max={topModels[0].count} color="bg-primary" to={`/devices?modelo=${encodeURIComponent(m.model)}`} />
              ))}
              {otherModels.length > 0 && (
                <p className="text-xs text-slate-500 mt-2">+ {number(otherModels.reduce((a, m) => a + m.count, 0))} CPE(s) de {otherModels.length} outro(s) modelo(s)</p>
              )}
            </>
          )}
        </Card>

        <Card title={`Eventos · ${periodLabel}`} subtitle="Comparando cada CPE com a coleta anterior">
          <div className="grid grid-cols-2 gap-3">
            {[
              { label: 'Quedas', value: park.events.drops, tone: 'text-danger' },
              { label: 'Reinícios', value: park.events.reboots, tone: 'text-slate-900 dark:text-white' },
              { label: 'Resets de fábrica', value: park.events.resets, tone: 'text-slate-900 dark:text-white' },
              { label: 'Sinal ficou ruim', value: park.events.signalWorse, tone: 'text-warning' },
              { label: 'Trocas de firmware', value: park.events.firmwareChanges, tone: 'text-slate-900 dark:text-white' },
            ].map((e) => (
              <div key={e.label} className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
                <p className="text-[11px] font-semibold text-slate-500">{e.label}</p>
                <p className={`text-2xl font-black tabular-nums ${e.value ? e.tone : 'text-slate-400'}`}>{number(e.value)}</p>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[3fr_2fr] gap-6">
        <Card title="Últimos eventos" subtitle="O que mudou nas últimas coletas" padded={false}
          actions={<Link to="/alerts" className="text-xs font-bold text-primary hover:underline flex items-center gap-1">Alertas <ArrowRight size={12} /></Link>}>
          {park.recent.length === 0 ? <EmptyState icon={Radio} title="Nenhum evento ainda" /> : (
            <div className="overflow-x-auto mt-3">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[11px] font-bold text-slate-500 uppercase tracking-wider border-b border-slate-100 dark:border-slate-800">
                    <th className="px-5 py-2">Quando</th><th className="px-5 py-2">Evento</th><th className="px-5 py-2">Cliente</th><th className="px-5 py-2 hidden md:table-cell">CPE</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {park.recent.map((e, i) => {
                    const k = EVENT_KIND[e.kind] || { label: e.kind, tone: 'neutral' as const };
                    return (
                      <tr key={i} onClick={() => navigate(`/devices/${e.deviceId}`)} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50">
                        <td className="px-5 py-2.5 whitespace-nowrap text-slate-500" title={dateTime(e.at)}>{relativeTime(e.at)}</td>
                        <td className="px-5 py-2.5"><Pill tone={k.tone}>{k.label}</Pill></td>
                        <td className="px-5 py-2.5">
                          <span className="font-semibold text-slate-900 dark:text-white">{e.client || '—'}</span>
                          <span className="ml-2 font-mono text-xs text-slate-500">{[e.pppoe, e.detail].filter(Boolean).join(' · ')}</span>
                        </td>
                        <td className="px-5 py-2.5 hidden md:table-cell font-mono text-xs text-slate-500">{e.serial}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <div className="space-y-6">
          <Card title="Wi-Fi do parque" subtitle="Canais informados pelos CPEs online">
            {park.wifi.band24.total === 0 && park.wifi.band5.total === 0 ? (
              <p className="text-sm text-slate-500">Sem leitura de canal ainda.</p>
            ) : (
              <>
                <BarRow label="2,4 GHz nos canais 1, 6 e 11" value={park.wifi.band24.clean} max={park.wifi.band24.total} color="bg-success"
                  hint={park.wifi.band24.total ? `${pct(park.wifi.band24.clean / park.wifi.band24.total, 0)} de ${park.wifi.band24.total}` : ''} />
                <p className="text-[11px] text-slate-500 -mt-1 mb-2">Os demais canais se sobrepõem a dois vizinhos.</p>
                {ch5Top.length > 0 && (
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    <span className="font-semibold">5 GHz</span> mais usados: {ch5Top.map((c) => `canal ${c.channel} (${c.count})`).join(', ')}
                  </p>
                )}
              </>
            )}
          </Card>

          <Card title="Firmware do parque" subtitle="Versões mais comuns por modelo">
            {park.firmware.length === 0 ? <p className="text-sm text-slate-500">Sem CPEs.</p> : park.firmware.map((f) => (
              <BarRow key={`${f.model}-${f.firmware}`} label={f.model} hint={<code className="font-mono">{f.firmware}</code>} value={f.count} max={firmwareMax} color="bg-primary"
                to={f.firmware !== '—' ? `/devices?firmware=${encodeURIComponent(f.firmware)}` : undefined} />
            ))}
          </Card>
        </div>
      </div>

      <Card title="Atividade ao vivo" subtitle="Atualização em tempo real" icon={Radio}
        actions={<Pill tone={live ? 'success' : 'neutral'}>{live ? 'Ao vivo' : 'Reconectando...'}</Pill>}>
        {events.length === 0 ? (
          <EmptyState icon={Radio} title="Aguardando eventos" />
        ) : (
          <ul className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 -my-2">
            {events.map((e) => (
              <li key={e.id} className="flex items-start gap-3 py-2 text-sm">
                <span className={`mt-1.5 w-2 h-2 shrink-0 rounded-full ${e.tone === 'success' ? 'bg-success' : e.tone === 'danger' ? 'bg-danger' : e.tone === 'info' ? 'bg-primary' : 'bg-slate-300'}`} />
                <span className="flex-1 text-slate-700 dark:text-slate-300 break-words">{e.text}</span>
                <span className="text-xs text-slate-400 whitespace-nowrap" title={dateTime(e.at)}>{relativeTime(e.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
