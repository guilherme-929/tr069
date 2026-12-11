import { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import api, { apiErrorMessage } from '../lib/api';
import {
  Search, Power, Download, Settings, ExternalLink, Trash2, Radio, RadioTower,
  ChevronRight, ChevronDown, Database, ArrowLeft, RotateCcw, Zap, Router,
} from 'lucide-react';
import { Button, Card, DeviceStatus, PageHeader, Spinner, Tabs } from '../components/ui';
import { CommandList, PendingBanner, nextContact, useDeviceTasks } from '../components/CommandQueue';
import { toast, confirmDialog } from '../stores/uiStore';
import { useAuthStore } from '../stores/authStore';
import { dateTime, taskLabel } from '../lib/format';
import { CpeSnapshot, lanInfo, mainWan, wanConnections } from '../lib/cpe';
import DeviceSummary, { DeviceHistoryData } from '../components/device/DeviceSummary';
import DeviceConnectivity from '../components/device/DeviceConnectivity';
import DeviceHistory from '../components/device/DeviceHistory';
import DeviceHosts, { ConnectedHost } from '../components/device/DeviceHosts';
import DeviceWifi from '../components/device/DeviceWifi';

type Tab = 'Resumo' | 'Conectividade' | 'Histórico' | 'Comandos' | 'WiFi' | 'Rede' | 'Clientes' | 'Parâmetros' | 'Descoberta' | 'Logs';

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
  const [activeTab, setActiveTab] = useState<Tab>('Resumo');
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [discoveryStatus, setDiscoveryStatus] = useState<any>(null);
  const [discoveryPolling, setDiscoveryPolling] = useState<any>(null);
  const [virtualParams, setVirtualParams] = useState<any>(null);
  const [connectedDevices, setConnectedDevices] = useState<ConnectedHost[]>([]);
  const [hostsRefreshing, setHostsRefreshing] = useState(false);
  const [, setVirtualParamsLoading] = useState(false);
  const [connectedDevicesLoading, setConnectedDevicesLoading] = useState(false);
  const [paramSearch, setParamSearch] = useState('');
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set());
  const [history, setHistory] = useState<DeviceHistoryData | null>(null);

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
    setActiveTab('Resumo');
    selectDevice(id);
    setHistory(null);
    api.get(`/metrics/devices/${id}`, { params: { days: 7 } }).then(({ data }) => setHistory(data)).catch(() => setHistory(null));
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
    if (activeTab === 'Resumo' && selected) {
      setVirtualParamsLoading(true);
      setVirtualParams(null);
      api.get(`/devices/${selected.id}/virtual-params`)
        .then(({ data }) => setVirtualParams(data))
        .catch(() => setVirtualParams(null))
        .finally(() => setVirtualParamsLoading(false));
    }
  }, [activeTab, selected?.id]);

  const loadHosts = () => {
    if (!selected) return;
    setConnectedDevicesLoading(true);
    api.get(`/devices/${selected.id}/connected-devices`)
      .then(({ data }) => setConnectedDevices(Array.isArray(data) ? data : []))
      .catch(() => setConnectedDevices([]))
      .finally(() => setConnectedDevicesLoading(false));
  };
  /** Pede ao roteador a lista atual e recarrega quando a leitura terminar. */
  const refreshHosts = async () => {
    if (!selected) return;
    setHostsRefreshing(true);
    try {
      const { data } = await api.post(`/devices/${selected.id}/connected-devices/refresh`, {});
      const taskId = data.task?.id;
      for (let i = 0; taskId && i < 40; i++) {
        await new Promise((r) => setTimeout(r, 4000));
        const { data: t } = await api.get(`/tasks/${taskId}`);
        if (t.status === 'COMPLETED') { loadHosts(); toast.success('Lista de aparelhos atualizada pelo roteador'); return; }
        if (t.status === 'FAILED' || t.status === 'CANCELLED') { toast.error(`O roteador não respondeu à consulta: ${t.error || t.status}`); return; }
      }
      toast.info('O roteador ainda não respondeu. A lista atualiza quando ele se conectar (acompanhe em Comandos).');
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Não foi possível consultar o roteador'));
    } finally {
      setHostsRefreshing(false);
    }
  };
  useEffect(() => {
    if ((activeTab === 'Resumo' || activeTab === 'Clientes') && selected) loadHosts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
  const snap = (selected.snapshot || {}) as CpeSnapshot;
  const wanIp = pv('InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.ExternalIPAddress', 'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANIPConnection.1.ExternalIPAddress') || selected.wanIp || selected.ipAddress;
  const online = selected.status === 'ONLINE';
  const client = selected.client;
  const headerChips = [
    { label: 'PPPoE', value: selected.pppoeLogin || snap.pppoe },
    { label: 'IPv4', value: wanIp },
    { label: 'Serial', value: selected.serial },
  ].filter((c) => c.value);

  const TABS: { id: Tab; label: string; count?: number }[] = [
    { id: 'Resumo', label: 'Resumo' },
    { id: 'Conectividade', label: 'Conectividade' },
    { id: 'Histórico', label: 'Histórico' },
    { id: 'WiFi', label: 'Wi-Fi' },
    { id: 'Clientes', label: 'Hosts conectados' },
    { id: 'Comandos', label: 'Comandos', count: tasks.active.length },
    { id: 'Parâmetros', label: 'Parâmetros' },
    { id: 'Rede', label: 'ACS / TR-069' },
    { id: 'Descoberta', label: 'Descoberta' },
    { id: 'Logs', label: 'Eventos' },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        back={<Link to="/devices" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-primary mb-2"><ArrowLeft size={14} /> Equipamentos</Link>}
        title={client?.name ? client.name : <span className="font-mono">{selected.serial}</span>}
        subtitle={
          <span className="flex flex-col gap-1">
            <span className="inline-flex flex-wrap items-center gap-2">
              <DeviceStatus status={selected.status} />
              {[[selected.manufacturer, selected.modelName].filter(Boolean).join(' '), client?.plan, client?.code && `cliente ${client.code}`].filter(Boolean).join(' · ')}
            </span>
            <span className="inline-flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {headerChips.map((c) => (
                <span key={c.label}>{c.label} <strong className="font-mono text-slate-700 dark:text-slate-200">{c.value}</strong></span>
              ))}
            </span>
          </span>
        }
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

      {selected.model && selected.model.homologationStatus !== 'APPROVED' && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 p-3 rounded-xl border border-warning/30 bg-warning/10 text-sm text-slate-700 dark:text-slate-300" role="status">
          <span>
            <strong>Modelo {selected.model.name} {selected.model.homologationStatus === 'REJECTED' ? 'reprovado' : 'ainda não homologado'}.</strong>{' '}
            {selected.model.homologationStatus === 'IN_TESTING'
              ? (selected.tags?.includes('homolog') ? 'Este equipamento é piloto e recebe provisionamento automático.' : 'Só equipamentos piloto recebem provisionamento automático.')
              : 'O provisionamento automático está bloqueado para este equipamento.'}
          </span>
          <Link to="/models" className="font-semibold text-primary hover:underline">Abrir homologação</Link>
        </div>
      )}

      {(() => {
        // Modelo aprovado, mas para outros firmwares: este equipamento volta a exigir piloto.
        const approved: string[] = Array.isArray(selected.model?.approvedFirmwares) ? selected.model.approvedFirmwares : [];
        const norm = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (selected.model?.homologationStatus !== 'APPROVED' || !approved.length || !selected.firmwareVersion) return null;
        if (approved.some((v) => norm(v) === norm(selected.firmwareVersion))) return null;
        const pilot = selected.tags?.includes('homolog');
        return (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 p-3 rounded-xl border border-warning/30 bg-warning/10 text-sm text-slate-700 dark:text-slate-300" role="status">
            <span>
              <strong>Firmware <span className="font-mono">{selected.firmwareVersion}</span> não homologado</strong> para o modelo {selected.model.name}.{' '}
              {pilot ? 'Este equipamento é piloto e recebe provisionamento automático.' : 'O provisionamento automático fica suspenso até um piloto validar esta versão.'}
            </span>
            <Link to="/models" className="font-semibold text-primary hover:underline">Abrir homologação</Link>
          </div>
        );
      })()}

      <Card padded={false}>
        <div className="px-3 pt-2"><Tabs<Tab> tabs={TABS} value={activeTab} onChange={setActiveTab} /></div>
        <div className="p-5 space-y-5">
          {activeTab === 'Comandos' && <CommandList active={tasks.active} recent={tasks.recent} onChanged={tasks.reload} />}
            {activeTab === 'Resumo' && (
              <DeviceSummary
                device={selected}
                history={history}
                hosts={connectedDevices}
                hostsLoading={connectedDevicesLoading}
                onRefreshHosts={loadHosts}
                onOpenTab={(t) => setActiveTab(t)}
                canOperate={canOperate}
                onClientChange={(c) => setSelected((prev: any) => ({ ...prev, client: c, clientMatch: c ? null : prev.clientMatch }))}
                virtualParams={virtualParams}
              />
            )}

            {activeTab === 'Conectividade' && (
              <DeviceConnectivity device={selected} onRead={canOperate ? fetchAll : undefined} reading={actionLoading === 'fetch-all'}
                canOperate={canOperate} onChanged={() => selectDevice(selected.id)} />
            )}

            {activeTab === 'Histórico' && <DeviceHistory deviceId={selected.id} initial={history} />}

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

                    // Leitura genérica (TR-098 e TR-181, qualquer fabricante): os mesmos
                    // interpretadores do Resumo e da Conectividade, não caminhos fixos da ZTE.
                    const keys = Object.keys(p);
                    const firstOf = (re: RegExp) => { const k = keys.find((x) => re.test(x) && p[x] !== '' && typeof p[x] !== 'object'); return k ? String(p[k]) : ''; };
                    const orDash = (v: unknown) => (v === undefined || v === null || v === '' ? '-' : String(v));
                    const wans = wanConnections(p);
                    const main = mainWan(wans);
                    const lan = lanInfo(p);
                    const ms = keys.some((k) => k.startsWith('InternetGatewayDevice.ManagementServer.')) ? 'InternetGatewayDevice.ManagementServer' : 'Device.ManagementServer';

                    const wanLink = orDash(g('InternetGatewayDevice.WANDevice.1.WANCommonInterfaceConfig.PhysicalLinkStatus') !== '-'
                      ? g('InternetGatewayDevice.WANDevice.1.WANCommonInterfaceConfig.PhysicalLinkStatus')
                      : firstOf(/^Device\.Optical\.Interface\.\d+\.Status$/) || (main ? (main.connected ? 'Up' : 'Down') : ''));
                    const wanType = orDash([
                      firstOf(/^InternetGatewayDevice\.WANDevice\.\d+\.WANCommonInterfaceConfig\.WANAccessType$/)
                        || firstOf(/\.(?:X_[A-Za-z0-9-]+_)?PonMode$/) || (keys.some((k) => k.startsWith('Device.Optical.')) ? 'GPON' : ''),
                      main?.kind,
                    ].filter(Boolean).join(' · '));
                    const wanExtIp = orDash(main?.ip);
                    const wanEnabled = main?.connected ? '1' : '0';

                    const rxPower = orDash(snap.rx?.toLocaleString('pt-BR'));
                    const txPower = orDash(snap.tx?.toLocaleString('pt-BR'));
                    const temp = orDash(snap.temperature?.toLocaleString('pt-BR'));
                    const volt = orDash(snap.voltage?.toLocaleString('pt-BR'));
                    const bias = orDash(snap.biasCurrent?.toLocaleString('pt-BR'));

                    const lanGw = orDash(lan.gateway || lan.lanIp);
                    const lanSubnet = orDash(lan.mask);
                    const lanDhcp = lan.dhcpEnabled ? '1' : '0';
                    const lanDns = orDash(lan.dns);
                    const lanMac = orDash(firstOf(/^InternetGatewayDevice\.LANDevice\.1\.LANHostConfigManagement\.MACAddress$/)
                      || firstOf(/^Device\.Ethernet\.Link\.1\.MACAddress$/) || firstOf(/^Device\.Ethernet\.Interface\.1\.MACAddress$/));
                    const dhcpMin = orDash(lan.rangeStart);
                    const dhcpMax = orDash(lan.rangeEnd);
                    const dhcpLease = orDash(lan.lease);

                    const acsUrl = g(`${ms}.URL`);
                    const crUrl = g(`${ms}.ConnectionRequestURL`);
                    const informInt = g(`${ms}.PeriodicInformInterval`);
                    const informEn = g(`${ms}.PeriodicInformEnable`);
                    const acsUser = g(`${ms}.Username`);

                    const txBytes = orDash(snap.bytesOut);
                    const rxBytes = orDash(snap.bytesIn);
                    const txPkts = orDash(firstOf(/^InternetGatewayDevice\.WANDevice\.\d+\.WANCommonInterfaceConfig\.TotalPacketsSent$/)
                      || firstOf(/^Device\.Optical\.Interface\.\d+\.Stats\.PacketsSent$/));
                    const rxPkts = orDash(firstOf(/^InternetGatewayDevice\.WANDevice\.\d+\.WANCommonInterfaceConfig\.TotalPacketsReceived$/)
                      || firstOf(/^Device\.Optical\.Interface\.\d+\.Stats\.PacketsReceived$/));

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
                              <p><span className="text-slate-400">Tensão:</span> <strong className="font-mono text-slate-700 dark:text-slate-300">{volt}</strong> <span className="text-slate-400">V</span></p>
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
              <DeviceWifi deviceId={selected.id} canOperate={canOperate} onChanged={() => selectDevice(selected.id)} />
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
              <DeviceHosts hosts={connectedDevices} loading={connectedDevicesLoading} refreshing={hostsRefreshing}
                onRefresh={canOperate ? refreshHosts : undefined} />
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
