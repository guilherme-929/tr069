import { ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, XCircle, Info, X, Loader2, AlertTriangle } from 'lucide-react';
import { useUiStore } from '../stores/uiStore';
import { DEVICE_STATUS, TASK_STATUS, Tone } from '../lib/format';

// ---------------------------------------------------------------- layout

export function PageHeader({ title, subtitle, actions, back }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; back?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {back}
        <h1 className="text-2xl font-black text-slate-900 dark:text-white truncate">{title}</h1>
        {subtitle && <p className="text-sm text-slate-500 mt-1">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, subtitle, icon: Icon, actions, children, className = '', padded = true }: {
  title?: ReactNode; subtitle?: ReactNode; icon?: any; actions?: ReactNode; children?: ReactNode; className?: string; padded?: boolean;
}) {
  return (
    <section className={`bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm ${className}`}>
      {(title || actions) && (
        <header className="flex items-start justify-between gap-3 px-5 pt-5">
          <div className="flex items-center gap-3 min-w-0">
            {Icon && (
              <div className="w-9 h-9 shrink-0 rounded-lg bg-primary/10 flex items-center justify-center">
                <Icon size={18} className="text-primary" />
              </div>
            )}
            <div className="min-w-0">
              {title && <h2 className="text-base font-bold text-slate-900 dark:text-white truncate">{title}</h2>}
              {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
            </div>
          </div>
          {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
        </header>
      )}
      <div className={padded ? 'p-5' : ''}>{children}</div>
    </section>
  );
}

const TONE_TEXT: Record<Tone, string> = {
  success: 'text-success', danger: 'text-danger', warning: 'text-warning', info: 'text-primary', neutral: 'text-slate-500',
};
const TONE_BG: Record<Tone, string> = {
  success: 'bg-success/10', danger: 'bg-danger/10', warning: 'bg-warning/10', info: 'bg-primary/10', neutral: 'bg-slate-100 dark:bg-slate-800',
};
const TONE_DOT: Record<Tone, string> = {
  success: 'bg-success', danger: 'bg-danger', warning: 'bg-warning', info: 'bg-primary', neutral: 'bg-slate-400',
};

export function StatCard({ label, value, hint, icon: Icon, tone = 'neutral', to }: {
  label: string; value: ReactNode; hint?: ReactNode; icon: any; tone?: Tone; to?: string;
}) {
  const body = (
    <div className="h-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 rounded-xl shadow-sm flex items-start justify-between gap-3 transition-colors group-hover:border-primary/40">
      <div className="min-w-0">
        <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">{label}</p>
        <p className="text-3xl font-black text-slate-900 dark:text-white mt-2 tabular-nums">{value}</p>
        {hint && <p className="text-xs text-slate-500 mt-1">{hint}</p>}
      </div>
      <div className={`w-10 h-10 shrink-0 rounded-xl flex items-center justify-center ${TONE_BG[tone]}`}>
        <Icon size={20} className={TONE_TEXT[tone]} />
      </div>
    </div>
  );
  return to ? <Link to={to} className="group block focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 rounded-xl">{body}</Link> : body;
}

export function Pill({ tone = 'neutral', children, dot = true }: { tone?: Tone; children: ReactNode; dot?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap ${TONE_BG[tone]} ${TONE_TEXT[tone]}`}>
      {dot && <span className={`w-1.5 h-1.5 rounded-full ${TONE_DOT[tone]}`} />}
      {children}
    </span>
  );
}

export function DeviceStatus({ status }: { status: string }) {
  const s = DEVICE_STATUS[status] || { label: status, tone: 'neutral' as Tone };
  return <Pill tone={s.tone}>{s.label}</Pill>;
}

export function TaskStatus({ status }: { status: string }) {
  const s = TASK_STATUS[status] || { label: status, tone: 'neutral' as Tone };
  return <Pill tone={s.tone}>{s.label}</Pill>;
}

export function EmptyState({ icon: Icon, title, description, action }: { icon: any; title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-10 px-4">
      <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center mb-3">
        <Icon size={22} className="text-slate-400" />
      </div>
      <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">{title}</p>
      {description && <p className="text-xs text-slate-500 mt-1 max-w-sm">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Spinner({ label = 'Carregando...' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500" role="status">
      <Loader2 size={16} className="animate-spin" /> {label}
    </div>
  );
}

// ---------------------------------------------------------------- buttons

const BTN_BASE = 'inline-flex items-center justify-center gap-2 rounded-xl text-sm font-bold transition-all disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40';
const BTN_VARIANT = {
  primary: 'bg-primary text-white hover:opacity-90 shadow-sm',
  secondary: 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800',
  danger: 'bg-danger text-white hover:opacity-90',
  'danger-outline': 'border border-danger/30 text-danger hover:bg-danger/5',
  ghost: 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800',
};
const BTN_SIZE = { sm: 'px-3 py-1.5 text-xs', md: 'px-4 py-2.5' };

export function Button({ variant = 'secondary', size = 'md', loading, icon: Icon, children, className = '', ...rest }: {
  variant?: keyof typeof BTN_VARIANT; size?: keyof typeof BTN_SIZE; loading?: boolean; icon?: any; children?: ReactNode;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button {...rest} disabled={rest.disabled || loading} className={`${BTN_BASE} ${BTN_VARIANT[variant]} ${BTN_SIZE[size]} ${className}`}>
      {loading ? <Loader2 size={size === 'sm' ? 13 : 16} className="animate-spin" /> : Icon && <Icon size={size === 'sm' ? 13 : 16} />}
      {children}
    </button>
  );
}

// ---------------------------------------------------------------- overlays

export function Toaster() {
  const { toasts, dismiss } = useUiStore();
  return (
    <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 w-[min(380px,calc(100vw-2rem))]" aria-live="polite">
      {toasts.map((t) => {
        const Icon = t.tone === 'success' ? CheckCircle2 : t.tone === 'error' ? XCircle : Info;
        const color = t.tone === 'success' ? 'text-success' : t.tone === 'error' ? 'text-danger' : 'text-primary';
        return (
          <div key={t.id} role={t.tone === 'error' ? 'alert' : 'status'}
            className="flex items-start gap-3 p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg animate-in slide-in-from-bottom-2">
            <Icon size={18} className={`${color} shrink-0 mt-0.5`} />
            <p className="flex-1 text-sm text-slate-700 dark:text-slate-200">{t.text}</p>
            <button onClick={() => dismiss(t.id)} className="text-slate-400 hover:text-slate-700 dark:hover:text-white" aria-label="Fechar aviso"><X size={16} /></button>
          </div>
        );
      })}
    </div>
  );
}

export function ConfirmHost() {
  const req = useUiStore((s) => s.confirmRequest);
  const [typed, setTyped] = useState('');
  useEffect(() => setTyped(''), [req]);
  useEffect(() => {
    if (!req) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && req.resolve(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [req]);
  if (!req) return null;
  const blocked = !!req.typeToConfirm && typed.trim() !== req.typeToConfirm;
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-900/50" role="alertdialog" aria-modal="true" aria-label={req.title}>
      <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 p-6">
        <div className="flex gap-3">
          {req.danger && (
            <div className="w-10 h-10 shrink-0 rounded-xl bg-danger/10 flex items-center justify-center">
              <AlertTriangle size={20} className="text-danger" />
            </div>
          )}
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">{req.title}</h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 whitespace-pre-line">{req.message}</p>
          </div>
        </div>
        {req.typeToConfirm && (
          <div className="mt-4">
            <label htmlFor="confirm-type" className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
              Para confirmar, digite <code className="font-mono font-bold text-slate-900 dark:text-white">{req.typeToConfirm}</code>
            </label>
            <input id="confirm-type" value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus autoComplete="off"
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono focus:ring-2 focus:ring-danger/20 outline-none" />
          </div>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => req.resolve(false)} autoFocus={!req.typeToConfirm}>Cancelar</Button>
          <Button variant={req.danger ? 'danger' : 'primary'} disabled={blocked} onClick={() => req.resolve(true)}>
            {req.confirmLabel || 'Confirmar'}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- tabs

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: readonly { id: T; label: string; count?: number }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div role="tablist" className="flex overflow-x-auto border-b border-slate-200 dark:border-slate-800 gap-1">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={t.id === value} onClick={() => onChange(t.id)}
          className={`px-4 py-2.5 whitespace-nowrap text-sm font-semibold border-b-2 -mb-px transition-colors ${
            t.id === value ? 'border-primary text-primary' : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-white'
          }`}>
          {t.label}
          {t.count ? <span className="ml-1.5 px-1.5 py-0.5 rounded-full text-[10px] bg-primary/10 text-primary">{t.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- formulários

export const inputClass =
  'w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:ring-2 focus:ring-primary/20 focus:border-primary/40 outline-none disabled:opacity-60';

export function Field({ label, htmlFor, hint, children }: { label: string; htmlFor: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1.5">{label}</label>
      {children}
      {hint && <p className="text-xs text-slate-500 mt-1">{hint}</p>}
    </div>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50" role="dialog" aria-modal="true" aria-label={title}>
      <div className={`w-full ${wide ? 'max-w-2xl' : 'max-w-md'} max-h-[90vh] overflow-y-auto bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 p-6`}>
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">{title}</h2>
          <button onClick={onClose} className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white" aria-label="Fechar"><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}
