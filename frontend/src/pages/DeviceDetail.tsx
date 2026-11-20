import { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import api, { apiErrorMessage } from '../lib/api';
import {
  Search, Wifi, RefreshCw, Power, Download, Settings, ExternalLink, Eye, EyeOff, Save, Trash2, Radio, RadioTower,
  Monitor, Signal, ChevronRight, ChevronDown, Database, ArrowLeft, RotateCcw, Zap, Clock, Router, Globe, Cpu,
} from 'lucide-react';
import { Button, Card, DeviceStatus, PageHeader, Spinner, Tabs } from '../components/ui';
import { CommandList, PendingBanner, nextContact, useDeviceTasks } from '../components/CommandQueue';
import { toast, confirmDialog } from '../stores/uiStore';
import { useAuthStore } from '../stores/authStore';
import { dateTime, relativeTime, taskLabel, uptime as fmtUptime } from '../lib/format';

type Tab = 'Visão Geral' | 'Comandos' | 'WiFi' | 'Rede' | 'Clientes' | 'Parâmetros' | 'Descoberta' | 'Logs';

/** Mostra um segredo mascarado com botão para revelar. */
function MaskedSecret({ value }: { value: string }) {
  const [show, setShow] = useState(false);
  if (!value || value === '-') return <span className="font-mono text-slate-400">—</span>;
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="font-mono font-semibold text-slate-900 dark:text-white">{show ? value : '•'.repeat(10)}</span>
      <button type="button" onClick={() => setShow(!show)} className="text-slate-400 hover:text-slate-700 dark:hover:text-white"
        aria-label={show ? 'Ocultar senha' : 'Mostrar senha'}>
        {show ? <EyeOff size={13} /> : <Eye size={13} />}
      </button>
    </span>
  );
}

/** Avisos das abas reaproveitadas (antes eram alert()). */
function notify(message: string) {
  if (!message) return;
  if (/erro|falh|fail|não foi possível|invalid/i.test(message)) toast.error(message);
  else toast.info(message);
}

export default function DeviceDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const role = useAuthStore((s) => s.user?.role);
  const canOperate = role === 'ADMIN' || role === 'TECHNICIAN';
  const canDelete = role === 'ADMIN';

  const [selected, setSelected] = useState<any>(null);
  const [notFound, setNotFound] = useState(false);
  const [activeTab, setActiveTab] = useState<Tab>('Visão Geral');
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [showPassword] = useState(false);
  const [discoveryStatus, setDiscoveryStatus] = useState<any>(null);
  const [discoveryPolling, setDiscoveryPolling] = useState<any>(null);
  const [virtualParams, setVirtualParams] = useState<any>(null);
  const [connectedDevices, setConnectedDevices] = useState<any[]>([]);
  const [, setVirtualParamsLoading] = useState(false);
  const [connectedDevicesLoading, setConnectedDevicesLoading] = useState(false);
  const [paramSearch, setParamSearch] = useState('');
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set());
  const [wifiSaving, setWifiSaving] = useState<string | null>(null);
  const [wifiSaveMsg, setWifiSaveMsg] = useState<string | null>(null);

  const selectDevice = async (deviceId: string) => {
    try {
      const { data } = await api.get(`/devices/${deviceId}`);
      setSelected(data);
    } catch (err: any) {
      if (err.response?.status === 404) setNotFound(true);
    }
  };

  useEffect(() => {
    if (!id) return;
    setSelected(null);
    setNotFound(false);
    setActiveTab('Visão Geral');
    selectDevice(id);
  }, [id]);

  // Recarrega o equipamento quando um comando termina
  const tasks = useDeviceTasks(id, (t) => {
    if (t.status === 'COMPLETED') toast.success(`${taskLabel(t)}: concluído`);
    else if (t.status === 'FAILED') toast.error(`${taskLabel(t)}: falhou${t.error ? ` — ${t.error}` : ''}`);
    if (id) selectDevice(id);
  });

  const toggleSection = (path: string) => {
    setExpandedSections((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path); else next.add(path);
      return next;
    });
  };

  const fmt = (ts: string) => dateTime(ts);

  const informInterval = useMemo(() => {
    const p = (selected?.parameters || {}) as Record<string, string>;
    const v = p['InternetGatewayDevice.ManagementServer.PeriodicInformInterval'] || p['Device.ManagementServer.PeriodicInformInterval'];
    return v ? parseInt(String(v), 10) || null : null;
  }, [selected?.parameters]);
  const next = nextContact(selected?.lastInform, informInterval);

  // ------------------------------------------------------------ ações

  /** Executa uma ação; fn pode devolver um texto para substituir a mensagem de sucesso. */
  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setActionLoading(key);
    try {
      const res = await fn();
      toast.success(typeof res === 'string' ? res : ok);
      tasks.reload();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
    setActionLoading(null);
  };

  const reboot = async () => {
    if (!(await confirmDialog({ title: 'Reiniciar equipamento', message: `O equipamento ${selected.serial} será reiniciado no próximo contato com o ACS.\nO cliente fica sem internet por 1 a 3 minutos.`, confirmLabel: 'Reiniciar' }))) return;
    run('reboot', () => api.post(`/devices/${selected.id}/reboot`, {}), 'Reinício enviado para a fila');
  };

  const factoryReset = async () => {
    if (!(await confirmDialog({
      title: 'Restaurar padrão de fábrica',
      message: 'Apaga TODA a configuração do equipamento (Wi-Fi, PPPoE, ACS). O cliente pode ficar sem internet até um técnico reconfigurar.\nEsta ação não pode ser desfeita.',
      confirmLabel: 'Restaurar fábrica', danger: true, typeToConfirm: selected.serial,
    }))) return;
    run('reset', () => api.post(`/devices/${selected.id}/reset`, {}), 'Restauração de fábrica enviada para a fila');
  };

  const firmware = async () => {
    if (!(await confirmDialog({ title: 'Atualizar firmware', message: 'Envia o firmware mais recente cadastrado para este modelo. O equipamento reinicia ao final da atualização.', confirmLabel: 'Atualizar' }))) return;
    run('update', () => api.post(`/devices/${selected.id}/update`, {}), 'Atualização enviada para a fila');
  };

  const provision = () => run('provision', () => api.post(`/provisioning/device/${selected.id}`, {}), 'Provisionamento enviado para a fila');
  const readWifi = () => run('wifi', async () => {
    const res = await api.post(`/devices/${selected.id}/wifi/read`, {});
    if (res.data?.source === 'cache' && res.data.params) {
      setSelected((prev: any) => ({ ...prev, parameters: { ...prev.parameters, ...res.data.params } }));
      return 'Configuração de Wi-Fi atualizada';
    }
    return 'Leitura do Wi-Fi enviada para a fila';
  }, 'Leitura do Wi-Fi enviada');
  const fetchAll = () => run('fetch-all', () => api.post(`/devices/${selected.id}/fetch-all`, { names: ['Device.', 'InternetGatewayDevice.'] }), 'Leitura completa enviada para a fila');
  const wake = () => run('wake', async () => {
    const res = await api.post(`/devices/${selected.id}/connection-request`, {});
    if (res.data?.success === false) throw { response: { data: { message: res.data.message } } };
    return 'O equipamento respondeu e vai processar a fila agora';
  }, '');

  const remove = async () => {
    if (!(await confirmDialog({
      title: 'Excluir equipamento',
      message: 'Remove o equipamento do sistema e do ACS, com todo o histórico. Se ele continuar configurado, voltará a aparecer no próximo contato.',
      confirmLabel: 'Excluir', danger: true, typeToConfirm: selected.serial,
    }))) return;
    setActionLoading('delete');
    try {
      await api.delete(`/devices/${selected.id}`);
      toast.success(`Equipamento ${selected.serial} excluído`);
      navigate('/devices');
    } catch (err) {
      toast.error(apiErrorMessage(err));
      setActionLoading(null);
    }
  };

  // Efeitos das abas reaproveitadas
  useEffect(() => {
    if (activeTab !== 'WiFi' || !selected) return;
    const params = (selected.parameters as Record<string, string>) || {};
    const hasAnyWifiSsid = Object.keys(params).some(k =>
      (k.startsWith('InternetGatewayDevice.LANDevice.') && k.includes('.WLANConfiguration.') && k.endsWith('.SSID')) ||
      (k.startsWith('Device.WiFi.SSID.') && k.endsWith('.SSID'))
    );
    if (hasAnyWifiSsid) return;

    let cancelled = false;
    (async () => {
      try {
        const { data } = await api.post(`/devices/${selected.id}/wifi/read`);
        if (cancelled) return;
        if (data.source === 'cache' && data.params) {
          setSelected((prev: any) => ({
            ...prev,
            parameters: { ...prev?.parameters, ...data.params },
          }));
        }
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [activeTab, selected?.id, selected?.parameters]);

  useEffect(() => {
    if (activeTab === 'Visão Geral' && selected) {
      setVirtualParamsLoading(true);
      setVirtualParams(null);
      api.get(`/devices/${selected.id}/virtual-params`)
        .then(({ data }) => setVirtualParams(data))
        .catch(() => setVirtualParams(null))
        .finally(() => setVirtualParamsLoading(false));
    }
  }, [activeTab, selected?.id]);

  useEffect(() => {
    if ((activeTab === 'Visão Geral' || activeTab === 'Clientes') && selected) {
      setConnectedDevicesLoading(true);
      api.get(`/devices/${selected.id}/connected-devices`)
        .then(({ data }) => setConnectedDevices(Array.isArray(data) ? data : []))
        .catch(() => setConnectedDevices([]))
        .finally(() => setConnectedDevicesLoading(false));
    }
  }, [activeTab, selected?.id]);


  if (notFound) {
    return (
      <div className="max-w-lg mx-auto text-center py-16">
        <Router size={32} className="mx-auto text-slate-300 mb-3" />
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">Equipamento não encontrado</h1>
        <p className="text-sm text-slate-500 mt-1">Ele pode ter sido excluído.</p>
        <Link to="/devices" className="inline-block mt-4 text-sm font-bold text-primary hover:underline">Voltar para equipamentos</Link>
      </div>
    );
  }
  if (!selected) return <Spinner label="Carregando equipamento..." />;

  const p = (selected.parameters || {}) as Record<string, string>;
  const pv = (...keys: string[]) => {
    for (const k of keys) if (p[k] !== undefined && p[k] !== '' && typeof p[k] !== 'object') return String(p[k]);
    return '';
  };
  const wanIp = pv('InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.ExternalIPAddress', 'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANIPConnection.1.ExternalIPAddress') || selected.wanIp || selected.ipAddress;
  const pppoe = pv('InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.Username', 'Device.PPP.Interface.1.Username');
  const rx = pv('InternetGatewayDevice.WANDevice.2.X_ZTE-COM_WANPONInterfaceConfig.RXPower', 'InternetGatewayDevice.WANDevice.1.X_ZTE-COM_WANPONInterfaceConfig.RXPower');
  // Coluna uptime é atualizada a cada Inform; o valor na árvore só quando ela é regravada
  const upSeconds = selected.uptime || parseInt(pv('InternetGatewayDevice.DeviceInfo.UpTime', 'Device.DeviceInfo.UpTime') || '0', 10);
  const online = selected.status === 'ONLINE';

  const summary = [
    { icon: Clock, label: 'Último contato', value: relativeTime(selected.lastInform), title: dateTime(selected.lastInform) },
    { icon: Zap, label: 'Ligado há', value: fmtUptime(upSeconds) },
    { icon: Globe, label: 'IP WAN', value: wanIp || '—', mono: true },
    { icon: Cpu, label: 'Firmware', value: selected.firmwareVersion || '—', mono: true },
    ...(pppoe ? [{ icon: Router, label: 'Login PPPoE', value: pppoe, mono: true }] : []),
    ...(rx ? [{ icon: Signal, label: 'Sinal óptico (RX)', value: `${rx} dBm`, mono: true }] : []),
  ];

  const TABS: { id: Tab; label: string; count?: number }[] = [
    { id: 'Visão Geral', label: 'Visão geral' },
    { id: 'Comandos', label: 'Comandos', count: tasks.active.length },
    { id: 'WiFi', label: 'Wi-Fi' },
    { id: 'Rede', label: 'Rede' },
    { id: 'Clientes', label: 'Clientes conectados' },
    { id: 'Parâmetros', label: 'Parâmetros' },
    { id: 'Descoberta', label: 'Descoberta' },
    { id: 'Logs', label: 'Eventos' },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        back={<Link to="/devices" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-primary mb-2"><ArrowLeft size={14} /> Equipamentos</Link>}
        title={<span className="font-mono">{selected.serial}</span>}
        subtitle={<span className="inline-flex flex-wrap items-center gap-2"><DeviceStatus status={selected.status} /> {[selected.manufacturer, selected.modelName].filter(Boolean).join(' ')}{selected.client?.name ? ` · ${selected.client.name}` : ''}</span>}
        actions={canOperate && (
          <>
            <Button icon={Power} onClick={reboot} loading={actionLoading === 'reboot'}>Reiniciar</Button>
            <Button icon={Radio} onClick={readWifi} loading={actionLoading === 'wifi'}>Ler Wi-Fi</Button>
            <Button icon={Database} onClick={fetchAll} loading={actionLoading === 'fetch-all'}>Ler tudo</Button>
            <Button icon={Settings} onClick={provision} loading={actionLoading === 'provision'}>Provisionar</Button>
            <Button icon={Download} onClick={firmware} loading={actionLoading === 'update'}>Firmware</Button>
            <Button icon={Zap} onClick={wake} loading={actionLoading === 'wake'} title="Pede ao equipamento para se conectar agora (não funciona atrás de CGNAT)">Acordar</Button>
          </>
        )}
      />

      <PendingBanner count={tasks.active.length} next={next} online={online} />

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        {summary.map((s) => (
          <div key={s.label} className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3" title={(s as any).title}>
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500 uppercase tracking-wider"><s.icon size={12} /> {s.label}</div>
            <div className={`mt-1 text-sm font-semibold text-slate-900 dark:text-white truncate ${(s as any).mono ? 'font-mono' : ''}`}>{s.value}</div>
          </div>
        ))}
      </div>

      <Card padded={false}>
        <div className="px-3 pt-2"><Tabs<Tab> tabs={TABS} value={activeTab} onChange={setActiveTab} /></div>
        <div className="p-5 space-y-5">
          {activeTab === 'Comandos' && <CommandList active={tasks.active} recent={tasks.recent} onChanged={tasks.reload} />}
            {activeTab === 'Visão Geral' && (
              <>
                {/* Tags */}
                {selected.tags?.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {selected.tags.map((tag: string) => (
                      <span key={String(tag)} className="text-[10px] font-bold bg-primary/10 text-primary px-2 py-0.5 rounded-full">{String(tag)}</span>
                    ))}
                  </div>
                )}

                {/* Key Metrics Cards */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  {[
                    { label: 'Último Inform', value: fmt(selected.lastInform) },
                    ...(virtualParams ? Object.entries(virtualParams).map(([key, val]) => ({
                      label: key,
                      value: String(val ?? '-'),
                    })) : []),
                    { label: 'Serial', value: selected.serial },
                    { label: 'Product Class', value: String((selected.parameters as any)?.['InternetGatewayDevice.DeviceInfo.ProductClass'] || (selected.parameters as any)?.['Device.DeviceInfo.ProductClass'] || '-') },
                    { label: 'OUI', value: String(selected.oui || (selected.parameters as any)?.['InternetGatewayDevice.DeviceInfo.ManufacturerOUI'] || (selected.parameters as any)?.['Device.DeviceInfo.ManufacturerOUI'] || '-') },
                    { label: 'Fabricante', value: String(selected.manufacturer || '-') },
                    { label: 'Hardware', value: String(selected.model?.hwVersion || selected.hardwareVersion || '-') },
                    { label: 'Software', value: String(selected.firmwareVersion || '-') },
                  ].map(f => (
                    <div key={f.label} className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                      <div className="text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-1">{f.label}</div>
                      <div className="text-xs font-semibold text-slate-900 dark:text-white font-mono truncate">{f.value}</div>
                    </div>
                  ))}
                </div>

                {/* WiFi Section — only shown when data available */}
                 {(() => {
                   const p = selected.parameters as Record<string, string> || {};
                   // Discover every WiFi instance the CPE actually exposes, by
                   // scanning all namespaces (TR-098 WLANConfiguration.*, TR-181
                   // Device.WiFi.SSID.* and the ZTE WIFI.* variant). Mirrors the
                   // GenieACS behaviour of listing all radios with their state
                   // (active/disabled) instead of only fixed instances 1 and 5.
                    const instances = new Set<number>();
                    const addInst = (prefix: string) => {
                      Object.keys(p).forEach((k) => {
                        const m = k.match(new RegExp('^' + prefix.replace(/[.*]/g, '\\$&') + '\\.(\\d+)\\.SSID$'));
                        if (m) instances.add(parseInt(m[1], 10));
                      });
                    };
                    addInst('InternetGatewayDevice.LANDevice.1.WLANConfiguration');
                    addInst('InternetGatewayDevice.LANDevice.1.WIFI.SSID');
                    addInst('Device.WiFi.SSID');
                    if (instances.size === 0) return null;
                    const sorted = Array.from(instances).sort((a, b) => a - b);
                    const bandFor = (i: number): string => {
                      const std = p[`InternetGatewayDevice.LANDevice.1.WLANConfiguration.${i}.Standard`]
                        || p[`InternetGatewayDevice.LANDevice.1.WIFI.SSID.${i}.Standard`] || '';
                      const freq = p[`InternetGatewayDevice.LANDevice.1.WLANConfiguration.${i}.X_ZTE-COM_OperatingFrequencyBand`]
                        || p[`InternetGatewayDevice.LANDevice.1.WIFI.SSID.${i}.X_ZTE-COM_OperatingFrequencyBand`] || '';
                      if (/5|ac|ax/.test(std) || /5\.?GHz/i.test(freq)) return '5GHz';
                      if (/2\.?4/.test(freq) || /b,g|n/.test(std)) return '2.4GHz';
                      return i === 1 ? '2.4GHz' : `${i}`;
                    };
                    const get = (i: number, ...keys: string[]) => {
                      for (const k of keys) if (p[k] !== undefined && p[k] !== '') return p[k];
                      return '-';
                    };
                     return (
                       <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                         {sorted.map((i) => {
                           const enable = String(
                             p[`InternetGatewayDevice.LANDevice.1.WLANConfiguration.${i}.Enable`]
                             ?? p[`InternetGatewayDevice.LANDevice.1.WIFI.SSID.${i}.Enable`]
                             ?? p[`Device.WiFi.SSID.${i}.Enable`]
                             ?? ''
                           );
                           const active = enable === '1' || enable.toLowerCase() === 'true';
                           // Overview only shows active WiFi interfaces.
                           if (!active) return null;
                           const ssid = get(i,
                            `InternetGatewayDevice.LANDevice.1.WLANConfiguration.${i}.SSID`,
                            `InternetGatewayDevice.LANDevice.1.WIFI.SSID.${i}.SSID`,
                            `InternetGatewayDevice.LANDevice.1.WIFI.AccessPoint.${i}.SSID`,
                            `Device.WiFi.SSID.${i}.SSID`);
                          const pass = get(i,
                             `InternetGatewayDevice.LANDevice.1.WLANConfiguration.${i}.KeyPassphrase`,
                             `InternetGatewayDevice.LANDevice.1.WIFI.AccessPoint.${i}.Security.KeyPassphrase`,
                             `Device.WiFi.AccessPoint.${i}.Security.KeyPassphrase`,
                             `Device.WiFi.AccessPoint.${i}.Security.X_TP_PreSharedKey`);
                          const ch = get(i,
                            `InternetGatewayDevice.LANDevice.1.WLANConfiguration.${i}.Channel`,
                            `InternetGatewayDevice.LANDevice.1.WIFI.SSID.${i}.Channel`);
                          const sta = get(i,
                            `InternetGatewayDevice.LANDevice.1.WLANConfiguration.${i}.Status`,
                            `InternetGatewayDevice.LANDevice.1.WIFI.SSID.${i}.Status`);
                          const assoc = get(i,
                            `InternetGatewayDevice.LANDevice.1.WLANConfiguration.${i}.TotalAssociations`);
                          return (
                            <div key={i}>
                              <section>
                                <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-3">
                                  <Wifi size={13} className="inline mr-1.5 -mt-0.5" />
                                  Wi-Fi {bandFor(i)} (instância {i})
                                  <span className={`inline ml-2 px-1.5 py-0.5 rounded text-[9px] font-bold ${active ? 'bg-success/15 text-success' : 'bg-slate-200 text-slate-500'}`}>
                                    {active ? 'ATIVO' : 'DESATIVADO'}
                                  </span>
                                </h4>
                                <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                                  <div className="flex justify-between text-xs"><span className="text-slate-500">SSID</span><span className="font-mono font-semibold text-slate-900 dark:text-white">{ssid}</span></div>
                                  <div className="flex justify-between text-xs"><span className="text-slate-500">Senha</span><MaskedSecret value={pass} /></div>
                                  <div className="flex justify-between text-xs"><span className="text-slate-500">Canal</span><span className="font-mono font-semibold text-slate-900 dark:text-white">{ch}</span></div>
                                  <div className="flex justify-between text-xs"><span className="text-slate-500">Status</span><span className="font-mono font-semibold text-slate-900 dark:text-white">{sta}</span></div>
                                  <div className="flex justify-between text-xs"><span className="text-slate-500">Clientes Conectados</span><span className="font-mono font-semibold text-slate-900 dark:text-white">{assoc}</span></div>
                                </div>
                              </section>
                            </div>
                          );
                        })}
                      </div>
                    );
                 })()}

                {/* LAN Hosts */}
                <section>
                  <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-3">Dispositivos na rede local</h4>
                  <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-700">
                          <th className="text-left px-3 py-2 font-bold text-slate-500 text-[10px] uppercase">Nome</th>
                          <th className="text-left px-3 py-2 font-bold text-slate-500 text-[10px] uppercase">IP</th>
                          <th className="text-left px-3 py-2 font-bold text-slate-500 text-[10px] uppercase">MAC</th>
                          <th className="text-left px-3 py-2 font-bold text-slate-500 text-[10px] uppercase">Interface</th>
                          <th className="text-left px-3 py-2 font-bold text-slate-500 text-[10px] uppercase">Ativo</th>
                        </tr>
                      </thead>
                      <tbody>
                        {connectedDevices.length > 0 ? connectedDevices.map((cd: any, i: number) => (
                          <tr key={i} className="border-b border-slate-100 dark:border-slate-800/50 last:border-0">
                            <td className="px-3 py-2 font-semibold text-slate-900 dark:text-white">{String(cd.hostname || cd.name || '-')}</td>
                            <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-400">{String(cd.ip || '-')}</td>
                            <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-400">{String(cd.mac || '-')}</td>
                            <td className="px-3 py-2">{String(cd.interface || (cd.isWireless !== undefined ? (cd.isWireless ? 'WiFi' : 'LAN') : '-'))}</td>
                            <td className="px-3 py-2">
                              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${cd.active !== false ? 'bg-success/10 text-success' : 'bg-slate-100 text-slate-400'}`}>
                                {cd.active !== false ? 'Ativo' : 'Inativo'}
                              </span>
                            </td>
                          </tr>
                        )) : (
                          <tr><td colSpan={5} className="px-3 py-4 text-center text-slate-400 italic">
                            {connectedDevicesLoading ? 'Carregando...' : 'Nenhum dispositivo encontrado'}
                          </td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>

              </>
            )}

            {activeTab === 'Parâmetros' && (
              <section>
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Todos os parâmetros</h4>
                  {selected.parameters && typeof selected.parameters === 'object' && (
                    <span className="text-[10px] text-slate-400 font-mono">
                      {Object.keys(selected.parameters).filter(k => !k.startsWith('__')).length} parâmetros
                    </span>
                  )}
                </div>
                <div className="relative mb-3">
                  <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Filtrar parâmetros..."
                    value={paramSearch}
                    onChange={e => setParamSearch(e.target.value)}
                    className="w-full pl-7 pr-3 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-primary/30"
                  />
                </div>
                <div className="bg-slate-50 dark:bg-slate-800/50 rounded-lg font-mono text-xs max-h-[500px] overflow-y-auto">
                  {(() => {
                    const params = selected.parameters && typeof selected.parameters === 'object' && !Array.isArray(selected.parameters)
                      ? (selected.parameters as Record<string, string>) : {};
                    const entries = Object.entries(params).filter(([k]) => !k.startsWith('__'));
                    const filtered = paramSearch
                      ? entries.filter(([k, v]) => k.toLowerCase().includes(paramSearch.toLowerCase()) || String(v).toLowerCase().includes(paramSearch.toLowerCase()))
                      : entries;
                    if (filtered.length === 0) {
                      return <p className="p-3 text-slate-400 italic">
                        {paramSearch ? 'Nenhum parâmetro encontrado' : 'Nenhum parâmetro disponível'}
                      </p>;
                    }

                    // Build tree from flat paths
                    interface TreeNode {
                      name: string;
                      path: string;
                      children: Record<string, TreeNode>;
                      value?: string;
                    }
                    const root: Record<string, TreeNode> = {};
                    for (const [key, val] of filtered) {
                      const parts = key.split('.');
                      let level = root;
                      let acc = '';
                      for (let i = 0; i < parts.length; i++) {
                        const part = parts[i];
                        acc += (acc ? '.' : '') + part;
                        if (i === parts.length - 1) {
                          level[part] = { name: part, path: acc, children: {}, value: val };
                        } else {
                          if (!level[part]) level[part] = { name: part, path: acc, children: {} };
                          level = level[part].children;
                        }
                      }
                    }

                    const renderTree = (nodes: Record<string, TreeNode>, depth: number): React.ReactNode[] => {
                      return Object.entries(nodes).sort(([a], [b]) => a.localeCompare(b)).map(([name, node]) => {
                        const hasChildren = Object.keys(node.children).length > 0;
                        const isExpanded = expandedSections.has(node.path);
                        if (hasChildren) {
                          return (
                            <div key={node.path}>
                              <button
                                onClick={() => toggleSection(node.path)}
                                className="flex items-center gap-1 w-full text-left px-3 py-1 hover:bg-slate-100 dark:hover:bg-slate-700/50 transition-colors"
                                style={{ paddingLeft: `${12 + depth * 14}px` }}
                              >
                                {isExpanded ? <ChevronDown size={10} className="text-slate-400 flex-shrink-0" /> : <ChevronRight size={10} className="text-slate-400 flex-shrink-0" />}
                                <span className="text-slate-500 font-semibold">{node.path}</span>
                              </button>
                              {isExpanded && renderTree(node.children, depth + 1)}
                            </div>
                          );
                        }
                        return (
                          <div
                            key={node.path}
                            className="flex items-center gap-2 px-3 py-0.5 hover:bg-slate-100 dark:hover:bg-slate-700/50 transition-colors"
                            style={{ paddingLeft: `${12 + depth * 14}px` }}
                          >
                            <span className="text-primary break-all">{node.path}</span>
                            <span className="text-slate-300 flex-shrink-0">=</span>
                            <span className="text-slate-900 dark:text-white break-all min-w-0">{String(node.value)}</span>
                          </div>
                        );
                      });
                    };

                    return <div className="py-1">{renderTree(root, 0)}</div>;
                  })()}
                </div>
              </section>
            )}

            {activeTab === 'Rede' && (
              <section>
                <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-3">Configuração de Rede</h4>
                <div className="space-y-3">
                  {(() => {
                    const p = selected.parameters as Record<string, string> || {};
                    const g = (path: string) => {
                      const v = p[path];
                      if (!v) return '-';
                      if (typeof v === 'object') return '';
                      return String(v);
                    };

                    const wanLink = g('InternetGatewayDevice.WANDevice.1.WANCommonInterfaceConfig.PhysicalLinkStatus');
                    const wanType = g('InternetGatewayDevice.WANDevice.1.WANCommonInterfaceConfig.WANAccessType');
                    const wanExtIp = g('InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.ExternalIPAddress');
                    const wanEnabled = g('InternetGatewayDevice.WANDevice.1.WANCommonInterfaceConfig.EnabledForInternet');

                    const rxPower = g('InternetGatewayDevice.WANDevice.2.X_ZTE-COM_WANPONInterfaceConfig.RXPower');
                    const txPower = g('InternetGatewayDevice.WANDevice.2.X_ZTE-COM_WANPONInterfaceConfig.TXPower');
                    const temp = g('InternetGatewayDevice.WANDevice.2.X_ZTE-COM_WANPONInterfaceConfig.TransceiverTemperature');
                    const volt = g('InternetGatewayDevice.WANDevice.2.X_ZTE-COM_WANPONInterfaceConfig.SupplyVoltage');
                    const bias = g('InternetGatewayDevice.WANDevice.2.X_ZTE-COM_WANPONInterfaceConfig.BiasCurrent');

                    const lanGw = g('InternetGatewayDevice.LANDevice.1.LANHostConfigManagement.IPRouters');
                    const lanSubnet = g('InternetGatewayDevice.LANDevice.1.LANHostConfigManagement.SubnetMask');
                    const lanDhcp = g('InternetGatewayDevice.LANDevice.1.LANHostConfigManagement.DHCPServerEnable');
                    const lanDns = g('InternetGatewayDevice.LANDevice.1.LANHostConfigManagement.DNSServers');
                    const lanMac = g('InternetGatewayDevice.LANDevice.1.LANHostConfigManagement.MACAddress');
                    const dhcpMin = g('InternetGatewayDevice.LANDevice.1.LANHostConfigManagement.MinAddress');
                    const dhcpMax = g('InternetGatewayDevice.LANDevice.1.LANHostConfigManagement.MaxAddress');
                    const dhcpLease = g('InternetGatewayDevice.LANDevice.1.LANHostConfigManagement.DHCPLeaseTime');

                    const acsUrl = g('InternetGatewayDevice.ManagementServer.URL');
                    const crUrl = g('InternetGatewayDevice.ManagementServer.ConnectionRequestURL');
                    const informInt = g('InternetGatewayDevice.ManagementServer.PeriodicInformInterval');
                    const informEn = g('InternetGatewayDevice.ManagementServer.PeriodicInformEnable');
                    const acsUser = g('InternetGatewayDevice.ManagementServer.Username');

                    const txBytes = g('InternetGatewayDevice.WANDevice.1.WANCommonInterfaceConfig.TotalBytesSent');
                    const rxBytes = g('InternetGatewayDevice.WANDevice.1.WANCommonInterfaceConfig.TotalBytesReceived');
                    const txPkts = g('InternetGatewayDevice.WANDevice.1.WANCommonInterfaceConfig.TotalPacketsSent');
                    const rxPkts = g('InternetGatewayDevice.WANDevice.1.WANCommonInterfaceConfig.TotalPacketsReceived');

                    const fmtBytes = (b: string) => {
                      const n = parseInt(b);
                      if (!n) return b;
                      if (n > 1073741824) return (n / 1073741824).toFixed(1) + ' GB';
                      if (n > 1048576) return (n / 1048576).toFixed(1) + ' MB';
                      if (n > 1024) return (n / 1024).toFixed(1) + ' KB';
                      return n + ' B';
                    };

                    return (
                      <>
                        <div className="grid grid-cols-2 gap-3">
                          <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-lg">
                            <div className="text-sm font-bold text-slate-900 dark:text-white mb-2">WAN</div>
                            <div className="space-y-1 text-xs">
                              <p><span className="text-slate-400">Tipo:</span> <strong className="text-slate-700 dark:text-slate-300">{wanType}</strong></p>
                              <p><span className="text-slate-400">Link:</span> <span className={`font-bold ${wanLink === 'Up' ? 'text-success' : 'text-danger'}`}>{wanLink}</span></p>
                              <p><span className="text-slate-400">IP Externo:</span> <strong className="font-mono text-slate-700 dark:text-slate-300">{wanExtIp}</strong></p>
                              <p><span className="text-slate-400">Internet:</span> {wanEnabled === '1' ? '✓' : '✗'}</p>
                            </div>
                          </div>
                          <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-lg">
                            <div className="text-sm font-bold text-slate-900 dark:text-white mb-2">GPON Óptico</div>
                            <div className="space-y-1 text-xs">
                              <p><span className="text-slate-400">RX:</span> <strong className="font-mono text-slate-700 dark:text-slate-300">{rxPower}</strong> <span className="text-slate-400">dBm</span></p>
                              <p><span className="text-slate-400">TX:</span> <strong className="font-mono text-slate-700 dark:text-slate-300">{txPower}</strong> <span className="text-slate-400">dBm</span></p>
                              <p><span className="text-slate-400">Temp:</span> <strong className="font-mono text-slate-700 dark:text-slate-300">{temp}</strong> <span className="text-slate-400">°C</span></p>
                              <p><span className="text-slate-400">Tensão:</span> <strong className="font-mono text-slate-700 dark:text-slate-300">{volt}</strong> <span className="text-slate-400">mV</span></p>
                              <p><span className="text-slate-400">Corrente:</span> <strong className="font-mono text-slate-700 dark:text-slate-300">{bias}</strong> <span className="text-slate-400">mA</span></p>
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-lg">
                            <div className="text-sm font-bold text-slate-900 dark:text-white mb-2">LAN</div>
                            <div className="space-y-1 text-xs">
                              <p><span className="text-slate-400">Gateway:</span> <strong className="font-mono text-slate-700 dark:text-slate-300">{lanGw}</strong></p>
                              <p><span className="text-slate-400">Subnet:</span> <strong className="font-mono text-slate-700 dark:text-slate-300">{lanSubnet}</strong></p>
                              <p><span className="text-slate-400">MAC:</span> <strong className="font-mono text-slate-700 dark:text-slate-300">{lanMac}</strong></p>
                              <p><span className="text-slate-400">DNS:</span> <strong className="font-mono text-slate-700 dark:text-slate-300">{lanDns}</strong></p>
                              <p><span className="text-slate-400">DHCP:</span> {lanDhcp === '1' ? <span className="text-success font-bold">Ativo</span> : <span className="text-slate-400">Inativo</span>} ({dhcpMin} - {dhcpMax}, {dhcpLease}s)</p>
                            </div>
                          </div>
                          <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-lg">
                            <div className="text-sm font-bold text-slate-900 dark:text-white mb-2">TR-069</div>
                            <div className="space-y-1 text-xs">
                              <p><span className="text-slate-400">ACS URL:</span> <strong className="font-mono text-slate-700 dark:text-slate-300 text-[10px] break-all">{acsUrl}</strong></p>
                              <p><span className="text-slate-400">CR URL:</span> <strong className="font-mono text-slate-700 dark:text-slate-300 text-[10px] break-all">{crUrl}</strong></p>
                              <p><span className="text-slate-400">Inform:</span> <strong className="text-slate-700 dark:text-slate-300">{informInt}s</strong> (ativado: {informEn === 'true' || informEn === '1' ? '✓' : '✗'})</p>
                              <p><span className="text-slate-400">Usuário:</span> <strong className="font-mono text-slate-700 dark:text-slate-300">{acsUser}</strong></p>
                            </div>
                          </div>
                        </div>

                        <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-lg">
                          <div className="text-sm font-bold text-slate-900 dark:text-white mb-2">Tráfego WAN</div>
                          <div className="grid grid-cols-2 gap-3 text-xs">
                            <div>
                              <p className="text-slate-400">Enviado</p>
                              <p className="font-mono font-bold text-slate-700 dark:text-slate-300">{fmtBytes(txBytes)}</p>
                              <p className="text-[10px] text-slate-400">{txPkts} pacotes</p>
                            </div>
                            <div>
                              <p className="text-slate-400">Recebido</p>
                              <p className="font-mono font-bold text-slate-700 dark:text-slate-300">{fmtBytes(rxBytes)}</p>
                              <p className="text-[10px] text-slate-400">{rxPkts} pacotes</p>
                            </div>
                          </div>
                        </div>

                        <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-lg space-y-3">
                          <div className="text-sm font-bold text-slate-900 dark:text-white">Connection Request</div>

                          <div>
                            <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">URL pública do ACS (só para este equipamento)</label>
                            <input
                              type="text"
                              defaultValue={selected.acsPublicUrlOverride || ''}
                              placeholder="Em branco = usa a URL global"
                              onBlur={async (e) => {
                                const val = e.target.value.trim() || undefined;
                                try {
                                  const { data } = await api.patch(`/devices/${selected.id}/acs-config`, { acsPublicUrlOverride: val });
                                  setSelected((prev: any) => ({ ...prev, acsPublicUrlOverride: data.acsPublicUrlOverride }));
                                } catch {}
                              }}
                              className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono focus:ring-2 focus:ring-primary/20 outline-none"
                            />
                          </div>

                          <div>
                            <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">URL de Connection Request</label>
                            <div className="flex gap-2">
                              <input
                                type="text"
                                defaultValue={selected.connectionRequestUrl || ''}
                                placeholder="http://192.168.1.1:7547/"
                                onBlur={async (e) => {
                                  const val = e.target.value.trim() || undefined;
                                  try {
                                    const { data } = await api.patch(`/devices/${selected.id}/acs-config`, { connectionRequestUrl: val });
                                    setSelected((prev: any) => ({ ...prev, connectionRequestUrl: data.connectionRequestUrl }));
                                  } catch {}
                                }}
                                className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono focus:ring-2 focus:ring-primary/20 outline-none"
                              />
                            </div>
                            <p className="text-[10px] text-slate-400 mt-1">Informada pelo equipamento ou definida manualmente</p>
                          </div>

                          <div>
                            <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">Usuário do Connection Request</label>
                            <input
                              type="text"
                              defaultValue={selected.connectionRequestUsername || ''}
                              placeholder={selected.serial || 'serial'}
                              onBlur={async (e) => {
                                const val = e.target.value.trim() || undefined;
                                try {
                                  const { data } = await api.patch(`/devices/${selected.id}/acs-config`, { connectionRequestUsername: val });
                                  setSelected((prev: any) => ({ ...prev, connectionRequestUsername: data.connectionRequestUsername }));
                                } catch {}
                              }}
                              className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono focus:ring-2 focus:ring-primary/20 outline-none"
                            />
                            <p className="text-[10px] text-slate-400 mt-1">Padrão: serial do equipamento</p>
                          </div>

                          <div>
                            <label className="text-[10px] font-bold text-slate-400 uppercase mb-1 block">Senha do Connection Request</label>
                            <input
                              type="password"
                              defaultValue={selected.connectionRequestPassword || ''}
                              placeholder={selected.serial || 'serial'}
                              onBlur={async (e) => {
                                const val = e.target.value.trim() || undefined;
                                try {
                                  const { data } = await api.patch(`/devices/${selected.id}/acs-config`, { connectionRequestPassword: val });
                                  setSelected((prev: any) => ({ ...prev, connectionRequestPassword: data.connectionRequestPassword }));
                                } catch {}
                              }}
                              className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono focus:ring-2 focus:ring-primary/20 outline-none"
                            />
                            <p className="text-[10px] text-slate-400 mt-1">Padrão: serial do equipamento</p>
                          </div>

                          <button
                            onClick={async () => {
                              try {
                                const { data } = await api.post(`/devices/${selected.id}/connection-request`);
                                notify(data.message);
                              } catch (err: any) {
                                notify(err.response?.data?.message || 'Falha ao acordar o equipamento');
                              }
                            }}
                            disabled={!selected.connectionRequestUrl || !canOperate}
                            className="flex items-center justify-center gap-2 w-full py-2 rounded-lg text-xs font-bold bg-primary text-white hover:opacity-90 transition-opacity disabled:opacity-40"
                          >
                            <ExternalLink size={14} /> Acordar equipamento agora
                          </button>
                        </div>
                      </>
                    );
                  })()}
                </div>
              </section>
            )}

            {activeTab === 'WiFi' && (
              <section>
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Configuração de Wi-Fi</h4>
                  <button
                    onClick={async () => {
                      try {
                        const { data } = await api.post(`/devices/${selected.id}/discover`);
                        notify(data.message);
                      } catch (err: any) {
                        notify(err.response?.data?.message || 'Não foi possível iniciar a descoberta');
                      }
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-200 hover:bg-slate-50 transition-colors"
                  >
                    <RadioTower size={13} /> Descobrir parâmetros de Wi-Fi
                  </button>
                </div>

                {(() => {
                  const p = selected.parameters as Record<string, string> || {};
                  const allParams = { ...p, ...(discoveryStatus?.wifiParams || {}) };

                  const wlanInstances: Record<string, Record<string, string>> = {};
                  Object.entries(allParams).forEach(([key, val]) => {
                    const igdMatch = key.match(/InternetGatewayDevice\.LANDevice\.\d+\.WLANConfiguration\.(\d+)\.(.+)/);
                    const devMatch = key.match(/^Device\.WiFi\.(SSID|AccessPoint|Radio|EndPoint)\.(\d+)\.(.+)/);
                    const zteMatch = key.match(/^InternetGatewayDevice\.LANDevice\.\d+\.WIFI\.(SSID|AccessPoint|Radio)\.(\d+)\.(.+)/);
                    const idx = igdMatch?.[1] || devMatch?.[2] || zteMatch?.[2];
                    let subKey: string = key;
                    if (igdMatch?.[2]) subKey = igdMatch[2];
                    else if (devMatch?.[3]) subKey = devMatch[3];
                    else if (zteMatch) subKey = `${zteMatch[1]}.${zteMatch[3]}`;
                    if (idx) {
                      if (!wlanInstances[idx]) wlanInstances[idx] = {};
                      wlanInstances[idx][subKey] = String(val);
                    }
                  });

                  const bandLabels: Record<string, string> = { '1': '2.4 GHz', '2': '2.4 GHz (Guest)', '3': '5 GHz', '4': '5 GHz (Guest)', '5': '2.4 GHz IoT', '6': '5 GHz IoT', '7': '6 GHz', '8': '6 GHz (Guest)' };

                  const hasDiscoveredWifi = discoveryStatus?.wifiParams && Object.keys(discoveryStatus.wifiParams).length > 0;

                  const instances = Object.entries(wlanInstances).sort(([a], [b]) => Number(a) - Number(b));

                  return (
                    <div className="space-y-3">
                      {instances.length === 0 && (
                        <div className="p-6 text-center">
                          <Wifi size={32} className="mx-auto text-slate-300 mb-2" />
                          <p className="text-sm text-slate-400">Nenhum parâmetro de Wi-Fi encontrado. Clique em "Descobrir parâmetros de Wi-Fi".</p>
                        </div>
                      )}

                       {instances.map(([idx, params]) => {
                          const ssid = params['SSID'] || params['SSID.SSID'] || '';
                          const pwdKey = Object.keys(params).find(k => k.toLowerCase().includes('keypassphrase') || k.toLowerCase().includes('presharedkey'));
                          const password = pwdKey ? params[pwdKey] : '';
                          const enabled = params['Enable'] === '1' || params['Enable'] === 'true' || params['SSID.Enable'] === '1' || params['AccessPoint.Enable'] === '1';
                          const channel = params['Channel'] || '-';
                          const standard = params['Standard'] || params['X_ZTE-COM_Standard'] || '-';
                          const bandwidth = params['X_ZTE-COM_BandWidth'] || params['OperatingStandards'] || '-';
                          const associations = params['TotalAssociations'] || params['X_ZTE-COM_TotalAssociations'] || '-';
                          const freqBand = params['OperatingFrequencyBand'] || params['X_ZTE-COM_OperatingFrequencyBand'] || params['SSID.X_ZTE-COM_OperatingFrequencyBand'] || bandLabels[idx] || `Band ${idx}`;
                         return (
                           <div key={idx} className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-lg border border-slate-100 dark:border-slate-700/50">
                             <div className="flex items-center justify-between mb-3">
                               <div className="flex items-center gap-3">
                                 <div className={`w-3 h-3 rounded-full ${enabled ? 'bg-success' : 'bg-slate-300'}`} />
                                 <div>
                                   <span className="text-sm font-bold text-slate-900 dark:text-white">WLAN {idx} — {freqBand}</span>
                                   <div className="text-[10px] text-slate-400 font-mono">Canal: {channel} | Clientes: {associations}</div>
                                 </div>
                               </div>
                               <div className="flex items-center gap-2">
                                 <button
                                   onClick={async () => {
                                     setWifiSaving(`toggle-${idx}`);
                                     setWifiSaveMsg(null);
                                     try {
                                       const { data } = await api.post(`/devices/${selected.id}/wifi/enable`, {
                                         enabled: !enabled,
                                         instance: Number(idx)
                                       });
                                       setWifiSaveMsg(`Wi-Fi será ${!enabled ? 'ativado' : 'desativado'}. Aguardando o equipamento...`);
                                       const taskId = data.task?.id;
                                       if (taskId) {
                                         let attempts = 0;
                                         const poll = setInterval(async () => {
                                           try {
                                             const { data: t } = await api.get(`/tasks/${taskId}`);
                                             if (t.status === 'COMPLETED') {
                                               setWifiSaveMsg(`Wi-Fi ${!enabled ? 'ativado' : 'desativado'}!`);
                                               clearInterval(poll);
                                               setWifiSaving(null);
                                               selectDevice(selected.id);
                                             } else if (t.status === 'FAILED') {
                                               setWifiSaveMsg(`Falha ao ${!enabled ? 'ativar' : 'desativar'} o Wi-Fi: ` + (t.error || 'erro desconhecido'));
                                               clearInterval(poll);
                                               setWifiSaving(null);
                                             } else {
                                               setWifiSaveMsg(t.status === 'IN_PROGRESS' ? 'Enviado ao ACS. Aguardando o próximo contato do equipamento...' : 'Na fila...');
                                             }
                                           } catch { clearInterval(poll); setWifiSaving(null); }
                                           if (++attempts > 160) { clearInterval(poll); setWifiSaving(null); setWifiSaveMsg('O equipamento ainda não aplicou. Acompanhe na aba Comandos.'); }
                                         }, 3000);
                                       } else {
                                         setTimeout(() => { setWifiSaving(null); selectDevice(selected.id); }, 2000);
                                       }
                                     } catch (err: any) {
                                       setWifiSaveMsg('Erro: ' + (err.response?.data?.message || err.message));
                                       setTimeout(() => setWifiSaving(null), 3000);
                                     }
                                   }}
                                   disabled={wifiSaving?.startsWith('toggle-')}
                                   className={`flex items-center gap-1 px-2.5 py-1 rounded text-[10px] font-bold transition-all ${enabled
                                     ? 'bg-success/10 text-success hover:bg-success/20 border border-success/20'
                                     : 'bg-slate-100 text-slate-500 hover:bg-slate-200 border border-slate-200 dark:hover:bg-slate-700'
                                   } disabled:opacity-40`}
                                 >
                                   {enabled ? 'Desativar' : 'Ativar'} Wi-Fi
                                 </button>
                               </div>
                             </div>

                             <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                               <div className="space-y-1">
                                 <label className="text-[10px] font-bold text-slate-400 uppercase block">Nome da rede (SSID)</label>
                                 <input
                                   type="text"
                                   defaultValue={ssid}
                                   id={`wifi-ssid-${idx}`}
                                   className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono focus:ring-2 focus:ring-primary/20 outline-none"
                                 />
                               </div>
                               <div className="space-y-1">
                                 <label className="text-[10px] font-bold text-slate-400 uppercase block">Senha</label>
                                 <div className="relative">
                                   <input
                                     type={showPassword ? 'text' : 'password'}
                                     defaultValue={password}
                                     id={`wifi-password-${idx}`}
                                     className="w-full pr-7 px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono focus:ring-2 focus:ring-primary/20 outline-none"
                                   />
                                 </div>
                               </div>
                               <div className="space-y-1">
                                 <label className="text-[10px] font-bold text-slate-400 uppercase block">Padrão</label>
                                 <div className="px-2 py-1.5 text-xs font-mono text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded border border-slate-200 dark:border-slate-700">
                                   {standard}
                                 </div>
                               </div>
                             </div>

                             <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                               <div className="flex flex-wrap gap-3 text-[10px] font-mono text-slate-500">
                                 <span>Canal: <strong className="text-slate-700 dark:text-slate-300">{channel}</strong></span>
                                 <span>Largura de banda: <strong className="text-slate-700 dark:text-slate-300">{bandwidth}</strong></span>
                               </div>

                               <div className="flex items-center gap-2">
                                 <button
                                   onClick={async () => {
                                     const sid = (document.getElementById(`wifi-ssid-${idx}`) as HTMLInputElement).value;
                                     const pw = (document.getElementById(`wifi-password-${idx}`) as HTMLInputElement).value;
                                     if (!sid || !pw) { notify('Preencha o nome da rede e a senha'); return; }
                                     setWifiSaving(idx);
                                     setWifiSaveMsg(null);
                                     try {
                                       const { data } = await api.post(`/devices/${selected.id}/wifi`, { ssid: sid, password: pw, instance: Number(idx) });
                                       setWifiSaveMsg('Enviado. Aguardando o equipamento aplicar — pode levar alguns minutos (acompanhe em Comandos).');
                                       const taskId = data.task?.id;
                                       if (taskId) {
                                         let attempts = 0;
                                         const poll = setInterval(async () => {
                                           try {
                                             const { data: t } = await api.get(`/tasks/${taskId}`);
                                             if (t.status === 'COMPLETED') {
                                               setWifiSaveMsg('Aplicado com sucesso!');
                                               clearInterval(poll);
                                               setWifiSaving(null);
                                               selectDevice(selected.id);
                                             } else if (t.status === 'FAILED') {
                                               setWifiSaveMsg('Falhou: ' + (t.error || 'erro desconhecido'));
                                               clearInterval(poll);
                                               setWifiSaving(null);
                                             } else {
                                               setWifiSaveMsg(t.status === 'IN_PROGRESS' ? 'Enviado ao ACS. Aguardando o próximo contato do equipamento...' : 'Na fila...');
                                             }
                                           } catch { clearInterval(poll); setWifiSaving(null); }
                                           if (++attempts > 160) { clearInterval(poll); setWifiSaving(null); setWifiSaveMsg('O equipamento ainda não aplicou. Acompanhe na aba Comandos.'); }
                                         }, 3000);
                                       } else {
                                         setTimeout(() => { setWifiSaving(null); selectDevice(selected.id); }, 2000);
                                       }
                                     } catch (err: any) {
                                       setWifiSaveMsg('Erro: ' + (err.response?.data?.message || err.message));
                                       setTimeout(() => setWifiSaving(null), 3000);
                                     }
                                   }}
                                   disabled={wifiSaving === idx}
                                   className="flex items-center gap-1 px-3 py-1.5 rounded text-xs font-bold bg-primary text-white hover:opacity-90 disabled:opacity-40 transition-all"
                                 >
                                   <Save size={10} /> {wifiSaving === idx ? 'Enviando...' : 'Salvar'}
                                 </button>
                                 <button
                                   onClick={async () => {
                                     try {
                                       const { data } = await api.post(`/devices/${selected.id}/wifi/read`, { instance: Number(idx) });
                                       if (data.source === 'cache' && data.params) {
                                         const merged = { ...allParams, ...data.params };
                                         setSelected((prev: any) => ({
                                           ...prev,
                                           parameters: { ...prev.parameters, ...merged },
                                         }));
                                         notify('Parâmetros de Wi-Fi carregados');
                                       } else {
                                         notify(data.message);
                                       }
                                     } catch (err: any) {
                                       notify(err.response?.data?.message || 'Não foi possível ler o Wi-Fi');
                                     }
                                   }}
                                   className="flex items-center gap-1 px-3 py-1.5 rounded text-xs font-bold border border-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-all"
                                 >
                                   <RefreshCw size={10} /> Ler do equipamento
                                 </button>
                               </div>
                             </div>

                             {wifiSaving === idx && wifiSaveMsg && (
                               <div className="mt-2 p-1.5 bg-slate-100 dark:bg-slate-800 rounded text-[10px] text-warning font-medium">
                                 {wifiSaveMsg}
                               </div>
                             )}
                           </div>
                         );
                       })}
 
                       {hasDiscoveredWifi && (
                         <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-lg">
                           <div className="flex items-center justify-between mb-2">
                             <div className="text-sm font-bold text-slate-900 dark:text-white">Parâmetros de Wi-Fi descobertos</div>
                             <div className="text-[10px] text-slate-400 font-mono">detalhado</div>
                           </div>
                           <div className="max-h-40 overflow-y-auto space-y-0.5 font-mono text-[10px]">
                             {Object.entries(discoveryStatus.wifiParams as Record<string, string>).map(([key, val]) => (
                               <p key={key} className="text-slate-500 break-all">
                                 <span className="text-primary">{key}</span> = <span className="text-slate-700 dark:text-slate-300">{String(val)}</span>
                               </p>
                             ))}
                           </div>
                         </div>
                       )}
                     </div>
                   );
                 })()}
              </section>
            )}

             {activeTab === 'Descoberta' && (
              <section>
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Descoberta de parâmetros</h4>
                  <button
                    onClick={async () => {
                      try {
                        const { data } = await api.post(`/devices/${selected.id}/discover`);
                        notify(data.message);
                        // Start polling
                        if (discoveryPolling) clearInterval(discoveryPolling);
                        const interval = setInterval(async () => {
                          try {
                            const { data: status } = await api.get(`/devices/${selected.id}/discover/status`);
                            setDiscoveryStatus(status);
                            if (status.status === 'complete') clearInterval(interval);
                          } catch {}
                        }, 3000);
                        setDiscoveryPolling(interval);
                      } catch (err: any) {
                        notify(err.response?.data?.message || 'Não foi possível iniciar a descoberta');
                      }
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-primary text-white hover:opacity-90 transition-opacity"
                  >
                    <RadioTower size={13} /> Descobrir todos os parâmetros
                  </button>
                </div>

                {discoveryStatus && (
                  <div className="space-y-3 mb-4">
                    <div className="grid grid-cols-4 gap-2">
                      <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-lg text-center">
                        <div className="text-lg font-black text-slate-900 dark:text-white">{discoveryStatus.objects}</div>
                        <div className="text-[10px] font-bold text-slate-400 uppercase">Objetos</div>
                      </div>
                      <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-lg text-center">
                        <div className="text-lg font-black text-slate-900 dark:text-white">{discoveryStatus.leaves}</div>
                        <div className="text-[10px] font-bold text-slate-400 uppercase">Parâmetros</div>
                      </div>
                      <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-lg text-center">
                        <div className="text-lg font-black text-slate-900 dark:text-white">{discoveryStatus.fetched}</div>
                        <div className="text-[10px] font-bold text-slate-400 uppercase">Lidos</div>
                      </div>
                      <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-lg text-center">
                        <div className="text-lg font-black text-slate-900 dark:text-white">{discoveryStatus.progress}%</div>
                        <div className="text-[10px] font-bold text-slate-400 uppercase">Progresso</div>
                      </div>
                    </div>

                    <div className="w-full bg-slate-100 dark:bg-slate-800 rounded-full h-2">
                      <div
                        className="bg-primary h-2 rounded-full transition-all duration-500"
                        style={{ width: `${discoveryStatus.progress}%` }}
                      />
                    </div>

                    {discoveryStatus.status === 'scanning' && (
                      <p className="text-xs text-warning font-semibold">Descoberta em andamento. Aguardando o equipamento se conectar.</p>
                    )}
                  </div>
                )}

                {discoveryStatus?.parameters && Object.keys(discoveryStatus.parameters as Record<string, string>).length > 0 && (
                  <div className="mt-4">
                    <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2">Parâmetros descobertos ({Object.keys(discoveryStatus.parameters as Record<string, string>).length})</h4>
                    <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-lg font-mono text-xs max-h-80 overflow-y-auto space-y-1">
                      {Object.entries(discoveryStatus.parameters as Record<string, string>).sort().map(([key, val]) => (
                        <p key={key} className="text-slate-600 dark:bg-slate-800/50 break-all">
                          <span className="text-primary">{key}</span>
                          <span className="text-slate-300"> = </span>
                          <span className="text-slate-900 dark:text-white">{String(val)}</span>
                        </p>
                      ))}
                    </div>
                  </div>
                )}

                {!discoveryStatus && (
                  <div className="p-6 text-center">
                    <RadioTower size={32} className="mx-auto text-slate-300 mb-2" />
                    <p className="text-sm text-slate-400">Clique em "Descobrir todos os parâmetros" para listar todos os parâmetros TR-069 do equipamento.</p>
                    <p className="text-xs text-slate-400 mt-1">A leitura é feita no próximo contato do equipamento e pode levar alguns minutos.</p>
                    <p className="text-xs text-warning mt-2 font-semibold">Os parâmetros já sincronizados estão na aba Parâmetros.</p>
                  </div>
                )}
              </section>
            )}

            {activeTab === 'Clientes' && (
              <section>
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Clientes conectados</h4>
                  <button
                    onClick={async () => {
                      try {
                        const { data } = await api.post(`/devices/${selected.id}/discover`);
                        notify(data.message);
                      } catch (err: any) {
                        notify(err.response?.data?.message || 'Não foi possível iniciar a descoberta');
                      }
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-200 hover:bg-slate-50"
                  >
                    <RadioTower size={13} /> Atualizar lista
                  </button>
                </div>
                {connectedDevicesLoading ? (
                  <p className="text-sm text-slate-400 italic">Carregando...</p>
                ) : connectedDevices.length === 0 ? (
                  <div className="p-6 text-center">
                    <Monitor size={32} className="mx-auto text-slate-300 mb-2" />
                    <p className="text-sm text-slate-400">Nenhum cliente conectado encontrado.</p>
                    <p className="text-xs text-slate-400 mt-1">Clique em "Atualizar lista" para consultar o equipamento.</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-slate-100 dark:border-slate-800">
                          {['Nome', 'MAC', 'Sinal (RSSI)', 'SNR', 'Taxa TX', 'Taxa RX', 'IP', 'Visto por último'].map(h => (
                            <th key={h} className="px-2 py-2 text-[10px] font-bold text-slate-400 uppercase whitespace-nowrap">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-50 dark:divide-slate-800/50">
                        {connectedDevices.map((client: any, i: number) => (
                          <tr key={String(client.mac || i)} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
                            <td className="px-2 py-2 text-xs font-semibold text-slate-900 dark:text-white truncate max-w-[120px]">{String(client.name || client.hostname || '-')}</td>
                            <td className="px-2 py-2 text-xs font-mono font-bold text-slate-900 dark:text-white">{String(client.mac || client.MACAddress || '-')}</td>
                            <td className="px-2 py-2">
                              <div className="flex items-center gap-1.5">
                                {!!(client.rssi || client.RSSI) ? <Signal size={12} className={Number(client.rssi || client.RSSI) > -60 ? 'text-success' : Number(client.rssi || client.RSSI) > -75 ? 'text-warning' : 'text-danger'} /> : null}
                                <span className="text-xs font-mono text-slate-600 dark:text-slate-400">{String(client.rssi || client.RSSI || '-')}</span>
                              </div>
                            </td>
                            <td className="px-2 py-2 text-xs font-mono text-slate-500">{String(client.snr || client.SNR || '-')}</td>
                            <td className="px-2 py-2 text-xs font-mono text-slate-500">{String(client.txRate || client.TXRate || '-')}</td>
                            <td className="px-2 py-2 text-xs font-mono text-slate-500">{String(client.rxRate || client.RXRate || '-')}</td>
                            <td className="px-2 py-2 text-xs font-mono text-slate-500">{String(client.ip || client.IPAddress || '-')}</td>
                            <td className="px-2 py-2 text-xs text-slate-400">{String(client.lastSeen || client.LastSeen || '-')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}

            {activeTab === 'Logs' && (
              <section>
                <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-3">Eventos do equipamento</h4>
                <div className="space-y-2 max-h-[500px] overflow-y-auto">
                  {selected.events && selected.events.length > 0
                    ? selected.events.slice(0, 50).map((ev: any) => (
                        <div key={ev.id} className="flex items-start gap-3 text-sm">
                          <div className="w-1.5 h-1.5 mt-1.5 bg-primary rounded-full flex-shrink-0" />
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 dark:text-white">{ev.code}</p>
                            {ev.message && <p className="text-xs text-slate-500 truncate">{String(ev.message)}</p>}
                            <p className="text-[10px] text-slate-400">{fmt(ev.createdAt)}</p>
                          </div>
                        </div>
                      ))
                    : <p className="text-sm text-slate-400 italic">Nenhum evento registrado</p>
                  }
                </div>
              </section>
            )}
        </div>
      </Card>

      {(canOperate || canDelete) && (
        <Card title="Zona de risco" subtitle="Ações que afetam o serviço do cliente e não podem ser desfeitas">
          <div className="flex flex-wrap gap-2">
            {canOperate && <Button variant="danger-outline" icon={RotateCcw} onClick={factoryReset} loading={actionLoading === 'reset'}>Restaurar padrão de fábrica</Button>}
            {canDelete && <Button variant="danger-outline" icon={Trash2} onClick={remove} loading={actionLoading === 'delete'}>Excluir equipamento</Button>}
          </div>
        </Card>
      )}
    </div>
  );
}
