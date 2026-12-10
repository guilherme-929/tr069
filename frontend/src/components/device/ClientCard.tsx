import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Link2, Unlink, UserRound } from 'lucide-react';
import api, { apiErrorMessage } from '../../lib/api';
import { toast } from '../../stores/uiStore';
import { money } from '../../lib/cpe';
import { Button, Pill, inputClass } from '../ui';
import { Panel, Row } from './parts';

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
}

function ClientPicker({ onPick, onCancel }: { onPick: (c: any) => void; onCancel: () => void }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  useEffect(() => {
    const t = setTimeout(() => {
      api.get('/clients', { params: { search: q.trim() || undefined, limit: 8 } })
        .then(({ data }) => setRows(data.data || []))
        .catch(() => setRows([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="space-y-2">
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome, código, CPF ou PPPoE" aria-label="Buscar cliente"
        className={`${inputClass} py-2`} />
      <ul className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
        {rows.map((c) => (
          <li key={c.id}>
            <button onClick={() => onPick(c)} className="w-full text-left px-2 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg">
              <span className="font-semibold text-slate-900 dark:text-white">{c.name}</span>
              <span className="block text-xs text-slate-500">{[c.code && `cód. ${c.code}`, c.pppoeLogin && `PPPoE ${c.pppoeLogin}`, c.plan].filter(Boolean).join(' · ') || '—'}</span>
            </button>
          </li>
        ))}
        {rows.length === 0 && <li className="px-2 py-3 text-xs text-slate-500">Nenhum cliente encontrado. <Link to="/clients" className="text-primary font-semibold">Cadastrar</Link></li>}
      </ul>
      <Button size="sm" variant="ghost" onClick={onCancel}>Cancelar</Button>
    </div>
  );
}

export default function ClientCard({ deviceId, client, match, canOperate, onChange }: {
  deviceId: string; client: any | null; match: any | null; canOperate: boolean; onChange: (client: any | null) => void;
}) {
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);

  const link = async (target: any | null) => {
    setSaving(true);
    try {
      const { data } = await api.put(`/devices/${deviceId}/client`, { clientId: target?.id ?? null });
      onChange(data.client ?? null);
      toast.success(target ? `Vinculado a ${target.name}` : 'Cliente desvinculado');
      setPicking(false);
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
    setSaving(false);
  };

  const shown = client || match;
  return (
    <Panel title="Cliente" aside={client ? 'vinculado' : match ? 'encontrado pelo PPPoE' : undefined}>
      {picking ? (
        <ClientPicker onPick={link} onCancel={() => setPicking(false)} />
      ) : !shown ? (
        <div className="py-4 text-center">
          <UserRound size={24} className="mx-auto text-slate-300 mb-2" />
          <p className="text-sm text-slate-500">Nenhum cliente vinculado.</p>
          <p className="text-xs text-slate-400 mt-1">Cadastre o login PPPoE no cliente para vincular automaticamente.</p>
          {canOperate && <Button size="sm" className="mt-3" icon={Link2} onClick={() => setPicking(true)}>Vincular cliente</Button>}
        </div>
      ) : (
        <>
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 shrink-0 rounded-full bg-primary/15 text-primary font-bold text-sm flex items-center justify-center">{initials(shown.name)}</div>
            <div className="min-w-0">
              <p className="font-bold text-slate-900 dark:text-white truncate">{shown.name}</p>
              <p className="text-xs text-slate-500">{shown.phone || 'sem telefone'}</p>
            </div>
          </div>
          <Row label="Cód. cliente" value={shown.code || shown.contract} />
          <Row label="Plano" value={[shown.plan, money(shown.planPrice)].filter(Boolean).join(' · ')} />
          <Row label="Situação" value={<Pill tone={shown.isActive ? 'success' : 'neutral'}>{shown.isActive ? 'Ativo' : 'Inativo'}</Pill>} />
          <Row label="Vencimento" value={shown.dueDay ? `dia ${shown.dueDay}` : ''} />
          <Row label="Endereço" value={[shown.address, shown.city].filter(Boolean).join(' · ')} />
          {canOperate && (
            <div className="flex flex-wrap gap-2 mt-3">
              {!client && match && <Button size="sm" variant="primary" icon={Link2} loading={saving} onClick={() => link(match)}>Confirmar vínculo</Button>}
              {client && <Button size="sm" variant="ghost" icon={Unlink} loading={saving} onClick={() => link(null)}>Desvincular</Button>}
              <Button size="sm" variant="ghost" onClick={() => setPicking(true)}>Trocar</Button>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
