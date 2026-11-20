import { useEffect, useState } from 'react';
import { Plus, FileJson, Edit2, Trash2, Check, X, RotateCcw } from 'lucide-react';
import api, { apiErrorMessage } from '../lib/api';
import { Button, Card, EmptyState, Field, Modal, PageHeader, Pill, Spinner, inputClass } from '../components/ui';
import { confirmDialog, toast } from '../stores/uiStore';

interface Entry { id: string; key: string; value: string; category: string; description: string | null }

const CATEGORIES: Record<string, string> = {
  general: 'Geral',
  cwmp: 'TR-069',
  device: 'Equipamentos',
  virtual: 'Parâmetros virtuais',
  ui: 'Interface',
};

/** Chaves conhecidas, com explicação em português. */
const KNOWN: Record<string, string> = {
  'acs.public.url': 'URL pública do ACS gravada nos equipamentos pelo auto-provisionamento',
  'cwmp.inform.interval': 'Intervalo de Inform (s) aplicado pelo auto-provisionamento',
  'cwmp.connectionRequestTimeout': 'Tempo máximo (ms) do connection request',
  'device.default.periodicInformEnable': 'Ativar Inform periódico no auto-provisionamento',
};

function NewEntry({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ key: '', value: '', category: 'general', description: '' });
  const [saving, setSaving] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post('/config', { ...form, key: form.key.trim(), description: form.description || undefined });
      toast.success('Configuração criada');
      onSaved();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Não foi possível criar'));
    }
    setSaving(false);
  };
  return (
    <Modal title="Nova configuração" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Chave" htmlFor="sc-key"><input id="sc-key" className={`${inputClass} font-mono`} value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} placeholder="ex.: cwmp.inform.interval" required autoFocus /></Field>
        <Field label="Valor" htmlFor="sc-value"><input id="sc-value" className={`${inputClass} font-mono`} value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} /></Field>
        <Field label="Categoria" htmlFor="sc-cat">
          <select id="sc-cat" className={inputClass} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
            {Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="Descrição" htmlFor="sc-desc"><input id="sc-desc" className={inputClass} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" loading={saving}>Criar</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function SystemConfig() {
  const [rows, setRows] = useState<Entry[]>([]);
  const [category, setCategory] = useState('');
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');

  const load = () => {
    setLoading(true);
    api.get('/config', { params: { category: category || undefined } })
      .then(({ data }) => setRows((data || []).filter((e: Entry) => e.category !== 'virtual')))
      .catch((err) => toast.error(apiErrorMessage(err, 'Não foi possível carregar')))
      .finally(() => setLoading(false));
  };
  useEffect(load, [category]);

  const save = async (e: Entry) => {
    try {
      await api.patch(`/config/${e.id}`, { value: editValue });
      toast.success(`${e.key} atualizado`);
      setEditingId(null);
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  };

  const remove = async (e: Entry) => {
    if (!(await confirmDialog({ title: 'Excluir configuração', message: `Excluir "${e.key}"? O sistema volta a usar o valor padrão.`, confirmLabel: 'Excluir', danger: true }))) return;
    try {
      await api.delete(`/config/${e.id}`);
      toast.success('Configuração excluída');
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  };

  const restore = async () => {
    if (!(await confirmDialog({ title: 'Restaurar padrões', message: 'Cria as configurações padrão que estiverem faltando. Valores existentes não são alterados.', confirmLabel: 'Restaurar' }))) return;
    try {
      await api.post('/config/seed', {});
      toast.success('Configurações padrão restauradas');
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Configuração avançada" subtitle="Valores internos usados pelo provisionamento automático. Credenciais TR-069 ficam em Configurações."
        actions={<>
          <Button icon={RotateCcw} onClick={restore}>Restaurar padrões</Button>
          <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>Nova configuração</Button>
        </>} />

      <Card padded={false}>
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap gap-2" role="group" aria-label="Filtrar por categoria">
          {[['', 'Todas'], ...Object.entries(CATEGORIES).filter(([k]) => k !== 'virtual')].map(([k, label]) => (
            <button key={k} onClick={() => setCategory(k)} aria-pressed={category === k}
              className={`px-3 py-1.5 rounded-lg text-sm font-semibold ${category === k ? 'bg-primary text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}>
              {label}
            </button>
          ))}
        </div>
        {loading ? <Spinner /> : rows.length === 0 ? (
          <EmptyState icon={FileJson} title="Nenhuma configuração" description="O sistema usa os valores padrão." action={<Button onClick={restore}>Restaurar padrões</Button>} />
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.map((e) => (
              <li key={e.id} className="flex flex-wrap items-start gap-3 px-5 py-3">
                <div className="flex-1 min-w-[260px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="text-sm font-mono font-semibold text-slate-900 dark:text-white">{e.key}</code>
                    <Pill tone="neutral" dot={false}>{CATEGORIES[e.category] || e.category}</Pill>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">{KNOWN[e.key] || e.description || ''}</p>
                  {editingId === e.id ? (
                    <div className="flex gap-2 mt-2">
                      <input value={editValue} onChange={(ev) => setEditValue(ev.target.value)} autoFocus aria-label={`Valor de ${e.key}`}
                        onKeyDown={(ev) => { if (ev.key === 'Enter') save(e); if (ev.key === 'Escape') setEditingId(null); }}
                        className={`${inputClass} font-mono text-xs`} />
                      <button onClick={() => save(e)} className="p-2 rounded-lg text-success hover:bg-success/10" aria-label="Salvar"><Check size={16} /></button>
                      <button onClick={() => setEditingId(null)} className="p-2 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Cancelar"><X size={16} /></button>
                    </div>
                  ) : (
                    <code className="block mt-1 text-xs font-mono text-slate-700 dark:text-slate-300 break-all">{e.value || <span className="text-slate-400">(vazio)</span>}</code>
                  )}
                </div>
                {editingId !== e.id && (
                  <div className="flex gap-1">
                    <button onClick={() => { setEditingId(e.id); setEditValue(e.value); }} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label={`Editar ${e.key}`}><Edit2 size={15} /></button>
                    <button onClick={() => remove(e)} className="p-1.5 rounded-lg text-danger hover:bg-danger/10" aria-label={`Excluir ${e.key}`}><Trash2 size={15} /></button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {creating && <NewEntry onClose={() => setCreating(false)} onSaved={() => { setCreating(false); load(); }} />}
    </div>
  );
}
