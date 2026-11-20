import { useEffect, useState } from 'react';
import { UserPlus, KeyRound, LogOut, Copy, Check, X, ShieldCheck, Loader2 } from 'lucide-react';
import api, { apiErrorMessage } from '../lib/api';
import { useAuthStore } from '../stores/authStore';
import { confirmDialog } from '../stores/uiStore';

type Role = 'ADMIN' | 'TECHNICIAN' | 'OPERATOR' | 'READONLY';

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  isActive: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export const ROLE_LABEL: Record<Role, string> = {
  ADMIN: 'Administrador',
  TECHNICIAN: 'Técnico',
  OPERATOR: 'Operador',
  READONLY: 'Somente leitura',
};

const ROLE_HELP: Record<Role, string> = {
  ADMIN: 'Acesso total, inclusive usuários e credenciais do ACS',
  TECHNICIAN: 'Opera equipamentos: Wi-Fi, reboot, firmware, provisionamento',
  OPERATOR: 'Consulta e ações básicas de atendimento',
  READONLY: 'Apenas visualização',
};

const ROLES = Object.keys(ROLE_LABEL) as Role[];

const input =
  'w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:ring-2 focus:ring-primary/20 outline-none';

function fmt(date: string | null) {
  if (!date) return 'Nunca';
  return new Date(date).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

function TemporaryPassword({ email, password, onClose }: { email: string; password: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(password).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <Modal title="Senha temporária" onClose={onClose}>
      <p className="text-sm text-slate-600 dark:text-slate-400">
        Envie esta senha para <strong className="text-slate-900 dark:text-white">{email}</strong> por um canal seguro.
        Ela <strong>não será exibida novamente</strong>, e a troca será exigida no primeiro acesso.
      </p>
      <div className="mt-4 flex items-center gap-2">
        <code className="flex-1 px-4 py-3 bg-slate-100 dark:bg-slate-800 rounded-xl font-mono text-base tracking-wider select-all text-slate-900 dark:text-white">
          {password}
        </code>
        <button onClick={copy} className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800" aria-label="Copiar senha">
          {copied ? <Check size={18} className="text-success" /> : <Copy size={18} />}
        </button>
      </div>
      <div className="mt-6 flex justify-end">
        <button onClick={onClose} className="px-5 py-2.5 bg-primary text-white rounded-xl text-sm font-bold hover:opacity-90">Concluir</button>
      </div>
    </Modal>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50" role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">{title}</h2>
          <button onClick={onClose} className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white" aria-label="Fechar"><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

function CreateUser({ onCreated, onClose }: { onCreated: (email: string, temp?: string) => void; onClose: () => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('OPERATOR');
  const [mode, setMode] = useState<'generate' | 'manual'>('generate');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const { data } = await api.post('/users', { name, email, role, ...(mode === 'manual' && { password }) });
      onCreated(email, data.temporaryPassword);
    } catch (err) {
      setError(apiErrorMessage(err, 'Não foi possível criar o usuário'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="Novo usuário" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label htmlFor="nu-name" className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Nome</label>
          <input id="nu-name" className={input} value={name} onChange={(e) => setName(e.target.value)} required minLength={2} autoFocus />
        </div>
        <div>
          <label htmlFor="nu-email" className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">E-mail (login)</label>
          <input id="nu-email" type="email" className={input} value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div>
          <label htmlFor="nu-role" className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Perfil</label>
          <select id="nu-role" className={input} value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
          <p className="text-xs text-slate-500 mt-1">{ROLE_HELP[role]}</p>
        </div>
        <fieldset>
          <legend className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Senha inicial</legend>
          <div className="flex gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="radio" checked={mode === 'generate'} onChange={() => setMode('generate')} /> Gerar automaticamente</label>
            <label className="flex items-center gap-2"><input type="radio" checked={mode === 'manual'} onChange={() => setMode('manual')} /> Definir agora</label>
          </div>
          {mode === 'manual' && (
            <input type="password" className={`${input} mt-2`} value={password} onChange={(e) => setPassword(e.target.value)}
              placeholder="Mínimo 10 caracteres, letras e números" autoComplete="new-password" required minLength={10} aria-label="Senha inicial" />
          )}
          <p className="text-xs text-slate-500 mt-1">O usuário deverá trocar a senha no primeiro acesso.</p>
        </fieldset>
        {error && <div role="alert" className="p-3 bg-danger/10 border border-danger/20 rounded-xl text-sm text-danger font-medium">{error}</div>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2.5 rounded-xl text-sm font-semibold text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800">Cancelar</button>
          <button type="submit" disabled={saving} className="px-5 py-2.5 bg-primary text-white rounded-xl text-sm font-bold hover:opacity-90 disabled:opacity-40">
            {saving ? 'Criando...' : 'Criar usuário'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export default function Users() {
  const me = useAuthStore((s) => s.user);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [creating, setCreating] = useState(false);
  const [temp, setTemp] = useState<{ email: string; password: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = async () => {
    try {
      const { data } = await api.get('/users');
      setUsers(data);
      setError('');
    } catch (err) {
      setError(apiErrorMessage(err, 'Não foi possível carregar os usuários'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const act = async (id: string, fn: () => Promise<void>) => {
    setBusy(id);
    setNotice('');
    setError('');
    try {
      await fn();
      await load();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const update = (u: UserRow, data: Partial<Pick<UserRow, 'role' | 'isActive'>>) =>
    act(u.id, async () => {
      await api.patch(`/users/${u.id}`, data);
      setNotice(`${u.name} atualizado.`);
    });

  const resetPassword = async (u: UserRow) => {
    if (!(await confirmDialog({ title: 'Redefinir senha', message: `Gerar uma nova senha temporária para ${u.name}?
As sessões abertas desse usuário serão encerradas.`, confirmLabel: 'Gerar nova senha' }))) return;
    act(u.id, async () => {
      const { data } = await api.post(`/users/${u.id}/reset-password`, {});
      setTemp({ email: u.email, password: data.temporaryPassword });
    });
  };

  const revoke = async (u: UserRow) => {
    if (!(await confirmDialog({ title: 'Encerrar sessões', message: `Encerrar todas as sessões de ${u.name}? Será preciso entrar novamente.`, confirmLabel: 'Encerrar sessões' }))) return;
    act(u.id, async () => {
      await api.post(`/users/${u.id}/revoke-sessions`, {});
      setNotice(`Sessões de ${u.name} encerradas.`);
    });
  };

  return (
    <div className="h-full">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 dark:text-white">Usuários</h1>
          <p className="text-sm text-slate-500 mt-1">Quem acessa o painel e o que cada um pode fazer</p>
        </div>
        <button onClick={() => setCreating(true)} className="flex items-center gap-2 px-4 py-2.5 bg-primary text-white rounded-xl text-sm font-bold hover:opacity-90">
          <UserPlus size={16} /> Novo usuário
        </button>
      </div>

      {error && <div role="alert" className="mb-4 p-3 bg-danger/10 border border-danger/20 rounded-xl text-sm text-danger font-medium">{error}</div>}
      {notice && <div role="status" className="mb-4 p-3 bg-success/10 border border-success/20 rounded-xl text-sm text-success font-medium">{notice}</div>}

      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wider text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <th className="px-4 py-3 font-semibold">Usuário</th>
              <th className="px-4 py-3 font-semibold">Perfil</th>
              <th className="px-4 py-3 font-semibold">Situação</th>
              <th className="px-4 py-3 font-semibold">Último acesso</th>
              <th className="px-4 py-3 font-semibold text-right">Ações</th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-500"><Loader2 size={18} className="inline animate-spin mr-2" />Carregando...</td></tr>
            )}
            {!loading && users.length === 0 && (
              <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-500">Nenhum usuário.</td></tr>
            )}
            {users.map((u) => {
              const isMe = u.id === me?.id;
              return (
                <tr key={u.id} className={`border-b last:border-0 border-slate-100 dark:border-slate-800 ${u.isActive ? '' : 'opacity-60'}`}>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900 dark:text-white">{u.name}{isMe && <span className="ml-2 text-xs text-primary">(você)</span>}</div>
                    <div className="text-xs text-slate-500">{u.email}</div>
                  </td>
                  <td className="px-4 py-3">
                    <select value={u.role} disabled={isMe || busy === u.id} onChange={(e) => update(u, { role: e.target.value as Role })}
                      className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm disabled:opacity-60"
                      aria-label={`Perfil de ${u.name}`} title={ROLE_HELP[u.role]}>
                      {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                    </select>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-col gap-1 items-start">
                      <button disabled={isMe || busy === u.id} onClick={() => update(u, { isActive: !u.isActive })}
                        className={`px-2 py-0.5 rounded-full text-xs font-bold disabled:cursor-not-allowed ${u.isActive ? 'bg-success/10 text-success' : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'}`}
                        title={isMe ? 'Você não pode desativar o seu usuário' : u.isActive ? 'Clique para desativar' : 'Clique para reativar'}>
                        {u.isActive ? 'Ativo' : 'Desativado'}
                      </button>
                      {u.mustChangePassword && <span className="text-xs text-warning font-medium">Senha temporária</span>}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">{fmt(u.lastLoginAt)}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      <button onClick={() => resetPassword(u)} disabled={busy === u.id || isMe}
                        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                        title={isMe ? 'Use “Alterar minha senha”' : 'Gerar nova senha temporária'}>
                        <KeyRound size={14} /> Redefinir senha
                      </button>
                      <button onClick={() => revoke(u)} disabled={busy === u.id}
                        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                        title="Desconectar este usuário de todos os navegadores">
                        <LogOut size={14} /> Encerrar sessões
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {ROLES.map((r) => (
          <div key={r} className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white"><ShieldCheck size={14} className="text-primary" />{ROLE_LABEL[r]}</div>
            <p className="text-xs text-slate-500 mt-1">{ROLE_HELP[r]}</p>
          </div>
        ))}
      </div>

      {creating && (
        <CreateUser
          onClose={() => setCreating(false)}
          onCreated={(email, password) => {
            setCreating(false);
            if (password) setTemp({ email, password });
            else setNotice(`Usuário ${email} criado. A senha deverá ser trocada no primeiro acesso.`);
            load();
          }}
        />
      )}
      {temp && <TemporaryPassword email={temp.email} password={temp.password} onClose={() => setTemp(null)} />}
    </div>
  );
}
