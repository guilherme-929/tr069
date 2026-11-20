import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Cpu, Edit2, Trash2, ShieldCheck, Info } from 'lucide-react';
import api, { apiErrorMessage } from '../lib/api';
import { Button, Card, EmptyState, Field, Modal, PageHeader, Pill, Spinner, inputClass } from '../components/ui';
import { confirmDialog, toast } from '../stores/uiStore';
import { useAuthStore } from '../stores/authStore';
import { dateTime, number } from '../lib/format';
import type { Tone } from '../lib/format';

const HOMOLOGATION: Record<string, { label: string; tone: Tone; help: string }> = {
  PENDING_REVIEW: { label: 'Aguardando revisão', tone: 'warning', help: 'Auto-provisionamento bloqueado até aprovar' },
  IN_TESTING: { label: 'Em teste', tone: 'info', help: 'Só equipamentos com a tag "homolog" recebem provisionamento' },
  APPROVED: { label: 'Aprovado', tone: 'success', help: 'Provisionamento automático liberado' },
  REJECTED: { label: 'Reprovado', tone: 'danger', help: 'Modelo não deve ser usado' },
};

interface Model {
  id: string; manufacturer: string; name: string; hwVersion?: string; dataModel: string; description?: string;
  homologationStatus: string; homologationNotes?: string; homologatedAt?: string;
  _count?: { devices: number; firmwares: number }; firmwares?: { id: string; version: string }[];
}

const EMPTY = { manufacturer: '', name: '', hwVersion: '', dataModel: 'TR-098', description: '' };

function ModelForm({ initial, onClose, onSaved }: { initial?: Model; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    manufacturer: initial?.manufacturer || '', name: initial?.name || '', hwVersion: initial?.hwVersion || '',
    dataModel: initial?.dataModel || EMPTY.dataModel, description: initial?.description || '',
  });
  const [saving, setSaving] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const body = { ...form, hwVersion: form.hwVersion || null, description: form.description || null };
      if (initial) await api.put(`/models/${initial.id}`, body);
      else await api.post('/models', body);
      toast.success(initial ? 'Modelo atualizado' : 'Modelo cadastrado');
      onSaved();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Não foi possível salvar o modelo'));
    }
    setSaving(false);
  };
  return (
    <Modal title={initial ? 'Editar modelo' : 'Novo modelo'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Fabricante" htmlFor="m-man" hint="Exatamente como o equipamento informa (ex.: ZTE, TP-Link)">
          <input id="m-man" className={inputClass} value={form.manufacturer} onChange={(e) => setForm({ ...form, manufacturer: e.target.value })} required autoFocus />
        </Field>
        <Field label="Modelo (ProductClass)" htmlFor="m-name" hint="ex.: F670L, XX230v">
          <input id="m-name" className={inputClass} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Versão de hardware" htmlFor="m-hw"><input id="m-hw" className={inputClass} value={form.hwVersion} onChange={(e) => setForm({ ...form, hwVersion: e.target.value })} /></Field>
          <Field label="Modelo de dados" htmlFor="m-dm">
            <select id="m-dm" className={inputClass} value={form.dataModel} onChange={(e) => setForm({ ...form, dataModel: e.target.value })}>
              <option value="TR-098">TR-098 (InternetGatewayDevice)</option>
              <option value="TR-181">TR-181 (Device)</option>
            </select>
          </Field>
        </div>
        <Field label="Observações" htmlFor="m-desc">
          <textarea id="m-desc" rows={2} className={inputClass} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" loading={saving}>{initial ? 'Salvar' : 'Cadastrar'}</Button>
        </div>
      </form>
    </Modal>
  );
}

function HomologationForm({ model, onClose, onSaved }: { model: Model; onClose: () => void; onSaved: () => void }) {
  const [status, setStatus] = useState(model.homologationStatus);
  const [notes, setNotes] = useState(model.homologationNotes || '');
  const [saving, setSaving] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post(`/models/${model.id}/homologation`, { status, notes: notes || undefined });
      toast.success('Homologação atualizada');
      onSaved();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Não foi possível atualizar a homologação'));
    }
    setSaving(false);
  };
  return (
    <Modal title={`Homologação — ${model.manufacturer} ${model.name}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1">Situação</legend>
          {Object.entries(HOMOLOGATION).map(([k, v]) => (
            <label key={k} className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer ${status === k ? 'border-primary bg-primary/5' : 'border-slate-200 dark:border-slate-700'}`}>
              <input type="radio" name="homolog" checked={status === k} onChange={() => setStatus(k)} className="mt-1" />
              <span><span className="text-sm font-semibold text-slate-900 dark:text-white">{v.label}</span><br /><span className="text-xs text-slate-500">{v.help}</span></span>
            </label>
          ))}
        </fieldset>
        <Field label="Observações" htmlFor="h-notes">
          <textarea id="h-notes" rows={2} className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="ex.: Wi-Fi e PPPoE testados no firmware V9.0.11" />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" loading={saving}>Salvar</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Models() {
  const role = useAuthStore((s) => s.user?.role);
  const canEdit = role === 'ADMIN' || role === 'TECHNICIAN';
  const isAdmin = role === 'ADMIN';
  const [rows, setRows] = useState<Model[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Model | 'new' | null>(null);
  const [homolog, setHomolog] = useState<Model | null>(null);

  const load = () => {
    setLoading(true);
    api.get('/models', { params: { limit: 200 } })
      .then(({ data }) => setRows(data.data || []))
      .catch((err) => toast.error(apiErrorMessage(err, 'Não foi possível carregar os modelos')))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const remove = async (m: Model) => {
    if (!(await confirmDialog({ title: 'Excluir modelo', message: `Excluir ${m.manufacturer} ${m.name}? Esta ação não pode ser desfeita.`, confirmLabel: 'Excluir', danger: true }))) return;
    try {
      await api.delete(`/models/${m.id}`);
      toast.success('Modelo excluído');
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  };

  const pending = rows.filter((m) => m.homologationStatus === 'PENDING_REVIEW' && (m._count?.devices || 0) > 0);

  return (
    <div className="space-y-5">
      <PageHeader title="Modelos" subtitle="Modelos de equipamento, modelo de dados e homologação"
        actions={canEdit && <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>Novo modelo</Button>} />

      {pending.length > 0 && (
        <div className="flex gap-3 p-4 rounded-xl border border-warning/30 bg-warning/10 text-sm text-slate-700 dark:text-slate-300" role="status">
          <Info size={18} className="text-warning shrink-0 mt-0.5" />
          <span>
            <strong>{pending.length} modelo(s) com equipamentos aguardando homologação</strong> ({pending.map((m) => m.name).join(', ')}).
            O provisionamento automático fica bloqueado nesses equipamentos até o modelo ser aprovado.
          </span>
        </div>
      )}

      <Card padded={false}>
        {loading ? <Spinner /> : rows.length === 0 ? (
          <EmptyState icon={Cpu} title="Nenhum modelo cadastrado" description="Modelos também são criados automaticamente quando um equipamento novo se conecta." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] font-bold text-slate-500 uppercase tracking-wider border-b border-slate-100 dark:border-slate-800">
                  <th className="px-4 py-3">Modelo</th>
                  <th className="px-4 py-3 hidden md:table-cell">Dados</th>
                  <th className="px-4 py-3">Homologação</th>
                  <th className="px-4 py-3 hidden lg:table-cell">Firmware recomendado</th>
                  <th className="px-4 py-3">Equipamentos</th>
                  {canEdit && <th className="px-4 py-3 w-32"><span className="sr-only">Ações</span></th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((m) => {
                  const h = HOMOLOGATION[m.homologationStatus] || { label: m.homologationStatus, tone: 'neutral' as Tone, help: '' };
                  return (
                    <tr key={m.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900 dark:text-white">{m.name}</p>
                        <p className="text-xs text-slate-500">{m.manufacturer}{m.hwVersion ? ` · HW ${m.hwVersion}` : ''}</p>
                      </td>
                      <td className="px-4 py-3 hidden md:table-cell font-mono text-xs text-slate-500">{m.dataModel}</td>
                      <td className="px-4 py-3" title={[h.help, m.homologatedAt && `Atualizado em ${dateTime(m.homologatedAt)}`].filter(Boolean).join(' · ')}>
                        <Pill tone={h.tone}>{h.label}</Pill>
                      </td>
                      <td className="px-4 py-3 hidden lg:table-cell font-mono text-xs text-slate-500">
                        {m.firmwares?.[0]?.version || <Link to="/firmware" className="font-sans text-primary hover:underline">Cadastrar</Link>}
                      </td>
                      <td className="px-4 py-3">
                        {m._count?.devices ? <Link to={`/devices?model=${m.id}`} className="font-semibold text-primary">{number(m._count.devices)}</Link> : <span className="text-slate-400">0</span>}
                      </td>
                      {canEdit && (
                        <td className="px-4 py-3">
                          <div className="flex justify-end gap-1">
                            <button onClick={() => setHomolog(m)} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" title="Homologação" aria-label={`Homologação de ${m.name}`}><ShieldCheck size={15} /></button>
                            <button onClick={() => setEditing(m)} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" title="Editar" aria-label={`Editar ${m.name}`}><Edit2 size={15} /></button>
                            {isAdmin && <button onClick={() => remove(m)} className="p-1.5 rounded-lg text-danger hover:bg-danger/10" title="Excluir" aria-label={`Excluir ${m.name}`}><Trash2 size={15} /></button>}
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
      </Card>

      {editing && <ModelForm initial={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {homolog && <HomologationForm model={homolog} onClose={() => setHomolog(null)} onSaved={() => { setHomolog(null); load(); }} />}
    </div>
  );
}
