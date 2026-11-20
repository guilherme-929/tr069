import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { KeyRound, Eye, EyeOff, Check, X, ArrowLeft, LogOut } from 'lucide-react';
import api, { apiErrorMessage } from '../lib/api';
import { useAuthStore } from '../stores/authStore';

const MIN = 10;

const inputClass =
  'w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all pr-10';

function Rule({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <li className={`flex items-center gap-2 text-xs ${ok ? 'text-success' : 'text-slate-500'}`}>
      {ok ? <Check size={14} /> : <X size={14} className="text-slate-400" />}
      {children}
    </li>
  );
}

export default function ChangePassword() {
  const navigate = useNavigate();
  const { user, login, refreshToken, logout } = useAuthStore();
  const forced = !!user?.mustChangePassword;
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const rules = {
    length: next.length >= MIN,
    mixed: /[A-Za-z]/.test(next) && /[0-9]/.test(next),
    different: next.length > 0 && next !== current,
    match: next.length > 0 && next === confirm,
  };
  const valid = current.length > 0 && Object.values(rules).every(Boolean);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setSaving(true);
    setError('');
    try {
      const { data } = await api.post('/auth/change-password', { currentPassword: current, newPassword: next });
      // A troca encerra as outras sessões; esta recebe tokens novos.
      login(data.accessToken, data.refreshToken ?? refreshToken, data.user);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(apiErrorMessage(err, 'Não foi possível alterar a senha'));
    } finally {
      setSaving(false);
    }
  };

  const form = (
    <form onSubmit={submit} className="space-y-5">
      <div>
        <label htmlFor="cp-current" className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-2">
          {forced ? 'Senha temporária' : 'Senha atual'}
        </label>
        <input id="cp-current" type={show ? 'text' : 'password'} value={current} onChange={(e) => setCurrent(e.target.value)}
          autoComplete="current-password" className={inputClass} required autoFocus />
      </div>
      <div>
        <label htmlFor="cp-new" className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-2">Nova senha</label>
        <div className="relative">
          <input id="cp-new" type={show ? 'text' : 'password'} value={next} onChange={(e) => setNext(e.target.value)}
            autoComplete="new-password" className={inputClass} required />
          <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Ocultar senhas' : 'Mostrar senhas'}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
            {show ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
      </div>
      <div>
        <label htmlFor="cp-confirm" className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-2">Confirmar nova senha</label>
        <input id="cp-confirm" type={show ? 'text' : 'password'} value={confirm} onChange={(e) => setConfirm(e.target.value)}
          autoComplete="new-password" className={inputClass} required />
      </div>

      <ul className="space-y-1.5 p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl">
        <Rule ok={rules.length}>Pelo menos {MIN} caracteres</Rule>
        <Rule ok={rules.mixed}>Letras e números</Rule>
        <Rule ok={rules.different}>Diferente da senha atual</Rule>
        <Rule ok={rules.match}>Confirmação igual à nova senha</Rule>
      </ul>

      {error && (
        <div role="alert" className="p-3 bg-danger/10 border border-danger/20 rounded-xl text-sm text-danger font-medium">{error}</div>
      )}

      <button type="submit" disabled={!valid || saving}
        className="w-full py-3 bg-primary text-white rounded-xl font-semibold text-sm hover:opacity-90 transition-opacity disabled:opacity-40 shadow-lg shadow-primary/20">
        {saving ? 'Salvando...' : 'Alterar senha'}
      </button>
      <p className="text-xs text-slate-500 text-center">Ao alterar a senha, suas sessões em outros navegadores são encerradas.</p>
    </form>
  );

  if (forced) {
    // Primeiro acesso / senha redefinida: tela própria, sem o menu do sistema.
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-gradient-to-br from-slate-50 to-blue-50 dark:from-slate-950 dark:to-slate-900">
        <div className="w-full max-w-md">
          <div className="text-center mb-6">
            <div className="inline-flex items-center justify-center w-14 h-14 bg-primary rounded-2xl mb-4 shadow-lg shadow-primary/20">
              <KeyRound size={28} className="text-white" />
            </div>
            <h1 className="text-2xl font-black text-slate-900 dark:text-white">Defina sua senha</h1>
            <p className="text-sm text-slate-500 mt-2">
              Olá, {user?.name}. Você está usando uma senha temporária. Crie uma senha pessoal para continuar.
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 p-8">{form}</div>
          <button onClick={logout} className="mt-4 mx-auto flex items-center gap-2 text-sm text-slate-500 hover:text-slate-800 dark:hover:text-white">
            <LogOut size={16} /> Sair
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full">
      <div className="mb-6">
        <Link to="/dashboard" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-primary mb-2">
          <ArrowLeft size={14} /> Voltar
        </Link>
        <h1 className="text-2xl font-black text-slate-900 dark:text-white">Alterar minha senha</h1>
        <p className="text-sm text-slate-500 mt-1">{user?.email}</p>
      </div>
      <div className="max-w-md bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6">{form}</div>
    </div>
  );
}
