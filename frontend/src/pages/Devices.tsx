import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Search, Router, Clock, AlertTriangle, ChevronLeft, ChevronRight, ChevronRight as Arrow, X, Download } from 'lucide-react';
import api, { apiErrorMessage } from '../lib/api';
import { Button, Card, DeviceStatus, EmptyState, PageHeader, Spinner } from '../components/ui';
import { dateTime, number, relativeTime } from '../lib/format';
import { CpeSnapshot, dbm, rxQuality } from '../lib/cpe';
import { toast } from '../stores/uiStore';

const PAGE_SIZE = 25;

interface Facets {
  total: number; online: number; offline: number; badSignal: number;
  models: { value: string; count: number }[];
  firmwares: { value: string; count: number }[];
}

const selectClass = 'px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm max-w-[220px]';

function buildQuery(f: { q: string; status: string; signal: string; modelName: string; modelId: string; firmware: string; clientId: string; sort: string }) {
  const query: Record<string, any> = {};
  if (f.q) query.search = f.q;
  if (f.status) query.status = f.status;
  if (f.signal) query.signal = f.signal;
  if (f.modelName) query.modelName = f.modelName;
  if (f.modelId) query.modelId = f.modelId;
  if (f.firmware) query.firmware = f.firmware;
  if (f.clientId) query.clientId = f.clientId;
  if (f.sort) query.sort = f.sort;
  return query;
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export default function Devices() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const filters = {
    q: params.get('q') || '',
    status: params.get('status') || '',
    signal: params.get('signal') || '',
    modelName: params.get('modelo') || '',
    modelId: params.get('model') || '',
    firmware: params.get('firmware') || '',
    clientId: params.get('client') || '',
    sort: params.get('sort') || '',
  };
  const page = Math.max(parseInt(params.get('page') || '1', 10) || 1, 1);

  const [rows, setRows] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [facets, setFacets] = useState<Facets | null>(null);
  const [input, setInput] = useState(filters.q);
  const [exporting, setExporting] = useState(false);

  useEffect(() => setInput(filters.q), [filters.q]);

  useEffect(() => {
    api.get('/metrics/facets').then(({ data }) => setFacets(data)).catch(() => undefined);
  }, []);

  const key = JSON.stringify(filters) + page;
  useEffect(() => {
    setLoading(true);
    api.get('/devices', { params: { ...buildQuery(filters), page, limit: PAGE_SIZE } })
      .then(({ data }) => { setRows(data.data || []); setTotal(data.total || 0); })
      .catch(() => { setRows([]); setTotal(0); })
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v); else next.delete(k);
    }
    if (!('page' in changes)) next.delete('page');
    setParams(next, { replace: true });
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      const all: any[] = [];
      for (let p = 1; ; p++) {
        const { data } = await api.get('/devices', { params: { ...buildQuery(filters), page: p, limit: 200 } });
        all.push(...(data.data || []));
        if (p >= (data.totalPages || 1)) break;
      }
      const header = ['Cliente', 'Login PPPoE', 'Modelo', 'Serial', 'Firmware', 'IP WAN', 'Sinal RX (dBm)', 'Wi-Fi 2.4', 'Wi-Fi 5', 'Último inform', 'Status'];
      const lines = all.map((d) => {
        const s = (d.snapshot || {}) as CpeSnapshot;
        return [d.client?.name, d.pppoeLogin, [d.manufacturer, d.modelName].filter(Boolean).join(' '), d.serial, d.firmwareVersion,
          d.wanIp || d.ipAddress, s.rx ?? '', s.ssid24, s.ssid5, d.lastInform ? new Date(d.lastInform).toISOString() : '', d.status].map(csvCell).join(';');
      });
      const blob = new Blob(['﻿' + [header.join(';'), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `cpes-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Não foi possível exportar'));
    }
    setExporting(false);
  };

  const pages = Math.max(Math.ceil(total / PAGE_SIZE), 1);
  const filtered = Object.values(filters).some((v, i) => v && Object.keys(filters)[i] !== 'sort');

  const chips = [
    { label: 'Todos', count: facets?.total, active: !filters.status && !filters.signal, apply: { status: '', signal: '' } },
    { label: 'Online', count: facets?.online, active: filters.status === 'ONLINE' && !filters.signal, apply: { status: 'ONLINE', signal: '' } },
    { label: 'Offline', count: facets?.offline, active: filters.status === 'OFFLINE', apply: { status: 'OFFLINE', signal: '' } },
    { label: 'Sinal ruim', count: facets?.badSignal, active: filters.signal === 'bad', apply: { status: '', signal: 'bad' } },
  ];

  return (
    <div className="space-y-5">
      <PageHeader title="CPEs"
        subtitle={`${number(facets?.total ?? total)} no parque${filtered ? ` · ${number(total)} com os filtros aplicados` : ''}`}
        actions={<Button icon={Download} onClick={exportCsv} loading={exporting} disabled={total === 0}>Exportar CSV</Button>} />

      <Card padded={false}>
        <div className="p-4 flex flex-wrap items-center gap-3 border-b border-slate-100 dark:border-slate-800">
          <form onSubmit={(e) => { e.preventDefault(); update({ q: input.trim() }); }} className="relative flex-1 min-w-[240px]" role="search">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Cliente, serial, PPPoE, IP ou SSID — Enter para buscar"
              aria-label="Buscar CPE"
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:ring-2 focus:ring-primary/20 outline-none" />
          </form>

          <div className="flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden" role="group" aria-label="Filtrar por situação">
            {chips.map((c) => (
              <button key={c.label} onClick={() => update(c.apply)} aria-pressed={c.active}
                className={`px-3 py-2 text-sm font-semibold transition-colors whitespace-nowrap ${c.active ? 'bg-primary text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'}`}>
                {c.label}{c.count !== undefined && <span className={`ml-1.5 text-xs ${c.active ? 'text-white/80' : 'text-slate-400'}`}>{number(c.count)}</span>}
              </button>
            ))}
          </div>

          <select value={filters.modelName} onChange={(e) => update({ modelo: e.target.value, model: '' })} aria-label="Filtrar por modelo" className={selectClass}>
            <option value="">Modelo</option>
            {facets?.models.map((m) => <option key={m.value} value={m.value}>{m.value} ({m.count})</option>)}
          </select>

          <select value={filters.firmware} onChange={(e) => update({ firmware: e.target.value })} aria-label="Filtrar por firmware" className={selectClass}>
            <option value="">Firmware</option>
            {facets?.firmwares.map((f) => <option key={f.value} value={f.value}>{f.value} ({f.count})</option>)}
          </select>

          <select value={filters.sort} onChange={(e) => update({ sort: e.target.value })} aria-label="Ordenar" className={selectClass}>
            <option value="">Ordem: último contato</option>
            <option value="login">Ordem: login</option>
            <option value="signal">Ordem: pior sinal</option>
          </select>

          {filtered && (
            <button onClick={() => setParams(new URLSearchParams(filters.sort ? { sort: filters.sort } : {}), { replace: true })}
              className="inline-flex items-center gap-1 text-sm font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white">
              <X size={14} /> Limpar
            </button>
          )}
        </div>

        {loading ? (
          <Spinner />
        ) : rows.length === 0 ? (
          <EmptyState icon={Router}
            title={filtered ? 'Nenhum CPE encontrado' : 'Nenhum CPE conectado ainda'}
            description={filtered ? 'Tente outra busca ou limpe os filtros.' : 'Configure no roteador a URL e a credencial TR-069 (Configurações → Credenciais TR-069).'} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] font-bold text-slate-500 uppercase tracking-wider border-b border-slate-100 dark:border-slate-800">
                  <th className="px-4 py-3">Cliente</th>
                  <th className="px-4 py-3">Equipamento</th>
                  <th className="px-4 py-3 hidden lg:table-cell">IP WAN</th>
                  <th className="px-4 py-3">Sinal RX</th>
                  <th className="px-4 py-3 hidden xl:table-cell">Wi-Fi</th>
                  <th className="px-4 py-3 hidden md:table-cell">Último inform</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-2 py-3 w-16"><span className="sr-only">Pendências</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((d) => {
                  const s = (d.snapshot || {}) as CpeSnapshot;
                  const q = rxQuality(d.status === 'ONLINE' ? s.rx : null);
                  const pending = d._count?.tasks || 0;
                  const alert = d.alerts?.[0];
                  const rxColor = q.tone === 'success' ? 'text-success' : q.tone === 'danger' ? 'text-danger' : q.tone === 'warning' ? 'text-warning' : 'text-slate-400';
                  return (
                    <tr key={d.id} onClick={() => navigate(`/devices/${d.id}`)}
                      onKeyDown={(e) => e.key === 'Enter' && navigate(`/devices/${d.id}`)} tabIndex={0}
                      className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 focus:outline-none focus-visible:bg-primary/5">
                      <td className="px-4 py-3 max-w-[280px]">
                        <p className="font-semibold text-slate-900 dark:text-white truncate">{d.client?.name || <span className="text-slate-400 font-normal">sem cliente</span>}</p>
                        <p className="text-xs font-mono text-slate-500 truncate">{d.pppoeLogin || s.pppoe || '—'}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900 dark:text-white">{d.modelName}</p>
                        <p className="text-xs font-mono text-slate-500">{d.serial}</p>
                      </td>
                      <td className="px-4 py-3 hidden lg:table-cell font-mono text-xs text-slate-600 dark:text-slate-300">{d.status === 'ONLINE' ? (d.wanIp || d.ipAddress || '—') : '—'}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {d.status === 'ONLINE' && s.rx !== undefined ? (
                          <>
                            <span className={`font-bold tabular-nums ${rxColor}`}>{dbm(s.rx)}</span> <span className="text-xs text-slate-500">dBm</span>
                            {q.tone === 'danger' && <p className="text-[11px] font-semibold text-danger">sinal ruim</p>}
                          </>
                        ) : <span className="text-slate-400">—</span>}
                      </td>
                      <td className="px-4 py-3 hidden xl:table-cell text-slate-600 dark:text-slate-300 max-w-[180px] truncate">{s.ssid24 || s.ssid5 || '—'}</td>
                      <td className="px-4 py-3 hidden md:table-cell text-slate-500 whitespace-nowrap" title={dateTime(d.lastInform)}>{relativeTime(d.lastInform)}</td>
                      <td className="px-4 py-3"><DeviceStatus status={d.status} /></td>
                      <td className="px-2 py-3">
                        <div className="flex items-center justify-end gap-2">
                          {pending > 0 && (
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-primary" title={`${pending} comando(s) aguardando o equipamento`}>
                              <Clock size={13} /> {pending}
                            </span>
                          )}
                          {alert && <span title={alert.title}><AlertTriangle size={15} className={alert.severity === 'CRITICAL' ? 'text-danger' : 'text-warning'} /></span>}
                          <Arrow size={16} className="text-slate-300" />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-slate-100 dark:border-slate-800 text-sm">
          <span className="text-slate-500">
            {total ? `Mostrando ${number((page - 1) * PAGE_SIZE + 1)}–${number(Math.min(page * PAGE_SIZE, total))} de ${number(total)}` : ''}
            {filters.sort === 'login' ? ' · ordenado por login' : filters.sort === 'signal' ? ' · pior sinal primeiro' : ''}
          </span>
          {total > PAGE_SIZE && (
            <div className="flex items-center gap-1">
              <button onClick={() => update({ page: String(page - 1) })} disabled={page <= 1} aria-label="Página anterior"
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"><ChevronLeft size={16} /></button>
              <span className="px-3 text-slate-600 dark:text-slate-300">Página {page} de {pages}</span>
              <button onClick={() => update({ page: String(page + 1) })} disabled={page >= pages} aria-label="Próxima página"
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"><ChevronRight size={16} /></button>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
