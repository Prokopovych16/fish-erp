// ═══════════════════════════════════════════════════════════
// apps/api/src/modules/production-calc/production-calc.controller.ts
// ═══════════════════════════════════════════════════════════
import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  UseGuards,
  Request,
  ForbiddenException,
} from '@nestjs/common';
import { ProductionCalcService } from './production-calc.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles, isForm1OnlyRole } from '../auth/roles.decorator';
import { UserRole } from '@prisma/client';

// Інспектор працює виключно з Формою 1
const isForm1Only = (req: any) => isForm1OnlyRole(req.user?.role);
const deny = () => { throw new ForbiddenException('Недостатньо прав'); };
const allLinesForm1 = (dto: any) =>
  [...(dto?.inputs ?? []), ...(dto?.outputs ?? []), ...(dto?.calcInputs ?? []), ...(dto?.calcOutputs ?? [])]
    .every((l: any) => l?.form === 'FORM_1');

@Controller('production-calc')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.INSPECTOR) // сторінка «Калькулятор»
export class ProductionCalcController {
  constructor(private readonly service: ProductionCalcService) {}

  @Get()
  findAll(@Request() req) {
    return this.service.findAll(isForm1Only(req));
  }

  @Post()
  create(@Body() dto: any, @Request() req) {
    if (isForm1Only(req) && !allLinesForm1(dto)) deny();
    return this.service.create(dto);
  }

  @Patch('output/:id/markup')
  async updateMarkup(@Param('id') id: string, @Body() body: { markupPct: number }, @Request() req) {
    if (isForm1Only(req) && !(await this.service.isForm1({ outputId: id }))) deny();
    return this.service.updateMarkup(id, body.markupPct);
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() dto: any, @Request() req) {
    if (isForm1Only(req) && (!(await this.service.isForm1({ calcId: id })) || !allLinesForm1(dto))) deny();
    return this.service.update(id, dto);
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @Request() req) {
    if (isForm1Only(req) && !(await this.service.isForm1({ calcId: id }))) deny();
    return this.service.remove(id);
  }
}
