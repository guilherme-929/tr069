import { BadRequestException, Inject, Injectable, NotFoundException, forwardRef } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { GenieacsConfigService } from '../acs/genieacs/genieacs-config.service';
import { isGenieacsEngine } from '../acs/genieacs/genieacs-bridge.service';

/** Caracteres aceitos pela maioria das CPEs nos campos de usuário/senha do ACS. */
const ACS_USER_RE = /^[A-Za-z0-9._@-]{3,64}$/;
const ACS_PASS_RE = /^[A-Za-z0-9._@-]{12,64}$/;

@Injectable()
export class TenantService {
  constructor(
    private prisma: PrismaService,
    @Inject(forwardRef(() => GenieacsConfigService)) private genieacsConfig: GenieacsConfigService,
  ) {}

  async getSettings(tenantId: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        id: true, name: true, slug: true,
        acsUsername: true, acsPassword: true,
        acsPublicUrl: true, connectionRequestEnabled: true,
        defaultWiFiConfig: true,
      },
    });
    if (!tenant) throw new NotFoundException('Tenant not found');
    return tenant;
  }

  /**
   * Credencial que os equipamentos usam para se autenticar no ACS (CWMP).
   * Aplicada imediatamente no GenieACS: CPEs com a credencial antiga passam a
   * receber 401 até serem reconfiguradas.
   */
  async updateAcsCredentials(tenantId: string, actorId: string, acsUsername: string, acsPassword: string) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) throw new NotFoundException('Tenant not found');
    const username = String(acsUsername || '').trim();
    const password = String(acsPassword || '');
    if (!ACS_USER_RE.test(username)) {
      throw new BadRequestException('Usuário do ACS: 3 a 64 caracteres (letras, números, . _ @ -)');
    }
    if (!ACS_PASS_RE.test(password)) {
      throw new BadRequestException('Senha do ACS: 12 a 64 caracteres (letras, números, . _ @ -)');
    }
    if (isGenieacsEngine()) await this.genieacsConfig.applyCwmpAuth(username, password);
    const updated = await this.prisma.tenant.update({
      where: { id: tenantId },
      data: { acsUsername: username, acsPassword: password },
      select: { id: true, name: true, slug: true, acsUsername: true },
    });
    await this.prisma.log.create({
      data: {
        action: 'ACS_CREDENTIALS_CHANGED', entity: 'TENANT', entityId: tenantId,
        detail: `Credencial TR-069 alterada (usuário "${username}")`, userId: actorId, tenantId,
      },
    });
    return updated;
  }

  async updateAcsSettings(
    tenantId: string,
    data: { acsPublicUrl?: string; connectionRequestEnabled?: boolean },
  ) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) throw new NotFoundException('Tenant not found');
    return this.prisma.tenant.update({
      where: { id: tenantId },
      data: {
        ...(data.acsPublicUrl !== undefined && { acsPublicUrl: data.acsPublicUrl }),
        ...(data.connectionRequestEnabled !== undefined && { connectionRequestEnabled: data.connectionRequestEnabled }),
      },
      select: {
        id: true, name: true, slug: true,
        acsUsername: true, acsPublicUrl: true, connectionRequestEnabled: true,
      },
    });
  }

  async updateWiFiConfig(
    tenantId: string,
    data: {
      ssid?: string;
      password?: string;
      ssid2g?: string;
      password2g?: string;
      ssid5g?: string;
      password5g?: string;
    },
  ) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) throw new NotFoundException('Tenant not found');

    const currentConfig = (tenant.defaultWiFiConfig as Record<string, any>) || {};
    const newConfig = {
      ...currentConfig,
      ...(data.ssid !== undefined && { ssid: data.ssid }),
      ...(data.password !== undefined && { password: data.password }),
      ...(data.ssid2g !== undefined && { ssid2g: data.ssid2g }),
      ...(data.password2g !== undefined && { password2g: data.password2g }),
      ...(data.ssid5g !== undefined && { ssid5g: data.ssid5g }),
      ...(data.password5g !== undefined && { password5g: data.password5g }),
    };

    return this.prisma.tenant.update({
      where: { id: tenantId },
      data: { defaultWiFiConfig: newConfig },
      select: {
        id: true, name: true, slug: true,
        defaultWiFiConfig: true,
      },
    });
  }

}
