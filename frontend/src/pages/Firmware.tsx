import { useEffect, useState } from 'react';
import { Plus, HardDrive, Edit2, Trash2, ExternalLink } from 'lucide-react';
import api, { apiErrorMessage } from '../lib/api';
import { Button, Card, EmptyState, Field, Modal, PageHeader, Pill, Spinner, inputClass } from '../components/ui';
import { confirmDialog, toast } from '../stores/uiStore';
import { useAuthStore } from '../stores/authStore';
import { dateTime, number } from '../lib/format';
import type { Tone } from '../lib/format';

const STATUS: Record<string, { label: string; tone: Tone; help: string }> = {
  LATEST: { label: 'Recomendado', tone: 'success', help: 'Usado por "Atualizar firmware" nos equipamentos do modelo' },
  STABLE: { label: 'Estável', tone: 'info', help: 'Versão aprovada, mas não é a recomendada' },
  BETA: { label: 'Beta', tone: 'warning', help: 'Em teste' },
  DEPRECATED: { label: 'Descontinuado', tone: 'neutral', help: 'Não deve mais ser instalado' },
};

interface Fw {
  id: string; version: string; changelog?: string; status: string; fileName?: string; fileSize?: number; filePath?: string;
  modelId: string; createdAt: string; model?: { id: string; name: string; manufacturer: string }; _count?: { devices: number };
}

function FirmwareForm({ initial, models, onClose, onSaved }: { initial?: Fw; models: any[]; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    modelId: initial?.modelId || models[0]?.id || '', version: initial?.version || '', status: initial?.status || 'STABLE',
    filePath: initial?.filePath || '', fileName: initial?.fileName || '', changelog: initial?.changelog || '',
  });
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const fileName = form.fileName || (form.filePath ? decodeURIComponent(form.filePath.split('/').pop() || '') : '');
      const body = { ...form, fileName: fileName || null, changelog: form.changelog || null, filePath: form.filePath || null };
      if (initial) await api.put(`/firmware/${initial.id}`, body);
      else await api.post('/firmware', body);
      toast.success(initial ? 'Firmware atualizado' : 'Firmware cadastrado');
      onSaved();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Não foi possível salvar o firmware'));
    }
    setSaving(false);
  };

  return (
    <Modal title={initial ? 'Editar firmware' : 'Cadastrar firmware'} onClose={onClose} wide>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <Field label="Modelo" htmlFor="f-model">
          <select id="f-model" className={inputClass} value={form.modelId} onChange={set('modelId')} required disabled={!!initial}>
            {models.map((m) => <option key={m.id} value={m.id}>{m.manufacturer} {m.name}</option>)}
          </select>
        </Field>
        <Field label="Versão" htmlFor="f-version" hint="Exatamente como o equipamento informa (SoftwareVersion)">
          <input id="f-version" className={`${inputClass} font-mono`} value={form.version} onChange={set('version')} required autoFocus={!initial} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="URL do arquivo" htmlFor="f-url"
            hint="Endereço http(s) de onde o ACS baixa a imagem. O ACS publica o arquivo e o equipamento baixa do servidor de arquivos (porta 7567).">
            <input id="f-url" type="url" className={`${inputClass} font-mono`} value={form.filePath} onChange={set('filePath')} placeholder="https://fornecedor.com/firmware/F670L_V9.0.12.bin" />
          </Field>
        </div>
        <Field label="Situação" htmlFor="f-status" hint={STATUS[form.status]?.help}>
          <select id="f-status" className={inputClass} value={form.status} onChange={set('status')}>
            {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </Field>
        <Field label="Nome do arquivo" htmlFor="f-name" hint="Opcional — deduzido da URL">
          <input id="f-name" className={`${inputClass} font-mono`} value={form.fileName} onChange={set('fileName')} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Notas da versão" htmlFor="f-notes">
            <textarea id="f-notes" rows={3} className={inputClass} value={form.changelog} onChange={set('changelog')} />
          </Field>
        </div>
        <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" loading={saving} disabled={!form.modelId}>{initial ? 'Salvar' : 'Cadastrar'}</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Firmware() {
  const role = useAuthStore((s) => s.user?.role);
  const canEdit = role === 'ADMIN' || role === 'TECHNICIAN';
  const isAdmin = role === 'ADMIN';
  const [rows, setRows] = useState<Fw[]>([]);
  const [models, setModels] = useState<any[]>([]);
  const [modelFilter, setModelFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Fw | 'new' | null>(null);

  const load = () => {
    setLoading(true);
    api.get('/firmware', { params: { limit: 200, modelId: modelFilter || undefined } })
      .then(({ data }) => setRows(data.data || []))
      .catch((err) => toast.error(apiErrorMessage(err, 'Não foi possível carregar os firmwares')))
      .finally(() => setLoading(false));
  };
  useEffect(load, [modelFilter]);
  useEffect(() => {
    api.get('/models', { params: { limit: 200 } }).then(({ data }) => setModels(data.data || [])).catch(() => undefined);
  }, []);

  const remove = async (f: Fw) => {
    if (!(await confirmDialog({ title: 'Excluir firmware', message: `Excluir a versão ${f.version}?`, confirmLabel: 'Excluir', danger: true }))) return;
    try {
      await api.delete(`/firmware/${f.id}`);
      toast.success('Firmware excluído');
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Firmware" subtitle='Versões por modelo. A versão "Recomendado" é a usada em "Atualizar firmware".'
        actions={canEdit && <Button variant="primary" icon={Plus} onClick={() => setEditing('new')} disabled={!models.length}
          title={!models.length ? 'Cadastre um modelo primeiro' : undefined}>Cadastrar firmware</Button>} />

      <Card padded={false}>
        <div className="p-4 border-b border-slate-100 dark:border-slate-800">
          <select value={modelFilter} onChange={(e) => setModelFilter(e.target.value)} aria-label="Filtrar por modelo"
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm">
            <option value="">Todos os modelos</option>
            {models.map((m) => <option key={m.id} value={m.id}>{m.manufacturer} {m.name}</option>)}
          </select>
        </div>
        {loading ? <Spinner /> : rows.length === 0 ? (
          <EmptyState icon={HardDrive} title="Nenhum firmware cadastrado"
            description="Cadastre a URL da imagem e marque como Recomendado para atualizar equipamentos pelo painel." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] font-bold text-slate-500 uppercase tracking-wider border-b border-slate-100 dark:border-slate-800">
                  <th className="px-4 py-3">Versão</th>
                  <th className="px-4 py-3">Modelo</th>
                  <th className="px-4 py-3">Situação</th>
                  <th className="px-4 py-3 hidden lg:table-cell">Arquivo</th>
                  <th className="px-4 py-3 hidden md:table-cell">Cadastrado</th>
                  {canEdit && <th className="px-4 py-3 w-24"><span className="sr-only">Ações</span></th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((f) => {
                  const st = STATUS[f.status] || { label: f.status, tone: 'neutral' as Tone };
                  return (
                    <tr key={f.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="px-4 py-3">
                        <p className="font-mono font-semibold text-slate-900 dark:text-white">{f.version}</p>
                        {f.changelog && <p className="text-xs text-slate-500 line-clamp-1 max-w-xs">{f.changelog}</p>}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{f.model ? `${f.model.manufacturer} ${f.model.name}` : '—'}</td>
                      <td className="px-4 py-3"><Pill tone={st.tone}>{st.label}</Pill></td>
                      <td className="px-4 py-3 hidden lg:table-cell">
                        {f.filePath
                          ? <a href={f.filePath} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-xs text-primary hover:underline max-w-[240px] truncate">{f.fileName || f.filePath}<ExternalLink size={11} /></a>
                          : <span className="text-xs text-warning">Sem URL — não pode ser instalado</span>}
                      </td>
                      <td className="px-4 py-3 hidden md:table-cell text-slate-500 whitespace-nowrap">{dateTime(f.createdAt)}</td>
                      {canEdit && (
                        <td className="px-4 py-3">
                          <div className="flex justify-end gap-1">
                            <button onClick={() => setEditing(f)} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label={`Editar ${f.version}`}><Edit2 size={15} /></button>
                            {isAdmin && <button onClick={() => remove(f)} className="p-1.5 rounded-lg text-danger hover:bg-danger/10" aria-label={`Excluir ${f.version}`}><Trash2 size={15} /></button>}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {rows.length > 0 && <p className="px-4 py-3 text-xs text-slate-500 border-t border-slate-100 dark:border-slate-800">{number(rows.length)} versão(ões)</p>}
      </Card>

      {editing && <FirmwareForm initial={editing === 'new' ? undefined : editing} models={models} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </div>
  );
}
