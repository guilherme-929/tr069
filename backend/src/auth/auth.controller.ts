import { Controller, Post, Get, Body, UseGuards, Req, HttpCode } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';
import { Role } from '@prisma/client';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { Public } from './public.decorator';
import { AllowPendingPassword } from './allow-password-change.decorator';
import { CurrentUser } from '../common/current-user.decorator';
import { RolesGuard } from '../common/roles.guard';
import { Roles } from '../common/roles.decorator';

class LoginDto {
  @IsEmail() email!: string;
  @IsString() @MinLength(1) @MaxLength(128) password!: string;
}

class RefreshDto {
  @IsString() @MaxLength(4096) refreshToken!: string;
}

class ChangePasswordDto {
  @IsString() @MaxLength(128) currentPassword!: string;
  @IsString() @MaxLength(128) newPassword!: string;
}

@ApiTags('Auth')
@Controller('api/auth')
export class AuthController {
  constructor(private authService: AuthService) {}

  // Não existe cadastro público: usuários são criados por um administrador
  // em /api/users (o antigo /api/auth/register permitia a qualquer pessoa
  // criar um usuário ADMIN).

  @Public()
  @Post('login')
  @HttpCode(200)
  login(@Body() data: LoginDto, @Req() req: any) {
    return this.authService.login(data.email, data.password, req.ip || 'unknown');
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  refresh(@Body() data: RefreshDto) {
    return this.authService.refresh(data.refreshToken);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @AllowPendingPassword()
  @Get('profile')
  getProfile(@CurrentUser('id') userId: string) {
    return this.authService.getProfile(userId);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @AllowPendingPassword()
  @Post('change-password')
  @HttpCode(200)
  changePassword(@CurrentUser('id') userId: string, @Body() body: ChangePasswordDto) {
    return this.authService.changePassword(userId, body.currentPassword, body.newPassword);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @Post('sessions/revoke-all')
  @HttpCode(200)
  revokeAll(@CurrentUser('tenantId') tenantId: string, @CurrentUser('id') userId: string) {
    return this.authService.revokeAllSessions(tenantId, userId);
  }
}
