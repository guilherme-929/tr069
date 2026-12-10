import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../common/roles.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { MetricsService, clampDays } from './metrics.service';

@ApiTags('Metrics')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('api/metrics')
export class MetricsController {
  constructor(private metrics: MetricsService) {}

  /** Painel do parque: totais, offline no período, sinal, modelos, Wi-Fi, eventos. */
  @Get('park')
  park(@CurrentUser('tenantId') tenantId: string, @Query('days') days?: string) {
    return this.metrics.park(tenantId, clampDays(days));
  }

  /** Contagens para os filtros da lista de CPEs. */
  @Get('facets')
  facets(@CurrentUser('tenantId') tenantId: string) {
    return this.metrics.facets(tenantId);
  }

  /** Histórico de um CPE: sinal, disponibilidade, uso de dados, hosts, eventos. */
  @Get('devices/:id')
  device(@CurrentUser('tenantId') tenantId: string, @Param('id') id: string, @Query('days') days?: string) {
    return this.metrics.deviceHistory(tenantId, id, clampDays(days));
  }
}
