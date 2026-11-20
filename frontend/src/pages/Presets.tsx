import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, GitBranch, Edit2, Trash2, ArrowRight, AlertTriangle } from 'lucide-react';
import api, { apiErrorMessage } from '../lib/api';
import { Button, Card, EmptyState, Field, Modal, PageHeader, Pill, Spinner, inputClass } from '../components/ui';
import { confirmDialog, toast } from '../stores/uiStore';
import { useAuthStore } from '../stores/authStore';
import { CHANNELS, Script } from '../lib/scripts';

function PresetForm({ initial, scripts, onClose, onSaved }: { initial?: Script; scripts: Script[]; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(initial?.name || '');
  const [channel, setChannel] = useState(initial?.channel || 'inform');
  const [precondition, setPrecondition] = useState(initial?.precondition || '');
  const [target, setTarget] = useState(initial?.script || scripts[0]?.name || '');
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const body = { name: name.trim(), type: 'preset', channel, precondition: precondition.trim() || null, script: target, actions: null, enabled };
      if (initial) await api.patch(`/scripts/${initial.id}`, body);
      else await api.post('/scripts', body);
      toast.success(initial ? 'Preset atualizado' : 'Preset criado');
      onSaved();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Não foi possível salvar o preset'));
    }
    setSaving(false);
  };

  return (
    <Modal title={initial ? `Editar preset "${initial.name}"` : 'Novo preset'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Nome" htmlFor="p-name"><input id="p-name" className={inputClass} value={name} onChange={(e) => setName(e.target.value)} required autoFocus /></Field>
        <Field label="Quando avaliar" htmlFor="p-channel" hint={CHANNELS[channel]?.help}>
          <select id="p-channel" className={inputClass} value={channel} onChange={(e) => setChannel(e.target.value)}>
            {Object.entries(CHANNELS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </Field>
        <Field label="Condição" htmlFor="p-pre" hint={<>Ex.: <code className="font-mono">Tags.reboot IS NOT NULL</code>. Em branco = todos. Condição inválida = não executa.</>}>
          <input id="p-pre" className={`${inputClass} font-mono text-xs`} value={precondition} onChange={(e) => setPrecondition(e.target.value)} />
        </Field>
        <Field label="Executar o script" htmlFor="p-target">
          <select id="p-target" className={inputClass} value={target} onChange={(e) => setTarget(e.target.value)} required>
            {scripts.map((s) => <option key={s.id} value={s.name}>{s.name}{s.enabled ? '' : ' (desativado)'}</option>)}
          </select>
        </Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Preset ativo</label>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" loading={saving} disabled={!target}>{initial ? 'Salvar' : 'Criar preset'}</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Presets() {
  const isAdmin = useAuthStore((s) => s.user?.role === 'ADMIN');
  const [all, setAll] = useState<Script[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Script | 'new' | null>(null);

  const load = () => {
    setLoading(true);
    api.get('/scripts')
      .then(({ data }) => setAll(data || []))
      .catch((err) => toast.error(apiErrorMessage(err, 'Não foi possível carregar os presets')))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const presets = all.filter((s) => s.type === 'preset');
  const scripts = all.filter((s) => s.type === 'provision');
  const byName = new Map(scripts.map((s) => [s.name, s]));

  const toggle = async (p: Script) => {
    try {
      await api.patch(`/scripts/${p.id}`, { enabled: !p.enabled });
      toast.success(p.enabled ? `Preset "${p.name}" desativado` : `Preset "${p.name}" ativado`);
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  };

  const remove = async (p: Script) => {
    if (!(await confirmDialog({ title: 'Excluir preset', message: `Excluir "${p.name}"? O script vinculado deixa de ser acionado por esta regra.`, confirmLabel: 'Excluir', danger: true }))) return;
    try {
      await api.delete(`/scripts/${p.id}`);
      toast.success('Preset excluído');
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Presets" subtitle="Regras que decidem quais scripts rodam em quais equipamentos"
        actions={isAdmin && <Button variant="primary" icon={Plus} onClick={() => setEditing('new')} disabled={!scripts.length}>Novo preset</Button>} />

      <Card padded={false}>
        {loading ? <Spinner /> : presets.length === 0 ? (
          <EmptyState icon={GitBranch} title="Nenhum preset" description="Scripts sem preset rodam direto pela condição deles." />
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {presets.map((p) => {
              const ch = CHANNELS[p.channel] || { label: p.channel, tone: 'neutral' as const };
              const target = p.script ? byName.get(p.script) : undefined;
              return (
                <li key={p.id} className={`flex flex-wrap items-center gap-3 px-5 py-4 ${p.enabled ? '' : 'opacity-60'}`}>
                  <div className="flex-1 min-w-[240px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white">{p.name}</span>
                      <Pill tone={ch.tone} dot={false}>{ch.label}</Pill>
                      {!p.enabled && <Pill tone="neutral" dot={false}>Desativado</Pill>}
                    </div>
                    <p className="text-xs mt-1 flex flex-wrap items-center gap-1.5">
                      <code className="font-mono text-slate-500 break-all">{p.precondition || 'Todos os equipamentos'}</code>
                      <ArrowRight size={12} className="text-slate-400" />
                      {target ? (
                        <Link to="/provisions" className="font-semibold text-primary hover:underline">{target.name}{!target.enabled && ' (script desativado)'}</Link>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-danger"><AlertTriangle size={12} /> script "{p.script}" não existe</span>
                      )}
                    </p>
                  </div>
                  {isAdmin && (
                    <div className="flex items-center gap-1">
                      <label className="relative inline-flex items-center cursor-pointer mr-2" title={p.enabled ? 'Desativar' : 'Ativar'}>
                        <input type="checkbox" checked={p.enabled} onChange={() => toggle(p)} className="sr-only peer" aria-label={`Preset ${p.name} ativo`} />
                        <div className="w-10 h-5 bg-slate-200 dark:bg-slate-700 rounded-full peer peer-checked:bg-primary after:content-[''] after:absolute after:top-0.5 after:start-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-5" />
                      </label>
                      <button onClick={() => setEditing(p)} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label={`Editar ${p.name}`}><Edit2 size={15} /></button>
                      <button onClick={() => remove(p)} className="p-1.5 rounded-lg text-danger hover:bg-danger/10" aria-label={`Excluir ${p.name}`}><Trash2 size={15} /></button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {editing && <PresetForm initial={editing === 'new' ? undefined : editing} scripts={scripts} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </div>
  );
}
