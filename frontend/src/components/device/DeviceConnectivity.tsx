import { useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button, Pill } from '../ui';
import { duration, lanInfo, mainWan, wanConnections } from '../../lib/cpe';
import { Panel, Row } from './parts';
import api from '../../lib/api';
import WanEditor, { WanEditable } from './WanEditor';

type Section = 'WAN' | 'LAN';

export default function DeviceConnectivity({ device, onRead, reading, canOperate, onChanged }: {
  device: any; onRead?: () => void; reading?: boolean; canOperate?: boolean; onChanged?: () => void;
}) {
  const p = (device.parameters || {}) as Record<string, any>;
  const [editable, setEditable] = useState<{ connections: WanEditable[]; pending: { id: string; connection: string | null }[] } | null>(null);
  const loadEditable = () => {
    if (!canOperate) return;
    api.get(`/devices/${device.id}/wan`).then(({ data }) => setEditable(data)).catch(() => setEditable(null));
  };
  useEffect(loadEditable, [device.id, device.parameters, canOperate]); // eslint-disable-line react-hooks/exhaustive-deps
  const wans = useMemo(() => {
    const list = wanConnections(p);
    const main = mainWan(list);
    return main ? [main, ...list.filter((c) => c !== main)] : list;
  }, [p]);
  const lan = useMemo(() => lanInfo(p), [p]);
  const [section, setSection] = useState<Section>('WAN');
  const readBtn = onRead && <Button size="sm" variant="ghost" icon={RefreshCw} loading={reading} onClick={onRead}>Ler do CPE</Button>;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[200px_1fr] gap-4">
      <nav className="flex lg:flex-col gap-1" aria-label="Seções de conectividade">
        {(['WAN', 'LAN'] as Section[]).map((s) => (
          <button key={s} onClick={() => setSection(s)} aria-current={section === s}
            className={`px-3 py-2 rounded-lg text-sm font-semibold text-left ${section === s ? 'bg-primary/10 text-primary' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'}`}>
            {s === 'WAN' ? `WAN (${wans.length})` : 'LAN e DHCP'}
          </button>
        ))}
      </nav>

      {section === 'WAN' ? (
        <Panel title="Conexões de internet" aside="WAN PPP e IP informadas pelo aparelho" actions={readBtn}>
          {wans.length === 0 ? (
            <p className="text-sm text-slate-500 py-4">Nenhuma conexão WAN na árvore de parâmetros. Clique em “Ler do CPE” para buscar a árvore completa.</p>
          ) : (
            <div className="space-y-4">
              {wans.map((c, i) => (
                <article key={c.path} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4">
                  <header className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-primary/10 text-primary">{c.kind}</span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white">{c.ip || 'sem IPv4'}</span>
                      {c.username && <span className="text-xs text-slate-500">· {c.username}</span>}
                      {i === 0 && <Pill tone="info" dot={false}>principal</Pill>}
                    </div>
                    <Pill tone={c.connected ? 'success' : 'danger'}>{c.status || 'desconhecido'}</Pill>
                  </header>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8">
                    <div>
                      <Row label="Nome" value={c.name} mono />
                      <Row label="Tipo · transporte" value={c.type} />
                      <Row label="Máscara" value={c.mask} mono />
                      <Row label="Gateway" value={c.gateway} mono />
                      <Row label="DNS" value={c.dns} mono />
                      <Row label="Serviços" value={c.services} />
                    </div>
                    <div>
                      <Row label="IPv6" value={c.ipv6} mono />
                      <Row label="Prefixo IPv6" value={c.ipv6Prefix} mono />
                      <Row label="VLAN" value={c.vlan} mono />
                      <Row label="MTU" value={c.mtu} mono />
                      <Row label="Conectada há" value={c.uptime !== null ? duration(c.uptime) : ''} />
                      <Row label="MAC" value={c.mac} mono />
                    </div>
                  </div>
                  <p className="mt-2 text-[10px] font-mono text-slate-400 break-all">{c.path}</p>
                  {(() => {
                    const ed = editable?.connections.find((w) => w.id === c.path);
                    if (!ed) return null;
                    const pending = editable!.pending.find((t) => t.connection === c.path)?.id ?? null;
                    return <WanEditor deviceId={device.id} serial={device.serial} wan={ed} pendingTaskId={pending}
                      onApplied={() => { loadEditable(); onChanged?.(); }} />;
                  })()}
                </article>
              ))}
            </div>
          )}
        </Panel>
      ) : (
        <Panel title="Rede local" aside="Servidor DHCP e endereçamento da casa do assinante" actions={readBtn}>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8">
            <div>
              <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">Servidor DHCP</p>
              <Row label="Estado" value={lan.dhcpEnabled === null ? '' : <Pill tone={lan.dhcpEnabled ? 'success' : 'neutral'}>{lan.dhcpEnabled ? 'habilitado' : 'desligado'}</Pill>} />
              <Row label="Gateway" value={lan.gateway} mono />
              <Row label="Faixa de IPs" value={lan.rangeStart && lan.rangeEnd ? `${lan.rangeStart} – ${lan.rangeEnd}` : ''} mono />
              <Row label="Máscara de sub-rede" value={lan.mask} mono />
              <Row label="Tempo de concessão" value={lan.lease !== null ? duration(lan.lease) : ''} />
            </div>
            <div>
              <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1 mt-4 md:mt-0">Rede local</p>
              <Row label="IP da LAN" value={lan.lanIp} mono />
              <Row label="DNS entregue" value={lan.dns} mono />
            </div>
          </div>
        </Panel>
      )}
    </div>
  );
}
