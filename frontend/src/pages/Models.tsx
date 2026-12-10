import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Cpu, Edit2, Trash2, ShieldCheck, Info, CheckCircle2, AlertTriangle, XCircle, Clock, Wifi, FlaskConical, Download, Upload } from 'lucide-react';
import api, { apiErrorMessage } from '../lib/api';
import { Button, Card, EmptyState, Field, Modal, PageHeader, Pill, Spinner, inputClass } from '../components/ui';
import { confirmDialog, toast } from '../stores/uiStore';
import { useAuthStore } from '../stores/authStore';
import { dateTime, number, relativeTime } from '../lib/format';
import type { Tone } from '../lib/format';

const HOMOLOGATION: Record<string, { label: string; tone: Tone; help: string }> = {
  PENDING_REVIEW: { label: 'Aguardando revisão', tone: 'warning', help: 'Auto-provisionamento bloqueado até aprovar' },
  IN_TESTING: { label: 'Em teste', tone: 'info', help: 'Só equipamentos com a tag "homolog" recebem provisionamento' },
  APPROVED: { label: 'Aprovado', tone: 'success', help: 'Provisionamento automático liberado' },
  REJECTED: { label: 'Reprovado', tone: 'danger', help: 'Modelo não deve ser usado' },
};

interface Model {
  id: string; manufacturer: string; name: string; hwVersion?: string; dataModel: string; description?: string;
  homologationStatus: string; homologationNotes?: string; homologatedAt?: string; oui?: string; catalogSource?: string;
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

type CheckState = 'ok' | 'warn' | 'fail' | 'pending';
interface Check { id: string; label: string; category: string; state: CheckState; evidence: string }
interface WifiNet { band: string; ssidPath: string; ssid: string; enabled: boolean | null; passwordPath: string | null }
interface Report {
  model: Model & { hardwareModelName?: string; vendorName?: string | null; approvedFirmwares?: string[] | null };
  profile: null | { dataModel: string; totalParameters: number; softwareVersion?: string; wifi: WifiNet[]; managementUrl?: string; vendorExtensions: string[] };
  devices: { id: string; serial: string; status: string; lastInform?: string; firmwareVersion?: string; pilot: boolean; firmwareApproved: boolean | null }[];
  firmwares: { version: string; devices: number; approved: boolean | null }[];
  checks: Check[];
  lastFailure: null | { type: string; error?: string; updatedAt: string };
  summary: { ok: number; warn: number; fail: number; pending: number; readyToApprove: boolean };
}

const CHECK_UI: Record<CheckState, { icon: any; cls: string; label: string }> = {
  ok: { icon: CheckCircle2, cls: 'text-success', label: 'OK' },
  warn: { icon: AlertTriangle, cls: 'text-warning', label: 'Atenção' },
  fail: { icon: XCircle, cls: 'text-danger', label: 'Falhou' },
  pending: { icon: Clock, cls: 'text-slate-400', label: 'Pendente' },
};

function HomologationPanel({ model, onClose, onSaved }: { model: Model; onClose: () => void; onSaved: () => void }) {
  const [report, setReport] = useState<Report | null>(null);
  const [status, setStatus] = useState(model.homologationStatus);
  const [notes, setNotes] = useState(model.homologationNotes || '');
  const [saving, setSaving] = useState(false);
  const [busyDevice, setBusyDevice] = useState<string | null>(null);
  const [fwSelected, setFwSelected] = useState<Set<string>>(new Set());

  const load = () => {
    api.get(`/models/${model.id}/homologation`)
      .then(({ data }: { data: Report }) => {
        setReport(data);
        setStatus(data.model.homologationStatus);
        // Pré-seleção: o que já foi aprovado; senão o firmware dos pilotos; senão o que está em campo.
        const approved = data.model.approvedFirmwares || [];
        const pilots = data.devices.filter((d) => d.pilot && d.firmwareVersion).map((d) => d.firmwareVersion!);
        setFwSelected(new Set(approved.length ? approved : pilots.length ? pilots : data.firmwares.map((f) => f.version)));
      })
      .catch((err) => toast.error(apiErrorMessage(err, 'Não foi possível carregar a homologação')));
  };
  useEffect(load, [model.id]);

  const togglePilot = async (deviceId: string, enabled: boolean) => {
    setBusyDevice(deviceId);
    try {
      await api.post(`/models/${model.id}/pilot`, { deviceId, enabled });
      toast.success(enabled ? 'Equipamento liberado como piloto' : 'Piloto removido');
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
    setBusyDevice(null);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (status === 'APPROVED' && report && report.firmwares.length > 0 && fwSelected.size === 0) {
      toast.error('Marque ao menos um firmware validado para aprovar');
      return;
    }
    if (status === 'APPROVED' && report && report.summary.fail > 0 &&
      !(await confirmDialog({ title: 'Aprovar com falhas?', message: `${report.summary.fail} verificação(ões) falharam. Aprovar libera o provisionamento automático para todos os equipamentos deste modelo.`, confirmLabel: 'Aprovar mesmo assim', danger: true }))) return;
    setSaving(true);
    try {
      await api.post(`/models/${model.id}/homologation`, {
        status,
        notes: notes || undefined,
        ...(status === 'APPROVED' && { firmwareVersions: [...fwSelected] }),
      });
      toast.success('Homologação atualizada');
      onSaved();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Não foi possível atualizar a homologação'));
    }
    setSaving(false);
  };

  const m = report?.model;
  return (
    <Modal title={`Homologação — ${model.manufacturer} ${model.name}`} onClose={onClose} wide>
      {!report ? <Spinner /> : (
        <form onSubmit={submit} className="space-y-5">
          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            {([
              ['ProductClass', m?.name],
              ['Modelo de hardware', m?.hardwareModelName],
              ['OUI', m?.oui ? `${m.oui}${m.vendorName ? ` · ${m.vendorName}` : ''}` : null],
              ['Modelo de dados', report.profile?.dataModel || m?.dataModel],
              ['Parâmetros', report.profile ? number(report.profile.totalParameters) : null],
              ['Firmware', report.profile?.softwareVersion],
            ] as [string, string | null | undefined][]).map(([k, v]) => (
              <div key={k} className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60">
                <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{k}</dt>
                <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200 break-all">{v || '—'}</dd>
              </div>
            ))}
          </dl>

          <section>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200">Verificação automática</h3>
              <div className="flex flex-wrap gap-1.5">
                <Pill tone="success">{report.summary.ok} ok</Pill>
                {report.summary.warn > 0 && <Pill tone="warning">{report.summary.warn} atenção</Pill>}
                {report.summary.fail > 0 && <Pill tone="danger">{report.summary.fail} falha</Pill>}
                {report.summary.pending > 0 && <Pill tone="neutral">{report.summary.pending} pendente</Pill>}
              </div>
            </div>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
              {report.checks.map((c) => {
                const ui = CHECK_UI[c.state];
                const Icon = ui.icon;
                return (
                  <li key={c.id} className="flex gap-3 px-3 py-2.5">
                    <Icon size={16} className={`${ui.cls} shrink-0 mt-0.5`} aria-label={ui.label} />
                    <div className="min-w-0">
                      <p className="text-sm text-slate-800 dark:text-slate-200">{c.label}</p>
                      <p className="text-xs text-slate-500 break-all">{c.evidence}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
            {report.lastFailure && (
              <p className="mt-2 text-xs text-slate-500">Última falha: <span className="font-mono">{report.lastFailure.type}</span> em {dateTime(report.lastFailure.updatedAt)}{report.lastFailure.error ? ` — ${report.lastFailure.error}` : ''}</p>
            )}
          </section>

          {report.profile && report.profile.wifi.length > 0 && (
            <section>
              <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200 mb-2 flex items-center gap-2"><Wifi size={15} /> Redes Wi-Fi mapeadas</h3>
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-xs">
                  <thead><tr className="text-left text-[10px] uppercase tracking-wider text-slate-500 border-b border-slate-100 dark:border-slate-800">
                    <th className="px-3 py-2">Banda</th><th className="px-3 py-2">SSID</th><th className="px-3 py-2">Caminho</th><th className="px-3 py-2">Senha</th>
                  </tr></thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {report.profile.wifi.map((w) => (
                      <tr key={w.ssidPath} className={w.enabled === false ? 'opacity-50' : ''}>
                        <td className="px-3 py-1.5 whitespace-nowrap">{w.band === 'unknown' ? '?' : w.band}</td>
                        <td className="px-3 py-1.5">{w.ssid || <span className="text-slate-400">(vazio)</span>}{w.enabled === false && ' · desligada'}</td>
                        <td className="px-3 py-1.5 font-mono text-slate-500">{w.ssidPath}</td>
                        <td className="px-3 py-1.5">{w.passwordPath ? <CheckCircle2 size={13} className="text-success" aria-label="caminho da senha encontrado" /> : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section>
            <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200 mb-1 flex items-center gap-2"><FlaskConical size={15} /> Equipamentos piloto</h3>
            <p className="text-xs text-slate-500 mb-2">Enquanto o modelo não é aprovado, só os pilotos recebem provisionamento automático. Marcar um piloto coloca o modelo em teste.</p>
            {report.devices.length === 0 ? <p className="text-xs text-slate-400">Nenhum equipamento deste modelo.</p> : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
                {report.devices.map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <div className="min-w-0">
                      <Link to={`/devices/${d.id}`} className="text-sm font-mono font-semibold text-primary hover:underline">{d.serial}</Link>
                      <p className="text-xs text-slate-500">{d.status} · último Inform {relativeTime(d.lastInform)}</p>
                      {d.firmwareVersion && (
                        <p className="text-xs text-slate-500 font-mono break-all">
                          {d.firmwareVersion}
                          {d.firmwareApproved === false && <span className="ml-1.5 font-sans"><Pill tone="warning">firmware não homologado</Pill></span>}
                        </p>
                      )}
                    </div>
                    <Button type="button" size="sm" variant={d.pilot ? 'secondary' : 'primary'} loading={busyDevice === d.id} onClick={() => togglePilot(d.id, !d.pilot)}>
                      {d.pilot ? 'Remover piloto' : 'Usar como piloto'}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1">Situação</legend>
            {Object.entries(HOMOLOGATION).map(([k, v]) => (
              <label key={k} className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer ${status === k ? 'border-primary bg-primary/5' : 'border-slate-200 dark:border-slate-700'}`}>
                <input type="radio" name="homolog" checked={status === k} onChange={() => setStatus(k)} className="mt-1" />
                <span><span className="text-sm font-semibold text-slate-900 dark:text-white">{v.label}</span><br /><span className="text-xs text-slate-500">{v.help}</span></span>
              </label>
            ))}
          </fieldset>
          {report.firmwares.length > 0 && (
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1">Firmwares homologados</legend>
              <p className="text-xs text-slate-500">
                A aprovação vale só para as versões marcadas. Se um equipamento aparecer com outro firmware, ele deixa de receber provisionamento automático até um piloto validar a nova versão.
              </p>
              {report.firmwares.map((f) => (
                <label key={f.version} className={`flex items-center gap-3 px-3 py-2 rounded-lg border ${status === 'APPROVED' ? 'cursor-pointer' : 'opacity-60'} border-slate-200 dark:border-slate-700`}>
                  <input
                    type="checkbox"
                    disabled={status !== 'APPROVED'}
                    checked={fwSelected.has(f.version)}
                    onChange={(e) => {
                      const next = new Set(fwSelected);
                      if (e.target.checked) next.add(f.version); else next.delete(f.version);
                      setFwSelected(next);
                    }}
                  />
                  <span className="font-mono text-xs text-slate-800 dark:text-slate-200 break-all flex-1">{f.version}</span>
                  <span className="text-xs text-slate-500 whitespace-nowrap">{f.devices} equip.</span>
                  {f.approved === true && <Pill tone="success">aprovado</Pill>}
                  {f.approved === false && <Pill tone="warning">não homologado</Pill>}
                </label>
              ))}
            </fieldset>
          )}
          <Field label="Observações" htmlFor="h-notes">
            <textarea id="h-notes" rows={2} className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="ex.: Wi-Fi e PPPoE testados no firmware 3.2.2" />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={saving}>Salvar</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function downloadJson(data: unknown, filename: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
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
  const fileRef = useRef<HTMLInputElement>(null);

  const exportCatalog = async () => {
    try {
      const { data } = await api.get('/models/catalog/export');
      if (!data.models?.length) {
        toast.error('Nenhum modelo aprovado ou reprovado para exportar');
        return;
      }
      downloadJson(data, `catalogo-modelos-${new Date().toISOString().slice(0, 10)}.json`);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Não foi possível exportar o catálogo'));
    }
  };

  const importCatalog = async (file?: File) => {
    if (!file) return;
    try {
      const body = JSON.parse(await file.text());
      const { data } = await api.post('/models/catalog/import', body);
      toast.success(`Catálogo importado: ${data.created} novo(s), ${data.updated} atualizado(s), ${data.skipped} mantido(s)${data.invalid ? `, ${data.invalid} inválido(s)` : ''}`);
      load();
    } catch (err) {
      toast.error(err instanceof SyntaxError ? 'Arquivo JSON inválido' : apiErrorMessage(err, 'Não foi possível importar o catálogo'));
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Modelos" subtitle="Modelos de equipamento, modelo de dados e homologação"
        actions={canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button icon={Download} onClick={exportCatalog} title="Baixa os modelos aprovados/reprovados para usar em outra instalação">Exportar catálogo</Button>
            {isAdmin && <>
              <Button icon={Upload} onClick={() => fileRef.current?.click()}>Importar catálogo</Button>
              <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => importCatalog(e.target.files?.[0])} />
            </>}
            <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>Novo modelo</Button>
          </div>
        )} />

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
                        <p className="text-xs text-slate-500">{m.manufacturer}{m.hwVersion ? ` · HW ${m.hwVersion}` : ''}{m.catalogSource === 'AUTO' ? ' · detectado automaticamente' : ''}</p>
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
      {homolog && <HomologationPanel model={homolog} onClose={() => setHomolog(null)} onSaved={() => { setHomolog(null); load(); }} />}
    </div>
  );
}
