import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Router, Wifi, WifiOff, ListTodo, AlertTriangle, Activity, Layers, Radio, ArrowRight, CheckCircle2 } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import api from '../lib/api';
import { Card, DeviceStatus, EmptyState, PageHeader, Pill, StatCard, Spinner } from '../components/ui';
import { dateTime, number, relativeTime } from '../lib/format';

interface Stats {
  online: number; offline: number; totalDevices: number; totalModels: number; totalFirmwares: number;
  pendingTasks: number; failedTasks24h: number; completedTasks24h: number;
  openAlerts: Record<string, number>; lastInformAt: string | null;
  fleet: { model: string; firmware: string; count: number }[];
}

interface LiveEvent { id: string; at: string; tone: 'success' | 'danger' | 'info' | 'neutral'; text: string }

const SEVERITY_LABEL: Record<string, { label: string; tone: 'danger' | 'warning' | 'info' }> = {
  CRITICAL: { label: 'Crítico', tone: 'danger' }, WARNING: { label: 'Atenção', tone: 'warning' }, INFO: { label: 'Informativo', tone: 'info' },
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

export default function Dashboard() {
  const navigate = useNavigate();
  const [stats, setStats] = useState<Stats | null>(null);
  const [recent, setRecent] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [hourly, setHourly] = useState<any[]>([]);
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [live, setLive] = useState(false);

  const load = () => {
    api.get('/acs/stats').then(({ data }) => setStats(data)).catch(() => undefined);
    api.get('/devices', { params: { limit: 6 } }).then(({ data }) => setRecent(data.data || [])).catch(() => undefined);
    api.get('/alerts', { params: { resolved: 'false', limit: 5 } }).then(({ data }) => setAlerts(data.data || [])).catch(() => undefined);
    api.get('/acs/provisioning-per-hour').then(({ data }) => setHourly(data || [])).catch(() => undefined);
  };

  useEffect(() => {
    load();
    api.get('/logs', { params: { limit: 15 } })
      .then(({ data }) => setEvents((data.data || []).map(describe).filter(Boolean) as LiveEvent[]))
      .catch(() => undefined);
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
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

  const onlinePct = stats && stats.totalDevices ? Math.round((stats.online / stats.totalDevices) * 100) : 0;
  const alertTotal = useMemo(() => Object.values(stats?.openAlerts || {}).reduce((a, b) => a + b, 0), [stats]);

  if (!stats) return <Spinner />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Painel"
        subtitle={stats.lastInformAt ? `Último contato de equipamento ${relativeTime(stats.lastInformAt)}` : 'Nenhum equipamento conectou ainda'}
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard label="Equipamentos" value={number(stats.totalDevices)} hint={`${number(stats.totalModels)} modelo(s) cadastrado(s)`} icon={Router} tone="info" to="/devices" />
        <StatCard label="Online" value={number(stats.online)} hint={`${onlinePct}% da frota`} icon={Wifi} tone="success" to="/devices?status=ONLINE" />
        <StatCard label="Offline" value={number(stats.offline)} hint="Sem contato recente" icon={WifiOff} tone={stats.offline ? 'warning' : 'neutral'} to="/devices?status=OFFLINE" />
        <StatCard label="Comandos na fila" value={number(stats.pendingTasks)}
          hint={stats.failedTasks24h ? `${number(stats.failedTasks24h)} falha(s) nas últimas 24h` : `${number(stats.completedTasks24h)} concluído(s) em 24h`}
          icon={ListTodo} tone={stats.failedTasks24h ? 'danger' : 'info'} />
      </div>

      {/* Saúde da frota */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <p className="text-sm font-bold text-slate-900 dark:text-white">Disponibilidade da frota</p>
          <p className="text-xs text-slate-500">{number(stats.online)} de {number(stats.totalDevices)} equipamentos online</p>
        </div>
        <div className="h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex" role="img" aria-label={`${onlinePct}% online`}>
          <div className="bg-success transition-all" style={{ width: `${onlinePct}%` }} />
          <div className="bg-slate-300 dark:bg-slate-600 transition-all" style={{ width: `${stats.totalDevices ? 100 - onlinePct : 0}%` }} />
        </div>
        <div className="flex gap-4 mt-2 text-xs text-slate-500">
          <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-success" /> Online</span>
          <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-slate-300 dark:bg-slate-600" /> Offline</span>
        </div>
      </Card>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <Card className="xl:col-span-2" title="Atividade nas últimas 24h" subtitle="Eventos recebidos dos equipamentos por hora" icon={Activity}>
          <div className="h-[240px]">
            {hourly.some((h) => h.count > 0) ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={hourly}>
                  <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-slate-200 dark:text-slate-800" vertical={false} />
                  <XAxis dataKey="hour" tick={{ fontSize: 11, fill: '#94a3b8' }} tickFormatter={(v) => new Date(v).toLocaleTimeString('pt-BR', { hour: '2-digit' }) + 'h'} />
                  <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} allowDecimals={false} width={32} />
                  <Tooltip labelFormatter={(l) => dateTime(l)} formatter={(v: number) => [v, 'Eventos']} />
                  <Bar dataKey="count" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <EmptyState icon={Activity} title="Sem atividade nas últimas 24h" />
            )}
          </div>
        </Card>

        <Card title="Alertas abertos" subtitle={alertTotal ? `${alertTotal} no total` : 'Nenhum alerta aberto'} icon={AlertTriangle}
          actions={<Link to="/alerts" className="text-xs font-bold text-primary hover:underline">Ver todos</Link>}>
          {alerts.length === 0 ? (
            <EmptyState icon={CheckCircle2} title="Tudo em ordem" description="Nenhum alerta aguardando atenção." />
          ) : (
            <ul className="space-y-2">
              {alerts.map((a) => {
                const sev = SEVERITY_LABEL[a.severity] || SEVERITY_LABEL.INFO;
                return (
                  <li key={a.id} className="p-3 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="flex items-center justify-between gap-2">
                      <Pill tone={sev.tone}>{sev.label}</Pill>
                      <span className="text-[11px] text-slate-400">{relativeTime(a.createdAt)}</span>
                    </div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white mt-1.5">{a.title}</p>
                    {a.device?.serial && <p className="text-xs text-slate-500 font-mono">{a.device.serial}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Card title="Últimos contatos" icon={Router} padded={false}
          actions={<Link to="/devices" className="text-xs font-bold text-primary hover:underline flex items-center gap-1">Todos <ArrowRight size={12} /></Link>}>
          {recent.length === 0 ? (
            <EmptyState icon={Router} title="Nenhum equipamento conectado"
              description="Configure a URL e a credencial do ACS no roteador (Configurações → Credenciais TR-069)." />
          ) : (
            <div className="overflow-x-auto mt-3">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[11px] font-bold text-slate-500 uppercase tracking-wider border-b border-slate-100 dark:border-slate-800">
                    <th className="px-5 py-2">Equipamento</th><th className="px-5 py-2">Situação</th><th className="px-5 py-2">Último contato</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {recent.map((d) => (
                    <tr key={d.id} onClick={() => navigate(`/devices/${d.id}`)} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="px-5 py-3">
                        <p className="font-mono font-semibold text-slate-900 dark:text-white">{d.serial}</p>
                        <p className="text-xs text-slate-500">{[d.manufacturer, d.modelName].filter(Boolean).join(' ')}</p>
                      </td>
                      <td className="px-5 py-3"><DeviceStatus status={d.status} /></td>
                      <td className="px-5 py-3 text-slate-500 whitespace-nowrap" title={dateTime(d.lastContact)}>{relativeTime(d.lastContact)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card title="Frota por modelo e firmware" icon={Layers} padded={false}>
          {stats.fleet.length === 0 ? (
            <EmptyState icon={Layers} title="Sem equipamentos" />
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 mt-3">
              {stats.fleet.map((f) => {
                const pct = stats.totalDevices ? Math.round((f.count / stats.totalDevices) * 100) : 0;
                return (
                  <li key={`${f.model}-${f.firmware}`} className="px-5 py-3">
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <span className="font-semibold text-slate-900 dark:text-white truncate">{f.model}</span>
                      <span className="text-slate-500 tabular-nums">{number(f.count)}</span>
                    </div>
                    <div className="flex items-center gap-3 mt-1.5">
                      <code className="text-xs text-slate-500 font-mono w-40 truncate">{f.firmware}</code>
                      <div className="flex-1 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      <Card title="Eventos" subtitle="Atualização em tempo real" icon={Radio}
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
