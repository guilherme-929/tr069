import { Module, forwardRef } from '@nestjs/common';
import { AcsController } from './acs.controller';
import { AcsService } from './acs.service';
import { CwmpService } from './cwmp.service';
import { PrismaService } from '../common/prisma.service';
import { WebsocketGateway } from '../websocket/websocket.gateway';
import { ScriptsModule } from '../scripts/scripts.module';
import { SystemConfigModule } from '../system-config/system-config.module';
import { DevicesModule } from '../devices/devices.module';
import { ModelsModule } from '../models/models.module';
import { GenieacsNbiClient } from './genieacs/nbi.client';
import { GenieacsBridgeService } from './genieacs/genieacs-bridge.service';
import { GenieacsConfigService } from './genieacs/genieacs-config.service';

@Module({
  imports: [forwardRef(() => ScriptsModule), SystemConfigModule, forwardRef(() => DevicesModule), ModelsModule],
  controllers: [AcsController],
  providers: [AcsService, CwmpService, PrismaService, WebsocketGateway, GenieacsNbiClient, GenieacsBridgeService, GenieacsConfigService],
  exports: [AcsService, CwmpService, GenieacsNbiClient, GenieacsBridgeService, GenieacsConfigService],
})
export class AcsModule {}
