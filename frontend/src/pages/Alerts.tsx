import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, CheckCircle2, AlertTriangle, WifiOff, AlertCircle, RotateCcw, HardDrive } from 'lucide-react';
import api, { apiErrorMessage } from '../lib/api';
import { Button, Card, EmptyState, PageHeader, Pill, Spinner } from '../components/ui';
import { toast } from '../stores/uiStore';
import { useAuthStore } from '../stores/authStore';
import { dateTime, number, relativeTime } from '../lib/format';

const TYPE: Record<string, { label: string; icon: any }> = {
  DEVICE_OFFLINE: { label: 'Equipamento offline', icon: WifiOff },
  OLD_FIRMWARE: { label: 'Firmware desatualizado', icon: HardDrive },
  PROVISIONING_FAILURE: { label: 'Falha de provisionamento', icon: AlertCircle },
  ACS_SESSION_LOST: { label: 'Reconexões em excesso', icon: WifiOff },
  EXCESSIVE_REBOOT: { label: 'Reinícios em excesso', icon: RotateCcw },
};

const SEVERITY: Record<string, { label: string; tone: 'danger' | 'warning' | 'info' }> = {
  CRITICAL: { label: 'Crítico', tone: 'danger' },
  WARNING: { label: 'Atenção', tone: 'warning' },
  INFO: { label: 'Informativo', tone: 'info' },
};

const FILTERS = [
  { value: 'false', label: 'Abertos' },
  { value: 'true', label: 'Resolvidos' },
  { value: '', label: 'Todos' },
];

const PAGE = 30;

export default function Alerts() {
  const role = useAuthStore((s) => s.user?.role);
  const canResolve = role === 'ADMIN' || role === 'TECHNICIAN';
  const [filter, setFilter] = useState('false');
  const [severity, setSeverity] = useState('');
  const [alerts, setAlerts] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const load = async (p = 1) => {
    setLoading(p === 1);
    try {
      const { data } = await api.get('/alerts', { params: { resolved: filter || undefined, severity: severity || undefined, page: p, limit: PAGE } });
      setAlerts((prev) => (p === 1 ? data.data : [...prev, ...data.data]));
      setTotal(data.total);
      setPage(p);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Não foi possível carregar os alertas'));
    }
    setLoading(false);
  };

  useEffect(() => { load(1); }, [filter, severity]);

  const resolve = async (id: string) => {
    setBusy(id);
    try {
      await api.post(`/alerts/${id}/resolve`, {});
      toast.success('Alerta marcado como resolvido');
      if (filter === 'false') { setAlerts((a) => a.filter((x) => x.id !== id)); setTotal((t) => t - 1); }
      else load(1);
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
    setBusy(null);
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Alertas" subtitle={`${number(total)} alerta(s)`} />

      <Card padded={false}>
        <div className="p-4 flex flex-wrap items-center gap-3 border-b border-slate-100 dark:border-slate-800">
          <div className="flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden" role="group" aria-label="Situação do alerta">
            {FILTERS.map((f) => (
              <button key={f.value} onClick={() => setFilter(f.value)} aria-pressed={filter === f.value}
                className={`px-3 py-2 text-sm font-semibold ${filter === f.value ? 'bg-primary text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'}`}>
                {f.label}
              </button>
            ))}
          </div>
          <select value={severity} onChange={(e) => setSeverity(e.target.value)} aria-label="Gravidade"
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm">
            <option value="">Todas as gravidades</option>
            {Object.entries(SEVERITY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </div>

        {loading ? <Spinner /> : alerts.length === 0 ? (
          <EmptyState icon={filter === 'false' ? CheckCircle2 : Bell} title={filter === 'false' ? 'Nenhum alerta aberto' : 'Nenhum alerta encontrado'} />
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {alerts.map((a) => {
              const t = TYPE[a.type] || { label: a.type, icon: AlertTriangle };
              const sev = SEVERITY[a.severity] || SEVERITY.INFO;
              return (
                <li key={a.id} className="flex items-start gap-4 px-5 py-4">
                  <div className={`w-9 h-9 shrink-0 rounded-lg flex items-center justify-center ${sev.tone === 'danger' ? 'bg-danger/10' : sev.tone === 'warning' ? 'bg-warning/10' : 'bg-primary/10'}`}>
                    <t.icon size={18} className={sev.tone === 'danger' ? 'text-danger' : sev.tone === 'warning' ? 'text-warning' : 'text-primary'} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white">{t.label}</span>
                      <Pill tone={sev.tone}>{sev.label}</Pill>
                      {a.resolved && <Pill tone="success">Resolvido</Pill>}
                    </div>
                    {a.message && <p className="text-sm text-slate-500 mt-1 break-words">{a.message}</p>}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1.5 text-xs text-slate-400">
                      <span title={dateTime(a.createdAt)}>{relativeTime(a.createdAt)}</span>
                      {a.device?.serial && a.deviceId && (
                        <Link to={`/devices/${a.deviceId}`} className="font-mono text-primary hover:underline">{a.device.serial}</Link>
                      )}
                    </div>
                  </div>
                  {!a.resolved && canResolve && (
                    <Button size="sm" icon={CheckCircle2} loading={busy === a.id} onClick={() => resolve(a.id)}>Resolver</Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {alerts.length < total && !loading && (
          <div className="p-4 border-t border-slate-100 dark:border-slate-800 text-center">
            <Button onClick={() => load(page + 1)}>Carregar mais ({number(total - alerts.length)} restantes)</Button>
          </div>
        )}
      </Card>
    </div>
  );
}
