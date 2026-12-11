import { ConnectedHost, HostIcon } from './DeviceHosts';
import { Panel } from './parts';

/**
 * Sinal Wi-Fi dos aparelhos na casa do cliente: distribuição por qualidade,
 * os piores e os melhores sinais, e uma leitura do que isso indica.
 * RSSI em dBm, lido do roteador (AssociatedDevice) a cada coleta.
 */

type Quality = 'excellent' | 'good' | 'fair' | 'poor';

const QUALITY: Record<Quality, { label: string; range: string; bar: string; text: string }> = {
  excellent: { label: 'Excelente', range: '−55 dBm ou mais', bar: 'bg-success', text: 'text-success' },
  good: { label: 'Bom', range: '−56 a −67', bar: 'bg-success/60', text: 'text-success' },
  fair: { label: 'Regular', range: '−68 a −75', bar: 'bg-warning', text: 'text-warning' },
  poor: { label: 'Ruim', range: 'abaixo de −75', bar: 'bg-danger', text: 'text-danger' },
};
const ORDER: Quality[] = ['excellent', 'good', 'fair', 'poor'];

export function signalQuality(rssi: number): Quality {
  if (rssi >= -55) return 'excellent';
  if (rssi >= -67) return 'good';
  if (rssi >= -75) return 'fair';
  return 'poor';
}

/** Barrinha de 4 níveis, como o ícone de sinal do celular. */
function Bars({ rssi }: { rssi: number }) {
  const q = signalQuality(rssi);
  const level = 4 - ORDER.indexOf(q);
  return (
    <span className="inline-flex items-end gap-0.5 h-3.5" aria-hidden>
      {[1, 2, 3, 4].map((i) => (
        <span key={i} className={`w-1 rounded-sm ${i <= level ? QUALITY[q].bar : 'bg-slate-200 dark:bg-slate-700'}`} style={{ height: `${i * 25}%` }} />
      ))}
    </span>
  );
}

function HostRow({ h }: { h: ConnectedHost & { rssi: number } }) {
  const q = signalQuality(h.rssi);
  return (
    <li className="flex items-center gap-3 py-2">
      <HostIcon kind={h.kind || 'unknown'} className="w-7 h-7" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">{h.label || h.mac}</p>
        <p className="text-[11px] text-slate-500 truncate">{[h.band, h.ssid].filter(Boolean).join(' · ') || 'Wi-Fi'}</p>
      </div>
      <div className="text-right shrink-0">
        <p className={`text-sm font-bold tabular-nums ${QUALITY[q].text}`}>
          <Bars rssi={h.rssi} /> <span className="ml-1">{h.rssi}</span> <span className="text-[11px] font-normal text-slate-500">dBm</span>
        </p>
        <p className="text-[11px] text-slate-500">{QUALITY[q].label}</p>
      </div>
    </li>
  );
}

export default function WifiSignals({ hosts, onOpenHosts }: { hosts: ConnectedHost[]; onOpenHosts: () => void }) {
  // Só aparelhos Wi-Fi ativos com RSSI em dBm (alguns CPEs mandam 0 ou % no lugar)
  const withSignal = hosts
    .filter((h) => h.active !== false && h.connection === 'wifi' && typeof h.rssi === 'number' && h.rssi < 0 && h.rssi > -110)
    .map((h) => h as ConnectedHost & { rssi: number })
    .sort((a, b) => a.rssi - b.rssi);

  if (withSignal.length === 0) {
    return (
      <Panel title="Sinal Wi-Fi dos aparelhos">
        <p className="text-sm text-slate-500">
          Nenhum aparelho Wi-Fi com leitura de sinal no momento.{' '}
          <button onClick={onOpenHosts} className="font-bold text-primary hover:underline">Consultar o roteador →</button>
        </p>
      </Panel>
    );
  }

  const counts = Object.fromEntries(ORDER.map((q) => [q, 0])) as Record<Quality, number>;
  for (const h of withSignal) counts[signalQuality(h.rssi)]++;
  const total = withSignal.length;
  const take = Math.min(3, Math.ceil(total / 2));
  const worst = withSignal.slice(0, take);
  const best = withSignal.slice(-take).reverse().filter((h) => !worst.includes(h));
  const avg = Math.round(withSignal.reduce((a, h) => a + h.rssi, 0) / total);

  // Leitura automática
  const tips: { tone: 'danger' | 'warning' | 'info' | 'success'; text: string }[] = [];
  const poor = withSignal.filter((h) => h.rssi < -75);
  const near24 = withSignal.filter((h) => String(h.band || '').startsWith('2.4') && h.rssi >= -60);
  const weak5 = withSignal.filter((h) => String(h.band || '').startsWith('5') && h.rssi < -72);
  if (poor.length) {
    tips.push({ tone: 'danger', text: `${poor.length} aparelho(s) com sinal ruim (${poor.map((h) => h.label).slice(0, 3).join(', ')}${poor.length > 3 ? '…' : ''}). Costuma ser distância ou paredes entre o aparelho e o roteador: avaliar a posição do roteador ou um repetidor/mesh nesse cômodo.` });
  }
  if (weak5.length) {
    tips.push({ tone: 'warning', text: `${weak5.length} aparelho(s) no 5 GHz com sinal fraco. O 5 GHz é mais rápido mas alcança menos; longe do roteador, o 2,4 GHz pode ser mais estável.` });
  }
  if (near24.length) {
    tips.push({ tone: 'info', text: `${near24.length} aparelho(s) com sinal forte, mas no 2,4 GHz (${near24.map((h) => h.label).slice(0, 3).join(', ')}${near24.length > 3 ? '…' : ''}). Se forem compatíveis, ficariam mais rápidos no 5 GHz.` });
  }
  if (tips.length === 0) tips.push({ tone: 'success', text: 'Cobertura boa: todos os aparelhos estão com sinal bom ou excelente.' });

  const tipStyle = { danger: 'border-l-danger bg-danger/5', warning: 'border-l-warning bg-warning/5', info: 'border-l-primary bg-primary/5', success: 'border-l-success bg-success/5' };

  return (
    <Panel title="Sinal Wi-Fi dos aparelhos" aside={`${total} aparelho(s) · média ${avg} dBm · última leitura do roteador`}>
      {/* Distribuição por qualidade */}
      <div className="flex h-3 gap-0.5 rounded-full overflow-hidden" role="img"
        aria-label={ORDER.map((q) => `${QUALITY[q].label}: ${counts[q]}`).join(', ')}>
        {ORDER.filter((q) => counts[q] > 0).map((q) => (
          <div key={q} className={QUALITY[q].bar} style={{ width: `${(counts[q] / total) * 100}%` }} title={`${QUALITY[q].label}: ${counts[q]}`} />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 mt-2 text-[11px] text-slate-500">
        {ORDER.map((q) => (
          <span key={q} className="inline-flex items-center gap-1.5">
            <span className={`w-2.5 h-2.5 rounded-sm ${QUALITY[q].bar}`} aria-hidden />
            {QUALITY[q].label} <strong className="text-slate-700 dark:text-slate-200 tabular-nums">{counts[q]}</strong>
            <span className="text-slate-400">({QUALITY[q].range})</span>
          </span>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 mt-4">
        <div>
          <h4 className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Piores sinais</h4>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">{worst.map((h) => <HostRow key={h.mac} h={h} />)}</ul>
        </div>
        <div>
          <h4 className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Melhores sinais</h4>
          {best.length ? (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">{best.map((h) => <HostRow key={h.mac} h={h} />)}</ul>
          ) : <p className="text-sm text-slate-500 py-2">Só há um aparelho com leitura.</p>}
        </div>
        <div>
          <h4 className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2">O que isso indica</h4>
          <ul className="space-y-2">
            {tips.map((t, i) => (
              <li key={i} className={`rounded-lg border-l-4 p-2.5 text-xs text-slate-700 dark:text-slate-300 ${tipStyle[t.tone]}`}>{t.text}</li>
            ))}
          </ul>
        </div>
      </div>
      <button onClick={onOpenHosts} className="mt-3 self-start text-left text-xs font-bold text-primary hover:underline">Ver todos os aparelhos →</button>
    </Panel>
  );
}
