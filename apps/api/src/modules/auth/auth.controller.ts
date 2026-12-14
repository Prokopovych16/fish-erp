import {
  Controller,
  Post,
  Body,
  Get,
  Request,
  UseGuards,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { JwtAuthGuard } from './jwt-auth.guard';
import {
  assertLoginAllowed,
  registerLoginFailure,
  clearLoginFailures,
} from './login-throttle';

@Controller('auth')
export class AuthController {
  constructor(private authService: AuthService) {}

  @Post('login')
  async login(@Body() dto: LoginDto, @Request() req) {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    assertLoginAllowed(dto.email, ip);
    try {
      const result = await this.authService.login(dto);
      clearLoginFailures(dto.email, ip);
      return result;
    } catch (e) {
      if (e instanceof UnauthorizedException) registerLoginFailure(dto.email, ip);
      throw e;
    }
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  me(@Request() req) {
    return this.authService.me(req.user.id);
  }
}
