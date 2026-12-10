import { useEffect, useState } from 'react';
import { Plus, Variable, Edit2, Trash2 } from 'lucide-react';
import api, { apiErrorMessage } from '../lib/api';
import { Button, Card, EmptyState, Field, Modal, PageHeader, Pill, Spinner, inputClass } from '../components/ui';
import { confirmDialog, toast } from '../stores/uiStore';
import { useAuthStore } from '../stores/authStore';

interface Entry { id: string; key: string; value: string; description: string | null }
interface Definition { paths: string[]; label: string; description?: string; transform?: 'first' | 'concat' | 'join'; separator?: string }

const TRANSFORMS: Record<string, string> = {
  first: 'Primeiro valor encontrado',
  concat: 'Juntar todos os valores',
  join: 'Juntar com separador',
};

function parse(e: Entry): Definition {
  try { return JSON.parse(e.value); } catch { return { paths: [], label: e.key }; }
}

// Fontes automáticas: o backend calcula a partir do perfil detectado do equipamento.
const AUTO_SOURCES: Record<string, string> = {
  'auto:loginPPPoE': 'Login PPPoE',
  'auto:wanIp': 'IP da WAN',
  'auto:wifi24Ssid': 'Nome do Wi-Fi 2.4 GHz',
  'auto:wifi5Ssid': 'Nome do Wi-Fi 5 GHz',
  'auto:clientes': 'Clientes conectados',
  'auto:firmware': 'Versão de firmware',
  'auto:urlAcs': 'URL do ACS no equipamento',
};

function VpForm({ initial, onClose, onSaved }: { initial?: Entry; onClose: () => void; onSaved: () => void }) {
  const def = initial ? parse(initial) : { paths: [], label: '', transform: 'first' as const };
  const [name, setName] = useState(initial ? initial.key.replace(/^virtualparam\./, '') : '');
  const [label, setLabel] = useState(def.label || '');
  const [paths, setPaths] = useState(def.paths.join('\n'));
  const [transform, setTransform] = useState(def.transform || 'first');
  const [separator, setSeparator] = useState(def.separator || ', ');
  const [description, setDescription] = useState(def.description || '');
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const list = paths.split('\n').map((p) => p.trim()).filter(Boolean);
    if (!list.length) { toast.error('Informe pelo menos um caminho de parâmetro'); return; }
    const value = JSON.stringify({ paths: list, label: label || name, description: description || undefined, transform, ...(transform === 'join' && { separator }) }, null, 2);
    setSaving(true);
    try {
      if (initial) await api.patch(`/config/${initial.id}`, { value, description: description || null });
      else await api.post('/config', { key: `virtualparam.${name.trim()}`, value, category: 'virtual', description: description || `Parâmetro virtual: ${label || name}` });
      toast.success(initial ? 'Parâmetro virtual atualizado' : 'Parâmetro virtual criado');
      onSaved();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Não foi possível salvar'));
    }
    setSaving(false);
  };

  return (
    <Modal title={initial ? 'Editar parâmetro virtual' : 'Novo parâmetro virtual'} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Identificador" htmlFor="vp-name" hint="Sem espaços, ex.: vWifi-2G">
            <input id="vp-name" className={`${inputClass} font-mono`} value={name} onChange={(e) => setName(e.target.value.replace(/\s/g, ''))} required disabled={!!initial} autoFocus={!initial} />
          </Field>
          <Field label="Nome exibido" htmlFor="vp-label"><input id="vp-label" className={inputClass} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="ex.: Wi-Fi 2,4 GHz" /></Field>
        </div>
        <Field label="Caminhos (um por linha)" htmlFor="vp-paths" hint="O valor vem do primeiro que existir no equipamento. Prefira uma fonte automática: ela é detectada em cada modelo (TR-098 e TR-181) e não depende de índices fixos.">
          <textarea id="vp-paths" rows={5} className={`${inputClass} font-mono text-xs`} value={paths} onChange={(e) => setPaths(e.target.value)}
            placeholder={'auto:wifi24Ssid\nInternetGatewayDevice.LANDevice.1.WLANConfiguration.1.SSID'} required />
        </Field>
        <div className="flex flex-wrap gap-1.5" aria-label="Fontes automáticas">
          {Object.entries(AUTO_SOURCES).map(([k, v]) => (
            <button key={k} type="button" title={k}
              onClick={() => setPaths((cur) => (cur.split('\n').includes(k) ? cur : [k, cur].filter(Boolean).join('\n')))}
              className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:border-primary hover:text-primary">
              + {v}
            </button>
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Como combinar" htmlFor="vp-transform">
            <select id="vp-transform" className={inputClass} value={transform} onChange={(e) => setTransform(e.target.value as any)}>
              {Object.entries(TRANSFORMS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          {transform === 'join' && <Field label="Separador" htmlFor="vp-sep"><input id="vp-sep" className={inputClass} value={separator} onChange={(e) => setSeparator(e.target.value)} /></Field>}
        </div>
        <Field label="Descrição" htmlFor="vp-desc"><input id="vp-desc" className={inputClass} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" loading={saving}>{initial ? 'Salvar' : 'Criar'}</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function VirtualParams() {
  const isAdmin = useAuthStore((s) => s.user?.role === 'ADMIN');
  const [rows, setRows] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Entry | 'new' | null>(null);

  const load = () => {
    setLoading(true);
    api.get('/config', { params: { category: 'virtual' } })
      .then(({ data }) => setRows((data || []).filter((e: Entry) => e.key.startsWith('virtualparam.'))))
      .catch((err) => toast.error(apiErrorMessage(err, 'Não foi possível carregar')))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const remove = async (e: Entry) => {
    if (!(await confirmDialog({ title: 'Excluir parâmetro virtual', message: `Excluir "${e.key.replace(/^virtualparam\./, '')}"?`, confirmLabel: 'Excluir', danger: true }))) return;
    try {
      await api.delete(`/config/${e.id}`);
      toast.success('Parâmetro virtual excluído');
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  };

  const restore = async () => {
    try {
      await api.post('/config/seed', {});
      toast.success('Parâmetros virtuais padrão restaurados');
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Parâmetros virtuais" subtitle="Um nome único para informações que cada fabricante guarda em caminhos diferentes (exibidos na visão geral do equipamento)"
        actions={isAdmin && <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>Novo parâmetro virtual</Button>} />

      <Card padded={false}>
        {loading ? <Spinner /> : rows.length === 0 ? (
          <EmptyState icon={Variable} title="Nenhum parâmetro virtual"
            action={isAdmin && <Button onClick={restore}>Restaurar padrões (Wi-Fi 2,4 e 5 GHz)</Button>} />
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.map((e) => {
              const d = parse(e);
              return (
                <li key={e.id} className="flex flex-wrap items-start gap-3 px-5 py-4">
                  <div className="flex-1 min-w-[240px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white">{d.label || e.key}</span>
                      <code className="text-xs font-mono text-slate-500">{e.key.replace(/^virtualparam\./, '')}</code>
                      <Pill tone="neutral" dot={false}>{TRANSFORMS[d.transform || 'first']}</Pill>
                    </div>
                    {d.description && <p className="text-xs text-slate-500 mt-1">{d.description}</p>}
                    <ul className="mt-1.5 space-y-0.5">
                      {d.paths.slice(0, 4).map((p) => AUTO_SOURCES[p]
                        ? <li key={p} className="text-xs text-slate-600 dark:text-slate-400">• <Pill tone="success" dot={false}>automático</Pill> {AUTO_SOURCES[p]}</li>
                        : <li key={p} className="text-xs font-mono text-slate-600 dark:text-slate-400 break-all">• {p}</li>)}
                      {d.paths.length > 4 && <li className="text-xs text-slate-400">+ {d.paths.length - 4} caminho(s)</li>}
                    </ul>
                  </div>
                  {isAdmin && (
                    <div className="flex gap-1">
                      <button onClick={() => setEditing(e)} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label={`Editar ${e.key}`}><Edit2 size={15} /></button>
                      <button onClick={() => remove(e)} className="p-1.5 rounded-lg text-danger hover:bg-danger/10" aria-label={`Excluir ${e.key}`}><Trash2 size={15} /></button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {editing && <VpForm initial={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </div>
  );
}
