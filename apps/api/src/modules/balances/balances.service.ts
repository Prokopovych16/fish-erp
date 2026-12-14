import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Form } from '@prisma/client';
import { PrismaService } from '../../prisma.service';
import { r2 } from '../../utils/finance';

// Оборотно-сальдова відомість по контрагентах (лише Форма 1).
// Правила ті самі, що в актах звірки, щоб суми сходилися до копійки:
//  • клієнти (як рах. 361): Дебет = реалізація (з ПДВ) + нарахування, Кредит = оплати;
//    сальдо Дт — клієнт винен нам, Кт — переплата (аванс) клієнта;
//  • постачальники (як рах. 631, з нашого боку): Дебет = виплати, Кредит = надходження + нарахування;
//    сальдо Кт — ми винні постачальнику, Дт — наша переплата.

export interface BalanceRow {
  id: string;
  name: string;
  edrpou: string | null;
  isActive: boolean;
  openDebit: number;
  openCredit: number;
  turnDebit: number;
  turnCredit: number;
  closeDebit: number;
  closeCredit: number;
}

type Entry = { partyId: string; date: Date; debit: number; credit: number };

const ZERO_TOTALS = () => ({
  openDebit: 0, openCredit: 0, turnDebit: 0, turnCredit: 0, closeDebit: 0, closeCredit: 0,
});

@Injectable()
export class BalancesService {
  constructor(private prisma: PrismaService) {}

  // ФОП за замовчуванням включає ще й записи без ФОПа; 'none' — лише без ФОПа (як в актах звірки)
  private async fopWhere(fopId?: string) {
    if (!fopId) return { fop: null, where: {} as any };
    if (fopId === 'none') return { fop: null, where: { fopId: null } as any };
    const fop = await this.prisma.fop.findUnique({ where: { id: fopId } });
    if (!fop) throw new NotFoundException('ФОП не знайдено');
    return {
      fop,
      where: (fop.isDefault ? { OR: [{ fopId: fop.id }, { fopId: null }] } : { fopId: fop.id }) as any,
    };
  }

  async getBalances(params: { from: string; to: string; fopId?: string }) {
    if (!params.from || !params.to) throw new BadRequestException('Не вказано період');
    const fromDate = new Date(params.from + 'T00:00:00');
    const toDate = new Date(params.to + 'T23:59:59.999');
    if (isNaN(fromDate.getTime()) || isNaN(toDate.getTime())) throw new BadRequestException('Невірна дата');
    if (fromDate > toDate) throw new BadRequestException('Дата «від» пізніша за «до»');

    const { fop, where: fopWhere } = await this.fopWhere(params.fopId);

    const [orders, clientPayments, invoices, supplierPayments] = await Promise.all([
      this.prisma.order.findMany({
        where: { form: Form.FORM_1, status: 'DONE', deletedAt: null, ...fopWhere },
        select: {
          clientId: true, invoiceDate: true, completedAt: true, createdAt: true,
          items: { where: { isExcluded: false }, select: { actualWeight: true, plannedWeight: true, pricePerKg: true } },
        },
      }),
      this.prisma.clientPayment.findMany({
        where: { ...fopWhere },
        select: { clientId: true, amount: true, paymentDate: true },
      }),
      this.prisma.supplierInvoice.findMany({
        where: { form: Form.FORM_1, ...fopWhere },
        select: { supplierId: true, invoiceDate: true, items: { select: { quantity: true, pricePerKg: true } } },
      }),
      this.prisma.supplierPayment.findMany({
        where: { ...fopWhere },
        select: { supplierId: true, amount: true, paymentDate: true },
      }),
    ]);

    // ── Клієнти ──
    const clientEntries: Entry[] = [
      ...orders.map((o) => {
        const noVat = o.items.reduce(
          (s, i) => s + r2(Number(i.actualWeight ?? i.plannedWeight ?? 0) * Number(i.pricePerKg ?? 0)),
          0,
        );
        return {
          partyId: o.clientId,
          date: (o.invoiceDate ?? o.completedAt ?? o.createdAt) as Date,
          debit: r2(noVat * 1.2),
          credit: 0,
        };
      }),
      ...clientPayments.map((p) => {
        const amount = Number(p.amount);
        return {
          partyId: p.clientId,
          date: p.paymentDate,
          debit: amount < 0 ? 0 : r2(amount),
          credit: amount < 0 ? r2(-amount) : 0,
        };
      }),
    ];

    // ── Постачальники ──
    const supplierEntries: Entry[] = [
      ...invoices.map((inv) => ({
        partyId: inv.supplierId,
        date: inv.invoiceDate,
        debit: 0,
        credit: r2(inv.items.reduce((s, i) => s + r2(Number(i.quantity) * Number(i.pricePerKg)), 0)),
      })),
      ...supplierPayments.map((p) => {
        const amount = Number(p.amount);
        return {
          partyId: p.supplierId,
          date: p.paymentDate,
          debit: amount < 0 ? r2(-amount) : 0,
          credit: amount < 0 ? 0 : r2(amount),
        };
      }),
    ];

    const clientIds = [...new Set(clientEntries.map((e) => e.partyId))];
    const supplierIds = [...new Set(supplierEntries.map((e) => e.partyId))];
    const [clients, suppliers] = await Promise.all([
      this.prisma.client.findMany({
        where: { id: { in: clientIds } },
        select: { id: true, name: true, edrpou: true, isActive: true },
      }),
      this.prisma.supplier.findMany({
        where: { id: { in: supplierIds } },
        select: { id: true, name: true, edrpou: true, isActive: true },
      }),
    ]);

    const clientsSection = this.buildSection(clientEntries, clients, fromDate, toDate);
    const suppliersSection = this.buildSection(supplierEntries, suppliers, fromDate, toDate);

    // Зведення: що винні нам і що винні ми (на кінець періоду)
    const receivable = r2(clientsSection.totals.closeDebit + suppliersSection.totals.closeDebit);
    const payable = r2(clientsSection.totals.closeCredit + suppliersSection.totals.closeCredit);

    return {
      from: params.from,
      to: params.to,
      fop: fop ? { id: fop.id, name: fop.name, companyName: fop.companyName, edrpou: fop.edrpou } : null,
      fopFilter: params.fopId || null,
      clients: clientsSection,
      suppliers: suppliersSection,
      summary: {
        receivable, // дебіторська заборгованість (нам винні)
        payable,    // кредиторська заборгованість (ми винні)
        net: r2(receivable - payable),
      },
    };
  }

  private buildSection(
    entries: Entry[],
    parties: { id: string; name: string; edrpou: string | null; isActive: boolean }[],
    fromDate: Date,
    toDate: Date,
  ) {
    const acc = new Map<string, { open: number; turnDebit: number; turnCredit: number }>();
    for (const e of entries) {
      if (e.date > toDate) continue; // рухи після кінця періоду не враховуються
      const a = acc.get(e.partyId) ?? { open: 0, turnDebit: 0, turnCredit: 0 };
      if (e.date < fromDate) a.open += e.debit - e.credit;
      else { a.turnDebit += e.debit; a.turnCredit += e.credit; }
      acc.set(e.partyId, a);
    }

    const byId = new Map(parties.map((p) => [p.id, p]));
    const rows: BalanceRow[] = [];
    for (const [id, a] of acc) {
      const open = r2(a.open);
      const turnDebit = r2(a.turnDebit);
      const turnCredit = r2(a.turnCredit);
      const close = r2(open + turnDebit - turnCredit);
      if (!open && !turnDebit && !turnCredit && !close) continue;
      const p = byId.get(id);
      rows.push({
        id,
        name: p?.name ?? '—',
        edrpou: p?.edrpou ?? null,
        isActive: p?.isActive ?? false,
        openDebit: open > 0 ? open : 0,
        openCredit: open < 0 ? -open : 0,
        turnDebit,
        turnCredit,
        closeDebit: close > 0 ? close : 0,
        closeCredit: close < 0 ? -close : 0,
      });
    }
    rows.sort((x, y) => x.name.localeCompare(y.name, 'uk'));

    const totals = ZERO_TOTALS();
    for (const r of rows) {
      totals.openDebit += r.openDebit;
      totals.openCredit += r.openCredit;
      totals.turnDebit += r.turnDebit;
      totals.turnCredit += r.turnCredit;
      totals.closeDebit += r.closeDebit;
      totals.closeCredit += r.closeCredit;
    }
    (Object.keys(totals) as (keyof typeof totals)[]).forEach((k) => { totals[k] = r2(totals[k]); });

    return { rows, totals };
  }
}
