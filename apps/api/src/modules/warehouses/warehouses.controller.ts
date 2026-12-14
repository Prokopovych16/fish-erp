import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
  Request,
} from '@nestjs/common';
import { WarehousesService } from './warehouses.service';
import { CreateWarehouseDto } from './dto/create-warehouse.dto';
import { UpdateWarehouseDto } from './dto/update-warehouse.dto';
import { StockMovementDto } from './dto/stock-movement.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles, OFFICE_ROLES, ALL_ROLES, isForm1OnlyRole, NO_ACCOUNTANT_ROLES } from '../auth/roles.decorator';
import { UserRole } from '@prisma/client';

// Інспектор працює виключно з Формою 1
const isForm1Only = (req: any) => isForm1OnlyRole(req.user?.role);

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...OFFICE_ROLES) // склади: адмін та інспектор, довідник постачальників — бухгалтерія
@Controller('warehouses')
export class WarehousesController {
  constructor(private warehousesService: WarehousesService) {}

  // GET /api/warehouses — список складів
  @Get()
  findAll() {
    return this.warehousesService.findAll();
  }

  // GET /api/warehouses/stock/all — залишки по всіх складах
  @Roles(...NO_ACCOUNTANT_ROLES)
  @Get('stock/all')
  getAllStock(@Request() req) {
    return this.warehousesService.getAllStock(isForm1Only(req));
  }

  // GET /api/warehouses/:id/stock — залишки конкретного складу
  @Roles(...NO_ACCOUNTANT_ROLES)
  @Get(':id/stock')
  getStock(@Param('id') id: string, @Request() req) {
    return this.warehousesService.getStock(id, isForm1Only(req));
  }

  // GET /api/warehouses/movements?warehouseId=...&productId=...&type=...
  @Roles(...NO_ACCOUNTANT_ROLES)
  @Get('movements')
  getMovements(
    @Request() req,
    @Query('warehouseId') warehouseId?: string,
    @Query('productId') productId?: string,
    @Query('type') type?: string,
  ) {
    return this.warehousesService.getMovements(warehouseId, productId, type, isForm1Only(req));
  }

  // GET /api/warehouses/movements-page?page=&limit=&type=&warehouseType=&form=&search=&from=&to=
  // Пагінація на рівні БД
  @Roles(...NO_ACCOUNTANT_ROLES)
  @Get('movements-page')
  getMovementsPage(
    @Request() req,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('type') type?: string,
    @Query('warehouseId') warehouseId?: string,
    @Query('warehouseType') warehouseType?: string,
    @Query('form') form?: string,
    @Query('search') search?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.warehousesService.getMovementsPage({
      page: Number(page), limit: Number(limit), type, warehouseId, warehouseType,
      form, search, from, to, form1Only: isForm1Only(req),
    });
  }

  // POST /api/warehouses — створити склад
  @Roles(...NO_ACCOUNTANT_ROLES)
  @Post()
  create(@Body() dto: CreateWarehouseDto) {
    return this.warehousesService.create(dto);
  }

  // POST /api/warehouses/movement — зафіксувати рух товару
  @Roles(...NO_ACCOUNTANT_ROLES)
  @Post('movement')
  createMovement(@Body() dto: StockMovementDto, @Request() req) {
    return this.warehousesService.createMovement(dto, req.user.id, isForm1Only(req));
  }

  // PATCH /api/warehouses/stock-items/:id — редагувати партію на складі
  @Roles(...NO_ACCOUNTANT_ROLES)
  @Patch('stock-items/:id')
  updateStockItem(
    @Request() req,
    @Param('id') id: string,
    @Body() dto: { supplierId?: string | null; pricePerKg?: number | null; arrivedAt?: string; quantity?: number },
  ) {
    return this.warehousesService.updateStockItem(id, dto, isForm1Only(req));
  }

  // PATCH /api/warehouses/:id — оновити склад
  @Roles(...NO_ACCOUNTANT_ROLES)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateWarehouseDto) {
    return this.warehousesService.update(id, dto);
  }

  // PATCH /api/warehouses/:id/toggle — активувати/деактивувати
  @Roles(...NO_ACCOUNTANT_ROLES)
  @Patch(':id/toggle')
  toggle(@Param('id') id: string) {
    return this.warehousesService.toggle(id);
  }

  @Get('suppliers')
  findAllSuppliers() {
    return this.warehousesService.findAllSuppliers();
  }

  @Post('suppliers')
  createSupplier(
    @Body() dto: { name: string; edrpou?: string; contact?: string; type?: string },
  ) {
    return this.warehousesService.createSupplier(dto);
  }

  @Patch('suppliers/:id')
  updateSupplier(
    @Param('id') id: string,
    @Body() dto: { name?: string; edrpou?: string; contact?: string; type?: string },
  ) {
    return this.warehousesService.updateSupplier(id, dto);
  }

  @Patch('suppliers/:id/toggle')
  toggleSupplier(@Param('id') id: string) {
    return this.warehousesService.toggleSupplier(id);
  }

  @Roles(UserRole.ADMIN) // списує всі партії всіх форм
  @Post('writeoff-all-raw')
  writeOffAllRawMaterials(@Body() body: { note?: string }) {
    return this.warehousesService.writeOffAllRawMaterials(
      body.note ?? 'Повне списання сировини',
    );
  }

  @Roles(...NO_ACCOUNTANT_ROLES)
  @Post('production')
  createProduction(
    @Request() req,
    @Body()
    dto: {
      inputs: {
        warehouseId: string;
        productId: string;
        quantity: number;
        form: string;
      }[];
      outputs: {
        productId: string;
        quantity: number;
        form: string;
        pricePerKg?: number;
      }[];
      note?: string;
      calcId?: string;
    },
  ) {
    return this.warehousesService.createProduction(dto, isForm1Only(req));
  }
}
