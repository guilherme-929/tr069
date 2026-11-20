import { Body, Controller, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsEmail, IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../common/roles.guard';
import { Roles } from '../common/roles.decorator';
import { CurrentUser } from '../common/current-user.decorator';
import { UsersService } from './users.service';

class CreateUserDto {
  @IsEmail() @MaxLength(160) email!: string;
  @IsString() @MinLength(2) @MaxLength(120) name!: string;
  @IsEnum(Role) role!: Role;
  @IsOptional() @IsString() @MaxLength(128) password?: string;
}

class UpdateUserDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(120) name?: string;
  @IsOptional() @IsEnum(Role) role?: Role;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

@ApiTags('Users')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
@Controller('api/users')
export class UsersController {
  constructor(private users: UsersService) {}

  @Get()
  list(@CurrentUser('tenantId') tenantId: string) {
    return this.users.list(tenantId);
  }

  @Post()
  create(@CurrentUser('tenantId') tenantId: string, @CurrentUser('id') actorId: string, @Body() body: CreateUserDto) {
    return this.users.create(tenantId, actorId, body);
  }

  @Patch(':id')
  update(@CurrentUser('tenantId') tenantId: string, @CurrentUser('id') actorId: string, @Param('id') id: string, @Body() body: UpdateUserDto) {
    return this.users.update(tenantId, actorId, id, body);
  }

  @Post(':id/reset-password')
  @HttpCode(200)
  resetPassword(@CurrentUser('tenantId') tenantId: string, @CurrentUser('id') actorId: string, @Param('id') id: string) {
    return this.users.resetPassword(tenantId, actorId, id);
  }

  @Post(':id/revoke-sessions')
  @HttpCode(200)
  revokeSessions(@CurrentUser('tenantId') tenantId: string, @CurrentUser('id') actorId: string, @Param('id') id: string) {
    return this.users.revokeSessions(tenantId, actorId, id);
  }
}
