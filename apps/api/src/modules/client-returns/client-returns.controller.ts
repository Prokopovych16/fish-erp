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
} from '@nestjs/common';
import { ClientReturnsService } from './client-returns.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles, OFFICE_ROLES, ALL_ROLES, isForm1OnlyRole, NO_ACCOUNTANT_ROLES } from '../auth/roles.decorator';
import { UserRole } from '@prisma/client';

// Інспектор працює виключно з 1-ю формою
const isForm1Only = (req: any) => isForm1OnlyRole(req.user?.role);

@Controller('client-returns')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...NO_ACCOUNTANT_ROLES) // склад (адмін, інспектор); обробку повернень із заявки дозволено й робітнику — на методах
export class ClientReturnsController {
  constructor(private readonly service: ClientReturnsService) {}

  @Get()
  findAll(
    @Request() req,
    @Query('clientId') clientId?: string,
    @Query('resolved') resolved?: string,
  ) {
    return this.service.findAll({
      clientId,
      resolved:
        resolved === 'true' ? true : resolved === 'false' ? false : undefined,
      form1Only: isForm1Only(req),
    });
  }

  @Get('pending/:clientId')
  getPendingForClient(@Param('clientId') clientId: string, @Request() req) {
    return this.service.getPendingForClient(clientId, isForm1Only(req));
  }

  @Roles(...ALL_ROLES) // робітник обробляє повернення в деталях заявки
  @Get('pending-by-point/:deliveryPointId')
  getPendingForDeliveryPoint(
    @Param('deliveryPointId') deliveryPointId: string,
    @Request() req,
    @Query('clientId') clientId?: string,
  ) {
    return this.service.getPendingForDeliveryPoint(
      deliveryPointId,
      isForm1Only(req),
      clientId,
    );
  }

  @Post()
  create(@Body() dto: any) {
    // повернення завжди оприбутковується як 1-ша форма
    return this.service.create(dto);
  }

  @Patch(':id/resolve')
  async resolve(@Param('id') id: string, @Request() req) {
    if (isForm1Only(req)) await this.service.assertForm1(id);
    return this.service.resolve(id);
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() dto: any, @Request() req) {
    if (isForm1Only(req)) await this.service.assertForm1(id);
    return this.service.update(id, dto);
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @Request() req) {
    if (isForm1Only(req)) await this.service.assertForm1(id);
    return this.service.remove(id);
  }

  @Roles(...ALL_ROLES)
  @Patch(':id/process')
  async process(@Param('id') id: string, @Body() dto: any, @Request() req) {
    if (isForm1Only(req)) await this.service.assertForm1(id, dto?.orderId);
    return this.service.processReturn(id, dto);
  }
}
