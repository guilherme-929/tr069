import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../common/prisma.service';
import { isGenieacsEngine } from '../acs/genieacs/genieacs-bridge.service';

@Injectable()
export class TasksMaintenanceService {
  private readonly logger = new Logger(TasksMaintenanceService.name);
  private static readonly STUCK_THRESHOLD_MS = 30 * 60_000;

  constructor(private prisma: PrismaService) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async handleCron() {
    const result = await this.resetStuckTasks();
    if (result.reset > 0 || result.failed > 0) {
      this.logger.log(`[CRON] tasks resetadas: ${result.reset}, marcadas FAILED: ${result.failed}`);
    }
  }

  async resetStuckTasks(): Promise<{ reset: number; failed: number }> {
    const cutoff = new Date(Date.now() - TasksMaintenanceService.STUCK_THRESHOLD_MS);

    // Handle IN_PROGRESS tasks that timed out (CPE never responded).
    // Com o GenieACS, tarefas IN_PROGRESS estão na fila dele e a ponte cuida
    // de concluir/expirar; recolocá-las em PENDING duplicaria o comando.
    const stuckInProgress = isGenieacsEngine() ? [] : await this.prisma.task.findMany({
      where: { status: 'IN_PROGRESS', updatedAt: { lt: cutoff } },
    });

    let reset = 0;
    let failed = 0;

    for (const task of stuckInProgress) {
      if (task.attempts + 1 >= task.maxAttempts) {
        await this.prisma.task.update({
          where: { id: task.id },
          data: { status: 'FAILED', attempts: { increment: 1 }, error: 'Timeout: sem resposta do CPE' },
        });
        failed++;
      } else {
        await this.prisma.task.update({
          where: { id: task.id },
          data: { status: 'PENDING', attempts: { increment: 1 } },
        });
        reset++;
      }
    }

    // Handle PENDING tasks for devices that haven't connected recently.
    // If a device is OFFLINE and has PENDING tasks older than the threshold,
    // fail them to avoid stale tasks blocking the queue.
    const recentCutoff = new Date(Date.now() - TasksMaintenanceService.STUCK_THRESHOLD_MS);
    const stalePending = await this.prisma.task.findMany({
      where: {
        status: 'PENDING',
        createdAt: { lt: recentCutoff },
        device: { lastInform: { lt: recentCutoff } },
      },
      include: { device: true },
    });

    for (const task of stalePending) {
      await this.prisma.task.update({
        where: { id: task.id },
        data: { status: 'FAILED', error: 'Device offline — task abandoned after timeout' },
      });
      failed++;
    }

    return { reset, failed };
  }

  async pendingByDevice(deviceId?: string) {
    return this.prisma.task.findMany({
      where: { status: { in: ['PENDING', 'IN_PROGRESS'] }, ...(deviceId ? { deviceId } : {}) },
      orderBy: { createdAt: 'asc' },
    });
  }
}
