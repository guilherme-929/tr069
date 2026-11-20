import { useEffect, useState } from 'react';
import { Save, Wifi, KeyRound, Eye, EyeOff, RefreshCw, Copy, Check, ShieldAlert, LogOut, AlertTriangle } from 'lucide-react';
import api, { apiErrorMessage } from '../lib/api';
import { useAuthStore } from '../stores/authStore';
import { confirmDialog } from '../stores/uiStore';

const input =
  'w-full px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono focus:ring-2 focus:ring-primary/20 outline-none';
const card = 'bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6';

// Mesmas regras do backend: caracteres aceitos pela maioria das CPEs.
const USER_RE = /^[A-Za-z0-9._@-]{3,64}$/;
const PASS_RE = /^[A-Za-z0-9._@-]{12,64}$/;

function generatePassword(length = 24) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

function Feedback({ msg }: { msg: { ok: boolean; text: string } | null }) {
  if (!msg) return null;
  return (
    <span role={msg.ok ? 'status' : 'alert'} className={`text-sm font-medium ${msg.ok ? 'text-success' : 'text-danger'}`}>
      {msg.text}
    </span>
  );
}

function CardHeader({ icon: Icon, title, subtitle, tone = 'primary' }: { icon: any; title: string; subtitle: string; tone?: 'primary' | 'danger' }) {
  return (
    <div className="flex items-center gap-3 mb-6">
      <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${tone === 'danger' ? 'bg-danger/10' : 'bg-primary/10'}`}>
        <Icon size={20} className={tone === 'danger' ? 'text-danger' : 'text-primary'} />
      </div>
      <div>
        <h3 className="text-base font-bold text-slate-900 dark:text-white">{title}</h3>
        <p className="text-xs text-slate-500">{subtitle}</p>
      </div>
    </div>
  );
}

function CopyField({ label, value, secret }: { label: string; value: string; secret?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [show, setShow] = useState(!secret);
  return (
    <div className="flex items-center gap-2 py-1.5">
      <span className="w-20 shrink-0 text-xs font-semibold text-slate-500">{label}</span>
      <code className="flex-1 min-w-0 truncate text-xs font-mono text-slate-900 dark:text-white">{show ? value || '—' : '•'.repeat(Math.min(value.length, 16))}</code>
      {secret && (
        <button onClick={() => setShow(!show)} className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white" aria-label={show ? `Ocultar ${label}` : `Mostrar ${label}`}>
          {show ? <EyeOff size={14} /> : <Eye size={14} />}
        </button>
      )}
      <button
        onClick={async () => {
          await navigator.clipboard.writeText(value).catch(() => undefined);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
        className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white" aria-label={`Copiar ${label}`}>
        {copied ? <Check size={14} className="text-success" /> : <Copy size={14} />}
      </button>
    </div>
  );
}

export default function Settings() {
  const logout = useAuthStore((s) => s.logout);
  const [loaded, setLoaded] = useState(false);

  // Conexão
  const [acsPublicUrl, setAcsPublicUrl] = useState('');
  const [connectionRequestEnabled, setConnectionRequestEnabled] = useState(true);
  const [savingConn, setSavingConn] = useState(false);
  const [connMsg, setConnMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Credenciais TR-069
  const [savedUser, setSavedUser] = useState('');
  const [savedPass, setSavedPass] = useState('');
  const [acsUser, setAcsUser] = useState('');
  const [acsPass, setAcsPass] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [savingCred, setSavingCred] = useState(false);
  const [credMsg, setCredMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Sessões
  const [revoking, setRevoking] = useState(false);
  const [sessMsg, setSessMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    api.get('/tenant/settings')
      .then(({ data }) => {
        setAcsPublicUrl(data.acsPublicUrl || '');
        setConnectionRequestEnabled(data.connectionRequestEnabled ?? true);
        setSavedUser(data.acsUsername || '');
        setSavedPass(data.acsPassword || '');
        setAcsUser(data.acsUsername || '');
        setAcsPass(data.acsPassword || '');
      })
      .catch((err) => setConnMsg({ ok: false, text: apiErrorMessage(err, 'Não foi possível carregar as configurações') }))
      .finally(() => setLoaded(true));
  }, []);

  const saveConnection = async () => {
    setSavingConn(true);
    setConnMsg(null);
    try {
      await api.patch('/tenant/acs-settings', { acsPublicUrl, connectionRequestEnabled });
      setConnMsg({ ok: true, text: 'Configurações salvas' });
    } catch (err) {
      setConnMsg({ ok: false, text: apiErrorMessage(err, 'Não foi possível salvar') });
    }
    setSavingConn(false);
  };

  const credChanged = acsUser !== savedUser || acsPass !== savedPass;
  const credValid = USER_RE.test(acsUser) && PASS_RE.test(acsPass);

  const saveCredentials = async () => {
    const ok = await confirmDialog({
      title: 'Trocar credencial TR-069',
      message: 'A nova credencial passa a valer IMEDIATAMENTE.\n\nEquipamentos configurados com a credencial antiga deixarão de se conectar ao ACS até serem atualizados (ManagementServer.Username / Password).',
      confirmLabel: 'Aplicar nova credencial',
      danger: true,
    });
    if (!ok) return;
    setSavingCred(true);
    setCredMsg(null);
    try {
      await api.patch('/tenant/settings', { acsUsername: acsUser, acsPassword: acsPass });
      setSavedUser(acsUser);
      setSavedPass(acsPass);
      setCredMsg({ ok: true, text: 'Credencial aplicada no ACS' });
    } catch (err) {
      setCredMsg({ ok: false, text: apiErrorMessage(err, 'Não foi possível salvar a credencial') });
    }
    setSavingCred(false);
  };

  const revokeAll = async () => {
    if (!(await confirmDialog({ title: 'Encerrar todas as sessões', message: 'Encerrar as sessões de TODOS os usuários, inclusive a sua? Todos precisarão entrar novamente.', confirmLabel: 'Encerrar todas', danger: true }))) return;
    setRevoking(true);
    setSessMsg(null);
    try {
      await api.post('/auth/sessions/revoke-all', {});
      logout();
    } catch (err) {
      setSessMsg({ ok: false, text: apiErrorMessage(err, 'Não foi possível encerrar as sessões') });
      setRevoking(false);
    }
  };

  const routerUrl = acsPublicUrl || `${window.location.protocol}//${window.location.hostname}:7547`;

  return (
    <div className="h-full">
      <div className="mb-6">
        <h1 className="text-2xl font-black text-slate-900 dark:text-white">Configurações do ACS</h1>
        <p className="text-sm text-slate-500 mt-1">Endereço público, credenciais dos equipamentos e segurança do painel</p>
      </div>

      <div className="grid gap-6 xl:grid-cols-2 items-start">
        {/* Credenciais TR-069 */}
        <section className={card} aria-label="Credenciais TR-069">
          <CardHeader icon={KeyRound} title="Credenciais TR-069" subtitle="Usuário e senha que os equipamentos usam para se conectar ao ACS" />
          <div className="space-y-4">
            <div>
              <label htmlFor="acs-user" className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Usuário do ACS</label>
              <input id="acs-user" className={input} value={acsUser} onChange={(e) => setAcsUser(e.target.value.trim())} disabled={!loaded} autoComplete="off" />
              {acsUser && !USER_RE.test(acsUser) && <p className="text-xs text-danger mt-1">3 a 64 caracteres: letras, números, . _ @ -</p>}
            </div>
            <div>
              <label htmlFor="acs-pass" className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Senha do ACS</label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <input id="acs-pass" type={showPass ? 'text' : 'password'} className={`${input} pr-10`} value={acsPass}
                    onChange={(e) => setAcsPass(e.target.value.trim())} disabled={!loaded} autoComplete="new-password" />
                  <button type="button" onClick={() => setShowPass(!showPass)} aria-label={showPass ? 'Ocultar senha' : 'Mostrar senha'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                    {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                <button type="button" onClick={() => { setAcsPass(generatePassword()); setShowPass(true); }} disabled={!loaded}
                  className="flex items-center gap-1.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800">
                  <RefreshCw size={14} /> Gerar
                </button>
              </div>
              {acsPass && !PASS_RE.test(acsPass)
                ? <p className="text-xs text-danger mt-1">12 a 64 caracteres: letras, números, . _ @ -</p>
                : <p className="text-xs text-slate-400 mt-1">Use uma senha longa e exclusiva. Não reutilize a senha do painel.</p>}
            </div>

            {credChanged && savedPass && (
              <div className="flex gap-2 p-3 rounded-xl bg-warning/10 border border-warning/30 text-xs text-slate-700 dark:text-slate-300">
                <AlertTriangle size={16} className="text-warning shrink-0" />
                <span>Ao salvar, equipamentos com a credencial antiga param de se conectar até serem reconfigurados.</span>
              </div>
            )}
          </div>
          <div className="mt-6 flex items-center gap-3">
            <button onClick={saveCredentials} disabled={!credChanged || !credValid || savingCred}
              className="flex items-center gap-2 px-5 py-2.5 bg-primary text-white rounded-xl text-sm font-bold hover:opacity-90 transition-opacity disabled:opacity-40">
              <Save size={16} /> {savingCred ? 'Aplicando...' : 'Salvar credencial'}
            </button>
            <Feedback msg={credMsg} />
          </div>

          <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">Configuração no roteador (TR-069 / CWMP)</p>
            <CopyField label="URL" value={routerUrl} />
            <CopyField label="Usuário" value={savedUser} />
            <CopyField label="Senha" value={savedPass} secret />
            <CopyField label="Intervalo" value="300" />
          </div>
        </section>

        <div className="space-y-6">
          {/* Conexão */}
          <section className={card} aria-label="Conexão do ACS">
            <CardHeader icon={Wifi} title="Conexão do ACS" subtitle="Endereço público usado pelos equipamentos para alcançar o ACS" />
            <div className="space-y-4">
              <div>
                <label htmlFor="acs-url" className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">URL pública do ACS</label>
                <input id="acs-url" type="text" value={acsPublicUrl} onChange={(e) => setAcsPublicUrl(e.target.value)}
                  placeholder="http://acs.seuprovedor.com.br:7547" className={input} disabled={!loaded} />
                <p className="text-xs text-slate-400 mt-1">IP ou domínio (FQDN) que os equipamentos alcançam, na porta 7547.</p>
              </div>
              <div className="flex items-center justify-between py-2">
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">Connection Request</p>
                  <p className="text-xs text-slate-500">Acordar o equipamento na hora ao enviar um comando</p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input type="checkbox" checked={connectionRequestEnabled} onChange={(e) => setConnectionRequestEnabled(e.target.checked)}
                    className="sr-only peer" aria-label="Connection Request habilitado" />
                  <div className="w-11 h-6 bg-slate-200 peer-focus:ring-2 peer-focus:ring-primary/20 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary"></div>
                </label>
              </div>
            </div>
            <div className="mt-4 flex items-center gap-3">
              <button onClick={saveConnection} disabled={savingConn || !loaded}
                className="flex items-center gap-2 px-5 py-2.5 bg-primary text-white rounded-xl text-sm font-bold hover:opacity-90 transition-opacity disabled:opacity-40">
                <Save size={16} /> {savingConn ? 'Salvando...' : 'Salvar'}
              </button>
              <Feedback msg={connMsg} />
            </div>
          </section>

          {/* Sessões / JWT */}
          <section className={card} aria-label="Sessões do painel">
            <CardHeader icon={ShieldAlert} title="Sessões do painel" subtitle="Tokens de acesso (JWT) de todos os usuários" tone="danger" />
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Os tokens são assinados com chaves secretas geradas pelo próprio sistema. O acesso expira em minutos e é
              renovado automaticamente enquanto o usuário está ativo.
            </p>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-2">
              Em caso de suspeita de acesso indevido, encerre todas as sessões: todos os usuários, inclusive você,
              precisarão entrar novamente.
            </p>
            <div className="mt-4 flex items-center gap-3">
              <button onClick={revokeAll} disabled={revoking}
                className="flex items-center gap-2 px-5 py-2.5 bg-danger text-white rounded-xl text-sm font-bold hover:opacity-90 disabled:opacity-40">
                <LogOut size={16} /> {revoking ? 'Encerrando...' : 'Encerrar todas as sessões'}
              </button>
              <Feedback msg={sessMsg} />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
