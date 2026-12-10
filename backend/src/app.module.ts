import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { ConfigModule } from '@nestjs/config';
import { PrismaService } from './common/prisma.service';
import { AuthModule } from './auth/auth.module';
import { AcsModule } from './acs/acs.module';
import { UsersModule } from './users/users.module';
import { DevicesModule } from './devices/devices.module';
import { ModelsModule } from './models/models.module';
import { FirmwareModule } from './firmware/firmware.module';
import { ProvisioningModule } from './provisioning/provisioning.module';
import { ClientsModule } from './clients/clients.module';
import { LogsModule } from './logs/logs.module';
import { AlertsModule } from './alerts/alerts.module';
import { TenantModule } from './tenant/tenant.module';
import { WebsocketModule } from './websocket/websocket.module';
import { QueueModule } from './queue/queue.module';
import { ScriptsModule } from './scripts/scripts.module';
import { SystemConfigModule } from './system-config/system-config.module';
import { TasksModule } from './tasks/tasks.module';
import { DiscoveryEngineModule } from './discovery-engine/discovery-engine.module';
import { MetricsModule } from './metrics/metrics.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    AuthModule,
    UsersModule,
    AcsModule,
    DevicesModule,
    ModelsModule,
    FirmwareModule,
    ProvisioningModule,
    ClientsModule,
    LogsModule,
    AlertsModule,
    TenantModule,
    WebsocketModule,
    QueueModule,
    ScriptsModule,
    SystemConfigModule,
    TasksModule,
    DiscoveryEngineModule,
    MetricsModule,
  ],
  providers: [PrismaService],
  exports: [PrismaService],
})
export class AppModule {}
