import { Controller, Get, Param, Query, Res, UseGuards, Request } from '@nestjs/common';
import { Response } from 'express';
import { DocumentsService } from './documents.service';
import { OrdersService } from '../orders/orders.service';
import { SupplierInvoicesService } from '../supplier-invoices/supplier-invoices.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles, OFFICE_ROLES, ALL_ROLES, isForm1OnlyRole, NO_ACCOUNTANT_ROLES } from '../auth/roles.decorator';
import { UserRole, Form } from '@prisma/client';

const isForm1Only = (req: any) => isForm1OnlyRole(req.user?.role);

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...OFFICE_ROLES) // друк і звіти — офіс; робітнику недоступно
@Controller('documents')
export class DocumentsController {
  constructor(
    private documentsService: DocumentsService,
    private ordersService: OrdersService, // ← НОВЕ
    private supplierInvoicesService: SupplierInvoicesService,
  ) {}

  // Документи заявки: findOne кидає 403, якщо інспектор запитує заявку Форми 2
  private async assertOrderAccess(id: string, req: any) {
    await this.ordersService.findOne(id, req.user.role);
  }

  @Get('order/:id/ttn')
  async getTTN(@Param('id') id: string, @Request() req, @Res() res: Response) {
    await this.assertOrderAccess(id, req);
    const pdf = await this.documentsService.generateTTN(id);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="ttn-${id}.pdf"`,
      'Content-Length': pdf.length,
    });
    res.end(pdf);
  }

  @Get('order/:id/quality')
  async getQuality(@Param('id') id: string, @Request() req, @Res() res: Response) {
    await this.assertOrderAccess(id, req);
    const pdf = await this.documentsService.generateQuality(id);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="quality-${id}.pdf"`,
      'Content-Length': pdf.length,
    });
    res.end(pdf);
  }

  @Get('order/:id/invoice')
  async getInvoice(@Param('id') id: string, @Request() req, @Res() res: Response) {
    await this.assertOrderAccess(id, req);
    const pdf = await this.documentsService.generateInvoice(id);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="invoice-${id}.pdf"`,
      'Content-Length': pdf.length,
    });
    res.end(pdf);
  }

  @Get('order/:id/all')
  async getAll(@Param('id') id: string, @Request() req, @Res() res: Response) {
    await this.assertOrderAccess(id, req);
    const pdf = await this.documentsService.generateAll(id);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="all-docs-${id}.pdf"`,
      'Content-Length': pdf.length,
    });
    res.end(pdf);
  }

  @Get('order/:id/bazaar-issuance')
  async getBazaarIssuance(@Param('id') id: string, @Request() req, @Res() res: Response) {
    await this.assertOrderAccess(id, req);
    const pdf = await this.documentsService.generateBazaarIssuance(id);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="bazaar-issuance-${id}.pdf"`,
      'Content-Length': pdf.length,
    });
    res.end(pdf);
  }

  @Get('order/:id/bazaar-settlement')
  async getBazaarSettlement(@Param('id') id: string, @Request() req, @Res() res: Response) {
    await this.assertOrderAccess(id, req);
    const pdf = await this.documentsService.generateBazaarSettlement(id);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="bazaar-settlement-${id}.pdf"`,
      'Content-Length': pdf.length,
    });
    res.end(pdf);
  }

  @Roles(...NO_ACCOUNTANT_ROLES)
  @Get('client/:clientId/pricelist')
  async getPriceList(
    @Request() req,
    @Param('clientId') clientId: string,
    @Query('form') form: string = 'FORM_1',
    @Res() res: Response,
  ) {
    const pdf = await this.documentsService.generatePriceList(clientId, isForm1Only(req) ? 'FORM_1' : form);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="pricelist-${clientId}.pdf"`,
      'Content-Length': pdf.length,
    });
    res.end(pdf);
  }

  // ← НОВЕ: Реєстр накладних
  @Get('reports/registry')
  async getRegistry(
    @Request() req,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('form') form: string,
    @Query('fopId') fopId: string,
    @Res() res: Response,
  ) {
    const data = await this.ordersService.getRegistry(req.user.role, {
      from,
      to,
      form,
      fopId,
    });
    const pdf = await this.documentsService.generateRegistry(data);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="registry-${from}-${to}.pdf"`,
      'Content-Length': pdf.length,
    });
    res.end(pdf);
  }

  // Акт звірки взаєморозрахунків з клієнтом
  @Get('reports/reconciliation')
  @Roles(UserRole.ADMIN, UserRole.ACCOUNTANT)
  async getReconciliation(
    @Query('clientId') clientId: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('fopId') fopId: string,
    @Res() res: Response,
  ) {
    const data = await this.ordersService.getReconciliation({ clientId, fopId, from, to });
    const pdf = await this.documentsService.generateReconciliation(data);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="reconciliation-${from}-${to}.pdf"`,
      'Content-Length': pdf.length,
    });
    res.end(pdf);
  }

  // Акт звірки взаєморозрахунків з постачальником
  @Get('reports/supplier-reconciliation')
  @Roles(UserRole.ADMIN, UserRole.ACCOUNTANT)
  async getSupplierReconciliation(
    @Query('supplierId') supplierId: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('fopId') fopId: string,
    @Res() res: Response,
  ) {
    const data = await this.supplierInvoicesService.getReconciliation({ supplierId, from, to, fopId });
    const pdf = await this.documentsService.generateSupplierReconciliation(data);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="supplier-reconciliation-${from}-${to}.pdf"`,
      'Content-Length': pdf.length,
    });
    res.end(pdf);
  }

  // ← НОВЕ: Реєстр накладних постачальників
  @Get('reports/supplier-registry')
  async getSupplierRegistry(
    @Request() req,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('supplierId') supplierId: string,
    @Query('form') form: string,
    @Query('fopId') fopId: string,
    @Res() res: Response,
  ) {
    const data = await this.supplierInvoicesService.getRegistry({
      from, to, supplierId, fopId, form: isForm1Only(req) ? 'FORM_1' : form,
    });
    const pdf = await this.documentsService.generateSupplierRegistry(data);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="supplier-registry-${from}-${to}.pdf"`,
      'Content-Length': pdf.length,
    });
    res.end(pdf);
  }

  // ← НОВЕ: Звіт по постачальниках
  @Get('reports/suppliers')
  async getSuppliersReport(
    @Request() req,
    @Query('from') from: string,
    @Query('to') to: string,
    @Res() res: Response,
  ) {
    const data = await this.ordersService.getSuppliersReport({
      from, to, ...(isForm1Only(req) && { form: Form.FORM_1 }),
    });
    const pdf = await this.documentsService.generateSuppliersReport(data);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="suppliers-${from}-${to}.pdf"`,
      'Content-Length': pdf.length,
    });
    res.end(pdf);
  }
}
