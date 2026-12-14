import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  UseGuards,
} from '@nestjs/common';
import { CarsService } from './cars.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles, OFFICE_ROLES, ALL_ROLES } from '../auth/roles.decorator';
import { UserRole } from '@prisma/client';

@Controller('cars')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...OFFICE_ROLES)
export class CarsController {
  constructor(private readonly carsService: CarsService) {}

  @Get() findAll() {
    return this.carsService.findAll();
  }
  @Roles(UserRole.ADMIN)
  @Post() create(@Body() dto: { number: string; brand?: string }) {
    return this.carsService.create(dto);
  }
  @Roles(UserRole.ADMIN)
  @Patch(':id') update(
    @Param('id') id: string,
    @Body() dto: { number?: string; brand?: string },
  ) {
    return this.carsService.update(id, dto);
  }
  @Roles(UserRole.ADMIN)
  @Patch(':id/toggle') toggle(@Param('id') id: string) {
    return this.carsService.toggle(id);
  }
}
