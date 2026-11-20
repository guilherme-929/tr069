import { useEffect, useMemo, useState } from 'react';
import { Plus, ScrollText, Edit2, Trash2, AlertTriangle, ShieldAlert, X } from 'lucide-react';
import api, { apiErrorMessage } from '../lib/api';
import { Button, Card, EmptyState, Field, Modal, PageHeader, Pill, Spinner, inputClass } from '../components/ui';
import { confirmDialog, toast } from '../stores/uiStore';
import { useAuthStore } from '../stores/authStore';
import { relativeTime } from '../lib/format';
import { ACTION_TYPES, CHANNELS, Script, ScriptAction, describeAction, findConflicts, isProtectedPath } from '../lib/scripts';

function ActionRow({ a, onChange, onRemove, index }: { a: ScriptAction; onChange: (a: ScriptAction) => void; onRemove: () => void; index: number }) {
  const field = (k: keyof ScriptAction, placeholder: string, mono = true, label = placeholder) => (
    <input value={String(a[k] ?? '')} onChange={(e) => onChange({ ...a, [k]: e.target.value })} placeholder={placeholder}
      aria-label={`${label} (ação ${index + 1})`} className={`${inputClass} ${mono ? 'font-mono text-xs' : ''}`} />
  );
  return (
    <div className="flex flex-wrap items-start gap-2 p-3 rounded-xl border border-slate-200 dark:border-slate-700">
      <select value={a.type} onChange={(e) => onChange({ type: e.target.value })} aria-label={`Tipo da ação ${index + 1}`}
        className="px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm w-44">
        {Object.entries(ACTION_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      <div className="flex-1 min-w-[240px] grid gap-2 sm:grid-cols-[2fr_1fr]">
        {(a.type === 'setParameter' || a.type === 'getParameter') && field('path', 'InternetGatewayDevice.ManagementServer.PeriodicInformInterval', true, 'Parâmetro')}
        {a.type === 'setParameter' && field('value', 'Valor', true, 'Valor')}
        {(a.type === 'setTag' || a.type === 'clearTag') && field('tag', 'nome-da-tag', true, 'Tag')}
        {a.type === 'log' && <div className="sm:col-span-2">{field('message', 'Mensagem', false, 'Mensagem')}</div>}
        {isProtectedPath(a.path) && (
          <p className="sm:col-span-2 text-xs text-danger flex items-center gap-1"><ShieldAlert size={12} /> Bloqueado pelo motor: URL e credencial do ACS não podem ser alteradas por script.</p>
        )}
      </div>
      <button type="button" onClick={onRemove} className="p-2 rounded-lg text-slate-400 hover:text-danger" aria-label={`Remover ação ${index + 1}`}><X size={16} /></button>
    </div>
  );
}

function ScriptForm({ initial, onClose, onSaved }: { initial?: Script; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(initial?.name || '');
  const [channel, setChannel] = useState(initial?.channel || 'inform');
  const [precondition, setPrecondition] = useState(initial?.precondition || '');
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [actions, setActions] = useState<ScriptAction[]>(initial?.actions?.length ? initial.actions : [{ type: 'setParameter', path: '', value: '' }]);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = actions
      .map((a) => Object.fromEntries(Object.entries(a).filter(([, v]) => v !== '' && v !== undefined)) as ScriptAction)
      .filter((a) => a.type && (a.path || a.tag || a.message));
    setSaving(true);
    try {
      const body = { name: name.trim(), type: 'provision', channel, precondition: precondition.trim() || null, actions: clean, enabled };
      if (initial) await api.patch(`/scripts/${initial.id}`, body);
      else await api.post('/scripts', body);
      toast.success(initial ? 'Script atualizado' : 'Script criado');
      onSaved();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Não foi possível salvar o script'));
    }
    setSaving(false);
  };

  return (
    <Modal title={initial ? `Editar script "${initial.name}"` : 'Novo script'} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nome" htmlFor="s-name"><input id="s-name" className={inputClass} value={name} onChange={(e) => setName(e.target.value)} required autoFocus /></Field>
          <Field label="Quando executar" htmlFor="s-channel" hint={CHANNELS[channel]?.help}>
            <select id="s-channel" className={inputClass} value={channel} onChange={(e) => setChannel(e.target.value)}>
              {Object.entries(CHANNELS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Condição (opcional)" htmlFor="s-pre"
          hint={<>Ex.: <code className="font-mono">DeviceID.ProductClass = "F670L" AND Tags.teste IS NOT NULL</code>. Em branco = todos os equipamentos. Condição inválida faz o script <strong>não</strong> rodar.</>}>
          <input id="s-pre" className={`${inputClass} font-mono text-xs`} value={precondition} onChange={(e) => setPrecondition(e.target.value)} />
        </Field>
        <div>
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Ações</p>
          <p className="text-xs text-slate-500 mb-2">"Definir parâmetro" só envia comando quando o valor do equipamento é diferente — repetir o script não regrava o roteador.</p>
          <div className="space-y-2">
            {actions.map((a, i) => (
              <ActionRow key={i} index={i} a={a} onChange={(n) => setActions(actions.map((x, j) => (j === i ? n : x)))} onRemove={() => setActions(actions.filter((_, j) => j !== i))} />
            ))}
          </div>
          <Button type="button" size="sm" icon={Plus} className="mt-2" onClick={() => setActions([...actions, { type: 'setParameter', path: '', value: '' }])}>Adicionar ação</Button>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Script ativo</label>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" loading={saving}>{initial ? 'Salvar' : 'Criar script'}</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Provisions() {
  const isAdmin = useAuthStore((s) => s.user?.role === 'ADMIN');
  const [all, setAll] = useState<Script[]>([]);
  const [loading, setLoading] = useState(true);
  const [channel, setChannel] = useState('');
  const [editing, setEditing] = useState<Script | 'new' | null>(null);

  const load = () => {
    setLoading(true);
    api.get('/scripts')
      .then(({ data }) => setAll(data || []))
      .catch((err) => toast.error(apiErrorMessage(err, 'Não foi possível carregar os scripts')))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const scripts = all.filter((s) => s.type === 'provision');
  const usedBy = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const p of all.filter((s) => s.type === 'preset' && s.enabled && s.script)) m.set(p.script!, [...(m.get(p.script!) || []), p.name]);
    return m;
  }, [all]);
  const conflicts = useMemo(() => findConflicts(scripts), [scripts]);
  const shown = channel ? scripts.filter((s) => s.channel === channel) : scripts;

  const toggle = async (s: Script) => {
    try {
      await api.patch(`/scripts/${s.id}`, { enabled: !s.enabled });
      toast.success(s.enabled ? `Script "${s.name}" desativado` : `Script "${s.name}" ativado`);
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  };

  const remove = async (s: Script) => {
    if (!(await confirmDialog({ title: 'Excluir script', message: `Excluir "${s.name}"? Presets que apontam para ele deixam de ter efeito.`, confirmLabel: 'Excluir', danger: true }))) return;
    try {
      await api.delete(`/scripts/${s.id}`);
      toast.success('Script excluído');
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Scripts" subtitle="Ações automáticas executadas nos equipamentos a cada contato"
        actions={isAdmin && <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>Novo script</Button>} />

      {conflicts.length > 0 && (
        <Card title="Scripts em conflito" subtitle="Scripts ativos gravam valores diferentes no mesmo parâmetro. Desative os que não fazem sentido." icon={AlertTriangle}>
          <ul className="space-y-3">
            {conflicts.map((c) => (
              <li key={`${c.channel}${c.path}`} className="text-sm">
                <code className="font-mono text-xs text-slate-900 dark:text-white break-all">{c.path}</code>
                <span className="text-xs text-slate-500"> · {CHANNELS[c.channel]?.label}</span>
                <div className="flex flex-wrap gap-2 mt-1">
                  {c.values.map((v) => <Pill key={v.script} tone="warning" dot={false}>{v.script}: {v.value}</Pill>)}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card padded={false}>
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap gap-2" role="group" aria-label="Filtrar por momento de execução">
          {[['', 'Todos'], ...Object.entries(CHANNELS).map(([k, v]) => [k, v.label])].map(([k, label]) => (
            <button key={k} onClick={() => setChannel(k)} aria-pressed={channel === k}
              className={`px-3 py-1.5 rounded-lg text-sm font-semibold ${channel === k ? 'bg-primary text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}>
              {label}
            </button>
          ))}
        </div>
        {loading ? <Spinner /> : shown.length === 0 ? (
          <EmptyState icon={ScrollText} title="Nenhum script" />
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {shown.map((s) => {
              const ch = CHANNELS[s.channel] || { label: s.channel, tone: 'neutral' as const };
              const actions = s.actions || [];
              const last = s.executions?.[0];
              const presets = usedBy.get(s.name);
              return (
                <li key={s.id} className={`px-5 py-4 ${s.enabled ? '' : 'opacity-60'}`}>
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="flex-1 min-w-[240px]">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900 dark:text-white">{s.name}</span>
                        <Pill tone={ch.tone} dot={false}>{ch.label}</Pill>
                        {!s.enabled && <Pill tone="neutral" dot={false}>Desativado</Pill>}
                        {presets && <span className="text-xs text-slate-500">via preset: {presets.join(', ')}</span>}
                      </div>
                      <p className="text-xs text-slate-500 mt-1 font-mono break-all">{s.precondition ? `Se ${s.precondition}` : 'Todos os equipamentos'}</p>
                      <ul className="mt-2 space-y-0.5">
                        {actions.slice(0, 5).map((a, i) => (
                          <li key={i} className={`text-xs font-mono break-all ${isProtectedPath(a.path) ? 'text-danger' : 'text-slate-600 dark:text-slate-400'}`}>
                            • {describeAction(a)}{isProtectedPath(a.path) && ' (bloqueado)'}
                          </li>
                        ))}
                        {actions.length > 5 && <li className="text-xs text-slate-400">+ {actions.length - 5} ação(ões)</li>}
                        {actions.length === 0 && <li className="text-xs text-slate-400">Sem ações</li>}
                      </ul>
                      {last && <p className="text-xs text-slate-400 mt-1.5">Última alteração feita {relativeTime(last.createdAt)}{last.status === 'FAILED' ? ' (falhou)' : ''}</p>}
                    </div>
                    {isAdmin && (
                      <div className="flex items-center gap-1">
                        <label className="relative inline-flex items-center cursor-pointer mr-2" title={s.enabled ? 'Desativar' : 'Ativar'}>
                          <input type="checkbox" checked={s.enabled} onChange={() => toggle(s)} className="sr-only peer" aria-label={`Script ${s.name} ativo`} />
                          <div className="w-10 h-5 bg-slate-200 dark:bg-slate-700 rounded-full peer peer-checked:bg-primary after:content-[''] after:absolute after:top-0.5 after:start-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-5" />
                        </label>
                        <button onClick={() => setEditing(s)} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label={`Editar ${s.name}`}><Edit2 size={15} /></button>
                        <button onClick={() => remove(s)} className="p-1.5 rounded-lg text-danger hover:bg-danger/10" aria-label={`Excluir ${s.name}`}><Trash2 size={15} /></button>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {editing && <ScriptForm initial={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </div>
  );
}
