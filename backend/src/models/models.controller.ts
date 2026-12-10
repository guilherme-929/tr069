import { Controller, Get, Post, Put, Delete, Body, Param, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { ModelsService } from './models.service';
import { DiscoveryService } from './discovery.service';
import { HomologationService } from './homologation.service';
import { ModelCatalogService } from './model-catalog.service';
import { OuiService } from './oui.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../common/roles.guard';
import { Roles } from '../common/roles.decorator';
import { CurrentUser } from '../common/current-user.decorator';
import { Role } from '@prisma/client';

@ApiTags('Models')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('api/models')
export class ModelsController {
  constructor(
    private modelsService: ModelsService,
    private discoveryService: DiscoveryService,
    private homologationService: HomologationService,
    private catalog: ModelCatalogService,
    private oui: OuiService,
  ) {}

  @Get()
  findAll(@CurrentUser('tenantId') tenantId: string, @Query() query: any) {
    return this.modelsService.findAll(tenantId, query);
  }

  // ── Catálogo e base OUI (rotas fixas antes de ':id') ──

  @Roles(Role.ADMIN, Role.TECHNICIAN)
  @Get('catalog/export')
  exportCatalog(@CurrentUser('tenantId') tenantId: string, @Query('all') all?: string) {
    return this.catalog.exportCatalog(tenantId, all !== 'true');
  }

  @Roles(Role.ADMIN)
  @Post('catalog/import')
  importCatalog(
    @Body() body: any,
    @CurrentUser('tenantId') tenantId: string,
    @CurrentUser('userId') userId: string,
    @Query('overwrite') overwrite?: string,
  ) {
    return this.catalog.importCatalog(tenantId, body, userId, overwrite === 'true');
  }

  @Get('oui/status')
  ouiStatus() {
    return this.oui.status();
  }

  @Get('oui/:oui')
  ouiLookup(@Param('oui') oui: string) {
    return { oui, vendor: this.oui.lookup(oui) };
  }

  @Roles(Role.ADMIN)
  @Post('oui/refresh')
  ouiRefresh() {
    return this.oui.refresh();
  }

  @Get('homologation/checklist')
  getChecklist() {
    return this.homologationService.getChecklist();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.modelsService.findOne(id);
  }

  @Roles(Role.ADMIN, Role.TECHNICIAN)
  @Post()
  create(@Body() data: any, @CurrentUser('tenantId') tenantId: string) {
    return this.modelsService.create(data, tenantId);
  }

  @Roles(Role.ADMIN, Role.TECHNICIAN)
  @Put(':id')
  update(@Param('id') id: string, @Body() data: any, @CurrentUser('tenantId') tenantId: string) {
    return this.modelsService.update(id, data, tenantId);
  }

  @Roles(Role.ADMIN)
  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser('tenantId') tenantId: string) {
    return this.modelsService.remove(id, tenantId);
  }

  @Roles(Role.ADMIN, Role.TECHNICIAN)
  @Post(':id/discover')
  discover(@Param('id') id: string) {
    return this.discoveryService.discoverDeviceModel(id);
  }

  @Roles(Role.ADMIN)
  @Post(':id/auto-model')
  autoCreateModel(@Param('id') id: string) {
    return this.discoveryService.autoCreateModel(id);
  }

  @Roles(Role.ADMIN, Role.TECHNICIAN)
  @Post(':id/homologation')
  updateHomologation(
    @Param('id') id: string,
    @Body() body: { status: string; notes?: string; firmwareVersions?: string[] },
    @CurrentUser('userId') userId: string,
  ) {
    return this.homologationService.updateHomologationStatus(id, body.status as any, body.notes, userId, body.firmwareVersions);
  }

  @Roles(Role.ADMIN, Role.TECHNICIAN)
  @Get(':id/homologation')
  homologationReport(@Param('id') id: string) {
    return this.catalog.homologationReport(id);
  }

  @Roles(Role.ADMIN, Role.TECHNICIAN)
  @Post(':id/pilot')
  setPilot(@Param('id') id: string, @Body() body: { deviceId: string; enabled: boolean }) {
    return this.catalog.setPilot(id, body?.deviceId, body?.enabled !== false);
  }
}
