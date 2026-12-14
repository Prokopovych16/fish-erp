import { Injectable, HttpException, HttpStatus, BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma.service';
import { Form } from '@prisma/client';
import { r2, removeVat } from '../../utils/finance';

interface InvoiceItemDto {
  productId: string;
  quantity: number;
  pricePerKg: number; // з ПДВ
  comment?: string;
}

interface CreateInvoiceDto {
  supplierId: string;
  invoiceNumber?: string;
  invoiceDate: string;
  warehouseId: string;
  form: Form;
  note?: string;
  fopId?: string | null;
  items: InvoiceItemDto[];
}

export interface SupplierPaymentDto {
  supplierId: string;
  amount: number; // від'ємна = виплата постачальнику, додатна = нарахування
  paymentDate: string;
  note?: string | null;
  fopId?: string | null;
  docNumber?: string | null;
  invoiceRef?: string | null;
}

// Фільтр за ФОПом: 'none' — без ФОПа; ФОП за замовчуванням включає ще й записи без ФОПа
// (як у клієнтів: старі записи до появи ФОПів належать основному).
async function buildFopWhere(prisma: PrismaService, fopId?: string) {
  if (!fopId) return { fop: null as any, where: {} };
  if (fopId === 'none') return { fop: null as any, where: { fopId: null } };
  const fop = await prisma.fop.findUnique({ where: { id: fopId } });
  if (!fop) throw new NotFoundException('ФОП не знайдено');
  return {
    fop,
    where: fop.isDefault ? { OR: [{ fopId: fop.id }, { fopId: null }] } : { fopId: fop.id },
  };
}

function calcTotals(items: InvoiceItemDto[]) {
  const totalWithVat = items.reduce(
    (s, i) => s + r2(i.quantity * i.pricePerKg),
    0,
  );
  const totalNoVat = Number((totalWithVat / 1.2).toFixed(2));
  const vat = Number((totalWithVat - totalNoVat).toFixed(2));
  return { totalWithVat: Number(totalWithVat.toFixed(2)), totalNoVat, vat };
}

@Injectable()
export class SupplierInvoicesService {
  constructor(private prisma: PrismaService) {}

  async findAll(params: { from?: string; to?: string; supplierId?: string; form?: string; fopId?: string }) {
    const { where: fopWhere } = await buildFopWhere(this.prisma, params.fopId);
    const where: any = { ...fopWhere };
    if (params.supplierId) where.supplierId = params.supplierId;
    if (params.form) where.form = params.form;
    if (params.from || params.to) {
      where.invoiceDate = {
        ...(params.from && { gte: new Date(params.from) }),
        ...(params.to && { lte: new Date(new Date(params.to).setHours(23, 59, 59)) }),
      };
    }
    const invoices = await this.prisma.supplierInvoice.findMany({
      where,
      include: {
        supplier: { select: { id: true, name: true } },
        fop: { select: { id: true, name: true } },
        warehouse: { select: { id: true, name: true } },
        items: { include: { product: { select: { name: true, unit: true } } } },
      },
      orderBy: [{ invoiceDate: 'desc' }, { createdAt: 'desc' }],
    });

    return invoices.map((inv) => {
      const totals = calcTotals(
        inv.items.map((i) => ({
          productId: i.productId,
          quantity: Number(i.quantity),
          pricePerKg: Number(i.pricePerKg),
        })),
      );
      return { ...inv, ...totals };
    });
  }

  async findOne(id: string) {
    const invoice = await this.prisma.supplierInvoice.findUnique({
      where: { id },
      include: {
        supplier: { select: { id: true, name: true } },
        warehouse: { select: { id: true, name: true } },
        items: { include: { product: { select: { name: true, unit: true } } } },
      },
    });
    if (!invoice) throw new HttpException('Накладну не знайдено', HttpStatus.NOT_FOUND);
    return invoice;
  }

  async create(dto: CreateInvoiceDto, createdById: string) {
    if (!dto.items?.length) throw new HttpException('Додайте хоча б одну позицію', HttpStatus.BAD_REQUEST);

    return this.prisma.$transaction(async (tx) => {
      const invoice = await tx.supplierInvoice.create({
        data: {
          supplierId: dto.supplierId,
          invoiceNumber: dto.invoiceNumber || null,
          invoiceDate: new Date(dto.invoiceDate),
          warehouseId: dto.warehouseId,
          form: dto.form,
          note: dto.note || null,
          fopId: dto.fopId || null,
          createdById,
          items: {
            create: dto.items.map((i) => ({
              productId: i.productId,
              quantity: i.quantity,
              pricePerKg: i.pricePerKg,
              comment: i.comment || null,
            })),
          },
        },
        include: { items: true },
      });

      // Кожна позиція накладної — окрема партія на складі + рух
      for (const item of dto.items) {
        await tx.stockItem.create({
          data: {
            warehouseId: dto.warehouseId,
            productId: item.productId,
            form: dto.form,
            quantity: item.quantity,
            pricePerKg: item.pricePerKg,
            supplierId: dto.supplierId,
            invoiceId: invoice.id,
            arrivedAt: new Date(dto.invoiceDate),
          },
        });
        await tx.stockMovement.create({
          data: {
            warehouseId: dto.warehouseId,
            productId: item.productId,
            type: 'IN',
            quantity: item.quantity,
            form: dto.form,
            pricePerKg: item.pricePerKg,
            supplierId: dto.supplierId,
            invoiceId: invoice.id,
            createdAt: new Date(dto.invoiceDate),
            note: item.comment || dto.note || (dto.invoiceNumber ? `Накладна №${dto.invoiceNumber}` : undefined),
          },
        });
      }

      return invoice;
    });
  }

  async update(id: string, dto: Partial<CreateInvoiceDto>, _userId: string) {
    const existing = await this.findOneOrFail(id);

    return this.prisma.$transaction(async (tx) => {
      // Якщо змінюються позиції — перевіряємо чи товар ще не використано
      if (dto.items) {
        const outMovements = await tx.stockMovement.count({
          where: { invoiceId: id, type: { not: 'IN' } },
        });
        // Також перевіряємо чи є OUT-рухи по складу після дати накладної
        const warehouseId = dto.warehouseId ?? existing.warehouseId;
        const productIds = dto.items.map((i) => i.productId);
        const outAfterInvoice = await tx.stockMovement.count({
          where: {
            warehouseId,
            productId: { in: productIds },
            type: 'OUT',
            createdAt: { gte: existing.invoiceDate },
          },
        });
        if (outMovements > 0 || outAfterInvoice > 0) {
          throw new HttpException(
            'Товари з цієї накладної вже були використані. Змінити позиції неможливо.',
            HttpStatus.CONFLICT,
          );
        }

        await tx.stockItem.deleteMany({ where: { invoiceId: id } });
        await tx.stockMovement.deleteMany({ where: { invoiceId: id } });
        await tx.supplierInvoiceItem.deleteMany({ where: { invoiceId: id } });

        const form = dto.form ?? existing.form;
        const supplierId = dto.supplierId ?? existing.supplierId;
        const invoiceDate = dto.invoiceDate ? new Date(dto.invoiceDate) : existing.invoiceDate;

        for (const item of dto.items) {
          await tx.supplierInvoiceItem.create({
            data: { invoiceId: id, productId: item.productId, quantity: item.quantity, pricePerKg: item.pricePerKg, comment: item.comment || null },
          });
          await tx.stockItem.create({
            data: {
              warehouseId, productId: item.productId, form,
              quantity: item.quantity, pricePerKg: item.pricePerKg,
              supplierId, invoiceId: id, arrivedAt: invoiceDate,
            },
          });
          await tx.stockMovement.create({
            data: {
              warehouseId, productId: item.productId, type: 'IN',
              quantity: item.quantity, form, pricePerKg: item.pricePerKg,
              supplierId, invoiceId: id,
              createdAt: invoiceDate,
              note: item.comment || undefined,
            },
          });
        }
      }

      return tx.supplierInvoice.update({
        where: { id },
        data: {
          ...(dto.supplierId !== undefined && { supplierId: dto.supplierId }),
          ...(dto.invoiceNumber !== undefined && { invoiceNumber: dto.invoiceNumber || null }),
          ...(dto.invoiceDate !== undefined && { invoiceDate: new Date(dto.invoiceDate) }),
          ...(dto.warehouseId !== undefined && { warehouseId: dto.warehouseId }),
          ...(dto.form !== undefined && { form: dto.form }),
          ...(dto.note !== undefined && { note: dto.note || null }),
          ...(dto.fopId !== undefined && { fopId: dto.fopId || null }),
        },
        include: {
          supplier: { select: { id: true, name: true } },
          items: { include: { product: { select: { name: true, unit: true } } } },
        },
      });
    });
  }

  async delete(id: string) {
    await this.findOneOrFail(id);
    await this.prisma.$transaction([
      this.prisma.stockMovement.deleteMany({ where: { invoiceId: id } }),
      this.prisma.stockItem.deleteMany({ where: { invoiceId: id } }),
      this.prisma.supplierInvoice.delete({ where: { id } }),
    ]);
  }

  async getRegistry(params: { from: string; to: string; supplierId?: string; form?: string; fopId?: string }) {
    const { fop, where: fopWhere } = await buildFopWhere(this.prisma, params.fopId);
    const where: any = {
      ...fopWhere,
      invoiceDate: {
        ...(params.from && { gte: new Date(params.from) }),
        ...(params.to && { lte: new Date(new Date(params.to).setHours(23, 59, 59)) }),
      },
      ...(params.supplierId && { supplierId: params.supplierId }),
      ...(params.form && { form: params.form }),
    };

    const invoices = await this.prisma.supplierInvoice.findMany({
      where,
      include: {
        supplier: { select: { name: true } },
        fop: { select: { name: true } },
        items: { select: { quantity: true, pricePerKg: true } },
      },
      orderBy: [{ invoiceNumber: 'asc' }, { invoiceDate: 'asc' }],
    });

    const rows = invoices.map((inv) => {
      const totals = calcTotals(
        inv.items.map((i) => ({ productId: '', quantity: Number(i.quantity), pricePerKg: Number(i.pricePerKg) })),
      );
      return {
        number: inv.invoiceNumber ?? '—',
        supplier: inv.supplier.name,
        fopName: inv.fop?.name ?? null,
        form: inv.form,
        totalNoVat: totals.totalNoVat,
        totalWithVat: totals.totalWithVat,
        vat: totals.vat,
        invoiceDate: inv.invoiceDate,
      };
    });

    const grandNoVat = Number(rows.reduce((s, r) => s + r.totalNoVat, 0).toFixed(2));
    const grandWithVat = Number(rows.reduce((s, r) => s + r.totalWithVat, 0).toFixed(2));
    const grandVat = Number((grandWithVat - grandNoVat).toFixed(2));

    return {
      rows, grandNoVat, grandWithVat, grandVat, from: params.from, to: params.to,
      fop: fop ? { name: fop.name, companyName: fop.companyName } : null,
      noFop: params.fopId === 'none',
    };
  }

  async getBudget(params: { from: string; to: string; form?: string }) {
    const dateFilter = {
      ...(params.from && { gte: new Date(params.from) }),
      ...(params.to && { lte: new Date(new Date(params.to).setHours(23, 59, 59)) }),
    };

    // ФОПи: основний першим. Записи без ФОПа належать основному (як у реєстрах і розрахунках).
    const fops = await this.prisma.fop.findMany({
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
      select: { id: true, name: true, companyName: true, isDefault: true },
    });
    const defaultFop = fops.find((f) => f.isDefault) ?? null;
    const NONE = 'none';
    const keyOf = (fopId: string | null) => fopId ?? defaultFop?.id ?? NONE;

    type Bucket = {
      sales: number; salesNoVat: number; ordersCount: number;
      purchases: number; purchasesNoVat: number; invoicesCount: number;
    };
    const buckets = new Map<string, Bucket>();
    const bucket = (key: string) => {
      let b = buckets.get(key);
      if (!b) {
        b = { sales: 0, salesNoVat: 0, ordersCount: 0, purchases: 0, purchasesNoVat: 0, invoicesCount: 0 };
        buckets.set(key, b);
      }
      return b;
    };

    // Закупівля — накладні постачальників (ціни в накладних постачальників уже з ПДВ)
    const purchaseInvoices = await this.prisma.supplierInvoice.findMany({
      where: {
        invoiceDate: dateFilter,
        ...(params.form && { form: params.form as Form }),
      },
      select: { fopId: true, items: { select: { quantity: true, pricePerKg: true } } },
    });
    for (const inv of purchaseInvoices) {
      const withVat = r2(inv.items.reduce((s, i) => s + r2(Number(i.quantity) * Number(i.pricePerKg)), 0));
      const b = bucket(keyOf(inv.fopId));
      b.purchases += withVat;
      b.purchasesNoVat += removeVat(withVat);
      b.invoicesCount += 1;
    }

    // Продажі — виконані заявки за датою накладної (як у накладній та розрахунках з клієнтами),
    // без виключених позицій; сума з ПДВ = r2(Σ r2(вага × ціна) × 1.2) — до копійки як у PDF
    const orders = await this.prisma.order.findMany({
      where: {
        status: 'DONE',
        deletedAt: null,
        ...(params.form && { form: params.form as Form }),
        OR: [
          { invoiceDate: dateFilter },
          { invoiceDate: null, completedAt: dateFilter },
          { invoiceDate: null, completedAt: null, createdAt: dateFilter },
        ],
      },
      select: {
        fopId: true,
        items: {
          where: { isExcluded: false },
          select: { actualWeight: true, plannedWeight: true, pricePerKg: true },
        },
      },
    });
    for (const ord of orders) {
      const noVat = r2(ord.items.reduce(
        (s, i) => s + r2(Number(i.actualWeight ?? i.plannedWeight) * Number(i.pricePerKg ?? 0)),
        0,
      ));
      const b = bucket(keyOf(ord.fopId));
      b.sales += r2(noVat * 1.2);
      b.salesNoVat += noVat;
      b.ordersCount += 1;
    }

    const finish = (b: Bucket) => {
      const sales = r2(b.sales);
      const salesNoVat = r2(b.salesNoVat);
      const purchases = r2(b.purchases);
      const purchasesNoVat = r2(b.purchasesNoVat);
      const salesVat = r2(sales - salesNoVat);
      const purchasesVat = r2(purchases - purchasesNoVat);
      return {
        sales, salesNoVat, salesVat, ordersCount: b.ordersCount,
        purchases, purchasesNoVat, purchasesVat, invoicesCount: b.invoicesCount,
        balance: r2(sales - purchases),
        vatDue: r2(salesVat - purchasesVat), // ПДВ до сплати (+) / до відшкодування (−)
        purchaseRatio: sales > 0 ? r2((purchases / sales) * 100) : null,
      };
    };
    const empty = (): Bucket => ({ sales: 0, salesNoVat: 0, ordersCount: 0, purchases: 0, purchasesNoVat: 0, invoicesCount: 0 });

    const byFop = fops.map((f) => ({
      fopId: f.id,
      name: f.name,
      companyName: f.companyName,
      isDefault: f.isDefault,
      ...finish(buckets.get(f.id) ?? empty()),
    }));
    if (buckets.has(NONE)) {
      byFop.push({ fopId: NONE, name: 'Без ФОПа', companyName: '', isDefault: false, ...finish(buckets.get(NONE)!) });
    }

    const all = empty();
    for (const b of buckets.values()) {
      all.sales += b.sales; all.salesNoVat += b.salesNoVat; all.ordersCount += b.ordersCount;
      all.purchases += b.purchases; all.purchasesNoVat += b.purchasesNoVat; all.invoicesCount += b.invoicesCount;
    }
    const total = finish(all);

    return {
      // зворотна сумісність
      totalSales: total.sales,
      totalPurchases: total.purchases,
      balance: total.balance,
      total,
      byFop,
      from: params.from,
      to: params.to,
      form: params.form || null,
    };
  }

  // ─── Розрахунок з постачальниками (лише Форма 1) ───────────────────────────
  // Баланс = накладні + коригування (виплати від'ємні): додатний — ми винні постачальнику.
  async getSettlements(params: { from: string; to: string; fopId?: string }) {
    const FORM = 'FORM_1' as const;
    const dateStart = new Date(params.from);
    const dateEnd = new Date(new Date(params.to).setHours(23, 59, 59, 999));
    const { where: fopWhere } = await buildFopWhere(this.prisma, params.fopId);

    const suppliers = await this.prisma.supplier.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      include: {
        supplierInvoices: {
          where: { form: FORM, ...fopWhere },
          include: { items: { select: { quantity: true, pricePerKg: true } } },
        },
        payments: {
          where: { ...fopWhere },
          orderBy: { paymentDate: 'asc' },
          include: { fop: { select: { name: true } } },
        },
      },
    });

    const results = suppliers.map((sup) => {
      const periodInvoices = sup.supplierInvoices.filter(
        (inv) => inv.invoiceDate >= dateStart && inv.invoiceDate <= dateEnd,
      );
      const periodPayments = sup.payments.filter(
        (p) => p.paymentDate >= dateStart && p.paymentDate <= dateEnd,
      );

      const calcInvoiceTotal = (inv: typeof sup.supplierInvoices[0]) =>
        inv.items.reduce((s, i) => s + r2(Number(i.quantity) * Number(i.pricePerKg)), 0);

      const periodInvoiced = r2(periodInvoices.reduce((s, inv) => s + calcInvoiceTotal(inv), 0));
      const periodAdjusted = r2(periodPayments.reduce((s, p) => s + Number(p.amount), 0));

      const allTimeInvoiced = sup.supplierInvoices.reduce((s, inv) => s + calcInvoiceTotal(inv), 0);
      const allTimeAdjusted = sup.payments.reduce((s, p) => s + Number(p.amount), 0);
      const balance = r2(allTimeInvoiced + allTimeAdjusted);

      const invoiceEvents = periodInvoices.map((inv) => ({
        type: 'invoice' as const,
        date: inv.invoiceDate.toISOString(),
        invoiceNumber: inv.invoiceNumber,
        amount: r2(calcInvoiceTotal(inv)),
        id: inv.id,
      }));
      const paymentEvents = periodPayments.map((p) => ({
        type: 'payment' as const,
        date: p.paymentDate.toISOString(),
        note: p.note,
        amount: Number(p.amount),
        id: p.id,
        paymentDate: p.paymentDate.toISOString(),
        fopId: p.fopId,
        fopName: p.fop?.name ?? null,
        docNumber: p.docNumber,
        invoiceRef: p.invoiceRef,
      }));
      const events = [...invoiceEvents, ...paymentEvents].sort(
        (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime(),
      );

      return {
        supplier: { id: sup.id, name: sup.name, type: sup.type },
        periodInvoiced,
        periodAdjusted,
        balance,
        events,
      };
    });

    return results.filter((r) => r.events.length > 0 || r.balance !== 0);
  }

  // ─── Акт звірки взаєморозрахунків з постачальником ──────────────────────────
  // Лише Форма 1, накладні — за датою накладної. Рядки — з нашого боку (покупця):
  // Кредит = надходження (накладні) і нарахування; Дебет = виплати постачальнику.
  // Сальдо = Дебет − Кредит: від'ємне — ми винні постачальнику, додатне — переплата.
  async getReconciliation(params: { supplierId: string; from: string; to: string; fopId?: string }) {
    if (!params.supplierId) throw new BadRequestException('Не вказано постачальника');
    if (!params.from || !params.to) throw new BadRequestException('Не вказано період');

    const supplier = await this.prisma.supplier.findUnique({ where: { id: params.supplierId } });
    if (!supplier) throw new NotFoundException('Постачальника не знайдено');
    const { fop, where: fopWhere } = await buildFopWhere(this.prisma, params.fopId);

    const fromDate = new Date(params.from + 'T00:00:00');
    const toDate = new Date(params.to + 'T23:59:59.999');

    const [invoices, payments] = await Promise.all([
      this.prisma.supplierInvoice.findMany({
        where: { supplierId: params.supplierId, form: Form.FORM_1, ...fopWhere },
        include: { items: { select: { quantity: true, pricePerKg: true } } },
      }),
      this.prisma.supplierPayment.findMany({ where: { supplierId: params.supplierId, ...fopWhere } }),
    ]);

    const fmt = (d: Date) => d.toLocaleDateString('uk-UA', { timeZone: 'Europe/Kyiv' });

    const entries = [
      ...invoices.map((inv) => {
        const total = r2(inv.items.reduce((s, i) => s + r2(Number(i.quantity) * Number(i.pricePerKg)), 0));
        const date = inv.invoiceDate;
        const num = inv.invoiceNumber ? `${inv.invoiceNumber} від ${fmt(date)}` : fmt(date);
        return {
          id: inv.id,
          date,
          document: `Надходження (${num})`,
          debit: 0,
          credit: total,
          kind: 'invoice' as const,
        };
      }),
      ...payments.map((p) => {
        const amount = Number(p.amount);
        const isPayment = amount < 0;
        const label = isPayment ? 'Оплата' : 'Коригування';
        const base = p.docNumber ? `${label} (${p.docNumber} від ${fmt(p.paymentDate)})` : `${label} (${fmt(p.paymentDate)})`;
        const doc = p.invoiceRef ? `${base} за накл. № ${p.invoiceRef}` : base;
        return {
          id: p.id,
          date: p.paymentDate,
          document: p.note ? `${doc}, ${p.note}` : doc,
          debit: isPayment ? r2(-amount) : 0,
          credit: isPayment ? 0 : r2(amount),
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
    ].sort((a, b) => a.date.getTime() - b.date.getTime() || (a.kind === 'invoice' ? -1 : 1));

    const before = entries.filter((e) => e.date < fromDate);
    const inPeriod = entries.filter((e) => e.date >= fromDate && e.date <= toDate);

    const openingBalance = r2(before.reduce((s, e) => s + e.debit - e.credit, 0));
    const turnoverDebit = r2(inPeriod.reduce((s, e) => s + e.debit, 0));
    const turnoverCredit = r2(inPeriod.reduce((s, e) => s + e.credit, 0));
    const closingBalance = r2(openingBalance + turnoverDebit - turnoverCredit);

    return {
      supplier: { id: supplier.id, name: supplier.name, edrpou: supplier.edrpou, type: supplier.type },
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

  async createPayment(dto: SupplierPaymentDto, userId: string) {
    if (!dto.supplierId) throw new BadRequestException('Не вказано постачальника');
    if (dto.amount === undefined || isNaN(Number(dto.amount))) throw new BadRequestException('Вкажіть суму');
    if (!dto.paymentDate) throw new BadRequestException('Вкажіть дату');
    return this.prisma.supplierPayment.create({
      data: {
        supplierId: dto.supplierId,
        amount: dto.amount,
        note: dto.note || null,
        paymentDate: new Date(dto.paymentDate),
        fopId: dto.fopId || null,
        docNumber: dto.docNumber || null,
        invoiceRef: dto.invoiceRef?.trim() || null,
        createdById: userId,
      },
    });
  }

  async updatePayment(id: string, dto: Partial<Omit<SupplierPaymentDto, 'supplierId'>>) {
    const existing = await this.prisma.supplierPayment.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Виплату не знайдено');
    return this.prisma.supplierPayment.update({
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

  async deletePayment(id: string) {
    await this.prisma.supplierPayment.delete({ where: { id } });
  }

  private async findOneOrFail(id: string) {
    const invoice = await this.prisma.supplierInvoice.findUnique({ where: { id } });
    if (!invoice) throw new HttpException('Накладну не знайдено', HttpStatus.NOT_FOUND);
    return invoice;
  }
}
