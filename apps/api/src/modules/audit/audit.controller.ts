import { Controller, Get, Query, UseGuards, Request } from '@nestjs/common';
import { AuditService } from './audit.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles, OFFICE_ROLES, ALL_ROLES, isForm1OnlyRole } from '../auth/roles.decorator';
import { UserRole } from '@prisma/client';

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.INSPECTOR) // адмін та інспектор (сторінка «Аудит»)
@Controller('audit')
export class AuditController {
  constructor(private auditService: AuditService) {}

  // GET /api/audit?userId=...&action=...&from=...&to=...&page=1&limit=50
  @Get()
  findAll(
    @Request() req,
    @Query('userId') userId?: string,
    @Query('action') action?: string,
    @Query('entityId') entityId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.auditService.findAll({
      userId,
      action,
      entityId,
      from,
      to,
      page,
      limit,
      form1Only: isForm1OnlyRole(req.user.role),
    });
  }
}
