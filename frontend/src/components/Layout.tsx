import { Outlet, Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import {
  LayoutDashboard, Router, Cpu, HardDrive, Settings2, Users, Terminal, Bell, LogOut, Sun, Moon, Search, Menu, X,
  Settings as SettingsIcon, FileJson, ScrollText, Variable, GitBranch, UserCog, KeyRound, Radio,
} from 'lucide-react';
import { useAuthStore } from '../stores/authStore';
import { useThemeStore } from '../stores/themeStore';
import api from '../lib/api';
import { Toaster, ConfirmHost } from './ui';

export const APP_NAME = import.meta.env.VITE_APP_NAME || 'ACS';

const ROLE_LABEL: Record<string, string> = {
  ADMIN: 'Administrador', TECHNICIAN: 'Técnico', OPERATOR: 'Operador', READONLY: 'Somente leitura',
};

interface NavItem { icon: any; label: string; path: string; adminOnly?: boolean; badge?: 'alerts' }

const NAV: { section: string; items: NavItem[] }[] = [
  {
    section: 'Operação',
    items: [
      { icon: LayoutDashboard, label: 'Painel', path: '/dashboard' },
      { icon: Router, label: 'Equipamentos', path: '/devices' },
      { icon: Users, label: 'Clientes', path: '/clients' },
      { icon: Bell, label: 'Alertas', path: '/alerts', badge: 'alerts' },
    ],
  },
  {
    section: 'Provisionamento',
    items: [
      { icon: Settings2, label: 'Fila de comandos', path: '/provisioning' },
      { icon: GitBranch, label: 'Presets', path: '/presets' },
      { icon: ScrollText, label: 'Scripts', path: '/provisions' },
      { icon: Variable, label: 'Parâmetros virtuais', path: '/virtual-params' },
      { icon: Cpu, label: 'Modelos', path: '/models' },
      { icon: HardDrive, label: 'Firmware', path: '/firmware' },
    ],
  },
  {
    section: 'Sistema',
    items: [
      { icon: Terminal, label: 'Logs de auditoria', path: '/logs' },
      { icon: UserCog, label: 'Usuários', path: '/users', adminOnly: true },
      { icon: SettingsIcon, label: 'Configurações', path: '/settings', adminOnly: true },
      { icon: FileJson, label: 'Configuração avançada', path: '/system-config', adminOnly: true },
    ],
  },
];

export default function Layout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuthStore();
  const { isDark, toggle } = useThemeStore();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [openAlerts, setOpenAlerts] = useState(0);
  const isAdmin = user?.role === 'ADMIN';

  // Fecha o menu lateral (mobile) ao navegar
  useEffect(() => setMobileOpen(false), [location.pathname]);

  // Contagem real de alertas abertos (atualiza a cada minuto)
  useEffect(() => {
    let alive = true;
    const load = () =>
      api.get('/alerts', { params: { resolved: 'false', limit: 1 } })
        .then(({ data }) => alive && setOpenAlerts(data.total || 0))
        .catch(() => undefined);
    load();
    const t = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(t); };
  }, [location.pathname]);

  const search = (e: React.FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;
    navigate(`/devices?q=${encodeURIComponent(q)}`);
    setQuery('');
  };

  const sidebar = (
    <>
      <div className="h-16 px-5 flex items-center gap-3 border-b border-slate-100 dark:border-slate-800">
        <div className="w-9 h-9 rounded-xl bg-primary flex items-center justify-center shadow-sm shadow-primary/30">
          <Radio size={18} className="text-white" />
        </div>
        <div className="min-w-0">
          <p className="text-base font-black text-slate-900 dark:text-white leading-tight truncate">{APP_NAME}</p>
          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Gerência TR-069</p>
        </div>
      </div>

      <nav className="flex-1 px-3 py-4 overflow-y-auto" aria-label="Menu principal">
        {NAV.map((group) => {
          const items = group.items.filter((i) => !i.adminOnly || isAdmin);
          if (!items.length) return null;
          return (
            <div key={group.section} className="mb-5">
              <p className="px-3 mb-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-widest">{group.section}</p>
              <div className="space-y-0.5">
                {items.map((item) => (
                  <NavLink
                    key={item.path}
                    to={item.path}
                    className={({ isActive }) =>
                      `flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                        isActive
                          ? 'bg-primary/10 text-primary'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                      }`
                    }
                  >
                    <item.icon size={18} />
                    <span className="flex-1 truncate">{item.label}</span>
                    {item.badge === 'alerts' && openAlerts > 0 && (
                      <span className="min-w-[20px] px-1.5 py-0.5 rounded-full bg-danger text-white text-[10px] font-bold text-center">
                        {openAlerts > 99 ? '99+' : openAlerts}
                      </span>
                    )}
                  </NavLink>
                ))}
              </div>
            </div>
          );
        })}
      </nav>

      <div className="p-3 border-t border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-3 px-2 py-2">
          <div className="w-9 h-9 shrink-0 rounded-full bg-primary/15 flex items-center justify-center text-primary font-bold text-sm">
            {user?.name?.charAt(0)?.toUpperCase()}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">{user?.name}</p>
            <p className="text-xs text-slate-500 truncate">{ROLE_LABEL[user?.role || ''] || user?.role}</p>
          </div>
          <Link to="/change-password" className="p-2 rounded-lg text-slate-400 hover:text-primary hover:bg-slate-100 dark:hover:bg-slate-800"
            title="Alterar minha senha" aria-label="Alterar minha senha">
            <KeyRound size={16} />
          </Link>
          <button onClick={logout} className="p-2 rounded-lg text-slate-400 hover:text-danger hover:bg-slate-100 dark:hover:bg-slate-800"
            title="Sair" aria-label="Sair">
            <LogOut size={16} />
          </button>
        </div>
      </div>
    </>
  );

  return (
    <div className="flex h-screen overflow-hidden bg-slate-50 dark:bg-slate-950">
      {/* Desktop */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800">
        {sidebar}
      </aside>

      {/* Mobile */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-40 flex">
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => setMobileOpen(false)} />
          <aside className="relative w-72 max-w-[85vw] flex flex-col bg-white dark:bg-slate-900 shadow-xl">{sidebar}</aside>
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 shrink-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center gap-3 px-4 sm:px-6">
          <button onClick={() => setMobileOpen(true)} className="lg:hidden p-2 -ml-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Abrir menu">
            {mobileOpen ? <X size={20} /> : <Menu size={20} />}
          </button>

          <form onSubmit={search} className="relative flex-1 max-w-md" role="search">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar equipamento por serial, MAC ou modelo..."
              aria-label="Buscar equipamento"
              className="w-full pl-10 pr-4 py-2 bg-slate-100 dark:bg-slate-800 border border-transparent rounded-lg text-sm focus:bg-white dark:focus:bg-slate-900 focus:border-primary/40 focus:ring-2 focus:ring-primary/20 outline-none transition-all"
            />
          </form>

          <div className="ml-auto flex items-center gap-1">
            <button onClick={toggle} className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
              title={isDark ? 'Tema claro' : 'Tema escuro'} aria-label={isDark ? 'Usar tema claro' : 'Usar tema escuro'}>
              {isDark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <Link to="/alerts" className="relative p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
              title={openAlerts ? `${openAlerts} alerta(s) aberto(s)` : 'Sem alertas abertos'} aria-label={`Alertas: ${openAlerts} abertos`}>
              <Bell size={18} />
              {openAlerts > 0 && <span className="absolute top-1.5 right-1.5 w-2 h-2 bg-danger rounded-full ring-2 ring-white dark:ring-slate-900" />}
            </Link>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-4 sm:p-6">
          <Outlet />
        </main>
      </div>

      <Toaster />
      <ConfirmHost />
    </div>
  );
}
