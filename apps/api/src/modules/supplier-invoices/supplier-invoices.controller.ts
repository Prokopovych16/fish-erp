import {
  Controller, Get, Post, Patch, Delete, Body, Param, Query, Request, UseGuards, ForbiddenException,
} from '@nestjs/common';
import { SupplierInvoicesService, SupplierPaymentDto } from './supplier-invoices.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles, OFFICE_ROLES, ALL_ROLES, isForm1OnlyRole } from '../auth/roles.decorator';
import { UserRole, Form } from '@prisma/client';

// Інспектор працює виключно з Формою 1
const isForm1Only = (req: any) => isForm1OnlyRole(req.user?.role);
const formFor = (req: any, form?: string) => (isForm1Only(req) ? Form.FORM_1 : form);
const assertForm = (req: any, form?: string) => {
  if (isForm1Only(req) && form !== Form.FORM_1) throw new ForbiddenException('Недостатньо прав');
};

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...OFFICE_ROLES) // бухгалтерія: накладні, розрахунки, виплати постачальникам
@Controller('supplier-invoices')
export class SupplierInvoicesController {
  constructor(private service: SupplierInvoicesService) {}

  @Get()
  findAll(
    @Request() req,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('supplierId') supplierId?: string,
    @Query('form') form?: string,
    @Query('fopId') fopId?: string,
  ) {
    return this.service.findAll({ from, to, supplierId, form: formFor(req, form), fopId });
  }

  @Get('registry')
  getRegistry(
    @Request() req,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('supplierId') supplierId?: string,
    @Query('form') form?: string,
    @Query('fopId') fopId?: string,
  ) {
    return this.service.getRegistry({ from, to, supplierId, form: formFor(req, form), fopId });
  }

  @Get('budget')
  getBudget(
    @Request() req,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('form') form?: string,
  ) {
    return this.service.getBudget({ from, to, form: formFor(req, form) });
  }

  @Get('settlements')
  getSettlements(
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('fopId') fopId?: string,
  ) {
    return this.service.getSettlements({ from, to, fopId });
  }

  @Get('reconciliation')
  @Roles(UserRole.ADMIN, UserRole.ACCOUNTANT)
  getReconciliation(
    @Query('supplierId') supplierId: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('fopId') fopId?: string,
  ) {
    return this.service.getReconciliation({ supplierId, from, to, fopId });
  }

  @Post('payments')
  createPayment(@Body() dto: SupplierPaymentDto, @Request() req) {
    return this.service.createPayment(dto, req.user.id);
  }

  @Patch('payments/:id')
  updatePayment(@Param('id') id: string, @Body() dto: Partial<Omit<SupplierPaymentDto, 'supplierId'>>) {
    return this.service.updatePayment(id, dto);
  }

  @Delete('payments/:id')
  deletePayment(@Param('id') id: string) {
    return this.service.deletePayment(id);
  }

  @Get(':id')
  async findOne(@Param('id') id: string, @Request() req) {
    const inv = await this.service.findOne(id);
    assertForm(req, inv.form);
    return inv;
  }

  @Post()
  create(
    @Body() dto: {
      supplierId: string; invoiceNumber?: string; invoiceDate: string;
      warehouseId: string; form: Form; note?: string; fopId?: string | null;
      items: { productId: string; quantity: number; pricePerKg: number; comment?: string }[];
    },
    @Request() req,
  ) {
    assertForm(req, dto.form);
    return this.service.create(dto, req.user.id);
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() dto: Partial<{
      supplierId: string; invoiceNumber: string; invoiceDate: string;
      warehouseId: string; form: Form; note: string; fopId: string | null;
      items: { productId: string; quantity: number; pricePerKg: number; comment?: string }[];
    }>,
    @Request() req,
  ) {
    if (isForm1Only(req)) {
      assertForm(req, (await this.service.findOne(id)).form);
      if (dto.form !== undefined) assertForm(req, dto.form);
    }
    return this.service.update(id, dto, req.user.id);
  }

  @Delete(':id')
  async delete(@Param('id') id: string, @Request() req) {
    if (isForm1Only(req)) assertForm(req, (await this.service.findOne(id)).form);
    return this.service.delete(id);
  }
}
