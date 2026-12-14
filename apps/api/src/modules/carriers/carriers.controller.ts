import { Controller, Get, Post, Patch, Param, Body, UseGuards } from '@nestjs/common';
import { CarriersService } from './carriers.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles, OFFICE_ROLES } from '../auth/roles.decorator';
import { UserRole } from '@prisma/client';

@Controller('carriers')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...OFFICE_ROLES)
export class CarriersController {
  constructor(private readonly service: CarriersService) {}

  @Get() findAll() {
    return this.service.findAll();
  }
  @Roles(UserRole.ADMIN)
  @Post() create(@Body() dto: { name: string; edrpou?: string; isDefault?: boolean }) {
    return this.service.create(dto);
  }
  @Roles(UserRole.ADMIN)
  @Patch(':id') update(@Param('id') id: string, @Body() dto: { name?: string; edrpou?: string | null }) {
    return this.service.update(id, dto);
  }
  @Roles(UserRole.ADMIN)
  @Patch(':id/default') setDefault(@Param('id') id: string) {
    return this.service.setDefault(id);
  }
  @Roles(UserRole.ADMIN)
  @Patch(':id/toggle') toggle(@Param('id') id: string) {
    return this.service.toggle(id);
  }
}
