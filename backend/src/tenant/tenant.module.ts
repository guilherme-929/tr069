import { Module, forwardRef } from '@nestjs/common';
import { TenantService } from './tenant.service';
import { TenantController } from './tenant.controller';
import { PrismaService } from '../common/prisma.service';
import { AcsModule } from '../acs/acs.module';

@Module({
  imports: [forwardRef(() => AcsModule)],
  controllers: [TenantController],
  providers: [TenantService, PrismaService],
  exports: [TenantService],
})
export class TenantModule {}
