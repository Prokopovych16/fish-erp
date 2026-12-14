import { isForm1OnlyRole } from '../auth/roles.decorator';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma.service';
import { OrderStatus, Form, UserRole } from '@prisma/client';

@Injectable()
export class StatisticsService {
  constructor(private prisma: PrismaService) {}

  // Допоміжний метод — будує фільтр по даті і формі
  private buildWhereFilter(
    from?: string,
    to?: string,
    form?: Form,
    userRole?: UserRole,
  ) {
    const where: any = {
      status: OrderStatus.DONE,
      deletedAt: null,
    };

    if (isForm1OnlyRole(userRole)) {
      where.form = Form.FORM_1;
    } else if (form) {
      where.form = form;
    }

    if (from || to) {
      const dateRange = {
        ...(from && { gte: new Date(from) }),
        ...(to && { lte: new Date(to) }),
      };
      where.OR = [
        { invoiceDate: dateRange },
        { invoiceDate: null, completedAt: dateRange },
      ];
    }

    return where;
  }

  // Виручка по позиції — 0 якщо шт без фактичної ваги
  // Для базару: продано = actualWeight - returnedWeight (returnedWeight != null означає базар)
  private calcItemRevenue(item: any): number {
    if (item.product?.unit === 'шт' && !item.actualWeight) return 0;
    const gross = Number(item.actualWeight ?? item.plannedWeight);
    const returned = item.returnedWeight != null ? Number(item.returnedWeight) : 0;
    const sold = item.returnedWeight != null ? Math.max(0, gross - returned) : gross;
    return sold * Number(item.pricePerKg ?? 0);
  }

  // Ефективна кількість (вага/шт) по позиції — для базару = продано
  private calcItemQty(item: any): number {
    const gross = Number(item.actualWeight ?? item.plannedWeight);
    const returned = item.returnedWeight != null ? Number(item.returnedWeight) : 0;
    return item.returnedWeight != null ? Math.max(0, gross - returned) : gross;
  }

  // ============================================================
  // ДАШБОРД
  // ============================================================
  async getDashboard(from?: string, to?: string, form?: Form) {
    const where = this.buildWhereFilter(from, to, form);

    const orders = await this.prisma.order.findMany({
      where,
      include: { items: { where: { isExcluded: false }, include: { product: true } } },
    });

    const totalRevenue = orders.reduce((sum, order) => {
      return sum + order.items.reduce((s, item) => s + this.calcItemRevenue(item), 0);
    }, 0);

    const revenueByForm = await this.getRevenueByForm(from, to, form);
    const formOnly = form ? { form } : {};

    const activeOrders = await this.prisma.order.count({
      where: {
        deletedAt: null,
        ...formOnly,
        status: { in: [OrderStatus.PENDING, OrderStatus.IN_PROGRESS] },
      },
    });

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const completedToday = await this.prisma.order.count({
      where: {
        status: OrderStatus.DONE,
        deletedAt: null,
        ...formOnly,
        completedAt: { gte: today },
      },
    });

    const stock = await this.prisma.warehouse.findMany({
      where: { isActive: true },
      include: {
        stockItems: {
          where: { quantity: { gt: 0 }, ...formOnly },
          include: { product: true },
          orderBy: { arrivedAt: 'desc' },
        },
      },
    });

    const topClients = await this.getTopClients(from, to, form, 5);
    const ordersChart = await this.getOrdersChart(from, to, form);

    const lastOrders = await this.prisma.order.findMany({
      where: { status: OrderStatus.DONE, deletedAt: null, ...formOnly },
      include: { client: true, items: { where: { isExcluded: false }, include: { product: true } } },
      orderBy: { completedAt: 'desc' },
      take: 5,
    });

    return {
      totalRevenue,
      revenueByForm,
      activeOrders,
      completedToday,
      totalCompletedInPeriod: orders.length,
      stock,
      topClients,
      ordersChart,
      lastOrders,
    };
  }

  // ============================================================
  // ФІНАНСИ — виручка по формах
  // ============================================================
  // onlyForm — рахуємо лише одну форму (інспектор бачить тільки Ф1, Ф2 = 0)
  async getRevenueByForm(from?: string, to?: string, onlyForm?: Form) {
    const results: Record<string, number> = { FORM_1: 0, FORM_2: 0, total: 0 };

    for (const form of onlyForm ? [onlyForm] : [Form.FORM_1, Form.FORM_2]) {
      const where = this.buildWhereFilter(from, to, form);
      const orders = await this.prisma.order.findMany({
        where,
        include: { items: { where: { isExcluded: false }, include: { product: true } } },
      });

      const revenue = orders.reduce((sum, order) => {
        return sum + order.items.reduce((s, item) => s + this.calcItemRevenue(item), 0);
      }, 0);

      results[form] = revenue;
      results.total += revenue;
    }

    return results;
  }

  // ============================================================
  // ГРАФІК — виручка і кількість по днях
  // ============================================================
  async getOrdersChart(from?: string, to?: string, form?: Form) {
    const where = this.buildWhereFilter(from, to, form);

    const orders = await this.prisma.order.findMany({
      where,
      include: { items: { where: { isExcluded: false }, include: { product: true } } },
      orderBy: { invoiceDate: 'asc' },
    });

    const byDay: Record<string, { date: string; count: number; revenue: number }> = {};

    for (const order of orders) {
      const date = (order.invoiceDate ?? order.completedAt)!.toISOString().split('T')[0];
      if (!byDay[date]) byDay[date] = { date, count: 0, revenue: 0 };
      byDay[date].count++;
      byDay[date].revenue += order.items.reduce((s, item) => s + this.calcItemRevenue(item), 0);
    }

    // Заповнюємо нулями всі дні в діапазоні (включно з "завтра", якщо воно входить в `to`) —
    // інакше дні без виконаних заявок просто відсутні на графіку.
    if (from && to) {
      const cursor = new Date(from);
      cursor.setHours(0, 0, 0, 0);
      const end = new Date(to);
      end.setHours(0, 0, 0, 0);
      while (cursor <= end) {
        const key = cursor.toISOString().split('T')[0];
        if (!byDay[key]) byDay[key] = { date: key, count: 0, revenue: 0 };
        cursor.setDate(cursor.getDate() + 1);
      }
    }

    return Object.values(byDay).sort((a, b) => a.date.localeCompare(b.date));
  }

  // ============================================================
  // КЛІЄНТИ — топ по виручці
  // ============================================================
  async getTopClients(from?: string, to?: string, form?: Form, limit = 10) {
    const where = this.buildWhereFilter(from, to, form);

    const orders = await this.prisma.order.findMany({
      where,
      include: { client: { include: { group: true } }, items: { where: { isExcluded: false }, include: { product: true } } },
    });

    const clientMap: Record<
      string,
      { clientId: string; clientName: string; isGroup: boolean; revenue: number; ordersCount: number; totalWeightKg: number; totalPcs: number }
    > = {};

    for (const order of orders) {
      // групуємо по groupId якщо є, інакше по clientId
      const key = order.client.groupId ?? order.clientId;
      const name = order.client.group?.name ?? order.client.name;
      const isGroup = !!order.client.groupId;
      if (!clientMap[key]) {
        clientMap[key] = { clientId: key, clientName: name, isGroup, revenue: 0, ordersCount: 0, totalWeightKg: 0, totalPcs: 0 };
      }

      clientMap[key].ordersCount++;
      clientMap[key].revenue += order.items.reduce((s, item) => s + this.calcItemRevenue(item), 0);

      for (const item of order.items) {
        const unit = item.product?.unit;
        const qty = this.calcItemQty(item);
        if (unit === 'шт') clientMap[key].totalPcs += qty;
        else clientMap[key].totalWeightKg += qty;
      }
    }

    return Object.values(clientMap)
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, limit);
  }

  // ============================================================
  // ПРОДУКЦІЯ — топ по вазі і сумі
  // ============================================================
  async getProductsStats(from?: string, to?: string, form?: Form) {
    const where = this.buildWhereFilter(from, to, form);

    const orders = await this.prisma.order.findMany({
      where,
      select: {
        form: true,
        items: {
          where: { isExcluded: false },
          include: { product: { include: { group: true } } },
        },
      },
    });

    type ProductEntry = {
      productId: string;
      productName: string;
      productUnit: string;
      isGroup: boolean;
      groupId: string | null;
      totalPlannedWeight: number;
      totalActualWeight: number;
      revenue: number;
      ordersCount: number;
      weightAccuracy: number;
      form1Weight: number;
      form1Revenue: number;
      form2Weight: number;
      form2Revenue: number;
    };

    // key = groupId (for grouped products) or productId (for standalone)
    const map: Record<string, ProductEntry> = {};

    for (const order of orders) {
      for (const item of order.items) {
        const prod = item.product as any;
        const hasGroup = !!prod.groupId;
        const key = hasGroup ? prod.groupId : item.productId;

        if (!map[key]) {
          map[key] = {
            productId: key,
            productName: hasGroup ? prod.group.name : prod.name,
            productUnit: prod.unit,
            isGroup: hasGroup,
            groupId: prod.groupId ?? null,
            totalPlannedWeight: 0,
            totalActualWeight: 0,
            revenue: 0,
            ordersCount: 0,
            weightAccuracy: 0,
            form1Weight: 0,
            form1Revenue: 0,
            form2Weight: 0,
            form2Revenue: 0,
          };
        }

        const qty = this.calcItemQty(item);
        const rev = this.calcItemRevenue(item);

        map[key].totalPlannedWeight += Number(item.plannedWeight);
        map[key].totalActualWeight += qty;
        map[key].revenue += rev;
        map[key].ordersCount++;

        if (order.form === Form.FORM_1) {
          map[key].form1Weight += qty;
          map[key].form1Revenue += rev;
        } else {
          map[key].form2Weight += qty;
          map[key].form2Revenue += rev;
        }
      }
    }

    for (const p of Object.values(map)) {
      if (p.totalPlannedWeight > 0) {
        p.weightAccuracy =
          ((p.totalActualWeight - p.totalPlannedWeight) / p.totalPlannedWeight) * 100;
      }
    }

    return Object.values(map).sort((a, b) => b.revenue - a.revenue);
  }

  // ============================================================
  // ЗАЯВКИ — загальна статистика
  // ============================================================
  async getOrdersStats(from?: string, to?: string, form?: Form) {
    const formFilter = form ? { form } : {};

    // Для DONE — фільтр по invoiceDate (якщо є), інакше по completedAt
    const dateRange = from || to ? {
      ...(from && { gte: new Date(from) }),
      ...(to && { lte: new Date(to) }),
    } : null;
    const completedDateFilter = dateRange ? {
      OR: [
        { invoiceDate: dateRange },
        { invoiceDate: null, completedAt: dateRange },
      ],
    } : {};

    // Для поточних статусів (PENDING, IN_PROGRESS, CANCELLED) — фільтр по createdAt
    const createdDateFilter = from || to ? {
      createdAt: {
        ...(from && { gte: new Date(from) }),
        ...(to && { lte: new Date(to) }),
      },
    } : {};

    const [done, cancelled, pending, inProgress] = await Promise.all([
      this.prisma.order.count({
        where: { ...completedDateFilter, ...formFilter, status: OrderStatus.DONE, deletedAt: null },
      }),
      this.prisma.order.count({
        where: { ...createdDateFilter, ...formFilter, status: OrderStatus.CANCELLED, deletedAt: null },
      }),
      this.prisma.order.count({
        where: { ...formFilter, status: OrderStatus.PENDING, deletedAt: null },
      }),
      this.prisma.order.count({
        where: { ...formFilter, status: OrderStatus.IN_PROGRESS, deletedAt: null },
      }),
    ]);

    const completedOrders = await this.prisma.order.findMany({
      where: { ...completedDateFilter, ...formFilter, status: OrderStatus.DONE, deletedAt: null },
      select: { createdAt: true, completedAt: true, invoiceDate: true },
    });

    const avgCompletionTimeHours =
      completedOrders.length > 0
        ? completedOrders.reduce((sum, o) => {
            const diff = o.completedAt!.getTime() - o.createdAt.getTime();
            return sum + diff / (1000 * 60 * 60);
          }, 0) / completedOrders.length
        : 0;

    return {
      done,
      cancelled,
      pending,
      inProgress,
      total: done + cancelled + pending + inProgress,
      cancelledPercent:
        done + cancelled > 0 ? ((cancelled / (done + cancelled)) * 100).toFixed(1) : 0,
      avgCompletionTimeHours: avgCompletionTimeHours.toFixed(1),
    };
  }

  // ============================================================
  // ПРАЦІВНИКИ — продуктивність
  // ============================================================
  async getWorkersStats(from?: string, to?: string, form?: Form) {
    const workerDateRange = from || to ? {
      ...(from && { gte: new Date(from) }),
      ...(to && { lte: new Date(to) }),
    } : null;
    const dateFilter = workerDateRange ? {
      OR: [
        { invoiceDate: workerDateRange },
        { invoiceDate: null, completedAt: workerDateRange },
      ],
    } : {};

    const orders = await this.prisma.order.findMany({
      where: { status: OrderStatus.DONE, deletedAt: null, ...dateFilter, ...(form && { form }) },
      include: {
        assignedTo: { select: { id: true, name: true } },
        items: { where: { isExcluded: false }, include: { product: true } },
      },
    });

    const workerMap: Record<
      string,
      { workerId: string; workerName: string; ordersCount: number; totalWeightKg: number; totalPcs: number; avgWeightDiff: number }
    > = {};

    for (const order of orders) {
      if (!order.assignedTo) continue;

      const id = order.assignedTo.id;
      if (!workerMap[id]) {
        workerMap[id] = { workerId: id, workerName: order.assignedTo.name, ordersCount: 0, totalWeightKg: 0, totalPcs: 0, avgWeightDiff: 0 };
      }

      workerMap[id].ordersCount++;

      let totalDiff = 0;
      let itemCount = 0;

      for (const item of order.items) {
        const qty = this.calcItemQty(item);
        const planned = Number(item.plannedWeight);
        const unit = item.product?.unit;
        if (unit === 'шт') workerMap[id].totalPcs += qty;
        else workerMap[id].totalWeightKg += qty;
        totalDiff += Math.abs(qty - planned);
        itemCount++;
      }

      if (itemCount > 0) {
        workerMap[id].avgWeightDiff += totalDiff / itemCount;
      }
    }

    for (const w of Object.values(workerMap)) {
      if (w.ordersCount > 0) {
        w.avgWeightDiff = w.avgWeightDiff / w.ordersCount;
      }
    }

    return Object.values(workerMap).sort((a, b) => b.ordersCount - a.ordersCount);
  }

  // form1Only — лише калькуляції, де вся сировина і вся продукція у Ф1
  async getProduction(from: string, to: string, form1Only = false) {
    const allCalcs = await this.prisma.productionCalc.findMany({
      where: { createdAt: { gte: new Date(from), lte: new Date(to) } },
      include: { inputs: true, outputs: true },
    });
    const calcs = form1Only
      ? allCalcs.filter((c) => [...c.inputs, ...c.outputs].every((x) => x.form === Form.FORM_1))
      : allCalcs;

    const totalBatches = calcs.length;
    const avgYield =
      calcs.length > 0
        ? calcs.reduce((s, c) => {
            const inQty = c.inputs.reduce((si, i) => si + Number(i.quantity), 0);
            const outQty = Number(c.totalOutputQty);
            return s + (inQty > 0 ? (outQty / inQty) * 100 : 0);
          }, 0) / calcs.length
        : 0;

    const avgCostPerKg =
      calcs.length > 0
        ? calcs.reduce((s, c) => s + Number(c.costPerKg), 0) / calcs.length
        : 0;

    const byProduct: Record<
      string,
      { name: string; batches: number; totalInput: number; totalOutput: number; avgYield: number; avgCost: number }
    > = {};
    for (const calc of calcs) {
      for (const out of calc.outputs) {
        if (!byProduct[out.productName]) {
          byProduct[out.productName] = { name: out.productName, batches: 0, totalInput: 0, totalOutput: 0, avgYield: 0, avgCost: 0 };
        }
        const inQty = calc.inputs.reduce((s, i) => s + Number(i.quantity), 0);
        byProduct[out.productName].batches++;
        byProduct[out.productName].totalInput += inQty;
        byProduct[out.productName].totalOutput += Number(out.quantity);
        byProduct[out.productName].avgCost += Number(calc.costPerKg);
      }
    }
    const products = Object.values(byProduct).map((p) => ({
      ...p,
      avgYield: p.totalInput > 0 ? (p.totalOutput / p.totalInput) * 100 : 0,
      avgCost: p.batches > 0 ? p.avgCost / p.batches : 0,
    }));

    const byDate: Record<string, { date: string; yield: number; cost: number; count: number }> = {};
    for (const calc of calcs) {
      const date = new Date(calc.createdAt).toLocaleDateString('uk-UA', { day: '2-digit', month: '2-digit' });
      if (!byDate[date]) byDate[date] = { date, yield: 0, cost: 0, count: 0 };
      const inQty = calc.inputs.reduce((s, i) => s + Number(i.quantity), 0);
      const outQty = Number(calc.totalOutputQty);
      byDate[date].yield += inQty > 0 ? (outQty / inQty) * 100 : 0;
      byDate[date].cost += Number(calc.costPerKg);
      byDate[date].count++;
    }
    const chart = Object.values(byDate).map((d) => ({
      date: d.date,
      yield: d.count > 0 ? d.yield / d.count : 0,
      cost: d.count > 0 ? d.cost / d.count : 0,
    }));

    return { totalBatches, avgYield, avgCostPerKg, products, chart };
  }
}
