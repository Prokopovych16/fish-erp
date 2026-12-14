import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  Request,
  NotFoundException,
} from '@nestjs/common';
import { OrdersService } from './orders.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateStatusDto } from './dto/update-status.dto';
import { UpdateItemsDto } from './dto/update-items.dto';
import { UpdateOrderDto } from './dto/update-order.dto';
import { GetOrdersDto } from './dto/get-orders.dto';
import { BazaarReturnDto } from './dto/bazaar-return.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles, OFFICE_ROLES, ALL_ROLES, isForm1OnlyRole } from '../auth/roles.decorator';
import { UserRole, Form } from '@prisma/client';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('orders')
export class OrdersController {
  constructor(private ordersService: OrdersService) {}

  @Get()
  findActive(@Request() req, @Query('form') form?: Form) {
    return this.ordersService.findActive(req.user.id, req.user.role, form);
  }

  @Roles(...OFFICE_ROLES)
  @Get('archive')
  findArchive(@Request() req, @Query() dto: GetOrdersDto) {
    return this.ordersService.findArchive(req.user.role, dto);
  }

  @Roles(...OFFICE_ROLES)
  @Get('reports/registry')
  getRegistry(
    @Request() req,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('form') form?: string,
    @Query('fopId') fopId?: string,
  ) {
    return this.ordersService.getRegistry(req.user.role, { from, to, form, fopId });
  }

  @Roles(...OFFICE_ROLES)
  @Get('reports/suppliers')
  getSuppliersReport(
    @Request() req,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    return this.ordersService.getSuppliersReport({
      from, to, ...(isForm1OnlyRole(req.user.role) && { form: Form.FORM_1 }),
    });
  }

  @Roles(...OFFICE_ROLES)
  @Get('reports/client-settlements')
  getClientSettlements(
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('fopId') fopId?: string,
  ) {
    return this.ordersService.getClientSettlements({ from, to, fopId });
  }

  @Get('reports/reconciliation')
  @Roles(UserRole.ADMIN, UserRole.ACCOUNTANT)
  getReconciliation(
    @Query('clientId') clientId: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('fopId') fopId?: string,
  ) {
    return this.ordersService.getReconciliation({ clientId, fopId, from, to });
  }

  @Roles(...OFFICE_ROLES)
  @Post('client-payments')
  createClientPayment(@Body() dto: {
    clientId: string; amount: number; note?: string; paymentDate: string;
    fopId?: string | null; docNumber?: string | null; invoiceRef?: string | null;
  }) {
    return this.ordersService.createClientPayment(dto);
  }

  @Patch(':id/paid')
  @Roles(UserRole.ADMIN, UserRole.ACCOUNTANT)
  setOrderPaid(@Param('id') id: string, @Body() dto: { paid: boolean }) {
    return this.ordersService.setOrderPaid(id, !!dto.paid);
  }

  @Roles(...OFFICE_ROLES)
  @Patch('client-payments/:id')
  updateClientPayment(@Param('id') id: string, @Body() dto: {
    amount?: number; note?: string | null; paymentDate?: string;
    fopId?: string | null; docNumber?: string | null; invoiceRef?: string | null;
  }) {
    return this.ordersService.updateClientPayment(id, dto);
  }

  @Roles(...OFFICE_ROLES)
  @Delete('client-payments/:id')
  deleteClientPayment(@Param('id') id: string) {
    return this.ordersService.deleteClientPayment(id);
  }

  @Get(':id')
  async findOne(@Param('id') id: string, @Request() req) {
    const order = await this.ordersService.findOne(id, req.user.role);
    if (req.user.role !== UserRole.WORKER) return order;
    if (order.status === 'DRAFT') throw new NotFoundException('Заявку не знайдено');
    return this.ordersService.hidePrices(order);
  }

  @Roles(UserRole.ADMIN)
  @Post()
  create(@Body() dto: CreateOrderDto, @Request() req) {
    return this.ordersService.create(dto, req.user.id);
  }

  @Roles(UserRole.ADMIN)
  @Patch(':id')
  updateOrder(
    @Param('id') id: string,
    @Body() dto: UpdateOrderDto,
    @Request() req,
  ) {
    return this.ordersService.updateOrder(id, dto, req.user.id, req.user.role);
  }

  @Patch(':id/status')
  updateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateStatusDto,
    @Request() req,
  ) {
    return this.ordersService.updateStatus(id, dto, req.user.id, req.user.role);
  }

  @Roles(UserRole.ADMIN)
  @Patch(':id/bazaar-return')
  recordBazaarReturn(
    @Param('id') id: string,
    @Body() dto: BazaarReturnDto,
    @Request() req,
  ) {
    return this.ordersService.recordBazaarReturn(id, dto, req.user.id, req.user.role);
  }

  @Patch(':id/items/:itemId/exclude')
  toggleExcludeItem(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Request() req,
  ) {
    return this.ordersService.toggleExcludeItem(id, itemId, req.user.role, req.user.id);
  }

  @Patch(':id/items')
  updateItems(
    @Param('id') id: string,
    @Body() dto: UpdateItemsDto,
    @Request() req,
  ) {
    return this.ordersService.updateItems(id, dto, req.user.role, req.user.id);
  }

  // Позначити як роздруковано
  @Roles(...OFFICE_ROLES)
  @Patch(':id/printed')
  markPrinted(@Param('id') id: string, @Request() req) {
    return this.ordersService.markPrinted(id, req.user.role);
  }

  @Roles(UserRole.ADMIN)
  @Delete(':id')
  remove(@Param('id') id: string, @Request() req) {
    return this.ordersService.remove(id, req.user.role, req.user.id);
  }
}
