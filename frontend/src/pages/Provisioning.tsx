import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ListTodo, Clock, CheckCircle2, XCircle, ScrollText, Eye } from 'lucide-react';
import api, { apiErrorMessage } from '../lib/api';
import { Button, Card, EmptyState, Modal, PageHeader, Pill, Spinner, StatCard, Tabs, TaskStatus } from '../components/ui';
import { toast } from '../stores/uiStore';
import { dateTime, number, relativeTime, taskLabel } from '../lib/format';

type View = 'active' | 'failed' | 'all' | 'scripts';

const FILTER: Record<Exclude<View, 'scripts'>, string | undefined> = {
  active: 'PENDING,IN_PROGRESS',
  failed: 'FAILED',
  all: undefined,
};

const PAGE = 50;

function ExecutionDetail({ ex, onClose }: { ex: any; onClose: () => void }) {
  return (
    <Modal title={`Script "${ex.script?.name || ex.scriptName}"`} onClose={onClose} wide>
      <p className="text-sm text-slate-500 mb-4">
        Equipamento <span className="font-mono">{ex.device?.serial}</span> · {dateTime(ex.createdAt)}
      </p>
      <ul className="space-y-2">
        {(Array.isArray(ex.result) ? ex.result : []).map((r: any, i: number) => (
          <li key={i} className="p-3 rounded-lg border border-slate-100 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2">
              <Pill tone={r.status === 'FAILED' ? 'danger' : r.status === 'SKIPPED' ? 'warning' : r.changed ? 'success' : 'neutral'}>
                {r.status === 'FAILED' ? 'Falhou' : r.status === 'SKIPPED' ? 'Ignorada' : r.changed ? 'Alterou' : 'Sem mudança'}
              </Pill>
              <code className="text-xs font-mono text-slate-700 dark:text-slate-300">{r.action?.type}</code>
              {r.action?.path && <code className="text-xs font-mono text-slate-500 break-all">{r.action.path}</code>}
              {r.action?.value !== undefined && <span className="text-xs text-slate-500">= <code className="font-mono">{String(r.action.value)}</code></span>}
            </div>
            {r.error && <p className="text-xs text-danger mt-1">{r.error}</p>}
          </li>
        ))}
      </ul>
    </Modal>
  );
}

export default function Provisioning() {
  const [view, setView] = useState<View>('active');
  const [rows, setRows] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState<any>(null);
  const [detail, setDetail] = useState<any>(null);

  const load = async (p = 1) => {
    setLoading(p === 1);
    try {
      if (view === 'scripts') {
        const { data } = await api.get('/scripts/executions', { params: { limit: 100 } });
        setRows(data || []);
        setTotal((data || []).length);
      } else {
        const { data } = await api.get('/provisioning/tasks', { params: { status: FILTER[view], page: p, limit: PAGE } });
        setRows((prev) => (p === 1 ? data.data : [...prev, ...data.data]));
        setTotal(data.total);
      }
      setPage(p);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Não foi possível carregar a fila'));
    }
    setLoading(false);
  };

  useEffect(() => { load(1); }, [view]);
  useEffect(() => {
    const refresh = () => api.get('/acs/stats').then(({ data }) => setStats(data)).catch(() => undefined);
    refresh();
    const t = setInterval(() => { refresh(); if (view === 'active') load(1); }, 15_000);
    return () => clearInterval(t);
  }, [view]);

  return (
    <div className="space-y-5">
      <PageHeader title="Fila de comandos" subtitle="Comandos enviados aos equipamentos, de todos os clientes" />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard label="Na fila agora" value={number(stats?.pendingTasks)} hint="Aguardando o próximo contato dos equipamentos" icon={Clock} tone="info" />
        <StatCard label="Concluídos em 24h" value={number(stats?.completedTasks24h)} icon={CheckCircle2} tone="success" />
        <StatCard label="Falhas em 24h" value={number(stats?.failedTasks24h)} icon={XCircle} tone={stats?.failedTasks24h ? 'danger' : 'neutral'} />
      </div>

      <Card padded={false}>
        <div className="px-3 pt-2">
          <Tabs<View> value={view} onChange={setView} tabs={[
            { id: 'active', label: 'Ativos' },
            { id: 'failed', label: 'Falhas' },
            { id: 'all', label: 'Todos' },
            { id: 'scripts', label: 'Scripts que alteraram equipamentos' },
          ]} />
        </div>

        {loading ? <Spinner /> : rows.length === 0 ? (
          <EmptyState icon={view === 'scripts' ? ScrollText : ListTodo}
            title={view === 'active' ? 'Nenhum comando na fila' : view === 'failed' ? 'Nenhuma falha' : view === 'scripts' ? 'Nenhuma alteração feita por scripts' : 'Nenhum comando'}
            description={view === 'scripts' ? 'Só aparecem execuções que mudaram algo no equipamento, falharam ou foram bloqueadas.' : undefined} />
        ) : view === 'scripts' ? (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.map((ex) => (
              <li key={ex.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <div className="flex-1 min-w-[200px]">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">{ex.script?.name || ex.scriptName}</p>
                  <p className="text-xs text-slate-500"><Link to={`/devices/${ex.deviceId}`} className="font-mono text-primary hover:underline">{ex.device?.serial}</Link> · {relativeTime(ex.createdAt)}</p>
                </div>
                <Pill tone={ex.status === 'FAILED' ? 'danger' : 'success'}>{ex.status === 'FAILED' ? 'Falhou' : 'Executado'}</Pill>
                <Button size="sm" variant="ghost" icon={Eye} onClick={() => setDetail(ex)}>Detalhes</Button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] font-bold text-slate-500 uppercase tracking-wider border-b border-slate-100 dark:border-slate-800">
                  <th className="px-4 py-3">Comando</th>
                  <th className="px-4 py-3">Equipamento</th>
                  <th className="px-4 py-3">Situação</th>
                  <th className="px-4 py-3">Quando</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900 dark:text-white">{taskLabel(t)}</p>
                      {t.error && t.status !== 'COMPLETED' && <p className="text-xs text-danger max-w-md truncate" title={t.error}>{t.error}</p>}
                    </td>
                    <td className="px-4 py-3">
                      {t.device ? <Link to={`/devices/${t.device.id || t.deviceId}`} className="font-mono text-primary hover:underline">{t.device.serial}</Link> : '—'}
                      {t.device?.modelName && <p className="text-xs text-slate-500">{t.device.modelName}</p>}
                    </td>
                    <td className="px-4 py-3"><TaskStatus status={t.status} /></td>
                    <td className="px-4 py-3 text-slate-500 whitespace-nowrap" title={dateTime(t.createdAt)}>{relativeTime(t.status === 'PENDING' || t.status === 'IN_PROGRESS' ? t.createdAt : t.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {view !== 'scripts' && rows.length < total && !loading && (
          <div className="p-4 border-t border-slate-100 dark:border-slate-800 text-center">
            <Button onClick={() => load(page + 1)}>Carregar mais ({number(total - rows.length)} restantes)</Button>
          </div>
        )}
      </Card>

      {detail && <ExecutionDetail ex={detail} onClose={() => setDetail(null)} />}
    </div>
  );
}
