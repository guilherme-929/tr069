import { BadRequestException, Controller, Get, HttpCode, Inject, NotFoundException, Param, Post, Query, UseGuards, forwardRef } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../common/roles.guard';
import { Roles } from '../common/roles.decorator';
import { CurrentUser } from '../common/current-user.decorator';
import { GenieacsBridgeService } from '../acs/genieacs/genieacs-bridge.service';

const TASK_FIELDS = {
  id: true, deviceId: true, type: true, status: true, payload: true, error: true,
  attempts: true, maxAttempts: true, createdAt: true, updatedAt: true,
} as const;

/** Fila de comandos enviados aos equipamentos (consulta e cancelamento). */
@ApiTags('Tasks')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('api')
export class TasksController {
  constructor(
    private prisma: PrismaService,
    @Inject(forwardRef(() => GenieacsBridgeService)) private bridge: GenieacsBridgeService,
  ) {}

  @Get('tasks/:id')
  async get(@CurrentUser('tenantId') tenantId: string, @Param('id') id: string) {
    const task = await this.prisma.task.findFirst({ where: { id, tenantId }, select: TASK_FIELDS });
    if (!task) throw new NotFoundException('Tarefa não encontrada');
    return task;
  }

  /** Últimas tarefas do equipamento (ativas primeiro). */
  @Get('devices/:id/tasks')
  async byDevice(@CurrentUser('tenantId') tenantId: string, @Param('id') deviceId: string, @Query('limit') limit?: string) {
    const take = Math.min(Math.max(parseInt(limit || '25', 10) || 25, 1), 100);
    const [active, recent] = await Promise.all([
      this.prisma.task.findMany({
        where: { tenantId, deviceId, status: { in: ['PENDING', 'IN_PROGRESS'] } },
        orderBy: { createdAt: 'asc' },
        select: TASK_FIELDS,
        take: 100,
      }),
      this.prisma.task.findMany({
        where: { tenantId, deviceId, status: { in: ['COMPLETED', 'FAILED', 'CANCELLED'] } },
        orderBy: { updatedAt: 'desc' },
        select: TASK_FIELDS,
        take,
      }),
    ]);
    return { active, recent };
  }

  @Roles(Role.ADMIN, Role.TECHNICIAN)
  @Post('tasks/:id/cancel')
  @HttpCode(200)
  async cancel(@CurrentUser('tenantId') tenantId: string, @CurrentUser('id') userId: string, @Param('id') id: string) {
    const task = await this.prisma.task.findFirst({ where: { id, tenantId } });
    if (!task) throw new NotFoundException('Tarefa não encontrada');
    if (!['PENDING', 'IN_PROGRESS'].includes(task.status)) throw new BadRequestException('A tarefa já foi finalizada');
    await this.bridge.cancelTask(id);
    await this.prisma.log.create({
      data: { action: 'TASK_CANCELLED', entity: 'DEVICE', entityId: task.deviceId, detail: `Comando ${task.type} cancelado`, deviceId: task.deviceId, userId, tenantId },
    });
    return { message: 'Comando cancelado' };
  }
}
