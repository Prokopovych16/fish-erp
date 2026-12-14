import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma.service';
import { CreateWarehouseDto } from './dto/create-warehouse.dto';
import { UpdateWarehouseDto } from './dto/update-warehouse.dto';
import { StockMovementDto } from './dto/stock-movement.dto';
import { Form, MovementType } from '@prisma/client';

@Injectable()
export class WarehousesService {
  async findAllSuppliers() {
    return this.prisma.supplier.findMany({
      orderBy: { name: 'asc' },
    });
  }

  async createSupplier(dto: {
    name: string;
    edrpou?: string;
    contact?: string;
    type?: string;
  }) {
    return this.prisma.supplier.create({ data: dto as any });
  }

  async updateSupplier(
    id: string,
    dto: { name?: string; edrpou?: string; contact?: string; type?: string },
  ) {
    return this.prisma.supplier.update({ where: { id }, data: dto as any });
  }

  async toggleSupplier(id: string) {
    const s = await this.prisma.supplier.findUniqueOrThrow({ where: { id } });
    return this.prisma.supplier.update({
      where: { id },
      data: { isActive: !s.isActive },
    });
  }
  constructor(private prisma: PrismaService) {}

  async findAll() {
    return this.prisma.warehouse.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
    });
  }

  async getAllStock(form1Only = false) {
    return this.prisma.warehouse.findMany({
      where: { isActive: true },
      include: {
        stockItems: {
          where: { quantity: { gt: 0 }, ...(form1Only && { form: Form.FORM_1 }) }, // ← тільки позитивні залишки
          include: { product: true, supplier: true },
          orderBy: { arrivedAt: 'desc' },
        },
      },
    });
  }

  async getStock(warehouseId: string, form1Only = false) {
    await this.findOneOrFail(warehouseId);
    return this.prisma.stockItem.findMany({
      where: { warehouseId, ...(form1Only && { form: Form.FORM_1 }) },
      include: { product: true, supplier: true },
      orderBy: { arrivedAt: 'desc' },
    });
  }

  async create(dto: CreateWarehouseDto) {
    return this.prisma.warehouse.create({ data: dto });
  }

  async update(id: string, dto: UpdateWarehouseDto) {
    await this.findOneOrFail(id);
    return this.prisma.warehouse.update({ where: { id }, data: dto });
  }

  async toggle(id: string) {
    const warehouse = await this.findOneOrFail(id);
    return this.prisma.warehouse.update({
      where: { id },
      data: { isActive: !warehouse.isActive },
    });
  }

  async createMovement(dto: StockMovementDto, userId: string, form1Only = false) {
    if (form1Only && dto.form !== Form.FORM_1) throw new ForbiddenException('Недостатньо прав');
    if (dto.type === MovementType.ADJUSTMENT && !dto.note) {
      throw new BadRequestException("Для ревізії обов'язковий коментар");
    }
    if (dto.type === MovementType.TRANSFER && !dto.toWarehouseId) {
      throw new BadRequestException(
        'Для переміщення вкажіть склад призначення',
      );
    }

    // Надходження тільки на FRIDGE або SUPPLIES
    if (dto.type === MovementType.IN) {
      const warehouse = await this.prisma.warehouse.findUnique({
        where: { id: dto.warehouseId },
      });
      if (warehouse?.type !== 'FRIDGE' && warehouse?.type !== 'SUPPLIES') {
        throw new BadRequestException(
          'Надходження товару можливе тільки на склад типу "Холодильник" або "Матеріали"',
        );
      }
    }

    // При переміщенні — підтягуємо форму і ціну з найстарішої партії (FIFO)
    let form: Form = dto.form ?? 'FORM_1';
    let transferPrice: number | null = null;
    let transferSupplierId: string | null = null;
    let transferStockItemId: string | null = null;

    if (dto.type === MovementType.TRANSFER) {
      const sourceStock = await this.prisma.stockItem.findFirst({
        where: {
          warehouseId: dto.warehouseId,
          productId: dto.productId,
          quantity: { gt: 0 },
          ...(form1Only && { form: Form.FORM_1 }),
        },
        orderBy: { arrivedAt: 'asc' }, // FIFO — найстаріша партія першою
      });
      if (sourceStock) {
        form = sourceStock.form;
        transferPrice = sourceStock.pricePerKg
          ? Number(sourceStock.pricePerKg)
          : null;
        transferSupplierId = sourceStock.supplierId ?? null;
        transferStockItemId = sourceStock.id;
      }
    }

    return this.prisma.$transaction(async (tx) => {
      // 1. Журнал руху
      await tx.stockMovement.create({
        data: {
          warehouseId: dto.warehouseId,
          productId: dto.productId,
          type: dto.type,
          quantity: dto.type === MovementType.IN ? dto.quantity : -dto.quantity,
          form,
          note: dto.note,
          pricePerKg: dto.type === MovementType.IN ? (dto.pricePerKg ?? null) : null,
          supplierId:
            dto.type === MovementType.IN
              ? (dto.supplierId ?? null)
              : transferSupplierId,
        },
      });

      if (dto.type === MovementType.IN) {
        // FRIDGE/SUPPLIES — завжди створюємо нову партію
        await tx.stockItem.create({
          data: {
            warehouseId: dto.warehouseId,
            productId: dto.productId,
            form,
            quantity: dto.quantity,
            pricePerKg: dto.pricePerKg ?? null,
            supplierId: dto.supplierId ?? null,
            note: dto.note ?? null,
            arrivedAt: dto.arrivedAt ? new Date(dto.arrivedAt) : new Date(),
          },
        });
      } else if (dto.type === MovementType.TRANSFER && transferStockItemId) {
        // Переміщення — списуємо з конкретної партії FIFO
        await tx.stockItem.update({
          where: { id: transferStockItemId },
          data: { quantity: { decrement: dto.quantity } },
        });

        // Журнал руху отримувача
        await tx.stockMovement.create({
          data: {
            warehouseId: dto.toWarehouseId!,
            productId: dto.productId,
            type: MovementType.TRANSFER,
            quantity: dto.quantity,
            form,
            note: dto.note,
            supplierId: transferSupplierId,
          },
        });

        // На складі отримувача — шукаємо чи є вже така партія
        // (той самий продукт + форма + постачальник + ціна)
        const destStock = await tx.stockItem.findFirst({
          where: {
            warehouseId: dto.toWarehouseId!,
            productId: dto.productId,
            form,
            pricePerKg: transferPrice ?? undefined,
            supplierId: transferSupplierId ?? undefined,
          },
        });

        if (destStock) {
          // Додаємо до існуючої партії
          await tx.stockItem.update({
            where: { id: destStock.id },
            data: { quantity: { increment: dto.quantity } },
          });
        } else {
          // Нова партія на складі отримувача
          await tx.stockItem.create({
            data: {
              warehouseId: dto.toWarehouseId!,
              productId: dto.productId,
              form,
              quantity: dto.quantity,
              pricePerKg: transferPrice,
              supplierId: transferSupplierId,
            },
          });
        }
      } else {
        // OUT / ADJUSTMENT — списуємо з найстаріших партій (FIFO)
        let remaining = dto.quantity;
        const batches = await tx.stockItem.findMany({
          where: {
            warehouseId: dto.warehouseId,
            productId: dto.productId,
            quantity: { gt: 0 },
            ...(form1Only && { form: Form.FORM_1 }),
          },
          orderBy: { arrivedAt: 'asc' },
        });

        for (const batch of batches) {
          if (remaining <= 0) break;
          const deduct = Math.min(Number(batch.quantity), remaining);
          await tx.stockItem.update({
            where: { id: batch.id },
            data: { quantity: { decrement: deduct } },
          });
          remaining -= deduct;
        }

        if (remaining > 0) {
          throw new BadRequestException(
            `Недостатньо товару на складі. Не вистачає ${remaining.toFixed(3)} кг`,
          );
        }
      }

      return { message: 'Рух товару зафіксовано' };
    });
  }

  async getMovements(warehouseId?: string, productId?: string, type?: string, form1Only = false) {
    return this.prisma.stockMovement.findMany({
      where: {
        ...(warehouseId && { warehouseId }),
        ...(productId && { productId }),
        ...(type && { type: type as any }),
        ...(form1Only && { form: Form.FORM_1 }),
      },
      include: {
        warehouse: true,
        product: true,
        supplier: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
  }

  // Рухи з пагінацією на рівні БД (skip/take) — для вкладок «Надходження» та «Рухи».
  // Усі фільтри застосовуються в запиті, тому нічого не губиться після N записів.
  async getMovementsPage(params: {
    page?: number; limit?: number;
    type?: string; warehouseId?: string; warehouseType?: string;
    form?: string; search?: string; from?: string; to?: string;
    form1Only?: boolean;
  }) {
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(params.limit) || 50));
    const MOVEMENT_TYPES = ['IN', 'OUT', 'TRANSFER', 'PRODUCTION', 'ADJUSTMENT'];
    const WAREHOUSE_TYPES = ['RAW_MATERIAL', 'IN_PRODUCTION', 'FINISHED_GOODS', 'FRIDGE', 'SUPPLIES'];

    const where: any = {};
    if (params.type && MOVEMENT_TYPES.includes(params.type)) where.type = params.type;
    if (params.warehouseId) where.warehouseId = params.warehouseId;
    if (params.warehouseType && WAREHOUSE_TYPES.includes(params.warehouseType)) {
      where.warehouse = { type: params.warehouseType };
    }
    if (params.form1Only) where.form = Form.FORM_1;
    else if (params.form === Form.FORM_1 || params.form === Form.FORM_2) where.form = params.form;
    if (params.from || params.to) {
      where.createdAt = {
        ...(params.from && { gte: new Date(params.from) }),
        ...(params.to && { lte: new Date(new Date(params.to).setHours(23, 59, 59, 999)) }),
      };
    }
    const q = params.search?.trim();
    if (q) {
      where.OR = [
        { product: { name: { contains: q, mode: 'insensitive' } } },
        { supplier: { name: { contains: q, mode: 'insensitive' } } },
        { note: { contains: q, mode: 'insensitive' } },
      ];
    }

    const [total, data, sums] = await this.prisma.$transaction([
      this.prisma.stockMovement.count({ where }),
      this.prisma.stockMovement.findMany({
        where,
        include: {
          warehouse: { select: { id: true, name: true, type: true } },
          product: { select: { id: true, name: true, unit: true } },
          supplier: { select: { id: true, name: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.stockMovement.aggregate({ where, _sum: { quantity: true } }),
    ]);

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      totalQuantity: Number(sums._sum.quantity ?? 0),
    };
  }

  async updateStockItem(id: string, dto: {
    supplierId?: string | null;
    pricePerKg?: number | null;
    arrivedAt?: string;
    quantity?: number;
    note?: string | null;
  }, form1Only = false) {
    if (form1Only) {
      const item = await this.prisma.stockItem.findUnique({ where: { id }, select: { form: true } });
      if (!item) throw new NotFoundException('Партію не знайдено');
      if (item.form !== Form.FORM_1) throw new ForbiddenException('Недостатньо прав');
    }
    return this.prisma.stockItem.update({
      where: { id },
      data: {
        ...(dto.supplierId !== undefined && { supplierId: dto.supplierId }),
        ...(dto.pricePerKg !== undefined && { pricePerKg: dto.pricePerKg }),
        ...(dto.arrivedAt !== undefined && { arrivedAt: new Date(dto.arrivedAt) }),
        ...(dto.quantity !== undefined && { quantity: dto.quantity }),
        ...(dto.note !== undefined && { note: dto.note }),
      },
      include: { product: true, supplier: true },
    });
  }

  private async findOneOrFail(id: string) {
    const warehouse = await this.prisma.warehouse.findUnique({ where: { id } });
    if (!warehouse) throw new NotFoundException('Склад не знайдено');
    return warehouse;
  }

  async createProduction(dto: {
    inputs: {
      warehouseId: string;
      productId: string;
      quantity: number;
      form: string;
      stockItemId?: string;
    }[];
    outputs: {
      productId: string;
      quantity: number;
      form: string;
      pricePerKg?: number;
    }[];
    note?: string;
    calcId?: string;
  }, form1Only = false) {
    // Інспектор: уся сировина (включно з конкретними партіями) і вся продукція — лише Форма 1
    if (form1Only) {
      const lines = [...dto.inputs, ...dto.outputs];
      if (lines.some((l) => l.form !== Form.FORM_1)) throw new ForbiddenException('Недостатньо прав');
      const itemIds = dto.inputs.map((i) => i.stockItemId).filter((x): x is string => !!x);
      if (itemIds.length) {
        const nonF1 = await this.prisma.stockItem.count({ where: { id: { in: itemIds }, form: { not: Form.FORM_1 } } });
        if (nonF1 > 0) throw new ForbiddenException('Недостатньо прав');
      }
    }
    const finishedWarehouse = await this.prisma.warehouse.findFirst({
      where: { type: 'FINISHED_GOODS', isActive: true },
    });

    if (!finishedWarehouse) {
      throw new BadRequestException(
        'Не знайдено склад готової продукції (FINISHED_GOODS)',
      );
    }

    // Перевіряємо наявність сировини
    for (const input of dto.inputs) {
      if (input.stockItemId) {
        const item = await this.prisma.stockItem.findUnique({
          where: { id: input.stockItemId },
          include: { product: true },
        });
        if (!item || Number(item.quantity) < input.quantity) {
          throw new BadRequestException(
            `Недостатньо "${item?.product?.name ?? input.productId}": є ${Number(item?.quantity ?? 0).toFixed(3)} кг, треба ${input.quantity.toFixed(3)} кг`,
          );
        }
      } else {
        const batches = await this.prisma.stockItem.findMany({
          where: {
            warehouseId: input.warehouseId,
            productId: input.productId,
            form: input.form as any,
            quantity: { gt: 0 },
          },
          orderBy: { arrivedAt: 'asc' },
          include: { product: true },
        });

        const available = batches.reduce((s, b) => s + Number(b.quantity), 0);
        if (available < input.quantity) {
          const product =
            batches[0]?.product ??
            (await this.prisma.product.findUnique({ where: { id: input.productId } }));
          throw new BadRequestException(
            `Недостатньо "${product?.name ?? input.productId}": є ${available.toFixed(3)} кг, треба ${input.quantity.toFixed(3)} кг`,
          );
        }
      }
    }

    // Збираємо supplierId з першої вхідної партії (для виходу)
    let productionSupplierId: string | null = null;
    for (const input of dto.inputs) {
      if (productionSupplierId) break;
      if (input.stockItemId) {
        const item = await this.prisma.stockItem.findUnique({
          where: { id: input.stockItemId },
          select: { supplierId: true },
        });
        productionSupplierId = item?.supplierId ?? null;
      } else {
        const batch = await this.prisma.stockItem.findFirst({
          where: {
            warehouseId: input.warehouseId,
            productId: input.productId,
            form: input.form as any,
            quantity: { gt: 0 },
          },
          orderBy: { arrivedAt: 'asc' },
          select: { supplierId: true },
        });
        productionSupplierId = batch?.supplierId ?? null;
      }
    }

    // Списуємо сировину
    for (const input of dto.inputs) {
      if (input.stockItemId) {
        // Списуємо з конкретної партії
        await this.prisma.stockItem.update({
          where: { id: input.stockItemId },
          data: { quantity: { decrement: input.quantity } },
        });
      } else {
        // FIFO по всіх партіях
        const batches = await this.prisma.stockItem.findMany({
          where: {
            warehouseId: input.warehouseId,
            productId: input.productId,
            form: input.form as any,
            quantity: { gt: 0 },
          },
          orderBy: { arrivedAt: 'asc' },
        });

        let remaining = input.quantity;
        for (const batch of batches) {
          if (remaining <= 0) break;
          const deduct = Math.min(Number(batch.quantity), remaining);
          await this.prisma.stockItem.update({
            where: { id: batch.id },
            data: { quantity: { decrement: deduct } },
          });
          remaining -= deduct;
        }
      }

      await this.prisma.stockMovement.create({
        data: {
          type: 'PRODUCTION',
          warehouseId: input.warehouseId,
          productId: input.productId,
          quantity: input.quantity,
          form: input.form as any,
          note: dto.note
            ? `[ВХІД] ${dto.note}`
            : '[ВХІД] Передано у виробництво',
          productionCalcId: dto.calcId ?? null,
        },
      });
    }

    // Додаємо готову продукцію на FINISHED_GOODS
    for (const output of dto.outputs) {
      await this.prisma.stockItem.create({
        data: {
          warehouseId: finishedWarehouse.id,
          productId: output.productId,
          form: output.form as any,
          quantity: output.quantity,
          pricePerKg: output.pricePerKg ?? null,
          supplierId: productionSupplierId,
          arrivedAt: new Date(),
        },
      });

      await this.prisma.stockMovement.create({
        data: {
          type: 'PRODUCTION',
          warehouseId: finishedWarehouse.id,
          productId: output.productId,
          quantity: output.quantity,
          form: output.form as any,
          note: dto.note ? `[ВИХІД] ${dto.note}` : '[ВИХІД] Готова продукція',
          supplierId: productionSupplierId,
          pricePerKg: output.pricePerKg ?? null,
          productionCalcId: dto.calcId ?? null,
        },
      });
    }

    return { success: true };
  }

  async writeOffAllRawMaterials(note: string) {
    // Знаходимо всі партії в сировинних складах і холодильниках
    const items = await this.prisma.stockItem.findMany({
      where: {
        quantity: { gt: 0 },
        warehouse: { isActive: true },
      },
      include: { product: true, warehouse: true },
    });

    if (items.length === 0) return { written: 0, items: [] };

    const written: { product: string; warehouse: string; quantity: number }[] = [];

    await this.prisma.$transaction(async (tx) => {
      for (const item of items) {
        const qty = Number(item.quantity);
        await tx.stockMovement.create({
          data: {
            warehouseId: item.warehouseId,
            productId: item.productId,
            type: 'OUT',
            quantity: -qty,
            form: item.form,
            note,
            supplierId: item.supplierId ?? null,
          },
        });
        await tx.stockItem.update({
          where: { id: item.id },
          data: { quantity: 0 },
        });
        written.push({ product: item.product.name, warehouse: item.warehouse.name, quantity: qty });
      }
    });

    return { written: written.length, items: written };
  }
}
