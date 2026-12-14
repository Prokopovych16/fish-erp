import { Controller, Get, Query, UseGuards, Request } from '@nestjs/common';
import { StatisticsService } from './statistics.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles, OFFICE_ROLES, ALL_ROLES, isForm1OnlyRole, NO_ACCOUNTANT_ROLES } from '../auth/roles.decorator';
import { UserRole, Form } from '@prisma/client';

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...OFFICE_ROLES) // INSPECTOR бачить лише Ф1 (примусово в контролері)
@Controller('statistics')
export class StatisticsController {
  constructor(private statisticsService: StatisticsService) {}

  // Інспектор бачить виключно Форму 1 — незалежно від того, що прийшло в запиті
  private formFor(req: any, form?: Form): Form | undefined {
    return isForm1OnlyRole(req.user.role) ? Form.FORM_1 : form;
  }

  // GET /api/statistics/dashboard?from=2026-01-01&to=2026-03-01&form=FORM_1
  @Get('dashboard')
  getDashboard(@Request() req, @Query('from') from?: string, @Query('to') to?: string, @Query('form') form?: Form) {
    return this.statisticsService.getDashboard(from, to, this.formFor(req, form));
  }

  // GET /api/statistics/finance
  @Roles(...NO_ACCOUNTANT_ROLES)
  @Get('finance')
  getFinance(@Request() req, @Query('from') from?: string, @Query('to') to?: string) {
    return this.statisticsService.getRevenueByForm(from, to, this.formFor(req));
  }

  // GET /api/statistics/orders
  @Get('orders')
  getOrders(@Request() req, @Query('from') from?: string, @Query('to') to?: string, @Query('form') form?: Form) {
    return this.statisticsService.getOrdersStats(from, to, this.formFor(req, form));
  }

  // GET /api/statistics/clients
  @Roles(...NO_ACCOUNTANT_ROLES)
  @Get('clients')
  getClients(@Request() req, @Query('from') from?: string, @Query('to') to?: string, @Query('form') form?: Form) {
    return this.statisticsService.getTopClients(from, to, this.formFor(req, form));
  }

  // GET /api/statistics/products
  @Roles(...NO_ACCOUNTANT_ROLES)
  @Get('products')
  getProducts(@Request() req, @Query('from') from?: string, @Query('to') to?: string, @Query('form') form?: Form) {
    return this.statisticsService.getProductsStats(from, to, this.formFor(req, form));
  }

  // GET /api/statistics/workers
  @Roles(...NO_ACCOUNTANT_ROLES)
  @Get('workers')
  getWorkers(@Request() req, @Query('from') from?: string, @Query('to') to?: string) {
    return this.statisticsService.getWorkersStats(from, to, this.formFor(req));
  }

  // GET /api/statistics/chart
  @Roles(...NO_ACCOUNTANT_ROLES)
  @Get('chart')
  getChart(@Request() req, @Query('from') from?: string, @Query('to') to?: string, @Query('form') form?: Form) {
    return this.statisticsService.getOrdersChart(from, to, this.formFor(req, form));
  }

  @Roles(...NO_ACCOUNTANT_ROLES)
  @Get('production')
  getProduction(@Request() req, @Query() params: { from: string; to: string }) {
    return this.statisticsService.getProduction(params.from, params.to, isForm1OnlyRole(req.user.role));
  }
}
