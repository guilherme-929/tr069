import { useEffect, useRef, useState } from 'react';
import { Clock, ListTodo, X, CheckCircle2, XCircle, Ban } from 'lucide-react';
import api, { apiErrorMessage } from '../lib/api';
import { useAuthStore } from '../stores/authStore';
import { toast, confirmDialog } from '../stores/uiStore';
import { dateTime, relativeTime, taskLabel } from '../lib/format';
import { Button, EmptyState, TaskStatus } from './ui';

export interface TaskRow {
  id: string; type: string; status: string; payload: any; error?: string | null;
  attempts: number; maxAttempts: number; createdAt: string; updatedAt: string;
}

/** Previsão do próximo contato: último Inform + intervalo periódico. */
export function nextContact(lastInform?: string | null, intervalSec?: number | null): Date | null {
  if (!lastInform || !intervalSec) return null;
  let next = new Date(lastInform).getTime() + intervalSec * 1000;
  // Se já passou, estima o próximo ciclo (o equipamento pode estar atrasado/offline)
  while (next < Date.now() - 60_000 && intervalSec > 0) next += intervalSec * 1000;
  return new Date(next);
}

export function useDeviceTasks(deviceId: string | undefined, onSettled?: (task: TaskRow) => void) {
  const [active, setActive] = useState<TaskRow[]>([]);
  const [recent, setRecent] = useState<TaskRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const known = useRef<Map<string, string>>(new Map());
  const settledRef = useRef(onSettled);
  settledRef.current = onSettled;

  const load = async () => {
    if (!deviceId) return;
    try {
      const { data } = await api.get(`/devices/${deviceId}/tasks`, { params: { limit: 30 } });
      // Detecta comandos que acabaram de terminar para avisar o usuário
      for (const t of data.recent as TaskRow[]) {
        const before = known.current.get(t.id);
        if (before && (before === 'PENDING' || before === 'IN_PROGRESS')) settledRef.current?.(t);
      }
      known.current = new Map([...data.active, ...data.recent].map((t: TaskRow) => [t.id, t.status]));
      setActive(data.active);
      setRecent(data.recent);
    } catch { /* mantém o último estado */ }
    setLoaded(true);
  };

  useEffect(() => {
    known.current = new Map();
    setLoaded(false);
    load();
  }, [deviceId]);

  // Com comandos ativos atualiza a cada 5s; sem, a cada 30s
  useEffect(() => {
    const t = setInterval(load, active.length ? 5_000 : 30_000);
    return () => clearInterval(t);
  }, [deviceId, active.length]);

  return { active, recent, loaded, reload: load };
}

/** Faixa de aviso no topo da página do equipamento. */
export function PendingBanner({ count, next, online }: { count: number; next: Date | null; online: boolean }) {
  if (!count) return null;
  return (
    <div className="flex items-start gap-3 p-4 rounded-xl border border-primary/30 bg-primary/5" role="status">
      <Clock size={18} className="text-primary shrink-0 mt-0.5 animate-pulse" />
      <div className="text-sm text-slate-700 dark:text-slate-300">
        <p className="font-semibold text-slate-900 dark:text-white">
          {count} comando{count > 1 ? 's' : ''} aguardando o equipamento
        </p>
        <p className="text-xs mt-0.5">
          {online && next
            ? <>O equipamento busca comandos a cada contato com o ACS. Próximo contato previsto {relativeTime(next)} ({next.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}).</>
            : <>O equipamento está sem contato recente. Os comandos serão executados quando ele voltar a se conectar.</>}
        </p>
      </div>
    </div>
  );
}

export function CommandList({ active, recent, onChanged }: { active: TaskRow[]; recent: TaskRow[]; onChanged: () => void }) {
  const role = useAuthStore((s) => s.user?.role);
  const canCancel = role === 'ADMIN' || role === 'TECHNICIAN';
  const [busy, setBusy] = useState<string | null>(null);

  const cancel = async (t: TaskRow) => {
    const ok = await confirmDialog({ title: 'Cancelar comando', message: `Cancelar "${taskLabel(t)}"? Ele não será enviado ao equipamento.`, confirmLabel: 'Cancelar comando', danger: true });
    if (!ok) return;
    setBusy(t.id);
    try {
      await api.post(`/tasks/${t.id}/cancel`, {});
      toast.success('Comando cancelado');
      onChanged();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Não foi possível cancelar'));
    }
    setBusy(null);
  };

  const Row = ({ t }: { t: TaskRow }) => {
    const Icon = t.status === 'COMPLETED' ? CheckCircle2 : t.status === 'FAILED' ? XCircle : t.status === 'CANCELLED' ? Ban : Clock;
    const color = t.status === 'COMPLETED' ? 'text-success' : t.status === 'FAILED' ? 'text-danger' : t.status === 'CANCELLED' ? 'text-slate-400' : 'text-primary';
    const isActive = t.status === 'PENDING' || t.status === 'IN_PROGRESS';
    return (
      <li className="flex items-start gap-3 py-3">
        <Icon size={18} className={`${color} shrink-0 mt-0.5`} />
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-slate-900 dark:text-white">{taskLabel(t)}</span>
            <TaskStatus status={t.status} />
          </div>
          <p className="text-xs text-slate-500 mt-0.5" title={dateTime(isActive ? t.createdAt : t.updatedAt)}>
            {isActive ? `Criado ${relativeTime(t.createdAt)}` : `Finalizado ${relativeTime(t.updatedAt)}`}
            {t.attempts > 1 && ` · tentativa ${t.attempts}`}
          </p>
          {t.error && t.status !== 'COMPLETED' && <p className="text-xs text-danger mt-1 break-words">{t.error}</p>}
        </div>
        {isActive && canCancel && (
          <Button size="sm" variant="ghost" icon={X} loading={busy === t.id} onClick={() => cancel(t)} aria-label={`Cancelar ${taskLabel(t)}`}>
            Cancelar
          </Button>
        )}
      </li>
    );
  };

  if (!active.length && !recent.length) {
    return <EmptyState icon={ListTodo} title="Nenhum comando enviado" description="Ações como reiniciar, alterar Wi-Fi ou ler parâmetros aparecem aqui." />;
  }
  return (
    <div className="space-y-6">
      {active.length > 0 && (
        <div>
          <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">Na fila ({active.length})</p>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">{active.map((t) => <Row key={t.id} t={t} />)}</ul>
        </div>
      )}
      {recent.length > 0 && (
        <div>
          <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">Histórico recente</p>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">{recent.map((t) => <Row key={t.id} t={t} />)}</ul>
        </div>
      )}
    </div>
  );
}
