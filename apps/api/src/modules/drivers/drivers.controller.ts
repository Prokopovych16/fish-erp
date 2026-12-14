import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  UseGuards,
} from '@nestjs/common';
import { DriversService } from './drivers.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles, OFFICE_ROLES, ALL_ROLES } from '../auth/roles.decorator';
import { UserRole } from '@prisma/client';

@Controller('drivers')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...OFFICE_ROLES)
export class DriversController {
  constructor(private readonly driversService: DriversService) {}

  @Get() findAll() {
    return this.driversService.findAll();
  }
  @Roles(UserRole.ADMIN)
  @Post() create(@Body() dto: { name: string }) {
    return this.driversService.create(dto);
  }
  @Roles(UserRole.ADMIN)
  @Patch(':id') update(
    @Param('id') id: string,
    @Body() dto: { name?: string },
  ) {
    return this.driversService.update(id, dto);
  }
  @Roles(UserRole.ADMIN)
  @Patch(':id/toggle') toggle(@Param('id') id: string) {
    return this.driversService.toggle(id);
  }
}
