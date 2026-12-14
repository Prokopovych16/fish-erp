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
  HttpCode,
  Request,
} from '@nestjs/common';
import { ClientsService } from './clients.service';
import { CreateClientDto } from './dto/create-client.dto';
import { UpdateClientDto } from './dto/update-client.dto';
import { UpsertPricesDto } from './dto/upsert-price.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles, OFFICE_ROLES, ALL_ROLES, isForm1OnlyRole, NO_ACCOUNTANT_ROLES } from '../auth/roles.decorator';
import { UserRole, Form } from '@prisma/client';

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...OFFICE_ROLES) // робітнику недоступно; зміни — лише ADMIN (на методах)
@Controller('clients')
export class ClientsController {
  constructor(private clientsService: ClientsService) {}

  // ─── Groups ───────────────────────────────────────────────────
  @Roles(...NO_ACCOUNTANT_ROLES)
  @Get('groups')
  findAllGroups() {
    return this.clientsService.findAllGroups();
  }

  @Roles(UserRole.ADMIN)
  @Post('groups')
  createGroup(@Body() dto: { name: string }) {
    return this.clientsService.createGroup(dto);
  }

  @Roles(UserRole.ADMIN)
  @Patch('groups/:id')
  updateGroup(@Param('id') id: string, @Body() dto: { name: string }) {
    return this.clientsService.updateGroup(id, dto);
  }

  @Roles(UserRole.ADMIN)
  @Delete('groups/:id')
  deleteGroup(@Param('id') id: string) {
    return this.clientsService.deleteGroup(id);
  }

  // GET /api/clients — всі ролі можуть бачити клієнтів
  @Get()
  findAll() {
    return this.clientsService.findAll();
  }

  // GET /api/clients/:id — один клієнт з прайсами
  @Roles(...NO_ACCOUNTANT_ROLES)
  @Get(':id')
  findOne(@Param('id') id: string, @Request() req) {
    return this.clientsService.findOne(id, isForm1OnlyRole(req.user.role) ? Form.FORM_1 : undefined);
  }

  // POST /api/clients — тільки ADMIN
  @Roles(UserRole.ADMIN)
  @Post()
  create(@Body() dto: CreateClientDto) {
    return this.clientsService.create(dto);
  }

  // PATCH /api/clients/bulk-prices — масова зміна цін (має йти ПЕРЕД :id!)
  @Roles(UserRole.ADMIN)
  @Patch('bulk-prices')
  bulkUpsertPrices(
    @Body() dto: { clientIds: string[]; prices: { productId: string; price: number; form: string }[] },
  ) {
    return this.clientsService.bulkUpsertPrices(dto);
  }

  // POST /api/clients/copy-prices — скопіювати весь прайс (у т.ч. Ф1 → Ф2) одному чи кільком клієнтам
  @Roles(UserRole.ADMIN)
  @Post('copy-prices')
  copyPrices(
    @Body() dto: { sourceClientId: string; sourceForm: string; targetClientIds: string[]; targetForm: string; mode?: 'merge' | 'replace' },
  ) {
    return this.clientsService.copyPrices(dto);
  }

  // PATCH /api/clients/:id — тільки ADMIN
  @Roles(UserRole.ADMIN)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateClientDto) {
    return this.clientsService.update(id, dto);
  }

  // PATCH /api/clients/:id/toggle — активувати/деактивувати
  @Roles(UserRole.ADMIN)
  @Patch(':id/toggle')
  toggle(@Param('id') id: string) {
    return this.clientsService.toggle(id);
  }

  // GET /api/clients/:id/prices?form=FORM_1 — прайс клієнта
  // form — необов'язковий query параметр
  @Roles(...NO_ACCOUNTANT_ROLES)
  @Get(':id/prices')
  getPrices(@Param('id') id: string, @Request() req, @Query('form') form?: Form) {
    return this.clientsService.getPrices(id, isForm1OnlyRole(req.user.role) ? Form.FORM_1 : form);
  }

  // PUT /api/clients/:id/prices — зберегти ціни
  @Roles(UserRole.ADMIN)
  @Patch(':id/prices')
  upsertPrices(@Param('id') id: string, @Body() dto: UpsertPricesDto) {
    return this.clientsService.upsertPrices(id, dto);
  }

  // DELETE /api/clients/:id/prices/:productId?form=FORM_1
  @Roles(UserRole.ADMIN)
  @HttpCode(204)
  @Delete(':id/prices/:productId')
  deletePrice(
    @Param('id') id: string,
    @Param('productId') productId: string,
    @Query('form') form: string,
  ) {
    return this.clientsService.deletePrice(id, productId, form);
  }

  @Get(':id/delivery-points')
  getDeliveryPoints(@Param('id') id: string) {
    return this.clientsService.getDeliveryPoints(id);
  }

  @Roles(UserRole.ADMIN)
  @Post(':id/delivery-points')
  createDeliveryPoint(
    @Param('id') id: string,
    @Body() dto: { name: string; address?: string },
  ) {
    return this.clientsService.createDeliveryPoint(id, dto);
  }

  @Roles(UserRole.ADMIN)
  @Patch('delivery-points/:pointId')
  updateDeliveryPoint(
    @Param('pointId') pointId: string,
    @Body() dto: { name?: string; address?: string },
  ) {
    return this.clientsService.updateDeliveryPoint(pointId, dto);
  }

  @Roles(UserRole.ADMIN)
  @Patch('delivery-points/:pointId/toggle')
  toggleDeliveryPoint(@Param('pointId') pointId: string) {
    return this.clientsService.toggleDeliveryPoint(pointId);
  }
}
