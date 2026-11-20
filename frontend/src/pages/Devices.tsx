import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Search, Router, Clock, AlertTriangle, ChevronLeft, ChevronRight, X } from 'lucide-react';
import api from '../lib/api';
import { Card, DeviceStatus, EmptyState, PageHeader, Spinner } from '../components/ui';
import { dateTime, number, relativeTime } from '../lib/format';

const PAGE_SIZE = 25;

const STATUS_FILTERS = [
  { value: '', label: 'Todos' },
  { value: 'ONLINE', label: 'Online' },
  { value: 'OFFLINE', label: 'Offline' },
  { value: 'PROVISIONING', label: 'Provisionando' },
  { value: 'ERROR', label: 'Erro' },
  { value: 'CRITICAL', label: 'Crítico' },
];

export default function Devices() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') || '';
  const status = params.get('status') || '';
  const modelId = params.get('model') || '';
  const clientId = params.get('client') || '';
  const page = Math.max(parseInt(params.get('page') || '1', 10) || 1, 1);

  const [rows, setRows] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [models, setModels] = useState<any[]>([]);
  const [input, setInput] = useState(q);

  useEffect(() => setInput(q), [q]);

  useEffect(() => {
    api.get('/models').then(({ data }) => setModels(data.data || data || [])).catch(() => undefined);
  }, []);

  useEffect(() => {
    setLoading(true);
    const query: Record<string, any> = { page, limit: PAGE_SIZE };
    if (q) query.search = q;
    if (status) query.status = status;
    if (modelId) query.modelId = modelId;
    if (clientId) query.clientId = clientId;
    api.get('/devices', { params: query })
      .then(({ data }) => { setRows(data.data || []); setTotal(data.total || 0); })
      .catch(() => { setRows([]); setTotal(0); })
      .finally(() => setLoading(false));
  }, [q, status, modelId, clientId, page]);

  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v); else next.delete(k);
    }
    if (!('page' in changes)) next.delete('page');
    setParams(next, { replace: true });
  };

  const pages = Math.max(Math.ceil(total / PAGE_SIZE), 1);
  const filtered = !!(q || status || modelId || clientId);

  return (
    <div className="space-y-5">
      <PageHeader title="Equipamentos" subtitle={`${number(total)} equipamento(s)${filtered ? ' com os filtros aplicados' : ''}`} />

      <Card padded={false}>
        <div className="p-4 flex flex-wrap items-center gap-3 border-b border-slate-100 dark:border-slate-800">
          <form onSubmit={(e) => { e.preventDefault(); update({ q: input.trim() }); }} className="relative flex-1 min-w-[220px]" role="search">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Serial, MAC ou modelo — Enter para buscar"
              aria-label="Buscar equipamento"
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:ring-2 focus:ring-primary/20 outline-none" />
          </form>

          <div className="flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden" role="group" aria-label="Filtrar por situação">
            {STATUS_FILTERS.slice(0, 3).map((s) => (
              <button key={s.value} onClick={() => update({ status: s.value })}
                className={`px-3 py-2 text-sm font-semibold transition-colors ${status === s.value ? 'bg-primary text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'}`}
                aria-pressed={status === s.value}>
                {s.label}
              </button>
            ))}
          </div>

          <select value={STATUS_FILTERS.slice(3).some((s) => s.value === status) ? status : ''} onChange={(e) => update({ status: e.target.value })}
            aria-label="Outras situações"
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm">
            <option value="">Outras situações</option>
            {STATUS_FILTERS.slice(3).map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>

          <select value={modelId} onChange={(e) => update({ model: e.target.value })} aria-label="Filtrar por modelo"
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm max-w-[220px]">
            <option value="">Todos os modelos</option>
            {models.map((m) => <option key={m.id} value={m.id}>{[m.manufacturer, m.name].filter(Boolean).join(' ')}</option>)}
          </select>

          {filtered && (
            <button onClick={() => setParams(new URLSearchParams(), { replace: true })}
              className="inline-flex items-center gap-1 text-sm font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white">
              <X size={14} /> Limpar filtros
            </button>
          )}
        </div>

        {loading ? (
          <Spinner />
        ) : rows.length === 0 ? (
          <EmptyState icon={Router}
            title={filtered ? 'Nenhum equipamento encontrado' : 'Nenhum equipamento conectado ainda'}
            description={filtered ? 'Tente outra busca ou limpe os filtros.' : 'Configure no roteador a URL e a credencial TR-069 (Configurações → Credenciais TR-069).'} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] font-bold text-slate-500 uppercase tracking-wider border-b border-slate-100 dark:border-slate-800">
                  <th className="px-4 py-3">Equipamento</th>
                  <th className="px-4 py-3">Situação</th>
                  <th className="px-4 py-3 hidden md:table-cell">Cliente</th>
                  <th className="px-4 py-3 hidden lg:table-cell">Firmware</th>
                  <th className="px-4 py-3 hidden lg:table-cell">IP WAN</th>
                  <th className="px-4 py-3">Último contato</th>
                  <th className="px-4 py-3 w-16"><span className="sr-only">Pendências</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((d) => {
                  const pending = d._count?.tasks || 0;
                  const alert = d.alerts?.[0];
                  return (
                    <tr key={d.id} onClick={() => navigate(`/devices/${d.id}`)}
                      onKeyDown={(e) => e.key === 'Enter' && navigate(`/devices/${d.id}`)} tabIndex={0}
                      className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 focus:outline-none focus-visible:bg-primary/5">
                      <td className="px-4 py-3">
                        <p className="font-mono font-semibold text-slate-900 dark:text-white">{d.serial}</p>
                        <p className="text-xs text-slate-500">{[d.manufacturer, d.modelName].filter(Boolean).join(' ')}</p>
                      </td>
                      <td className="px-4 py-3"><DeviceStatus status={d.status} /></td>
                      <td className="px-4 py-3 hidden md:table-cell text-slate-600 dark:text-slate-300">{d.client?.name || <span className="text-slate-400">—</span>}</td>
                      <td className="px-4 py-3 hidden lg:table-cell font-mono text-xs text-slate-500">{d.firmwareVersion || '—'}</td>
                      <td className="px-4 py-3 hidden lg:table-cell font-mono text-xs text-slate-500">{d.wanIp || d.ipAddress || '—'}</td>
                      <td className="px-4 py-3 text-slate-500 whitespace-nowrap" title={dateTime(d.lastContact)}>{relativeTime(d.lastContact)}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-2">
                          {pending > 0 && (
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-primary" title={`${pending} comando(s) aguardando o equipamento`}>
                              <Clock size={13} /> {pending}
                            </span>
                          )}
                          {alert && <span title={alert.title}><AlertTriangle size={15} className={alert.severity === 'CRITICAL' ? 'text-danger' : 'text-warning'} /></span>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {total > PAGE_SIZE && (
          <div className="flex items-center justify-between gap-3 px-4 py-3 border-t border-slate-100 dark:border-slate-800 text-sm">
            <span className="text-slate-500">
              {number((page - 1) * PAGE_SIZE + 1)}–{number(Math.min(page * PAGE_SIZE, total))} de {number(total)}
            </span>
            <div className="flex items-center gap-1">
              <button onClick={() => update({ page: String(page - 1) })} disabled={page <= 1} aria-label="Página anterior"
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"><ChevronLeft size={16} /></button>
              <span className="px-3 text-slate-600 dark:text-slate-300">Página {page} de {pages}</span>
              <button onClick={() => update({ page: String(page + 1) })} disabled={page >= pages} aria-label="Próxima página"
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"><ChevronRight size={16} /></button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
