import { useEffect, useRef, useState } from 'react';
import {
  Check, Copy, Eye, EyeOff, KeyRound, Loader2, RefreshCw, Save, Undo2, Users, Wand2, Wifi, WifiOff,
} from 'lucide-react';
import api, { apiErrorMessage } from '../../lib/api';
import { toast, confirmDialog } from '../../stores/uiStore';
import { Button, EmptyState, Pill, Spinner, inputClass } from '../ui';
import { dateTime } from '../../lib/format';

interface WifiNet {
  id: string;
  instance: number;
  band: '2.4 GHz' | '5 GHz' | '6 GHz' | null;
  ssid: string;
  enabled: boolean;
  hidden: boolean | null;
  channel: number | null;
  autoChannel: boolean | null;
  possibleChannels: number[];
  standard: string;
  bandwidth: string;
  security: string;
  clients: number | null;
  password: string | null;
  passwordSource: 'router' | 'system' | null;
  passwordSetAt: string | null;
  primary: boolean;
  radioShared: boolean;
  canEdit: { ssid: boolean; password: boolean; enable: boolean; hidden: boolean; channel: boolean };
}

interface Draft { ssid: string; password: string; enabled: boolean; hidden: boolean; channel: string }
type SaveState = { status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED'; error?: string; taskId: string } | null;

const draftOf = (n: WifiNet): Draft => ({
  ssid: n.ssid,
  password: '',
  enabled: n.enabled,
  hidden: !!n.hidden,
  channel: n.autoChannel || n.channel === null ? 'auto' : String(n.channel),
});

const bytesOf = (s: string) => new TextEncoder().encode(s).length;

function passwordStrength(pw: string): { label: string; tone: string; pct: number } | null {
  if (!pw) return null;
  if (pw.length < 8) return { label: 'curta demais', tone: 'bg-danger', pct: 20 };
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z0-9]/].filter((r) => r.test(pw)).length;
  if (pw.length >= 12 && kinds >= 3) return { label: 'forte', tone: 'bg-success', pct: 100 };
  if (pw.length >= 10 && kinds >= 2) return { label: 'boa', tone: 'bg-success', pct: 70 };
  return { label: 'fraca', tone: 'bg-warning', pct: 40 };
}

function generatePassword(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const arr = new Uint32Array(12);
  crypto.getRandomValues(arr);
  return [...arr].map((n) => chars[n % chars.length]).join('');
}

/** Interruptor acessível (role="switch"). */
function Toggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-40 ${checked ? 'bg-success' : 'bg-slate-300 dark:bg-slate-600'}`}>
      <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-5' : 'translate-x-0.5'}`} />
    </button>
  );
}

function NetworkCard({ net, deviceId, canOperate, save, onSaved }: {
  net: WifiNet; deviceId: string; canOperate: boolean; save: SaveState; onSaved: (taskId: string) => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(net));
  const [showPw, setShowPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [sending, setSending] = useState(false);
  const [copied, setCopied] = useState(false);

  // Dados novos do roteador (após aplicar/ler) recarregam o formulário
  const key = `${net.ssid}|${net.enabled}|${net.hidden}|${net.channel}|${net.autoChannel}`;
  useEffect(() => { setDraft(draftOf(net)); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [key]);

  const original = draftOf(net);
  const dirty = draft.ssid !== original.ssid || !!draft.password || draft.enabled !== original.enabled
    || draft.hidden !== original.hidden || draft.channel !== original.channel;
  const busy = sending || save?.status === 'PENDING' || save?.status === 'IN_PROGRESS';
  const editable = canOperate && !busy;

  const ssidBytes = bytesOf(draft.ssid);
  const ssidError = !draft.ssid.trim() ? 'Informe o nome da rede' : ssidBytes > 32 ? `Máximo de 32 bytes (${ssidBytes})` : null;
  const pwError = draft.password && (draft.password.length < 8 || draft.password.length > 63)
    ? 'De 8 a 63 caracteres' : draft.password && !/^[\x20-\x7e]+$/.test(draft.password) ? 'Sem acentos ou emojis' : null;
  const strength = passwordStrength(draft.password);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Não foi possível copiar');
    }
  };

  const submit = async () => {
    if (ssidError || pwError) return;
    const changes: Record<string, unknown> = { network: net.id };
    if (draft.ssid !== original.ssid) changes.ssid = draft.ssid;
    if (draft.password) changes.password = draft.password;
    if (draft.enabled !== original.enabled) changes.enabled = draft.enabled;
    if (draft.hidden !== original.hidden) changes.hidden = draft.hidden;
    if (draft.channel !== original.channel) changes.channel = draft.channel;

    const disconnects = changes.ssid !== undefined || changes.password !== undefined || changes.enabled === false;
    if (disconnects && !(await confirmDialog({
      title: 'Aplicar no Wi-Fi do cliente?',
      message: changes.enabled === false
        ? `A rede "${net.ssid}" será desligada e ${net.clients ? `os ${net.clients} aparelho(s) conectados` : 'os aparelhos conectados'} perderão a conexão.`
        : 'Os aparelhos conectados a esta rede vão desconectar e precisarão se conectar de novo com o novo nome/senha.',
      confirmLabel: 'Aplicar',
      danger: changes.enabled === false,
    }))) return;

    setSending(true);
    try {
      const { data } = await api.put(`/devices/${deviceId}/wifi`, changes);
      if (data.dropped?.length) toast.info(`Alguns campos não são suportados por este equipamento e foram ignorados (${data.dropped.length}).`);
      setDraft((d) => ({ ...d, password: '' }));
      onSaved(data.task.id);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Não foi possível enviar a alteração'));
    } finally {
      setSending(false);
    }
  };

  const bandTone = net.band === '5 GHz' ? 'bg-[#f47230]/10 text-[#c2410c] dark:text-[#fb923c]' : net.band === '6 GHz' ? 'bg-purple-500/10 text-purple-600' : 'bg-primary/10 text-primary';

  return (
    <article className={`flex flex-col rounded-xl border bg-white dark:bg-slate-900 ${draft.enabled ? 'border-slate-200 dark:border-slate-700' : 'border-dashed border-slate-300 dark:border-slate-700'}`}>
      {/* Cabeçalho */}
      <header className="flex items-start justify-between gap-3 p-4 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-start gap-3 min-w-0">
          <span className={`mt-0.5 inline-flex items-center justify-center w-9 h-9 rounded-lg ${draft.enabled ? bandTone : 'bg-slate-100 dark:bg-slate-800 text-slate-400'}`}>
            {draft.enabled ? <Wifi size={18} /> : <WifiOff size={18} />}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-bold text-slate-900 dark:text-white truncate">{net.ssid || '(sem nome)'}</h3>
              <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${bandTone}`}>{net.band || `WLAN ${net.instance}`}</span>
              {!net.primary && <Pill tone="neutral" dot={false}>adicional</Pill>}
            </div>
            <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap gap-x-3">
              <span className="inline-flex items-center gap-1"><Users size={12} /> {net.clients ?? '—'} conectado(s)</span>
              {net.security && <span>{net.security}</span>}
              <span>canal {net.channel ?? '—'}{net.autoChannel ? ' (auto)' : ''}</span>
              {net.bandwidth && <span>{net.bandwidth}</span>}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs font-semibold text-slate-500">{draft.enabled ? 'Ligada' : 'Desligada'}</span>
          <Toggle checked={draft.enabled} onChange={(v) => setDraft({ ...draft, enabled: v })} disabled={!editable || !net.canEdit.enable}
            label={`Rede ${net.ssid} ${draft.enabled ? 'ligada' : 'desligada'}`} />
        </div>
      </header>

      {/* Campos */}
      <div className="p-4 grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label htmlFor={`ssid-${net.id}`} className="flex justify-between text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
            Nome da rede (SSID) <span className={`font-normal ${ssidBytes > 32 ? 'text-danger' : 'text-slate-400'}`}>{ssidBytes}/32</span>
          </label>
          <input id={`ssid-${net.id}`} className={inputClass} value={draft.ssid} maxLength={64}
            disabled={!editable || !net.canEdit.ssid} onChange={(e) => setDraft({ ...draft, ssid: e.target.value })} />
          {ssidError && <p className="text-xs text-danger mt-1">{ssidError}</p>}
        </div>

        {/* Senha atual */}
        <div className="sm:col-span-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 p-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300"><KeyRound size={13} /> Senha atual</p>
          {net.password ? (
            <div className="mt-1.5 flex items-center gap-2">
              <code className="flex-1 font-mono text-sm text-slate-900 dark:text-white break-all">{showPw ? net.password : '•'.repeat(Math.min(net.password.length, 16))}</code>
              <button type="button" onClick={() => setShowPw((v) => !v)} className="p-1.5 rounded-md text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
                aria-label={showPw ? 'Ocultar senha' : 'Mostrar senha'} title={showPw ? 'Ocultar senha' : 'Mostrar senha'}>
                {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
              <button type="button" onClick={() => copy(net.password!)} className="p-1.5 rounded-md text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
                aria-label="Copiar senha" title="Copiar senha">
                {copied ? <Check size={16} className="text-success" /> : <Copy size={16} />}
              </button>
            </div>
          ) : (
            <p className="mt-1 text-sm text-slate-500">O roteador não informa a senha atual. Para definir uma nova, use o campo abaixo.</p>
          )}
          {net.password && (
            <p className="text-[11px] text-slate-500 mt-1">
              {net.passwordSource === 'router' ? 'Lida do roteador.' : `Definida por este sistema em ${dateTime(net.passwordSetAt)}. Se alguém trocou direto no roteador depois disso, ela pode estar diferente.`}
            </p>
          )}
        </div>

        {/* Nova senha */}
        <div className="sm:col-span-2">
          <label htmlFor={`pw-${net.id}`} className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Nova senha <span className="font-normal text-slate-400">(deixe em branco para manter)</span></label>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <input id={`pw-${net.id}`} type={showNewPw ? 'text' : 'password'} autoComplete="new-password" className={`${inputClass} pr-10 font-mono`}
                value={draft.password} maxLength={63} disabled={!editable || !net.canEdit.password} placeholder="mínimo 8 caracteres"
                onChange={(e) => setDraft({ ...draft, password: e.target.value })} />
              <button type="button" onClick={() => setShowNewPw((v) => !v)} className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                aria-label={showNewPw ? 'Ocultar nova senha' : 'Mostrar nova senha'}>
                {showNewPw ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            <Button type="button" size="sm" icon={Wand2} disabled={!editable || !net.canEdit.password}
              onClick={() => { setDraft({ ...draft, password: generatePassword() }); setShowNewPw(true); }} title="Gerar senha forte">Gerar</Button>
          </div>
          {strength && (
            <div className="mt-1.5 flex items-center gap-2">
              <div className="h-1.5 w-24 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"><div className={`h-full ${strength.tone}`} style={{ width: `${strength.pct}%` }} /></div>
              <span className="text-[11px] text-slate-500">Senha {strength.label}</span>
            </div>
          )}
          {pwError && <p className="text-xs text-danger mt-1">{pwError}</p>}
        </div>

        <div>
          <label htmlFor={`ch-${net.id}`} className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Canal</label>
          <select id={`ch-${net.id}`} className={inputClass} value={draft.channel} disabled={!editable || !net.canEdit.channel}
            onChange={(e) => setDraft({ ...draft, channel: e.target.value })}>
            <option value="auto">Automático</option>
            {net.possibleChannels.map((c) => <option key={c} value={String(c)}>{c}{net.band === '2.4 GHz' && [1, 6, 11].includes(c) ? ' (recomendado)' : ''}</option>)}
          </select>
          {net.radioShared && <p className="text-[11px] text-slate-500 mt-1">O canal vale para todas as redes desta banda.</p>}
        </div>

        <div className="flex items-end">
          <label className={`flex items-center justify-between gap-3 w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 ${!net.canEdit.hidden ? 'opacity-50' : ''}`}>
            <span>
              <span className="block text-sm font-semibold text-slate-700 dark:text-slate-200">Rede oculta</span>
              <span className="block text-[11px] text-slate-500">não aparece na lista de redes</span>
            </span>
            <Toggle checked={draft.hidden} onChange={(v) => setDraft({ ...draft, hidden: v })} disabled={!editable || !net.canEdit.hidden} label="Rede oculta" />
          </label>
        </div>
      </div>

      {/* Rodapé: estado do envio e ações */}
      {canOperate && (
        <footer className="mt-auto flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 rounded-b-xl">
          <p className="text-xs" role="status">
            {save?.status === 'PENDING' && <span className="inline-flex items-center gap-1.5 text-primary font-semibold"><Loader2 size={13} className="animate-spin" /> Na fila, enviando ao roteador...</span>}
            {save?.status === 'IN_PROGRESS' && <span className="inline-flex items-center gap-1.5 text-primary font-semibold"><Loader2 size={13} className="animate-spin" /> Aguardando o roteador aplicar (pode levar alguns minutos)</span>}
            {save?.status === 'COMPLETED' && <span className="inline-flex items-center gap-1.5 text-success font-semibold"><Check size={13} /> Aplicado no roteador</span>}
            {save?.status === 'FAILED' && <span className="text-danger font-semibold">Falhou: {save.error || 'o roteador recusou a alteração'}</span>}
            {!save && dirty && <span className="text-warning font-semibold">Alterações não salvas</span>}
          </p>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="ghost" icon={Undo2} disabled={!dirty || busy} onClick={() => setDraft(draftOf(net))}>Descartar</Button>
            <Button type="button" size="sm" variant="primary" icon={Save} loading={busy} disabled={!dirty || !!ssidError || !!pwError} onClick={submit}>
              Salvar alterações
            </Button>
          </div>
        </footer>
      )}
    </article>
  );
}

export default function DeviceWifi({ deviceId, canOperate, onChanged }: { deviceId: string; canOperate: boolean; onChanged?: () => void }) {
  const [nets, setNets] = useState<WifiNet[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saves, setSaves] = useState<Record<string, SaveState>>({});
  const [reading, setReading] = useState(false);
  const polls = useRef<Record<string, ReturnType<typeof setInterval>>>({});

  const load = async () => {
    try {
      const { data } = await api.get(`/devices/${deviceId}/wifi`);
      setNets(data.networks || []);
      setError(null);
      for (const t of data.pending || []) if (t.network && !polls.current[t.network]) track(t.network, t.id, t.status);
    } catch (err) {
      setError(apiErrorMessage(err, 'Não foi possível carregar o Wi-Fi'));
      setNets([]);
    }
  };

  const track = (network: string, taskId: string, status: 'PENDING' | 'IN_PROGRESS' = 'PENDING') => {
    clearInterval(polls.current[network]);
    setSaves((s) => ({ ...s, [network]: { status, taskId } }));
    let tries = 0;
    polls.current[network] = setInterval(async () => {
      try {
        const { data: t } = await api.get(`/tasks/${taskId}`);
        if (t.status === 'COMPLETED' || t.status === 'FAILED' || t.status === 'CANCELLED' || ++tries > 200) {
          clearInterval(polls.current[network]);
          delete polls.current[network];
          const ok = t.status === 'COMPLETED';
          setSaves((s) => ({ ...s, [network]: { status: ok ? 'COMPLETED' : 'FAILED', error: t.error || (tries > 200 ? 'o roteador ainda não respondeu (acompanhe em Comandos)' : undefined), taskId } }));
          if (ok) { toast.success('Wi-Fi aplicado no roteador'); load(); onChanged?.(); }
          else toast.error(`O Wi-Fi não foi aplicado: ${t.error || t.status}`);
          setTimeout(() => setSaves((s) => (s[network]?.taskId === taskId ? { ...s, [network]: null } : s)), 8000);
        } else {
          setSaves((s) => ({ ...s, [network]: { status: t.status, taskId } }));
        }
      } catch { /* tenta de novo no próximo ciclo */ }
    }, 3000);
  };

  useEffect(() => {
    load();
    const current = polls.current;
    return () => { Object.values(current).forEach(clearInterval); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceId]);

  const readFromRouter = async () => {
    setReading(true);
    try {
      const { data } = await api.post(`/devices/${deviceId}/wifi/read`, {});
      const ids: string[] = (data.tasks || []).map((t: any) => t.id).filter(Boolean);
      if (data.source === 'cache' || ids.length === 0) { await load(); toast.success('Wi-Fi atualizado'); return; }
      toast.info('Leitura pedida ao roteador...');
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 4000));
        const states = await Promise.all(ids.map((id) => api.get(`/tasks/${id}`).then((r) => r.data.status).catch(() => 'PENDING')));
        if (states.every((s) => s !== 'PENDING' && s !== 'IN_PROGRESS')) { await load(); toast.success('Wi-Fi lido do roteador'); return; }
      }
      toast.info('O roteador ainda não respondeu. Os dados atualizam quando ele se conectar.');
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Não foi possível ler o Wi-Fi'));
    } finally {
      setReading(false);
    }
  };

  if (!nets) return <Spinner label="Carregando Wi-Fi..." />;

  const order = (n: WifiNet) => (n.band === '2.4 GHz' ? 0 : n.band === '5 GHz' ? 1 : 2) * 100 + (n.primary ? 0 : 50) + n.instance;
  const sorted = [...nets].sort((a, b) => order(a) - order(b));
  const main = sorted.filter((n) => n.primary);
  const extra = sorted.filter((n) => !n.primary);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {nets.length ? `${main.length} rede(s) principal(is)${extra.length ? ` · ${extra.length} adicional(is) (convidados/IoT)` : ''}` : ''}
        </p>
        {canOperate && <Button size="sm" icon={RefreshCw} loading={reading} onClick={readFromRouter}>Ler do equipamento</Button>}
      </div>

      {error && <p className="text-sm text-danger">{error}</p>}
      {!error && nets.length === 0 && (
        <EmptyState icon={Wifi} title="Nenhuma rede Wi-Fi encontrada" description='Clique em "Ler do equipamento" para buscar a configuração no roteador.' />
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        {main.map((n) => <NetworkCard key={n.id} net={n} deviceId={deviceId} canOperate={canOperate} save={saves[n.id] || null} onSaved={(id) => track(n.id, id)} />)}
      </div>

      {extra.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-primary">
            Redes adicionais ({extra.length}) — convidados, IoT e outras
          </summary>
          <div className="grid gap-4 xl:grid-cols-2 mt-3">
            {extra.map((n) => <NetworkCard key={n.id} net={n} deviceId={deviceId} canOperate={canOperate} save={saves[n.id] || null} onSaved={(id) => track(n.id, id)} />)}
          </div>
        </details>
      )}
    </section>
  );
}
