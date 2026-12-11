import { useMemo } from 'react';
import { RefreshCw, Signal } from 'lucide-react';
import { LineChart, Line, ResponsiveContainer, Tooltip, YAxis } from 'recharts';
import { Button, Pill } from '../ui';
import { dateTime, relativeTime } from '../../lib/format';
import {
  CpeSnapshot, bytes, dbm, duration, lanPorts, mainWan, rxQuality, seriesColors, wanConnections, wifiNetworks,
} from '../../lib/cpe';
import ClientCard from './ClientCard';
import { HostIcon } from './DeviceHosts';
import { Panel, Row, RxGauge, Tile } from './parts';
import WifiBands from './WifiBands';
import WifiSignals from './WifiSignals';

export interface DeviceHistoryData {
  days: number;
  collectMinutes: number;
  lastCollectAt: string | null;
  samples: { t: string; online: boolean; rx: number | null; tx: number | null; temp: number | null; hosts: number | null; hostsWifi: number | null; wifi24?: number | null; wifi5?: number | null }[];
  usage: { day: string; download: number; upload: number }[];
  totals: { download: number; upload: number };
  availability: { pct: number | null; online: number; total: number };
  drops: number;
  reboots: number;
  hosts: { avg: number | null; peak: number | null };
  rx: { min: number | null; max: number | null };
  bands?: { band24: { avg: number | null; peak: number | null }; band5: { avg: number | null; peak: number | null }; samples: number };
  events: { at: string; kind: string; detail?: string | null }[];
}

export type DetailTab = 'Conectividade' | 'WiFi' | 'Clientes' | 'Histórico';

const pct = (v: number | null | undefined) =>
  v === null || v === undefined ? '—' : `${(v * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;

export default function DeviceSummary({
  device, history, hosts, hostsLoading, onRefreshHosts, onOpenTab, canOperate, onClientChange, virtualParams,
}: {
  device: any;
  history: DeviceHistoryData | null;
  hosts: any[];
  hostsLoading: boolean;
  onRefreshHosts: () => void;
  onOpenTab: (t: DetailTab) => void;
  canOperate: boolean;
  onClientChange: (client: any | null) => void;
  virtualParams: Record<string, any> | null;
}) {
  const p = (device.parameters || {}) as Record<string, any>;
  const snap = (device.snapshot || {}) as CpeSnapshot;
  const wans = useMemo(() => wanConnections(p), [p]);
  const wan = mainWan(wans);
  const ports = useMemo(() => lanPorts(p), [p]);
  const wifi = useMemo(() => wifiNetworks(p).filter((w) => w.enabled), [p]);
  const q = rxQuality(snap.rx);
  const colors = seriesColors();

  const root = Object.keys(p).some((k) => k.startsWith('InternetGatewayDevice.')) ? 'InternetGatewayDevice' : 'Device';
  const uptimeSec = device.uptime || Number(p[`${root}.DeviceInfo.UpTime`]) || null;
  const lastBoot = device.lastInform && uptimeSec ? new Date(new Date(device.lastInform).getTime() - uptimeSec * 1000) : null;
  const oui = device.oui || p[`${root}.DeviceInfo.ManufacturerOUI`];

  const rxSeries = (history?.samples || []).filter((s) => s.rx !== null);
  const activeHosts = hosts.filter((h) => h.active !== false);
  const wifiHosts = activeHosts.filter((h) => h.connection === 'wifi' || h.isWireless === true).length;
  const cableHosts = activeHosts.filter((h) => h.connection === 'cable').length;
  const hostCount = activeHosts.length || snap.hosts || 0;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {/* ---------------------------------------------------- Sinal óptico */}
        <Panel title="Sinal óptico" actions={<Pill tone={q.tone}>{q.label}</Pill>}>
          {snap.rx === undefined ? (
            <div className="py-6 text-center">
              <Signal size={24} className="mx-auto text-slate-300 mb-2" />
              <p className="text-sm text-slate-500">Sem leitura de sinal óptico.</p>
              <p className="text-xs text-slate-400 mt-1">O equipamento não informa o sinal ou ainda não passou por uma coleta.</p>
            </div>
          ) : (
            <>
              <div className="flex items-end gap-6">
                <div>
                  <p className="text-[11px] font-semibold text-slate-500">RX</p>
                  <p className={`text-3xl font-black tabular-nums ${q.tone === 'success' ? 'text-success' : q.tone === 'danger' ? 'text-danger' : 'text-warning'}`}>
                    {dbm(snap.rx)} <span className="text-sm font-semibold text-slate-500">dBm</span>
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold text-slate-500">TX</p>
                  <p className="text-xl font-bold tabular-nums text-slate-900 dark:text-white">{dbm(snap.tx)} <span className="text-xs font-semibold text-slate-500">dBm</span></p>
                </div>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                {[snap.temperature !== undefined && `Módulo ${snap.temperature} °C`, snap.voltage !== undefined && `${snap.voltage.toLocaleString('pt-BR')} V`, snap.biasCurrent !== undefined && `laser ${snap.biasCurrent.toLocaleString('pt-BR')} mA`].filter(Boolean).join(' · ') || ' '}
              </p>
              <RxGauge rx={snap.rx} />
              {rxSeries.length > 1 && (
                <>
                  <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mt-3">RX · últimos {history!.days} dias</p>
                  <div className="h-16 mt-1">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={rxSeries}>
                        <YAxis hide domain={['dataMin - 1', 'dataMax + 1']} />
                        <Tooltip labelFormatter={(_, pl) => dateTime(pl?.[0]?.payload?.t)} formatter={(v: number) => [`${dbm(v)} dBm`, 'RX']} />
                        <Line type="monotone" dataKey="rx" stroke={colors.a} strokeWidth={2} dot={false} isAnimationActive={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                  <p className="text-xs text-slate-500">
                    {history!.rx.min !== null && history!.rx.max !== null && history!.rx.max - history!.rx.min <= 2
                      ? 'Estável no período'
                      : 'Variou no período'}: entre {dbm(history!.rx.max)} e {dbm(history!.rx.min)} dBm.
                  </p>
                </>
              )}
              {(() => {
                const at = snap.opticalAt || snap.readAt;
                if (!at) return null;
                const old = Date.now() - new Date(at).getTime() > 2 * 60 * 60 * 1000;
                return (
                  <p className={`text-[11px] mt-auto pt-2 ${old ? 'text-warning font-semibold' : 'text-slate-400'}`} title={dateTime(at)}>
                    Sinal lido pelo roteador {relativeTime(at)}{old && ' · valor antigo, use “Ler do CPE” para atualizar'}
                  </p>
                );
              })()}
            </>
          )}
        </Panel>

        {/* ------------------------------------------------------------- WAN */}
        <Panel title="WAN" actions={wan && <Pill tone={wan.connected ? 'success' : 'danger'}>{wan.status || '—'}</Pill>}>
          {wan ? (
            <>
              <Row label="Tipo" value={wan.kind} />
              <Row label="Usuário PPPoE" value={wan.username} mono />
              <Row label="IPv4" value={wan.ip} mono />
              <Row label="Gateway" value={wan.gateway} mono />
              <Row label="DNS" value={wan.dns} mono />
              <Row label="VLAN · MTU" value={[wan.vlan, wan.mtu].filter(Boolean).join(' · ')} mono />
              {wans.length > 1 && (
                <button onClick={() => onOpenTab('Conectividade')} className="mt-3 text-left text-xs font-bold text-primary hover:underline">
                  Ver as {wans.length} conexões WAN →
                </button>
              )}
            </>
          ) : (
            <p className="text-sm text-slate-500 py-4">Nenhuma conexão WAN na última leitura. Use “Ler tudo” para buscar a árvore completa.</p>
          )}
        </Panel>

        {/* --------------------------------------------------------- Cliente */}
        <ClientCard deviceId={device.id} client={device.client} match={device.clientMatch} canOperate={canOperate} onChange={onClientChange} />

        {/* ----------------------------------------------------- Dispositivo */}
        <Panel title="Dispositivo">
          <Row label="Última conexão ao ACS" value={device.lastInform ? `${relativeTime(device.lastInform)} · ${dateTime(device.lastInform)}` : ''} />
          <Row label="Uptime" value={duration(uptimeSec)} />
          <Row label="Último boot" value={lastBoot ? dateTime(lastBoot) : ''} />
          <Row label="Número de série" value={device.serial} mono />
          <Row label="Firmware" value={device.firmwareVersion} mono />
          <Row label="Hardware" value={device.hardwareVersion || device.model?.hwVersion} mono />
          <Row label="Fabricante" value={[device.manufacturer, oui].filter(Boolean).join(' · ')} />
          <Row label="Modelo de dados" value={root === 'InternetGatewayDevice' ? 'TR-098' : 'TR-181'} />
        </Panel>

        {/* -------------------------------------------------- Portas e Wi-Fi */}
        <Panel title="Portas e Wi-Fi">
          {ports.length > 0 && (
            <div className="flex flex-wrap gap-3 mb-4">
              {ports.map((pt) => (
                <div key={pt.name} className="text-center" title={pt.status === 'up' ? `Conectada ${pt.speed}` : pt.status === 'down' ? 'Sem cabo' : pt.status === 'disabled' ? 'Desativada' : 'Sem informação'}>
                  <div className={`w-10 h-8 rounded-lg border-2 flex items-center justify-center text-[10px] font-bold ${
                    pt.status === 'up' ? 'border-success bg-success/10 text-success' : 'border-slate-200 dark:border-slate-700 text-slate-400'}`}>
                    {pt.status === 'up' ? (pt.speed ? pt.speed.replace(' Mb/s', '') : 'on') : '—'}
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1">{pt.name}</p>
                </div>
              ))}
            </div>
          )}
          {wifi.length === 0 ? (
            <p className="text-sm text-slate-500">Nenhuma rede Wi-Fi ativa na última leitura.</p>
          ) : (
            <ul className="space-y-2">
              {wifi.map((w) => (
                <li key={w.index} className="flex items-center gap-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 px-3 py-2">
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-primary/10 text-primary whitespace-nowrap">{w.band || `#${w.index}`}</span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">{w.ssid || '—'}</p>
                    <p className="text-[11px] text-slate-500">
                      canal {w.channel || '—'}{w.autoChannel ? ' (auto)' : ''} · {w.clients ?? 0} cliente(s)
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <button onClick={() => onOpenTab('WiFi')} className="mt-3 text-left text-xs font-bold text-primary hover:underline">Gerenciar Wi-Fi →</button>
        </Panel>

        {/* ------------------------------------------------- Hosts conectados */}
        <Panel title="Hosts conectados" actions={<Button size="sm" variant="ghost" icon={RefreshCw} loading={hostsLoading} onClick={onRefreshHosts}>Atualizar</Button>}>
          <p className="text-3xl font-black tabular-nums text-slate-900 dark:text-white">{hostCount}</p>
          <p className="text-xs text-slate-500">
            {activeHosts.length ? `Wi-Fi ${wifiHosts} · Cabo ${cableHosts}` : snap.hostsWifi !== undefined ? `Wi-Fi ${snap.hostsWifi}` : ''}
          </p>
          {activeHosts.length === 0 ? (
            <p className="text-sm text-slate-500 mt-3">Nenhum host ativo na última leitura.</p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
              {activeHosts.slice(0, 5).map((h, i) => (
                <li key={String(h.mac || i)} className="flex items-center gap-2.5 py-1.5 text-sm">
                  <HostIcon kind={h.kind || 'unknown'} className="w-7 h-7" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-slate-900 dark:text-white">{String(h.label || h.name || h.mac || '—')}</span>
                    <span className="block truncate text-[11px] text-slate-500">{[h.connection === 'wifi' ? ['Wi-Fi', h.band].filter(Boolean).join(' ') : h.connection === 'cable' ? 'Cabo' : null, h.vendor].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="font-mono text-xs text-slate-500">{String(h.ip || '')}</span>
                </li>
              ))}
            </ul>
          )}
          <button onClick={() => onOpenTab('Clientes')} className="mt-3 text-left text-xs font-bold text-primary hover:underline">Ver hosts e sinal →</button>
        </Panel>
      </div>

      {/* ------------------------------------------ Clientes Wi-Fi por banda */}
      <WifiBands hosts={hosts} snapshot={snap} history={history} ssid24={snap.ssid24} ssid5={snap.ssid5} />

      {/* ------------------------------------ Piores e melhores sinais Wi-Fi */}
      <WifiSignals hosts={hosts} onOpenHosts={() => onOpenTab('Clientes')} />

      {/* --------------------------------------------------- Últimos N dias */}
      <Panel title={`Últimos ${history?.days ?? 7} dias`} actions={
        <button onClick={() => onOpenTab('Histórico')} className="text-xs font-bold text-primary hover:underline">Ver histórico completo →</button>}>
        {!history || history.availability.total === 0 ? (
          <p className="text-sm text-slate-500">
            O histórico começa a ser registrado na próxima coleta (a cada {history?.collectMinutes ?? 15} min).
          </p>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <Tile label="Disponibilidade" value={pct(history.availability.pct)}
                tone={(history.availability.pct ?? 0) >= 0.98 ? 'success' : (history.availability.pct ?? 0) >= 0.9 ? 'warning' : 'danger'}
                hint={`${history.availability.online} de ${history.availability.total} coletas online`} />
              <Tile label="Quedas" value={history.drops} tone={history.drops ? 'danger' : undefined} hint={history.drops ? 'ficou sem contato' : 'nenhuma'} />
              <Tile label="Reinicializações" value={history.reboots}
                hint={history.events.find((e) => e.kind === 'reboot') ? `última ${dateTime(history.events.find((e) => e.kind === 'reboot')!.at)}` : 'nenhuma'} />
              <Tile label="Download" value={bytes(history.totals.download)} hint={`média de ${bytes(history.totals.download / history.days)}/dia`} />
              <Tile label="Upload" value={bytes(history.totals.upload)} hint={`média de ${bytes(history.totals.upload / history.days)}/dia`} />
              <Tile label="Hosts conectados" value={history.hosts.avg === null ? '—' : Math.round(history.hosts.avg)}
                hint={history.hosts.peak === null ? '' : `média · pico de ${history.hosts.peak}`} />
            </div>
            {history.lastCollectAt && (
              <p className="text-[11px] text-slate-400 mt-3">Última coleta {dateTime(history.lastCollectAt)} · coleta a cada {history.collectMinutes} min</p>
            )}
          </>
        )}
      </Panel>

      {virtualParams && Object.keys(virtualParams).length > 0 && (
        <Panel title="Parâmetros virtuais">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-x-6">
            {Object.entries(virtualParams).map(([k, v]) => <Row key={k} label={k} value={String(v ?? '')} mono />)}
          </div>
        </Panel>
      )}
    </div>
  );
}
