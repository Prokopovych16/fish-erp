import { isForm1OnlyRole } from '../auth/roles.decorator';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateStatusDto } from './dto/update-status.dto';
import { UpdateItemsDto } from './dto/update-items.dto';
import { UpdateOrderDto } from './dto/update-order.dto';
import { GetOrdersDto } from './dto/get-orders.dto';
import { OrderStatus, UserRole, Form } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { r2 } from '../../utils/finance';

@Injectable()
export class OrdersService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
  ) {}

  async findActive(userId: string, userRole: UserRole, form?: Form) {
    const where: any = {
      deletedAt: null,
      status: {
        in: [
          OrderStatus.PENDING,
          OrderStatus.IN_PROGRESS,
          OrderStatus.DONE,
          OrderStatus.DRAFT,
        ],
      },
    };

    if (isForm1OnlyRole(userRole)) {
      where.form = Form.FORM_1;
    } else if (form) {
      where.form = form;
    }

    // Робітник не бачить чернеток (вони ще не передані у роботу)
    if (userRole === UserRole.WORKER) {
      where.status.in = where.status.in.filter((s: OrderStatus) => s !== OrderStatus.DRAFT);
    }

    const orders = await this.prisma.order.findMany({
      where,
      include: {
        client: true,
        deliveryPoint: true,
        items: { include: { product: true }, orderBy: { sortOrder: 'asc' } },
        createdBy: { select: { id: true, name: true } },
        fop: true,
        carrier: true,
        assignedTo: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return userRole === UserRole.WORKER ? orders.map((o) => this.hidePrices(o)) : orders;
  }

  // Для робітника ціни приховані в інтерфейсі — прибираємо їх і з відповіді API
  hidePrices<T extends { items: { pricePerKg: any }[] }>(order: T): T {
    return { ...order, items: order.items.map((i) => ({ ...i, pricePerKg: null })) };
  }

  async findArchive(userRole: UserRole, dto: GetOrdersDto) {
    const page = Number(dto.page) || 1;
    const limit = Number(dto.limit) || 20;
    const skip = (page - 1) * limit;

    const where: any = {
      deletedAt: null,
    };

    if (isForm1OnlyRole(userRole)) {
      where.form = Form.FORM_1;
    } else if (dto.form) {
      where.form = dto.form;
    }

    if (dto.clientId) where.clientId = dto.clientId;
    if (dto.number) where.numberForm = Number(dto.number);

    if (dto.from || dto.to) {
      where.createdAt = {
        ...(dto.from && { gte: new Date(dto.from) }),
        ...(dto.to && { lte: new Date(dto.to) }),
      };
    }

    const total = await this.prisma.order.count({ where });
    const orders = await this.prisma.order.findMany({
      where,
      include: {
        client: true,
        deliveryPoint: true,
        items: { include: { product: true }, orderBy: { sortOrder: 'asc' } },
        createdBy: { select: { id: true, name: true } },
        fop: true,
        carrier: true,
      },
      orderBy: [
        { numberForm: 'desc' },
        { numberSuffix: { sort: 'asc', nulls: 'first' } },
        { createdAt: 'desc' },
      ],
      skip,
      take: limit,
    });

    return {
      data: orders,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async findOne(id: string, userRole: UserRole) {
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: {
        client: true,
        deliveryPoint: true,
        items: { include: { product: true }, orderBy: { sortOrder: 'asc' } },
        createdBy: { select: { id: true, name: true } },
        fop: true,
        carrier: true,
        assignedTo: { select: { id: true, name: true } },
      },
    });

    if (!order || order.deletedAt)
      throw new NotFoundException('Заявку не знайдено');

    if (isForm1OnlyRole(userRole) && order.form === Form.FORM_2) {
      throw new ForbiddenException('Недостатньо прав');
    }

    return order;
  }

  async create(dto: CreateOrderDto, userId: string) {
    const clientPrices = await this.prisma.clientPrice.findMany({
      where: { clientId: dto.clientId, form: dto.form },
    });
    const priceMap = new Map(clientPrices.map((p) => [p.productId, p.price]));

    // Визначаємо номер накладної
    let finalNumberForm: number;

    // Стало:
    // Нумерація ведеться окремо для кожної комбінації (form, fopId)
    const fopScope = dto.fopId ?? null;
    if (dto.numberForm) {
      const duplicate = await this.prisma.order.findFirst({
        where: {
          form: dto.form,
          fopId: fopScope,
          numberForm: dto.numberForm,
          numberSuffix: dto.numberSuffix ?? null,
          deletedAt: null,
        },
      });
      if (duplicate) {
        const fullNum = `${dto.numberForm}${dto.numberSuffix ?? ''}`;
        throw new BadRequestException(
          JSON.stringify({
            type: 'DUPLICATE_NUMBER',
            message: `Накладна №${fullNum} вже існує для ${dto.form === 'FORM_1' ? 'Ф1' : 'Ф2'}`,
            numberForm: dto.numberForm,
            existingOrderId: duplicate.id,
          }),
        );
      }
      finalNumberForm = dto.numberForm;
    } else {
      // Беремо max тільки серед не-скасованих заявок у тій самій (form, fopId) комбінації
      const lastOrder = await this.prisma.order.findFirst({
        where: {
          form: dto.form,
          fopId: fopScope,
          deletedAt: null,
          status: { not: OrderStatus.CANCELLED },
        },
        orderBy: { numberForm: 'desc' },
      });
      finalNumberForm = (lastOrder?.numberForm ?? 0) + 1;
      // Якщо цей номер вже зайнятий скасованою заявкою в тій самій комбінації — пропускаємо
      let conflict = await this.prisma.order.findFirst({
        where: {
          form: dto.form,
          fopId: fopScope,
          numberForm: finalNumberForm,
          deletedAt: null,
        },
      });
      while (conflict) {
        finalNumberForm++;
        conflict = await this.prisma.order.findFirst({
          where: {
            form: dto.form,
            fopId: fopScope,
            numberForm: finalNumberForm,
            deletedAt: null,
          },
        });
      }
    }

    // Визначаємо статус — чернетка або звичайна (базар чернеткою бути не може — видача реальна, одразу PENDING)
    const isBazaar = !!dto.isBazaar;
    const status = !isBazaar && dto.status === 'DRAFT' ? 'DRAFT' : 'PENDING';

    // Базар: товар фізично видається одразу при створенні — перевіряємо наявність ДО створення заявки,
    // щоб не лишити "порожню" заявку, якщо сировини не вистачає.
    if (isBazaar) {
      await this.checkStockAvailability(
        (dto.items ?? [])
          .filter((item) => Number(item.plannedWeight) > 0)
          .map((item) => ({ productId: item.productId, qty: Number(item.plannedWeight) })),
      );
    }

    const order = await this.prisma.order.create({
      data: {
        clientId: dto.clientId,
        form: dto.form,
        numberForm: finalNumberForm,
        numberSuffix: dto.numberSuffix ?? null,
        status: status as any,
        isBazaar,
        createdById: userId,
        plannedDate: dto.plannedDate ? new Date(dto.plannedDate) : null,
        invoiceDate: dto.invoiceDate ? new Date(dto.invoiceDate) : null,
        driverName: dto.driverName,
        carNumber: dto.carNumber,
        deliveryAddress: dto.deliveryAddress,
        deliveryPointId: dto.deliveryPointId ?? null,
        fopId: dto.fopId ?? null,
        // Перевізник: обраний у заявці, інакше — за замовчуванням
        carrierId: dto.carrierId !== undefined
          ? (dto.carrierId || null)
          : ((await this.prisma.carrier.findFirst({ where: { isDefault: true, isActive: true }, select: { id: true } }))?.id ?? null),
        note: dto.note,
        items: {
          create: (dto.items ?? []).map((item, idx) => ({
            productId: item.productId,
            plannedWeight: item.plannedWeight,
            pricePerKg: priceMap.get(item.productId) ?? null,
            displayUnit: item.displayUnit ?? null,
            sortOrder: idx,
          })),
        },
      },
      include: {
        client: true,
        deliveryPoint: true,
        items: { include: { product: true }, orderBy: { sortOrder: 'asc' } },
      },
    });

    // Видача на базар — списуємо зі складу одразу (це фактична видача товару, не "план")
    if (isBazaar) {
      await this.deductFifoForItems(
        order.items
          .filter((item) => Number(item.plannedWeight) > 0)
          .map((item) => ({ productId: item.productId, productName: item.product?.name, qty: Number(item.plannedWeight) })),
        order.form,
        order.id,
        order.numberForm ?? order.number,
      );
    }

    await this.audit.log({
      userId,
      action: isBazaar ? 'BAZAAR_ISSUED' : 'ORDER_CREATED',
      entityId: order.id,
      newValue: {
        number: order.numberForm,
        clientId: dto.clientId,
        form: dto.form,
        status,
        isBazaar,
        deliveryPointId: dto.deliveryPointId,
      },
    });

    return order;
  }

  // ─── Базар: оформлення повернення і автоматичний розрахунок ─────────────────
  async recordBazaarReturn(
    id: string,
    dto: { items: { itemId: string; returnedWeight: number }[] },
    userId: string,
    userRole: UserRole,
  ) {
    if (userRole !== UserRole.ADMIN) {
      throw new ForbiddenException('Тільки адмін може оформлювати повернення з базару');
    }

    const order = await this.findOne(id, userRole);

    if (!(order as any).isBazaar) {
      throw new BadRequestException('Це не базарна заявка');
    }
    if (order.status !== OrderStatus.PENDING) {
      throw new BadRequestException('Повернення вже оформлено для цієї заявки');
    }

    const itemMap = new Map(dto.items.map((i) => [i.itemId, i.returnedWeight]));

    for (const item of order.items) {
      const returned = itemMap.get(item.id);
      if (returned === undefined) {
        throw new BadRequestException('Вкажіть повернену кількість для всіх позицій');
      }
      if (returned < 0 || returned > Number(item.plannedWeight)) {
        throw new BadRequestException(
          `Повернена кількість для "${item.product.name}" має бути від 0 до ${Number(item.plannedWeight)}`,
        );
      }
    }

    // Повертаємо на склад те, що базарник привіз назад
    const finishedWarehouse = await this.prisma.warehouse.findFirst({
      where: { type: 'FINISHED_GOODS', isActive: true },
    });

    for (const item of order.items) {
      const returned = itemMap.get(item.id) ?? 0;

      await this.prisma.orderItem.update({
        where: { id: item.id },
        data: { returnedWeight: returned },
      });

      if (returned > 0 && finishedWarehouse) {
        await this.prisma.stockItem.create({
          data: {
            warehouseId: finishedWarehouse.id,
            productId: item.productId,
            form: order.form,
            quantity: returned,
            arrivedAt: new Date(),
          },
        });
        await this.prisma.stockMovement.create({
          data: {
            type: 'IN',
            warehouseId: finishedWarehouse.id,
            productId: item.productId,
            quantity: returned,
            form: order.form,
            note: `Повернення з базару по заявці №${order.numberForm ?? order.number}`,
            orderId: order.id,
          },
        });
      }
    }

    const updated = await this.prisma.order.update({
      where: { id },
      data: { status: OrderStatus.DONE, completedAt: new Date() },
      include: {
        client: true,
        deliveryPoint: true,
        items: { include: { product: true }, orderBy: { sortOrder: 'asc' } },
      },
    });

    await this.audit.log({
      userId,
      action: 'BAZAAR_SETTLED',
      entityId: id,
      newValue: {
        items: dto.items,
      },
    });

    return updated;
  }

  // Перевірка наявності товару БЕЗ списання — щоб не створювати заявку,
  // якщо сировини/товару точно не вистачить (використовується перед видачею на базар).
  private async checkStockAvailability(
    items: { productId: string; productName?: string; qty: number }[],
  ): Promise<void> {
    const relevantItems = items.filter((i) => i.qty > 0);
    if (relevantItems.length === 0) return;

    const bypassSetting = await this.prisma.systemSettings.findUnique({
      where: { key: 'bypassStock' },
    });
    if (bypassSetting?.value === 'true') return;

    const shipWarehouses = await this.prisma.warehouse.findMany({
      where: { type: { in: ['FINISHED_GOODS', 'FRIDGE'] }, isActive: true },
    });
    if (shipWarehouses.length === 0) {
      throw new BadRequestException(
        'Не знайдено склад готової продукції. Створіть склад типу FINISHED_GOODS.',
      );
    }
    const shipWarehouseIds = shipWarehouses.map((w) => w.id);

    const shortages: { productName: string; needed: number; available: number }[] = [];

    for (const item of relevantItems) {
      const product = await this.prisma.product.findUnique({
        where: { id: item.productId },
        include: { group: { include: { products: { select: { id: true } } } } },
      });
      const productIds = [item.productId];
      if (product?.group) {
        for (const p of product.group.products) {
          if (p.id !== item.productId) productIds.push(p.id);
        }
      }
      const batches = await this.prisma.stockItem.findMany({
        where: { warehouseId: { in: shipWarehouseIds }, productId: { in: productIds }, quantity: { gt: 0 } },
      });
      const available = batches.reduce((s, b) => s + Number(b.quantity), 0);

      if (available < item.qty) {
        shortages.push({
          productName: item.productName ?? product?.name ?? item.productId,
          needed: item.qty,
          available,
        });
      }
    }

    if (shortages.length > 0) {
      throw new BadRequestException(
        JSON.stringify({
          type: 'STOCK_SHORTAGE',
          message: 'Недостатньо товару на складі готової продукції',
          shortages,
          warehouseIds: shipWarehouseIds,
        }),
      );
    }
  }

  // ─── Допоміжний метод: списання товару по FIFO (зі складів готової продукції) ───
  // Використовується і при завершенні звичайної заявки (DONE), і при видачі товару на базар.
  // Кидає BadRequestException(STOCK_SHORTAGE) якщо товару не вистачає; мовчки виходить, якщо склад вимкнено налаштуванням.
  private async deductFifoForItems(
    items: { productId: string; productName?: string; qty: number }[],
    form: Form,
    orderId: string,
    orderLabel: number,
  ): Promise<void> {
    const relevantItems = items.filter((i) => i.qty > 0);
    if (relevantItems.length === 0) return;

    const bypassSetting = await this.prisma.systemSettings.findUnique({
      where: { key: 'bypassStock' },
    });
    if (bypassSetting?.value === 'true') return;

    const shipWarehouses = await this.prisma.warehouse.findMany({
      where: { type: { in: ['FINISHED_GOODS', 'FRIDGE'] }, isActive: true },
    });

    if (shipWarehouses.length === 0) {
      throw new BadRequestException(
        'Не знайдено склад готової продукції. Створіть склад типу FINISHED_GOODS.',
      );
    }

    const shipWarehouseIds = shipWarehouses.map((w) => w.id);

    // Допоміжна функція: повертає партії продукту + взаємозамінних продуктів групи
    const getBatchesForItem = async (productId: string) => {
      const product = await this.prisma.product.findUnique({
        where: { id: productId },
        include: {
          group: {
            include: {
              products: { select: { id: true, name: true } },
            },
          },
        },
      });

      const productIds = [productId];
      if (product?.group) {
        for (const p of product.group.products) {
          if (p.id !== productId) productIds.push(p.id);
        }
      }

      const batches = await this.prisma.stockItem.findMany({
        where: {
          warehouseId: { in: shipWarehouseIds },
          productId: { in: productIds },
          quantity: { gt: 0 },
        },
        include: { product: true },
        orderBy: { arrivedAt: 'asc' },
      });

      return { product, batches, productIds };
    };

    const shortages: { productName: string; needed: number; available: number }[] = [];

    for (const item of relevantItems) {
      const { product, batches } = await getBatchesForItem(item.productId);
      const available = batches.reduce((s, b) => s + Number(b.quantity), 0);

      if (available < item.qty) {
        shortages.push({
          productName: item.productName ?? product?.name ?? item.productId,
          needed: item.qty,
          available,
        });
      }
    }

    if (shortages.length > 0) {
      throw new BadRequestException(
        JSON.stringify({
          type: 'STOCK_SHORTAGE',
          message: 'Недостатньо товару на складі готової продукції',
          shortages,
          warehouseIds: shipWarehouseIds,
        }),
      );
    }

    for (const item of relevantItems) {
      const { batches } = await getBatchesForItem(item.productId);

      const deductedByKey: Map<string, { productId: string; warehouseId: string; qty: number }> = new Map();
      let remaining = item.qty;

      for (const batch of batches) {
        if (remaining <= 0) break;
        const deduct = Math.min(Number(batch.quantity), remaining);
        await this.prisma.stockItem.update({
          where: { id: batch.id },
          data: { quantity: { decrement: deduct } },
        });
        const key = `${batch.productId}:${batch.warehouseId}`;
        const prev = deductedByKey.get(key);
        deductedByKey.set(key, { productId: batch.productId, warehouseId: batch.warehouseId, qty: (prev?.qty ?? 0) + deduct });
        remaining -= deduct;
      }

      for (const { productId: deductedProductId, warehouseId: deductedWarehouseId, qty: deductedQty } of deductedByKey.values()) {
        const isSubstitute = deductedProductId !== item.productId;
        await this.prisma.stockMovement.create({
          data: {
            type: 'OUT',
            warehouseId: deductedWarehouseId,
            productId: deductedProductId,
            quantity: deductedQty,
            form,
            note: isSubstitute
              ? `Списано (замість ${item.productId}) по заявці №${orderLabel}`
              : `Списано по заявці №${orderLabel}`,
            orderId,
          },
        });
      }
    }
  }

  async updateStatus(
    id: string,
    dto: UpdateStatusDto,
    userId: string,
    userRole: UserRole,
  ) {
    const order = await this.findOne(id, userRole);

    const validTransitions: Record<OrderStatus, OrderStatus[]> = {
      DRAFT: [OrderStatus.PENDING],
      PENDING: [
        OrderStatus.IN_PROGRESS,
        OrderStatus.CANCELLED,
        OrderStatus.DRAFT,
      ],
      IN_PROGRESS: [
        OrderStatus.DONE,
        OrderStatus.CANCELLED,
        OrderStatus.PENDING,
        OrderStatus.DRAFT,
      ],
      DONE: [OrderStatus.IN_PROGRESS], // тільки адмін
      CANCELLED: [],
    };

    if (!validTransitions[order.status].includes(dto.status)) {
      throw new BadRequestException(
        `Неможливо змінити статус з ${order.status} на ${dto.status}`,
      );
    }

    if (dto.status === OrderStatus.CANCELLED && userRole !== UserRole.ADMIN) {
      throw new ForbiddenException('Тільки адмін може скасовувати заявки');
    }

    // Чернетки публікує / повертає в чернетки лише адмін (в інтерфейсі це вже так)
    if (
      (order.status === OrderStatus.DRAFT || dto.status === OrderStatus.DRAFT) &&
      userRole !== UserRole.ADMIN
    ) {
      throw new ForbiddenException('Тільки адмін може працювати з чернетками');
    }

    // Базарні заявки мають власний життєвий цикл (видача → повернення → розрахунок,
    // через окремий метод recordBazaarReturn) — звичайна зміна статусу для них заборонена,
    // щоб не зламати облік складу (товар уже списано при видачі).
    if ((order as any).isBazaar) {
      throw new BadRequestException(
        'Статус базарної заявки змінюється тільки через оформлення повернення',
      );
    }

    // ─── DONE → IN_PROGRESS: повернення товару ───────────────────────────────
    if (
      order.status === OrderStatus.DONE &&
      dto.status === OrderStatus.IN_PROGRESS
    ) {
      if (userRole !== UserRole.ADMIN) {
        throw new ForbiddenException(
          'Тільки адмін може повертати заявку з виконаних',
        );
      }

      const finishedWarehouse = await this.prisma.warehouse.findFirst({
        where: { type: 'FINISHED_GOODS', isActive: true },
      });

      if (finishedWarehouse) {
        for (const item of order.items) {
          if ((item as any).isExcluded) continue; // excluded items never deducted
          const weight = Number(item.actualWeight ?? item.plannedWeight);
          if (weight <= 0) continue;

          await this.prisma.stockItem.create({
            data: {
              warehouseId: finishedWarehouse.id,
              productId: item.productId,
              form: order.form,
              quantity: weight,
              arrivedAt: new Date(),
            },
          });

          await this.prisma.stockMovement.create({
            data: {
              type: 'IN',
              warehouseId: finishedWarehouse.id,
              productId: item.productId,
              quantity: weight,
              form: order.form,
              note: `Повернення по заявці №${order.numberForm ?? order.number} (скасування виконання)`,
              orderId: order.id,
            },
          });
        }
      }

      const updated = await this.prisma.order.update({
        where: { id },
        data: {
          status: OrderStatus.IN_PROGRESS,
          completedAt: null,
          assignedToId: userId,
        },
        include: {
          client: true,
          deliveryPoint: true,
          items: { include: { product: true }, orderBy: { sortOrder: 'asc' } },
        },
      });

      await this.audit.log({
        userId,
        action: 'ORDER_STATUS_CHANGED',
        entityId: id,
        oldValue: { status: order.status },
        newValue: {
          status: OrderStatus.IN_PROGRESS,
          reason: 'reverted_by_admin',
        },
      });

      return updated;
    }

    // ─── IN_PROGRESS → DONE: списання по FIFO ────────────────────────────────
    if (dto.status === OrderStatus.DONE) {
      // Перевірка що всі активні (не виключені) позиції мають фактичну вагу
      const missingWeights = order.items.filter(
        (item) => !(item as any).isExcluded && (item.actualWeight === null || item.actualWeight === undefined),
      );
      if (missingWeights.length > 0) {
        throw new BadRequestException(
          'Вкажіть фактичну вагу для всіх позицій перед завершенням заявки',
        );
      }

      // Якщо склад відключений — просто завершуємо без списання
      const bypassSetting = await this.prisma.systemSettings.findUnique({
        where: { key: 'bypassStock' },
      });
      if (bypassSetting?.value === 'true') {
        const updated = await this.prisma.order.update({
          where: { id },
          data: { status: OrderStatus.DONE, completedAt: new Date() },
          include: {
            client: true,
            deliveryPoint: true,
            items: { include: { product: true }, orderBy: { sortOrder: 'asc' } },
          },
        });
        await this.audit.log({
          userId,
          action: 'ORDER_STATUS_CHANGED',
          entityId: id,
          oldValue: { status: order.status },
          newValue: { status: OrderStatus.DONE, bypassStock: true },
        });
        return updated;
      }

      await this.deductFifoForItems(
        order.items
          .filter((item) => !(item as any).isExcluded && Number(item.actualWeight ?? item.plannedWeight) > 0)
          .map((item) => ({
            productId: item.productId,
            productName: item.product?.name,
            qty: Number(item.actualWeight ?? item.plannedWeight),
          })),
        order.form,
        order.id,
        order.numberForm ?? order.number,
      );
    }

    const updated = await this.prisma.order.update({
      where: { id },
      data: {
        status: dto.status,
        assignedToId:
          dto.status === OrderStatus.IN_PROGRESS ? userId : undefined,
        completedAt: dto.status === OrderStatus.DONE ? new Date() : undefined,
      },
      include: {
        client: true,
        deliveryPoint: true,
        items: { include: { product: true }, orderBy: { sortOrder: 'asc' } },
      },
    });

    await this.audit.log({
      userId,
      action: 'ORDER_STATUS_CHANGED',
      entityId: id,
      oldValue: { status: order.status },
      newValue: { status: dto.status },
    });

    return updated;
  }

  async updateItems(
    id: string,
    dto: UpdateItemsDto,
    userRole: UserRole,
    userId: string,
  ) {
    const order = await this.findOne(id, userRole);

    if (
      order.status !== OrderStatus.IN_PROGRESS &&
      userRole !== UserRole.ADMIN
    ) {
      throw new BadRequestException(
        'Фактичну вагу можна вписати тільки для заявки в роботі',
      );
    }

    const oldItems = order.items.map((i) => ({
      id: i.id,
      actualWeight: i.actualWeight,
    }));

    const updates = dto.items.map((item) =>
      this.prisma.orderItem.update({
        where: { id: item.itemId },
        data: {
          ...(item.actualWeight !== undefined && { actualWeight: item.actualWeight }),
          ...(item.pricePerKg !== undefined && { pricePerKg: item.pricePerKg }),
        },
      }),
    );

    await this.prisma.$transaction(updates);

    await this.audit.log({
      userId,
      action: 'ORDER_ITEMS_UPDATED',
      entityId: id,
      oldValue: { items: oldItems },
      newValue: { items: dto.items },
    });

    return this.findOne(id, userRole);
  }

  async toggleExcludeItem(orderId: string, itemId: string, userRole: UserRole, userId: string) {
    const order = await this.findOne(orderId, userRole);
    if (order.status === OrderStatus.DONE || order.status === OrderStatus.CANCELLED) {
      throw new BadRequestException('Не можна змінювати позиції виконаної або скасованої заявки');
    }
    const item = order.items.find((i) => i.id === itemId);
    if (!item) throw new BadRequestException('Позицію не знайдено');

    const updated = await this.prisma.orderItem.update({
      where: { id: itemId },
      data: { isExcluded: !(item as any).isExcluded },
    });

    await this.audit.log({
      userId,
      action: 'ORDER_ITEMS_UPDATED',
      entityId: orderId,
      oldValue: { itemId, isExcluded: (item as any).isExcluded },
      newValue: { itemId, isExcluded: !(item as any).isExcluded },
    });

    return updated;
  }

  async updateOrder(
    id: string,
    dto: UpdateOrderDto,
    userId: string,
    userRole: UserRole,
  ) {
    const order = await this.findOne(id, userRole);

    // numberForm — перевірка дублікату (виключаємо поточну заявку)
    const incomingSuffix = dto.numberSuffix !== undefined ? (dto.numberSuffix || null) : (order.numberSuffix ?? null);
    const numberChanged = dto.numberForm !== undefined && dto.numberForm !== order.numberForm;
    const suffixChanged = dto.numberSuffix !== undefined && (dto.numberSuffix || null) !== (order.numberSuffix ?? null);
    // fopId на момент перевірки — або вже оновлений (якщо dto.fopId передано), або поточний у заявці
    const incomingFopId = dto.fopId !== undefined ? (dto.fopId || null) : ((order as any).fopId ?? null);
    if (dto.numberForm !== undefined && (numberChanged || suffixChanged)) {
      const duplicate = await this.prisma.order.findFirst({
        where: {
          form: order.form,
          fopId: incomingFopId,
          numberForm: dto.numberForm,
          numberSuffix: incomingSuffix,
          deletedAt: null,
          id: { not: id },
        },
      });
      if (duplicate) {
        const fullNum = `${dto.numberForm}${incomingSuffix ?? ''}`;
        throw new BadRequestException(
          JSON.stringify({
            type: 'DUPLICATE_NUMBER',
            message: `Накладна №${fullNum} вже існує для ${order.form === 'FORM_1' ? 'Ф1' : 'Ф2'}`,
            numberForm: dto.numberForm,
            existingOrderId: duplicate.id,
          }),
        );
      }
    }

    // Позиції — для звичайної заявки заблоковано після DONE.
    // Базарна заявка — особливий випадок: можна редагувати завжди (навіть після розрахунку),
    // бо товар там живий, реально списаний/повернутий зі складу, і інколи треба виправити помилку.
    const isBazaarOrder = !!(order as any).isBazaar;
    if (dto.items !== undefined) {
      if (order.status === OrderStatus.DONE && !isBazaarOrder) {
        throw new BadRequestException(
          'Не можна змінити позиції у виконаній заявці. Поверніть заявку до "В роботі" спочатку.',
        );
      }

      if (isBazaarOrder) {
        // Базар: рахуємо РІЗНИЦЮ по чистому ефекту на складі (видано − повернено) для кожного товару.
        // Це коректно і для заявки, що ще очікує повернення (повернено = 0), і для вже розрахованої.
        const oldNetByProduct = new Map<string, number>();
        for (const item of order.items) {
          const net = Number(item.plannedWeight) - Number((item as any).returnedWeight ?? 0);
          oldNetByProduct.set(item.productId, (oldNetByProduct.get(item.productId) ?? 0) + net);
        }
        const newNetByProduct = new Map<string, number>();
        for (const item of dto.items) {
          const net = Number(item.plannedWeight) - Number(item.returnedWeight ?? 0);
          newNetByProduct.set(item.productId, (newNetByProduct.get(item.productId) ?? 0) + net);
        }
        const productIds = new Set([...oldNetByProduct.keys(), ...newNetByProduct.keys()]);

        const toDeduct: { productId: string; qty: number }[] = [];
        const toRestock: { productId: string; qty: number }[] = [];
        for (const productId of productIds) {
          const diff = (newNetByProduct.get(productId) ?? 0) - (oldNetByProduct.get(productId) ?? 0);
          if (diff > 0) toDeduct.push({ productId, qty: diff });
          else if (diff < 0) toRestock.push({ productId, qty: -diff });
        }

        if (toDeduct.length > 0) {
          await this.checkStockAvailability(toDeduct);
        }

        if (toRestock.length > 0) {
          const finishedWarehouse = await this.prisma.warehouse.findFirst({
            where: { type: 'FINISHED_GOODS', isActive: true },
          });
          if (finishedWarehouse) {
            for (const { productId, qty } of toRestock) {
              await this.prisma.stockItem.create({
                data: { warehouseId: finishedWarehouse.id, productId, form: order.form, quantity: qty, arrivedAt: new Date() },
              });
              await this.prisma.stockMovement.create({
                data: {
                  type: 'IN', warehouseId: finishedWarehouse.id, productId, quantity: qty, form: order.form,
                  note: `Коригування позиції базарної заявки №${order.numberForm ?? order.number} — повернення на склад`,
                  orderId: order.id,
                },
              });
            }
          }
        }

        if (toDeduct.length > 0) {
          await this.deductFifoForItems(toDeduct, order.form, order.id, order.numberForm ?? order.number);
        }
      }

      const clientId = dto.clientId ?? order.clientId;
      const clientPrices = await this.prisma.clientPrice.findMany({
        where: { clientId, form: order.form },
      });
      const priceMap = new Map(clientPrices.map((p) => [p.productId, p.price]));

      // Excluded items залишаємо — вони не редагуються через звичайний save
      await this.prisma.orderItem.deleteMany({ where: { orderId: id, isExcluded: false } });
      await this.prisma.orderItem.createMany({
        data: dto.items.map((item, idx) => ({
          orderId: id,
          productId: item.productId,
          plannedWeight: item.plannedWeight,
          actualWeight: item.actualWeight ?? null,
          returnedWeight: isBazaarOrder ? (item.returnedWeight ?? null) : undefined,
          pricePerKg: item.pricePerKg != null ? item.pricePerKg : (priceMap.get(item.productId) ?? null),
          displayUnit: item.displayUnit ?? null,
          sortOrder: idx,
          isExcluded: false,
        })),
      });
    }

    const updated = await this.prisma.order.update({
      where: { id },
      data: {
        ...(dto.clientId && { clientId: dto.clientId }),
        ...(dto.numberForm !== undefined && { numberForm: dto.numberForm }),
        ...(dto.numberSuffix !== undefined && { numberSuffix: dto.numberSuffix || null }),
        ...(dto.driverName !== undefined && {
          driverName: dto.driverName || null,
        }),
        ...(dto.carNumber !== undefined && {
          carNumber: dto.carNumber || null,
        }),
        ...(dto.deliveryAddress !== undefined && {
          deliveryAddress: dto.deliveryAddress || null,
        }),
        ...(dto.deliveryPointId !== undefined && {
          deliveryPointId: dto.deliveryPointId || null,
        }),
        ...(dto.fopId !== undefined && { fopId: dto.fopId || null }),
        ...(dto.carrierId !== undefined && { carrierId: dto.carrierId || null }),
        ...(dto.note !== undefined && { note: dto.note || null }),
        ...(dto.plannedDate !== undefined && {
          plannedDate: dto.plannedDate ? new Date(dto.plannedDate) : null,
        }),
        ...(dto.invoiceDate !== undefined && {
          invoiceDate: dto.invoiceDate ? new Date(dto.invoiceDate) : null,
        }),
      },
      include: {
        client: true,
        deliveryPoint: true,
        items: { include: { product: true }, orderBy: { sortOrder: 'asc' } },
        createdBy: { select: { id: true, name: true } },
        fop: true,
        carrier: true,
        assignedTo: { select: { id: true, name: true } },
      },
    });

    await this.audit.log({
      userId,
      action: 'ORDER_UPDATED',
      entityId: id,
      oldValue: {
        numberForm: order.numberForm,
        clientId: order.clientId,
        driverName: order.driverName,
        carNumber: order.carNumber,
      },
      newValue: dto,
    });

    return updated;
  }

  async remove(id: string, userRole: UserRole, userId: string) {
    const order = await this.findOne(id, userRole);

    // Базарна заявка вже реально списала товар зі складу при видачі (і частково повернула при поверненні).
    // При видаленні — повертаємо назад те, що лишилось фактично списаним (видано − повернено).
    if ((order as any).isBazaar) {
      const finishedWarehouse = await this.prisma.warehouse.findFirst({
        where: { type: 'FINISHED_GOODS', isActive: true },
      });
      if (finishedWarehouse) {
        for (const item of order.items) {
          const netDeducted = Number(item.plannedWeight) - Number((item as any).returnedWeight ?? 0);
          if (netDeducted <= 0) continue;
          await this.prisma.stockItem.create({
            data: {
              warehouseId: finishedWarehouse.id,
              productId: item.productId,
              form: order.form,
              quantity: netDeducted,
              arrivedAt: new Date(),
            },
          });
          await this.prisma.stockMovement.create({
            data: {
              type: 'IN',
              warehouseId: finishedWarehouse.id,
              productId: item.productId,
              quantity: netDeducted,
              form: order.form,
              note: `Повернення зі складу через видалення базарної заявки №${order.numberForm ?? order.number}`,
              orderId: order.id,
            },
          });
        }
      }
    }

    const deleted = await this.prisma.order.update({
      where: { id },
      data: { deletedAt: new Date() },
    });

    await this.audit.log({
      userId,
      action: 'ORDER_DELETED',
      entityId: id,
      oldValue: {
        number: order.numberForm ?? order.number,
        clientId: order.clientId,
      },
    });

    return deleted;
  }

  async markPrinted(id: string, userRole: UserRole) {
    const order = await this.findOne(id, userRole);

    if (!order.printedAt) {
      return this.prisma.order.update({
        where: { id },
        data: { printedAt: new Date() },
      });
    }

    return order;
  }

  async getRegistry(
    userRole: UserRole,
    params: { from: string; to: string; form?: string; fopId?: string },
  ) {
    const dateRange = {
      ...(params.from && { gte: new Date(params.from) }),
      ...(params.to && { lte: new Date(new Date(params.to).setHours(23, 59, 59)) }),
    };

    const where: any = {
      deletedAt: null,
      status: { not: 'CANCELLED' },
      ...(params.form && { form: params.form as Form }),
      ...(isForm1OnlyRole(userRole) && { form: Form.FORM_1 }),
      // fopId: 'none' = показати тільки заявки без ФОПа; будь-який uuid = конкретний ФОП
      ...(params.fopId === 'none'
        ? { fopId: null }
        : params.fopId
          ? { fopId: params.fopId }
          : {}),
      OR: [
        { invoiceDate: dateRange },
        { invoiceDate: null, completedAt: dateRange },
        { invoiceDate: null, completedAt: null, createdAt: dateRange },
      ],
    };

    const orders = await this.prisma.order.findMany({
      where,
      include: {
        client: {
          select: { name: true, group: { select: { name: true } } },
        },
        fop: { select: { name: true } },
        items: {
          where: { isExcluded: false },
          select: {
            actualWeight: true,
            plannedWeight: true,
            pricePerKg: true,
            product: { select: { unit: true } },
          },
        },
      },
      orderBy: [
        { numberForm: 'asc' },
        { numberSuffix: { sort: 'asc', nulls: 'first' } },
        { number: 'asc' },
      ],
    });

    const rows = orders.map((o) => {
      const totalNoVat = o.items.reduce((s, i) => {
        return s + r2(Number(i.actualWeight ?? i.plannedWeight) * Number(i.pricePerKg ?? 0));
      }, 0);
      const totalWithVat = r2(totalNoVat * 1.2);
      const vat = r2(totalWithVat - totalNoVat);

      const clientName = o.client.group
        ? `${o.client.name} (${o.client.group.name})`
        : o.client.name;

      return {
        orderId: o.id,
        number: (o as any).numberForm ?? o.number,
        numberSuffix: (o as any).numberSuffix ?? null,
        client: clientName,
        form: o.form,
        fopId: (o as any).fopId ?? null,
        fopName: (o as any).fop?.name ?? null,
        totalNoVat,
        totalWithVat,
        vat,
        invoiceDate: (o as any).invoiceDate ?? o.completedAt ?? o.createdAt,
      };
    });

    const grandNoVat = rows.reduce((s, r) => s + r.totalNoVat, 0);
    const grandWithVat = rows.reduce((s, r) => s + r.totalWithVat, 0);
    const grandVat = r2(grandWithVat - grandNoVat);

    let fopName: string | null = null;
    if (params.fopId === 'none') {
      fopName = 'Без ФОПа';
    } else if (params.fopId) {
      const fop = await this.prisma.fop.findUnique({
        where: { id: params.fopId },
        select: { name: true },
      });
      fopName = fop?.name ?? null;
    }

    return {
      rows,
      grandNoVat,
      grandWithVat,
      grandVat,
      from: params.from,
      to: params.to,
      form: params.form,
      fopName,
    };
  }

  async getSuppliersReport(params: { from: string; to: string; form?: Form }) {
    const movements = await this.prisma.stockMovement.findMany({
      where: {
        type: 'IN',
        supplierId: { not: null },
        ...(params.form && { form: params.form }),
        createdAt: {
          ...(params.from && { gte: new Date(params.from) }),
          ...(params.to && {
            lte: new Date(new Date(params.to).setHours(23, 59, 59)),
          }),
        },
      },
      include: {
        supplier: { select: { id: true, name: true } },
        product: { select: { name: true } },
      },
      orderBy: { createdAt: 'asc' },
    });

    // Групуємо по постачальнику
    const suppliersMap = new Map<
      string,
      {
        id: string;
        name: string;
        items: {
          productName: string;
          qty: number;
          pricePerKg: number;
          total: number;
          date: Date;
        }[];
        total: number;
      }
    >();

    for (const m of movements) {
      if (!m.supplier) continue;
      if (!suppliersMap.has(m.supplier.id)) {
        suppliersMap.set(m.supplier.id, {
          id: m.supplier.id,
          name: m.supplier.name,
          items: [],
          total: 0,
        });
      }
      const entry = suppliersMap.get(m.supplier.id)!;
      // Знаходимо ціну з StockItem
      const stockItem = await this.prisma.stockItem.findFirst({
        where: { productId: m.productId, supplierId: m.supplierId! },
        orderBy: { arrivedAt: 'desc' },
      });
      const pricePerKg = Number(stockItem?.pricePerKg ?? 0);
      const qty = Number(m.quantity);
      const total = qty * pricePerKg;

      entry.items.push({
        productName: m.product.name,
        qty,
        pricePerKg,
        total,
        date: m.createdAt,
      });
      entry.total += total;
    }

    const suppliers = Array.from(suppliersMap.values()).sort(
      (a, b) => b.total - a.total,
    );

    const grandTotal = suppliers.reduce((s, sup) => s + sup.total, 0);

    return { suppliers, grandTotal, from: params.from, to: params.to };
  }

  // ─── Розрахунок з клієнтами ────────────────────────────────────────────────
  async getClientSettlements(params: { from: string; to: string; fopId?: string }) {
    const fromDate = new Date(params.from + 'T00:00:00');
    const toDate = new Date(params.to + 'T23:59:59');

    // Фільтр за ФОПом — як в акті звірки: ФОП за замовчуванням включає ще й записи без ФОПа
    const noFop = params.fopId === 'none';
    const fop = params.fopId && !noFop
      ? await this.prisma.fop.findUnique({ where: { id: params.fopId } })
      : null;
    if (params.fopId && !noFop && !fop) throw new NotFoundException('ФОП не знайдено');
    const fopWhere = noFop
      ? { fopId: null }
      : fop
        ? (fop.isDefault ? { OR: [{ fopId: fop.id }, { fopId: null }] } : { fopId: fop.id })
        : {};

    const orders = await this.prisma.order.findMany({
      where: { form: 'FORM_1', status: 'DONE', deletedAt: null, ...fopWhere },
      include: { client: true, items: { where: { isExcluded: false }, include: { product: true } } },
      orderBy: { invoiceDate: 'asc' },
    });

    const allPayments = await this.prisma.clientPayment.findMany({
      where: { ...fopWhere },
      include: { client: true, fop: { select: { name: true } } },
      orderBy: { paymentDate: 'asc' },
    });

    const r2 = (v: number) => Math.round(v * 100 + 1e-7) / 100;

    const calcOrderTotal = (items: any[]) =>
      items.reduce((s: number, i: any) => {
        if (i.product?.unit === 'шт' && !i.actualWeight) return s;
        return s + r2(Number(i.actualWeight ?? i.plannedWeight ?? 0) * Number(i.pricePerKg ?? 0));
      }, 0);

    const clientMap = new Map<string, { client: any; orders: any[]; payments: any[] }>();

    for (const order of orders) {
      if (!clientMap.has(order.clientId)) {
        clientMap.set(order.clientId, { client: order.client, orders: [], payments: [] });
      }
      clientMap.get(order.clientId)!.orders.push(order);
    }
    for (const payment of allPayments) {
      if (!clientMap.has(payment.clientId)) {
        clientMap.set(payment.clientId, { client: payment.client, orders: [], payments: [] });
      }
      clientMap.get(payment.clientId)!.payments.push(payment);
    }

    const result: any[] = [];
    for (const [, data] of clientMap) {
      const allTimeInvoiced = r2(data.orders.reduce((s: number, o: any) => s + r2(calcOrderTotal(o.items) * 1.2), 0));
      const allTimeAdjusted = r2(data.payments.reduce((s: number, p: any) => s + Number(p.amount), 0));
      const balance = r2(allTimeInvoiced + allTimeAdjusted);

      const periodOrders = data.orders.filter((o: any) => {
        const d = o.invoiceDate || o.completedAt || o.createdAt;
        return d >= fromDate && d <= toDate;
      });
      const periodPayments = data.payments.filter((p: any) => p.paymentDate >= fromDate && p.paymentDate <= toDate);

      const periodInvoiced = r2(periodOrders.reduce((s: number, o: any) => s + r2(calcOrderTotal(o.items) * 1.2), 0));
      const periodAdjusted = r2(periodPayments.reduce((s: number, p: any) => s + Number(p.amount), 0));

      const events = [
        ...periodOrders.map((o: any) => ({
          id: o.id,
          type: 'order' as const,
          date: o.invoiceDate || o.completedAt || o.createdAt,
          amount: r2(calcOrderTotal(o.items) * 1.2),
          orderNumber: String(o.numberForm ?? o.number ?? '') + (o.numberSuffix ?? ''),
          note: null,
        })),
        ...periodPayments.map((p: any) => ({
          id: p.id,
          type: 'payment' as const,
          date: p.paymentDate,
          amount: Number(p.amount),
          note: p.note,
          orderNumber: null,
          paymentDate: p.paymentDate,
          fopId: p.fopId,
          fopName: p.fop?.name ?? null,
          docNumber: p.docNumber,
          invoiceRef: p.invoiceRef,
        })),
      ].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

      if (data.orders.length > 0 || data.payments.length > 0) {
        result.push({
          client: { id: data.client.id, name: data.client.name },
          allTimeInvoiced,
          allTimeAdjusted,
          balance,
          periodInvoiced,
          periodAdjusted,
          events,
        });
      }
    }

    return result.sort((a, b) => b.balance - a.balance);
  }

  async createClientPayment(dto: {
    clientId: string; amount: number; note?: string; paymentDate: string;
    fopId?: string | null; docNumber?: string | null; invoiceRef?: string | null;
  }) {
    return this.prisma.clientPayment.create({
      data: {
        clientId: dto.clientId,
        amount: dto.amount,
        note: dto.note ?? null,
        paymentDate: new Date(dto.paymentDate),
        fopId: dto.fopId || null,
        docNumber: dto.docNumber || null,
        invoiceRef: dto.invoiceRef?.trim() || null,
      },
    });
  }

  async updateClientPayment(id: string, dto: {
    amount?: number; note?: string | null; paymentDate?: string;
    fopId?: string | null; docNumber?: string | null; invoiceRef?: string | null;
  }) {
    const existing = await this.prisma.clientPayment.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Оплату не знайдено');
    return this.prisma.clientPayment.update({
      where: { id },
      data: {
        ...(dto.amount !== undefined && { amount: dto.amount }),
        ...(dto.paymentDate && { paymentDate: new Date(dto.paymentDate) }),
        ...(dto.note !== undefined && { note: dto.note || null }),
        ...(dto.fopId !== undefined && { fopId: dto.fopId || null }),
        ...(dto.docNumber !== undefined && { docNumber: dto.docNumber || null }),
        ...(dto.invoiceRef !== undefined && { invoiceRef: dto.invoiceRef?.trim() || null }),
      },
    });
  }

  // Відмітка бухгалтера: накладна оплачена / не оплачена
  async setOrderPaid(id: string, paid: boolean) {
    const order = await this.prisma.order.findUnique({ where: { id }, select: { id: true } });
    if (!order) throw new NotFoundException('Заявку не знайдено');
    return this.prisma.order.update({
      where: { id },
      data: { paidAt: paid ? new Date() : null },
      select: { id: true, paidAt: true },
    });
  }

  // ─── Акт звірки взаєморозрахунків з клієнтом ──────────────────────────────
  // Дебет = реалізація (накладні Ф1 за датою накладної) + нарахування; Кредит = оплати.
  // Якщо вказано ФОП — беруться лише його накладні/оплати (для ФОПа за замовчуванням ще й ті, де ФОП не вказано).
  async getReconciliation(params: { clientId: string; fopId?: string; from: string; to: string }) {
    if (!params.clientId) throw new BadRequestException('Не вказано клієнта');
    if (!params.from || !params.to) throw new BadRequestException('Не вказано період');

    const client = await this.prisma.client.findUnique({
      where: { id: params.clientId },
      include: { group: { select: { name: true } } },
    });
    if (!client) throw new NotFoundException('Клієнта не знайдено');

    // fopId = 'none' → лише накладні/оплати без ФОПа (реквізити продавця — з основних налаштувань)
    const noFop = params.fopId === 'none';
    const fop = params.fopId && !noFop
      ? await this.prisma.fop.findUnique({ where: { id: params.fopId } })
      : null;
    if (params.fopId && !noFop && !fop) throw new NotFoundException('ФОП не знайдено');

    const fopWhere = noFop
      ? { fopId: null }
      : fop
        ? (fop.isDefault ? { OR: [{ fopId: fop.id }, { fopId: null }] } : { fopId: fop.id })
        : {};

    const fromDate = new Date(params.from + 'T00:00:00');
    const toDate = new Date(params.to + 'T23:59:59.999');

    const [orders, payments] = await Promise.all([
      this.prisma.order.findMany({
        where: {
          clientId: params.clientId,
          form: Form.FORM_1,
          status: 'DONE',
          deletedAt: null,
          ...fopWhere,
        },
        include: {
          items: {
            where: { isExcluded: false },
            select: { actualWeight: true, plannedWeight: true, pricePerKg: true },
          },
        },
      }),
      this.prisma.clientPayment.findMany({
        where: { clientId: params.clientId, ...fopWhere },
      }),
    ]);

    type Entry = {
      id: string; date: Date; document: string; debit: number; credit: number; kind: 'order' | 'payment';
      payment?: { amount: number; paymentDate: Date; note: string | null; fopId: string | null; docNumber: string | null; invoiceRef: string | null };
      order?: { paidAt: Date | null; dueDate: Date | null; daysLeft: number | null };
    };
    const delay = client.paymentDelayDays;
    const DAY = 24 * 60 * 60 * 1000;
    // Початок «сьогодні» за Києвом — щоб к-ть днів не стрибала від часу доби
    const todayKyiv = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Kyiv' }) + 'T00:00:00Z');
    const fmt = (d: Date) => d.toLocaleDateString('uk-UA', { timeZone: 'Europe/Kyiv' });

    const entries: Entry[] = [
      ...orders.map((o) => {
        const noVat = o.items.reduce(
          (s, i) => s + r2(Number(i.actualWeight ?? i.plannedWeight ?? 0) * Number(i.pricePerKg ?? 0)),
          0,
        );
        const date = (o as any).invoiceDate ?? o.completedAt ?? o.createdAt;
        const num = String((o as any).numberForm ?? o.number) + ((o as any).numberSuffix ?? '');
        const paidAt = (o as any).paidAt ?? null;
        let dueDate: Date | null = null;
        let daysLeft: number | null = null;
        if (delay != null) {
          const invDay = new Date(new Date(date).toLocaleDateString('en-CA', { timeZone: 'Europe/Kyiv' }) + 'T00:00:00Z');
          dueDate = new Date(invDay.getTime() + delay * DAY);
          if (!paidAt) daysLeft = Math.round((dueDate.getTime() - todayKyiv.getTime()) / DAY);
        }
        return {
          id: o.id,
          date,
          document: `Реалізація (${num} від ${fmt(date)})`,
          debit: r2(noVat * 1.2),
          credit: 0,
          kind: 'order' as const,
          order: { paidAt, dueDate, daysLeft },
        };
      }),
      ...payments.map((p) => {
        const amount = Number(p.amount);
        const date = p.paymentDate;
        const isPayment = amount < 0;
        const label = isPayment ? 'Оплата' : 'Коригування';
        const base = p.docNumber ? `${label} (${p.docNumber} від ${fmt(date)})` : `${label} (${fmt(date)})`;
        const doc = p.invoiceRef ? `${base} за накл. № ${p.invoiceRef}` : base;
        return {
          id: p.id,
          date,
          document: p.note ? `${doc}, ${p.note}` : doc,
          debit: isPayment ? 0 : r2(amount),
          credit: isPayment ? r2(-amount) : 0,
          kind: 'payment' as const,
          payment: {
            amount,
            paymentDate: p.paymentDate,
            note: p.note,
            fopId: p.fopId,
            docNumber: p.docNumber,
            invoiceRef: p.invoiceRef,
          },
        };
      }),
    ].sort((a, b) => a.date.getTime() - b.date.getTime() || (a.kind === 'order' ? -1 : 1));

    const before = entries.filter((e) => e.date < fromDate);
    const inPeriod = entries.filter((e) => e.date >= fromDate && e.date <= toDate);

    const openingBalance = r2(before.reduce((s, e) => s + e.debit - e.credit, 0));
    const turnoverDebit = r2(inPeriod.reduce((s, e) => s + e.debit, 0));
    const turnoverCredit = r2(inPeriod.reduce((s, e) => s + e.credit, 0));
    const closingBalance = r2(openingBalance + turnoverDebit - turnoverCredit);

    return {
      client: {
        id: client.id,
        name: client.name,
        edrpou: client.edrpou,
        contractNumber: client.contractNumber,
        groupName: client.group?.name ?? null,
        paymentDelayDays: client.paymentDelayDays,
      },
      fop: fop
        ? { id: fop.id, name: fop.name, companyName: fop.companyName, edrpou: fop.edrpou, director: fop.director }
        : null,
      from: params.from,
      to: params.to,
      openingBalance,
      rows: inPeriod,
      turnoverDebit,
      turnoverCredit,
      closingBalance,
    };
  }

  async deleteClientPayment(id: string) {
    return this.prisma.clientPayment.delete({ where: { id } });
  }
}
