import { useEffect, useState } from 'react';
import { Search, Download, ScrollText } from 'lucide-react';
import api, { apiErrorMessage } from '../lib/api';
import { Button, Card, EmptyState, PageHeader, Pill, Spinner } from '../components/ui';
import { toast } from '../stores/uiStore';
import { dateTime, number } from '../lib/format';
import type { Tone } from '../lib/format';

/** Ações registradas no log de auditoria, com rótulo e cor. */
const ACTIONS: Record<string, { label: string; tone: Tone }> = {
  LOGIN: { label: 'Login', tone: 'success' },
  LOGIN_FAILED: { label: 'Login recusado', tone: 'danger' },
  PASSWORD_CHANGED: { label: 'Senha alterada', tone: 'info' },
  USER_CREATED: { label: 'Usuário criado', tone: 'info' },
  USER_UPDATED: { label: 'Usuário alterado', tone: 'info' },
  USER_PASSWORD_RESET: { label: 'Senha redefinida', tone: 'warning' },
  USER_SESSIONS_REVOKED: { label: 'Sessões encerradas', tone: 'warning' },
  SESSIONS_REVOKED: { label: 'Todas as sessões encerradas', tone: 'warning' },
  ACS_CREDENTIALS_CHANGED: { label: 'Credencial TR-069 alterada', tone: 'warning' },
  TASK_CANCELLED: { label: 'Comando cancelado', tone: 'neutral' },
  CMD_SEND: { label: 'Comando enviado', tone: 'info' },
  SCRIPT_EXECUTION: { label: 'Script executado', tone: 'neutral' },
  INFORM: { label: 'Inform', tone: 'neutral' },
  BOOT: { label: 'Boot', tone: 'neutral' },
  TRANSFER_COMPLETE: { label: 'Transferência', tone: 'info' },
  DISCOVERY: { label: 'Descoberta', tone: 'neutral' },
};

const GROUPS = [
  { label: 'Segurança', actions: ['LOGIN', 'LOGIN_FAILED', 'PASSWORD_CHANGED', 'USER_CREATED', 'USER_UPDATED', 'USER_PASSWORD_RESET', 'USER_SESSIONS_REVOKED', 'SESSIONS_REVOKED', 'ACS_CREDENTIALS_CHANGED'] },
  { label: 'Equipamentos', actions: ['INFORM', 'BOOT', 'CMD_SEND', 'TASK_CANCELLED', 'SCRIPT_EXECUTION', 'TRANSFER_COMPLETE', 'DISCOVERY'] },
];

const PAGE = 50;

function csvCell(v: unknown) {
  const s = String(v ?? '');
  return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export default function Logs() {
  const [logs, setLogs] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');

  // Busca com atraso para não consultar a cada tecla
  useEffect(() => {
    const t = setTimeout(() => setSearch(input.trim()), 400);
    return () => clearTimeout(t);
  }, [input]);

  const load = async (p = 1) => {
    setLoading(p === 1);
    try {
      const { data } = await api.get('/logs', { params: { search: search || undefined, action: action || undefined, page: p, limit: PAGE } });
      setLogs((prev) => (p === 1 ? data.data : [...prev, ...data.data]));
      setTotal(data.total ?? data.data.length);
      setPage(p);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Não foi possível carregar os logs'));
    }
    setLoading(false);
  };

  useEffect(() => { load(1); }, [search, action]);

  const exportCsv = () => {
    const header = ['data', 'acao', 'detalhe', 'usuario'];
    const lines = logs.map((l) => [dateTime(l.createdAt), l.action, typeof l.detail === 'string' ? l.detail : JSON.stringify(l.detail), l.user?.name || ''].map(csvCell).join(';'));
    const blob = new Blob(['﻿' + [header.join(';'), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `auditoria-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Logs de auditoria" subtitle="Quem fez o quê, e quando"
        actions={<Button icon={Download} onClick={exportCsv} disabled={!logs.length}>Exportar CSV ({number(logs.length)})</Button>} />

      <Card padded={false}>
        <div className="p-4 flex flex-wrap items-center gap-3 border-b border-slate-100 dark:border-slate-800">
          <div className="relative flex-1 min-w-[220px]">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Buscar no detalhe (serial, e-mail...)"
              aria-label="Buscar nos logs"
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:ring-2 focus:ring-primary/20 outline-none" />
          </div>
          <select value={action} onChange={(e) => setAction(e.target.value)} aria-label="Tipo de ação"
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm">
            <option value="">Todas as ações</option>
            {GROUPS.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.actions.map((a) => <option key={a} value={a}>{ACTIONS[a].label}</option>)}
              </optgroup>
            ))}
          </select>
        </div>

        {loading ? <Spinner /> : logs.length === 0 ? (
          <EmptyState icon={ScrollText} title="Nenhum registro encontrado" />
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {logs.map((l) => {
              const a = ACTIONS[l.action] || { label: l.action, tone: 'neutral' as Tone };
              return (
                <li key={l.id} className="px-5 py-3 flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-4">
                  <span className="text-xs text-slate-400 whitespace-nowrap sm:w-32 shrink-0 tabular-nums">{dateTime(l.createdAt)}</span>
                  <span className="sm:w-48 shrink-0"><Pill tone={a.tone}>{a.label}</Pill></span>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-slate-700 dark:text-slate-300 break-words">{typeof l.detail === 'string' ? l.detail : JSON.stringify(l.detail)}</p>
                    {l.user?.name && <p className="text-xs text-slate-400 mt-0.5">por {l.user.name}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {logs.length < total && !loading && (
          <div className="p-4 border-t border-slate-100 dark:border-slate-800 text-center">
            <Button onClick={() => load(page + 1)}>Carregar mais</Button>
          </div>
        )}
      </Card>
    </div>
  );
}
