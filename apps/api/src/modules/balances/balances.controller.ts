import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { BalancesService } from './balances.service';

// «Залишки» (оборотно-сальдова відомість) — як і акти звірки: адмін і бухгалтер. Лише Форма 1.
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.ACCOUNTANT)
@Controller('balances')
export class BalancesController {
  constructor(private service: BalancesService) {}

  // GET /api/balances?from=2026-11-01&to=2026-11-30&fopId=...
  @Get()
  getBalances(@Query('from') from: string, @Query('to') to: string, @Query('fopId') fopId?: string) {
    return this.service.getBalances({ from, to, fopId });
  }
}
