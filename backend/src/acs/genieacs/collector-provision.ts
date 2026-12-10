import { COLLECT_PATHS } from '../../metrics/cpe-snapshot';

/** Nome do provision e do preset no GenieACS (gerenciados pelo sistema). */
export const COLLECTOR_NAME = 'sistema-coleta';

export function collectorIntervalMinutes(): number {
  const n = parseInt(process.env.METRICS_COLLECT_MINUTES || '15', 10);
  return Number.isFinite(n) && n >= 5 ? n : 15;
}

/**
 * Script do provision: em cada Inform, pede ao CPE os valores medidos (sinal
 * óptico, tráfego, hosts) que estejam mais velhos que a janela de coleta.
 * Date.now(intervalo) do GenieACS arredonda para o início da janela, então
 * cada valor é lido no máximo uma vez por janela.
 */
export function collectorScript(): string {
  const ms = collectorIntervalMinutes() * 60_000;
  return [
    '// Gerenciado pelo sistema: alterações feitas aqui são sobrescritas.',
    '// Mantém atualizados sinal óptico, tráfego da WAN e hosts para o histórico.',
    `const janela = Date.now(${ms});`,
    `const caminhos = ${JSON.stringify(COLLECT_PATHS, null, 2)};`,
    'for (const caminho of caminhos) declare(caminho, {value: janela});',
    '',
  ].join('\n');
}

export function collectorPreset() {
  return {
    weight: 0,
    channel: COLLECTOR_NAME,
    events: {},
    precondition: '',
    configurations: [{ type: 'provision', name: COLLECTOR_NAME, args: [] }],
  };
}
