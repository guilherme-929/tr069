import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../common/prisma.service';

const days = (env: string, fallback: number) => Math.max(parseInt(process.env[env] || '', 10) || fallback, 1);

/** Ações de rotina (volume alto, valor de curto prazo) — o resto do log de auditoria fica 1 ano. */
const ROUTINE_LOG_ACTIONS = ['INFORM', 'BOOT', 'SCRIPT_EXECUTION', 'CMD_SEND', 'DISCOVERY', 'TRANSFER_COMPLETE'];

interface Rule {
  table: string;
  column: 'createdAt' | 'updatedAt';
  days: number;
  /** Filtro extra em SQL fixo (sem entrada do usuário). */
  extra?: string;
  label: string;
}

/**
 * Limpeza diária do histórico. Cada equipamento gera sessões, eventos e logs a
 * cada Inform (~5 min); sem limpeza o banco cresce sem limite.
 * Apaga em lotes pequenos para não travar o banco nem inchar o WAL.
 */
@Injectable()
export class RetentionService {
  private readonly logger = new Logger('Retenção');
  private running = false;

  constructor(private prisma: PrismaService) {}

  rules(): Rule[] {
    return [
      { table: 'Session', column: 'createdAt', days: days('RETENTION_SESSION_DAYS', 7), label: 'sessões' },
      { table: 'Event', column: 'createdAt', days: days('RETENTION_EVENT_DAYS', 30), label: 'eventos' },
      { table: 'ScriptExecution', column: 'createdAt', days: days('RETENTION_SCRIPT_DAYS', 30), label: 'execuções de script' },
      { table: 'Task', column: 'updatedAt', days: days('RETENTION_TASK_DAYS', 30), extra: `"status" IN ('COMPLETED','FAILED','CANCELLED')`, label: 'comandos finalizados' },
      { table: 'Log', column: 'createdAt', days: days('RETENTION_ROUTINE_LOG_DAYS', 30), extra: `"action" IN (${ROUTINE_LOG_ACTIONS.map((a) => `'${a}'`).join(',')})`, label: 'logs de rotina' },
      { table: 'Log', column: 'createdAt', days: days('RETENTION_AUDIT_LOG_DAYS', 365), label: 'logs de auditoria' },
      { table: 'Alert', column: 'createdAt', days: days('RETENTION_ALERT_DAYS', 90), extra: `"resolved" = true`, label: 'alertas resolvidos' },
    ];
  }

  @Cron('0 30 3 * * *') // todo dia às 03:30
  async nightly() {
    await this.run();
  }

  async run(): Promise<Record<string, number>> {
    if (this.running) return {};
    this.running = true;
    const summary: Record<string, number> = {};
    try {
      for (const rule of this.rules()) {
        const cutoff = new Date(Date.now() - rule.days * 86_400_000);
        let total = 0;
        // Lotes de 5.000 linhas, com pausa curta entre eles
        for (let i = 0; i < 2_000; i++) {
          const where = `"${rule.column}" < $1${rule.extra ? ` AND ${rule.extra}` : ''}`;
          const n = await this.prisma.$executeRawUnsafe(
            `DELETE FROM "${rule.table}" WHERE "id" IN (SELECT "id" FROM "${rule.table}" WHERE ${where} LIMIT 5000)`,
            cutoff,
          );
          total += n;
          if (n < 5000) break;
          await new Promise((r) => setTimeout(r, 200));
        }
        summary[`${rule.label} (> ${rule.days} dias)`] = total;
      }
      const removed = Object.values(summary).reduce((a, b) => a + b, 0);
      this.logger.log(removed ? `Limpeza concluída: ${JSON.stringify(summary)}` : 'Limpeza concluída: nada a remover');
    } catch (err: any) {
      this.logger.error(`Falha na limpeza: ${err.message}`);
    } finally {
      this.running = false;
    }
    return summary;
  }
}
