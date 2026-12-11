import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, Eye, EyeOff, Loader2, Pencil, Save, ShieldAlert, X } from 'lucide-react';
import api, { apiErrorMessage } from '../../lib/api';
import { confirmDialog, toast } from '../../stores/uiStore';
import { Button, inputClass } from '../ui';
import { dateTime } from '../../lib/format';

export interface WanEditable {
  id: string;
  kind: 'PPPoE' | 'IP';
  name: string;
  services: string;
  enabled: boolean;
  connected: boolean;
  username: string;
  password: string | null;
  passwordSource: 'router' | 'system' | null;
  passwordSetAt: string | null;
  mtu: number | null;
  mtuLimits: [number, number];
  management: boolean;
  managementReason: string | null;
  carriesInternet: boolean;
  canEdit: { username: boolean; password: boolean; enable: boolean; mtu: boolean };
}

type TaskState = { status: string; error?: string } | null;

/** Selo e editor de uma conexão WAN (login PPPoE, senha, MTU, liga/desliga). */
export default function WanEditor({ deviceId, serial, wan, pendingTaskId, onApplied }: {
  deviceId: string; serial: string; wan: WanEditable; pendingTaskId?: string | null; onApplied: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState(wan.username);
  const [password, setPassword] = useState('');
  const [mtu, setMtu] = useState(wan.mtu ? String(wan.mtu) : '');
  const [enabled, setEnabled] = useState(wan.enabled);
  const [showPw, setShowPw] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sending, setSending] = useState(false);
  const [task, setTask] = useState<TaskState>(null);
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);

  const reset = () => { setUsername(wan.username); setPassword(''); setMtu(wan.mtu ? String(wan.mtu) : ''); setEnabled(wan.enabled); };
  useEffect(reset, [wan.username, wan.mtu, wan.enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  const track = (taskId: string) => {
    if (poll.current) clearInterval(poll.current);
    setTask({ status: 'PENDING' });
    let tries = 0;
    poll.current = setInterval(async () => {
      try {
        const { data: t } = await api.get(`/tasks/${taskId}`);
        if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(t.status) || ++tries > 200) {
          clearInterval(poll.current!);
          poll.current = null;
          const ok = t.status === 'COMPLETED';
          setTask({ status: ok ? 'COMPLETED' : 'FAILED', error: t.error || (tries > 200 ? 'o roteador ainda não respondeu (veja em Comandos)' : undefined) });
          if (ok) { toast.success('WAN alterada no roteador'); onApplied(); } else toast.error(`A WAN não foi alterada: ${t.error || t.status}`);
        } else setTask({ status: t.status });
      } catch { /* próxima tentativa */ }
    }, 3000);
  };
  useEffect(() => {
    if (pendingTaskId) track(pendingTaskId);
    return () => { if (poll.current) clearInterval(poll.current); };
  }, [pendingTaskId]); // eslint-disable-line react-hooks/exhaustive-deps

  const busy = sending || task?.status === 'PENDING' || task?.status === 'IN_PROGRESS';
  const mtuNum = mtu ? parseInt(mtu, 10) : null;
  const userErr = wan.kind === 'PPPoE' && username !== wan.username
    ? (!username ? 'Informe o usuário' : !/^[\x21-\x7e]+$/.test(username) ? 'Sem espaços ou acentos' : null) : null;
  const pwErr = password && !/^[\x21-\x7e]+$/.test(password) ? 'Sem espaços ou acentos' : null;
  const mtuErr = mtu && (!mtuNum || mtuNum < wan.mtuLimits[0] || mtuNum > wan.mtuLimits[1]) ? `Entre ${wan.mtuLimits[0]} e ${wan.mtuLimits[1]}` : null;
  const dirty = (wan.kind === 'PPPoE' && username !== wan.username) || !!password || (mtuNum !== null && mtuNum !== wan.mtu) || enabled !== wan.enabled;

  const submit = async () => {
    if (userErr || pwErr || mtuErr) return;
    const body: Record<string, unknown> = { connection: wan.id };
    if (wan.kind === 'PPPoE' && username !== wan.username) body.username = username;
    if (password) body.password = password;
    if (mtuNum !== null && mtuNum !== wan.mtu) body.mtu = mtuNum;
    if (enabled !== wan.enabled) body.enabled = enabled;

    const risky = wan.management || wan.carriesInternet;
    const lines = [
      body.username !== undefined && `Usuário PPPoE: ${wan.username || '(vazio)'} → ${username}`,
      body.password && 'Senha PPPoE: nova senha',
      body.mtu !== undefined && `MTU: ${wan.mtu ?? '?'} → ${mtuNum}`,
      body.enabled !== undefined && (enabled ? 'Ativar a conexão' : 'Desativar a conexão'),
    ].filter(Boolean).join('\n');
    const ok = await confirmDialog({
      title: wan.management ? 'Alterar a conexão de gerência?' : 'Alterar a conexão de internet?',
      message: `${lines}\n\n${wan.management
        ? 'Esta é a conexão por onde o roteador fala com o ACS. Se o dado estiver errado, o equipamento some do sistema e só volta com visita técnica.'
        : 'Se o login ou a senha estiverem errados, o cliente fica sem internet até a correção. A conexão reconecta ao aplicar.'}${risky ? `\n\nDigite o serial ${serial} para confirmar.` : ''}`,
      confirmLabel: 'Aplicar no roteador',
      danger: true,
      ...(risky && { typeToConfirm: serial }),
    });
    if (!ok) return;

    setSending(true);
    try {
      const { data } = await api.put(`/devices/${deviceId}/wan`, body);
      setPassword('');
      setOpen(false);
      track(data.task.id);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Não foi possível enviar a alteração'));
    } finally {
      setSending(false);
    }
  };

  const status = task && (
    <p className="text-xs mt-2" role="status">
      {task.status === 'PENDING' && <span className="inline-flex items-center gap-1.5 text-primary font-semibold"><Loader2 size={13} className="animate-spin" /> Na fila, enviando ao roteador...</span>}
      {task.status === 'IN_PROGRESS' && <span className="inline-flex items-center gap-1.5 text-primary font-semibold"><Loader2 size={13} className="animate-spin" /> Aguardando o roteador aplicar</span>}
      {task.status === 'COMPLETED' && <span className="inline-flex items-center gap-1.5 text-success font-semibold"><Check size={13} /> Aplicado no roteador</span>}
      {task.status === 'FAILED' && <span className="text-danger font-semibold">Falhou: {task.error || 'o roteador recusou'}</span>}
    </p>
  );

  const anyEditable = wan.canEdit.username || wan.canEdit.password || wan.canEdit.mtu || wan.canEdit.enable;

  if (!open) {
    return (
      <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            {wan.management && (
              <span className="inline-flex items-center gap-1 font-semibold text-warning" title={wan.managementReason || ''}>
                <ShieldAlert size={13} /> Conexão de gerência (TR-069)
              </span>
            )}
            {wan.kind === 'PPPoE' && wan.password && (
              <span className="inline-flex items-center gap-1.5 text-slate-500">
                Senha PPPoE <code className="font-mono text-slate-800 dark:text-slate-200">{showPw ? wan.password : '••••••••'}</code>
                <button onClick={() => setShowPw((v) => !v)} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800" aria-label={showPw ? 'Ocultar senha PPPoE' : 'Mostrar senha PPPoE'}>
                  {showPw ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
                <button onClick={async () => { await navigator.clipboard.writeText(wan.password!).catch(() => undefined); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
                  className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Copiar senha PPPoE">
                  {copied ? <Check size={14} className="text-success" /> : <Copy size={14} />}
                </button>
              </span>
            )}
          </div>
          {anyEditable && <Button size="sm" icon={Pencil} disabled={busy} onClick={() => setOpen(true)}>Editar conexão</Button>}
        </div>
        {status}
      </div>
    );
  }

  return (
    <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
      {wan.management && (
        <div className="flex gap-2 rounded-lg border border-warning/30 bg-warning/10 p-3 text-xs text-slate-700 dark:text-slate-300">
          <AlertTriangle size={16} className="text-warning shrink-0" />
          <span><strong>Conexão de gerência</strong> ({wan.managementReason}). Um dado errado aqui desconecta o roteador do ACS; ele só volta com visita técnica. Não é possível desligá-la por aqui.</span>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {wan.kind === 'PPPoE' && (
          <>
            <div>
              <label htmlFor={`u-${wan.id}`} className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Usuário PPPoE</label>
              <input id={`u-${wan.id}`} className={`${inputClass} font-mono`} value={username} disabled={!wan.canEdit.username} autoComplete="off"
                onChange={(e) => setUsername(e.target.value.trim())} />
              {userErr && <p className="text-xs text-danger mt-1">{userErr}</p>}
            </div>
            <div>
              <label htmlFor={`p-${wan.id}`} className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Nova senha PPPoE <span className="font-normal text-slate-400">(em branco = manter)</span>
              </label>
              <div className="relative">
                <input id={`p-${wan.id}`} type={showNew ? 'text' : 'password'} className={`${inputClass} pr-10 font-mono`} value={password} autoComplete="new-password"
                  disabled={!wan.canEdit.password} onChange={(e) => setPassword(e.target.value)} />
                <button type="button" onClick={() => setShowNew((v) => !v)} className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                  aria-label={showNew ? 'Ocultar nova senha' : 'Mostrar nova senha'}>{showNew ? <EyeOff size={16} /> : <Eye size={16} />}</button>
              </div>
              {pwErr && <p className="text-xs text-danger mt-1">{pwErr}</p>}
              <p className="text-[11px] text-slate-500 mt-1">
                {wan.password
                  ? wan.passwordSource === 'router' ? 'A senha atual foi lida do roteador.' : `Senha atual definida por este sistema em ${dateTime(wan.passwordSetAt)}.`
                  : 'O roteador não informa a senha atual.'}
              </p>
            </div>
          </>
        )}
        <div>
          <label htmlFor={`m-${wan.id}`} className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            {wan.kind === 'PPPoE' ? 'MRU / MTU' : 'MTU'} <span className="font-normal text-slate-400">({wan.mtuLimits[0]}–{wan.mtuLimits[1]})</span>
          </label>
          <input id={`m-${wan.id}`} inputMode="numeric" className={`${inputClass} font-mono`} value={mtu} disabled={!wan.canEdit.mtu}
            onChange={(e) => setMtu(e.target.value.replace(/\D/g, ''))} />
          {mtuErr && <p className="text-xs text-danger mt-1">{mtuErr}</p>}
        </div>
        <div className="flex items-end">
          <label className={`flex items-center justify-between gap-3 w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 ${wan.management || !wan.canEdit.enable ? 'opacity-50' : ''}`}>
            <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">Conexão ativa</span>
            <input type="checkbox" className="h-4 w-4" checked={enabled} disabled={wan.management || !wan.canEdit.enable} onChange={(e) => setEnabled(e.target.checked)} />
          </label>
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" icon={X} onClick={() => { reset(); setOpen(false); }}>Cancelar</Button>
        <Button size="sm" variant="primary" icon={Save} loading={sending} disabled={!dirty || !!userErr || !!pwErr || !!mtuErr} onClick={submit}>Aplicar no roteador</Button>
      </div>
    </div>
  );
}
