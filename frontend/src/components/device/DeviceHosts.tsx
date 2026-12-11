import { useState } from 'react';
import {
  Cable, Cctv, Gamepad2, HelpCircle, Laptop, Lightbulb, LucideIcon, Printer, RefreshCw, Router, Smartphone, Tablet, Tv, Wifi,
} from 'lucide-react';
import { Button, EmptyState, Pill } from '../ui';

export type HostKind = 'phone' | 'tablet' | 'computer' | 'tv' | 'console' | 'printer' | 'camera' | 'iot' | 'network' | 'unknown';

export interface ConnectedHost {
  mac: string;
  ip: string;
  hostName: string;
  label: string;
  name?: string;
  kind: HostKind;
  vendor: string | null;
  randomMac: boolean;
  idSource: 'hostname' | 'dhcp' | 'router' | 'mac' | 'none';
  connection: 'wifi' | 'cable' | 'unknown';
  isWireless: boolean;
  band: string | null;
  ssid: string | null;
  port: string | null;
  active: boolean;
  rssi: number | null;
  snr: number | null;
  txRate: number | null;
  rxRate: number | null;
  addressSource: string | null;
  leaseRemaining: number | null;
  vendorClass: string | null;
  routerHint: string | null;
}

export const KIND: Record<HostKind, { icon: LucideIcon; label: string }> = {
  phone: { icon: Smartphone, label: 'Celular' },
  tablet: { icon: Tablet, label: 'Tablet' },
  computer: { icon: Laptop, label: 'Computador' },
  tv: { icon: Tv, label: 'TV / streaming' },
  console: { icon: Gamepad2, label: 'Videogame' },
  printer: { icon: Printer, label: 'Impressora' },
  camera: { icon: Cctv, label: 'Câmera' },
  iot: { icon: Lightbulb, label: 'Casa inteligente' },
  network: { icon: Router, label: 'Roteador / repetidor' },
  unknown: { icon: HelpCircle, label: 'Não identificado' },
};

const SOURCE: Record<ConnectedHost['idSource'], string> = {
  hostname: 'pelo nome que o aparelho anunciou',
  dhcp: 'pelo sistema informado no DHCP',
  router: 'pela informação do roteador',
  mac: 'pelo fabricante do MAC',
  none: '',
};

export function HostIcon({ kind, className = '' }: { kind: HostKind; className?: string }) {
  const Icon = (KIND[kind] || KIND.unknown).icon;
  return (
    <span className={`inline-flex items-center justify-center w-8 h-8 shrink-0 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 ${className}`} title={(KIND[kind] || KIND.unknown).label}>
      <Icon size={16} aria-hidden />
    </span>
  );
}

function signalTone(rssi: number | null) {
  if (rssi === null || rssi === 0) return 'text-slate-400';
  return rssi > -60 ? 'text-success' : rssi > -72 ? 'text-warning' : 'text-danger';
}

function connectionText(h: ConnectedHost) {
  if (h.connection === 'wifi') return ['Wi-Fi', h.band, h.ssid].filter(Boolean).join(' · ');
  if (h.connection === 'cable') return ['Cabo', h.port].filter(Boolean).join(' · ');
  return '—';
}

export default function DeviceHosts({
  hosts, loading, refreshing, onRefresh,
}: { hosts: ConnectedHost[]; loading: boolean; refreshing: boolean; onRefresh?: () => void }) {
  const [showInactive, setShowInactive] = useState(false);
  const active = hosts.filter((h) => h.active);
  const inactive = hosts.length - active.length;
  const list = showInactive ? hosts : active;
  const wifi = active.filter((h) => h.connection === 'wifi').length;
  const cable = active.filter((h) => h.connection === 'cable').length;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          <strong className="text-slate-900 dark:text-white">{active.length}</strong> conectado(s) · Wi-Fi {wifi} · Cabo {cable}
          {inactive > 0 && (
            <button onClick={() => setShowInactive((v) => !v)} className="ml-3 text-xs font-bold text-primary hover:underline">
              {showInactive ? 'Esconder' : 'Mostrar'} {inactive} desconectado(s) recentemente
            </button>
          )}
        </p>
        {onRefresh && (
          <Button size="sm" icon={RefreshCw} loading={refreshing} onClick={onRefresh}
            title="Pede ao roteador a tabela de hosts e os clientes Wi-Fi atuais">
            {refreshing ? 'Consultando o roteador...' : 'Consultar o roteador'}
          </Button>
        )}
      </div>

      {loading && hosts.length === 0 ? (
        <p className="text-sm text-slate-400">Carregando...</p>
      ) : list.length === 0 ? (
        <EmptyState icon={Wifi} title="Nenhum aparelho conectado na última leitura"
          description="Clique em “Consultar o roteador” para pedir a lista atual ao equipamento." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] font-bold text-slate-500 uppercase tracking-wider border-b border-slate-100 dark:border-slate-800">
                <th className="px-3 py-2">Aparelho</th>
                <th className="px-3 py-2">Conexão</th>
                <th className="px-3 py-2">IP</th>
                <th className="px-3 py-2">MAC</th>
                <th className="px-3 py-2">Sinal</th>
                <th className="px-3 py-2 hidden lg:table-cell">Taxa</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {list.map((h) => (
                <tr key={h.mac} className={h.active ? '' : 'opacity-50'}>
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-3 min-w-[200px]">
                      <HostIcon kind={h.kind} />
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 dark:text-white truncate max-w-[260px]" title={h.hostName || undefined}>{h.label}</p>
                        <p className="text-xs text-slate-500 truncate max-w-[260px]"
                          title={[SOURCE[h.idSource] && `Identificado ${SOURCE[h.idSource]}`, h.vendorClass && `DHCP: ${h.vendorClass}`, h.routerHint && `Roteador: ${h.routerHint}`].filter(Boolean).join('\n') || undefined}>
                          {h.hostName
                            ? [h.kind !== 'unknown' ? KIND[h.kind].label : null, h.vendor].filter(Boolean).join(' · ') || 'Não identificado'
                            : 'não anunciou nome na rede'}
                          {!h.active && ' · desconectado'}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap text-slate-600 dark:text-slate-300">
                    <span className="inline-flex items-center gap-1.5">
                      {h.connection === 'wifi' ? <Wifi size={13} className="text-slate-400" /> : h.connection === 'cable' ? <Cable size={13} className="text-slate-400" /> : null}
                      {connectionText(h)}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-xs text-slate-600 dark:text-slate-300">{h.ip || '—'}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <span className="font-mono text-xs text-slate-600 dark:text-slate-300">{h.mac}</span>
                    {h.randomMac && (
                      <span className="ml-2" title="Endereço privado/aleatório (iPhone, Android e Windows usam por padrão): não identifica o fabricante">
                        <Pill tone="neutral" dot={false}>privado</Pill>
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    {h.connection === 'wifi' && h.rssi ? (
                      <span className={`font-semibold tabular-nums ${signalTone(h.rssi)}`}>{h.rssi} <span className="text-xs font-normal text-slate-500">dBm</span></span>
                    ) : <span className="text-slate-400">—</span>}
                  </td>
                  <td className="px-3 py-2.5 hidden lg:table-cell whitespace-nowrap text-xs text-slate-500 tabular-nums">
                    {h.txRate || h.rxRate ? `↓ ${h.txRate ?? '—'} · ↑ ${h.rxRate ?? '—'} Mbps` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[11px] text-slate-500">
        O tipo do aparelho é deduzido pelo nome que ele anuncia na rede, pelo DHCP e pelo fabricante do MAC. Aparelhos com MAC privado só são identificados pelo nome.
      </p>
    </section>
  );
}
