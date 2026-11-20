import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Search, Users, Edit2, Trash2 } from 'lucide-react';
import api, { apiErrorMessage } from '../lib/api';
import { Button, Card, EmptyState, Field, Modal, PageHeader, Pill, Spinner, inputClass } from '../components/ui';
import { confirmDialog, toast } from '../stores/uiStore';
import { useAuthStore } from '../stores/authStore';
import { number } from '../lib/format';

interface Client {
  id: string; name: string; document?: string; contract?: string; email?: string; phone?: string; plan?: string;
  isActive: boolean; _count?: { devices: number };
}

const EMPTY = { name: '', document: '', contract: '', email: '', phone: '', plan: '' };

function ClientForm({ initial, onClose, onSaved }: { initial?: Client; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ ...EMPTY, ...Object.fromEntries(Object.entries(initial || {}).filter(([k]) => k in EMPTY).map(([k, v]) => [k, v ?? ''])) });
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const body = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, String(v).trim() || null]));
      if (initial) await api.put(`/clients/${initial.id}`, body);
      else await api.post('/clients', body);
      toast.success(initial ? 'Cliente atualizado' : 'Cliente cadastrado');
      onSaved();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Não foi possível salvar o cliente'));
    }
    setSaving(false);
  };

  return (
    <Modal title={initial ? 'Editar cliente' : 'Novo cliente'} onClose={onClose} wide>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Field label="Nome" htmlFor="c-name"><input id="c-name" className={inputClass} value={form.name} onChange={set('name')} required autoFocus /></Field></div>
        <Field label="CPF / CNPJ" htmlFor="c-doc"><input id="c-doc" className={inputClass} value={form.document} onChange={set('document')} /></Field>
        <Field label="Contrato" htmlFor="c-contract"><input id="c-contract" className={inputClass} value={form.contract} onChange={set('contract')} /></Field>
        <Field label="E-mail" htmlFor="c-email"><input id="c-email" type="email" className={inputClass} value={form.email} onChange={set('email')} /></Field>
        <Field label="Telefone" htmlFor="c-phone"><input id="c-phone" className={inputClass} value={form.phone} onChange={set('phone')} /></Field>
        <div className="sm:col-span-2"><Field label="Plano" htmlFor="c-plan"><input id="c-plan" className={inputClass} value={form.plan} onChange={set('plan')} placeholder="ex.: Fibra 500 Mb" /></Field></div>
        <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" loading={saving}>{initial ? 'Salvar' : 'Cadastrar'}</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Clients() {
  const isAdmin = useAuthStore((s) => s.user?.role === 'ADMIN');
  const [rows, setRows] = useState<Client[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Client | 'new' | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setSearch(input.trim()), 350);
    return () => clearTimeout(t);
  }, [input]);

  const load = () => {
    setLoading(true);
    api.get('/clients', { params: { search: search || undefined, limit: 100 } })
      .then(({ data }) => { setRows(data.data || []); setTotal(data.total || 0); })
      .catch((err) => toast.error(apiErrorMessage(err, 'Não foi possível carregar os clientes')))
      .finally(() => setLoading(false));
  };
  useEffect(load, [search]);

  const remove = async (c: Client) => {
    if (!(await confirmDialog({ title: 'Excluir cliente', message: `Excluir ${c.name}? Esta ação não pode ser desfeita.`, confirmLabel: 'Excluir', danger: true }))) return;
    try {
      await api.delete(`/clients/${c.id}`);
      toast.success('Cliente excluído');
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Clientes" subtitle={`${number(total)} cliente(s)`}
        actions={isAdmin && <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>Novo cliente</Button>} />

      <Card padded={false}>
        <div className="p-4 border-b border-slate-100 dark:border-slate-800">
          <div className="relative max-w-md">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Nome, CPF/CNPJ ou contrato" aria-label="Buscar cliente"
              className={`${inputClass} pl-9`} />
          </div>
        </div>
        {loading ? <Spinner /> : rows.length === 0 ? (
          <EmptyState icon={Users} title={search ? 'Nenhum cliente encontrado' : 'Nenhum cliente cadastrado'}
            action={isAdmin && !search && <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>Cadastrar cliente</Button>} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] font-bold text-slate-500 uppercase tracking-wider border-b border-slate-100 dark:border-slate-800">
                  <th className="px-4 py-3">Cliente</th>
                  <th className="px-4 py-3 hidden md:table-cell">CPF / CNPJ</th>
                  <th className="px-4 py-3 hidden md:table-cell">Contrato</th>
                  <th className="px-4 py-3">Plano</th>
                  <th className="px-4 py-3">Equipamentos</th>
                  {isAdmin && <th className="px-4 py-3 w-24"><span className="sr-only">Ações</span></th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900 dark:text-white">{c.name}</p>
                      <p className="text-xs text-slate-500">{[c.email, c.phone].filter(Boolean).join(' · ') || '—'}</p>
                    </td>
                    <td className="px-4 py-3 hidden md:table-cell font-mono text-xs text-slate-500">{c.document || '—'}</td>
                    <td className="px-4 py-3 hidden md:table-cell text-slate-500">{c.contract || '—'}</td>
                    <td className="px-4 py-3">{c.plan ? <Pill tone="info" dot={false}>{c.plan}</Pill> : <span className="text-slate-400">—</span>}</td>
                    <td className="px-4 py-3">
                      {c._count?.devices
                        ? <Link to={`/devices?client=${c.id}`} className="text-primary font-semibold">{c._count.devices}</Link>
                        : <span className="text-slate-400">0</span>}
                    </td>
                    {isAdmin && (
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1">
                          <button onClick={() => setEditing(c)} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label={`Editar ${c.name}`}><Edit2 size={15} /></button>
                          <button onClick={() => remove(c)} className="p-1.5 rounded-lg text-danger hover:bg-danger/10" aria-label={`Excluir ${c.name}`}><Trash2 size={15} /></button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {editing && (
        <ClientForm initial={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); }} />
      )}
    </div>
  );
}
