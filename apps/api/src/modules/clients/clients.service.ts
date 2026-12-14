import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma.service';
import { CreateClientDto } from './dto/create-client.dto';
import { UpdateClientDto } from './dto/update-client.dto';
import { UpsertPricesDto } from './dto/upsert-price.dto';
import { Form } from '@prisma/client';

@Injectable()
export class ClientsService {
  constructor(private prisma: PrismaService) {}

  // ─── Groups ───────────────────────────────────────────────────
  async findAllGroups() {
    return this.prisma.clientGroup.findMany({ orderBy: { name: 'asc' } });
  }

  async createGroup(dto: { name: string }) {
    return this.prisma.clientGroup.create({ data: dto });
  }

  async updateGroup(id: string, dto: { name: string }) {
    return this.prisma.clientGroup.update({ where: { id }, data: dto });
  }

  async deleteGroup(id: string) {
    // від'єднуємо клієнтів перед видаленням
    await this.prisma.client.updateMany({ where: { groupId: id }, data: { groupId: null } });
    return this.prisma.clientGroup.delete({ where: { id } });
  }

  // Отримати всіх клієнтів
  async findAll() {
    return this.prisma.client.findMany({
      orderBy: { name: 'asc' },
      include: { group: true },
    });
  }

  // Отримати одного клієнта з його прайсами
  async findOne(id: string, form?: Form) {
    const client = await this.prisma.client.findUnique({
      where: { id },
      include: {
        prices: {
          ...(form && { where: { form } }), // інспектор — лише ціни Ф1
          include: {
            product: true, // підтягуємо дані продукту до кожного прайсу
          },
        },
      },
    });

    if (!client) throw new NotFoundException('Клієнта не знайдено');
    return client;
  }

  // Створити клієнта
  async create(dto: CreateClientDto) {
    return this.prisma.client.create({ data: dto });
  }

  // Оновити дані клієнта
  async update(id: string, dto: UpdateClientDto) {
    await this.findOneOrFail(id);
    return this.prisma.client.update({ where: { id }, data: dto });
  }

  // Активувати / деактивувати клієнта
  async toggle(id: string) {
    const client = await this.findOneOrFail(id);
    return this.prisma.client.update({
      where: { id },
      data: { isActive: !client.isActive },
    });
  }

  // Отримати прайс клієнта — можна фільтрувати по формі
  async getPrices(id: string, form?: Form) {
    await this.findOneOrFail(id);

    return this.prisma.clientPrice.findMany({
      where: {
        clientId: id,
        // якщо form передано — фільтруємо, якщо ні — повертаємо всі
        ...(form && { form }),
      },
      include: {
        product: true, // назва і одиниця виміру продукту
      },
      orderBy: { product: { name: 'asc' } },
    });
  }

  // Зберегти ціни клієнта
  // upsert = update + insert — якщо запис є то оновлює, якщо немає то створює
  async upsertPrices(id: string, dto: UpsertPricesDto) {
    await this.findOneOrFail(id);

    // Виконуємо всі операції в одній транзакції
    // якщо щось впаде — всі зміни відкочуються
    const operations = dto.prices.map((item) =>
      this.prisma.clientPrice.upsert({
        where: {
          clientId_productId_form: {
            clientId: id,
            productId: item.productId,
            form: item.form,
          },
        },
        update: { price: item.price },
        create: {
          clientId: id,
          productId: item.productId,
          price: item.price,
          form: item.form,
        },
      }),
    );

    await this.prisma.$transaction(operations);
    return { message: 'Ціни збережено' };
  }

  async bulkUpsertPrices(dto: {
    clientIds: string[];
    prices: { productId: string; price: number; form: string }[];
  }) {
    const operations = dto.clientIds.flatMap((clientId) =>
      dto.prices.map((item) =>
        this.prisma.clientPrice.upsert({
          where: {
            clientId_productId_form: {
              clientId,
              productId: item.productId,
              form: item.form as any,
            },
          },
          update: { price: item.price },
          create: {
            clientId,
            productId: item.productId,
            price: item.price,
            form: item.form as any,
          },
        }),
      ),
    );

    await this.prisma.$transaction(operations);
    return { message: 'Ціни оновлено', clientsCount: dto.clientIds.length };
  }

  // Копіювання всього прайсу: від клієнта (форма) → до клієнтів (форма).
  // mode 'merge' — додати/оновити ціни; 'replace' — прайс цільової форми стає точною копією
  // (ціни на товари, яких немає в джерелі, видаляються).
  async copyPrices(dto: {
    sourceClientId: string;
    sourceForm: string;
    targetClientIds: string[];
    targetForm: string;
    mode?: 'merge' | 'replace';
  }) {
    const forms = ['FORM_1', 'FORM_2'];
    if (!dto.sourceClientId) throw new BadRequestException('Оберіть клієнта-джерело');
    if (!forms.includes(dto.sourceForm) || !forms.includes(dto.targetForm)) {
      throw new BadRequestException('Невірна форма');
    }
    const targets = [...new Set(dto.targetClientIds ?? [])].filter(
      // той самий клієнт — лише якщо копіюємо між різними формами
      (id) => id !== dto.sourceClientId || dto.sourceForm !== dto.targetForm,
    );
    if (!targets.length) throw new BadRequestException('Оберіть, кому копіювати прайс');

    const source = await this.prisma.clientPrice.findMany({
      where: { clientId: dto.sourceClientId, form: dto.sourceForm as any },
      select: { productId: true, price: true },
    });
    if (!source.length) throw new BadRequestException('У клієнта-джерела немає цін для обраної форми');

    const existing = await this.prisma.client.count({ where: { id: { in: targets } } });
    if (existing !== targets.length) throw new NotFoundException('Клієнта не знайдено');

    const productIds = source.map((p) => p.productId);
    const ops = targets.flatMap((clientId) => [
      ...(dto.mode === 'replace'
        ? [this.prisma.clientPrice.deleteMany({
            where: { clientId, form: dto.targetForm as any, productId: { notIn: productIds } },
          })]
        : []),
      ...source.map((p) =>
        this.prisma.clientPrice.upsert({
          where: { clientId_productId_form: { clientId, productId: p.productId, form: dto.targetForm as any } },
          update: { price: p.price },
          create: { clientId, productId: p.productId, price: p.price, form: dto.targetForm as any },
        }),
      ),
    ]);
    await this.prisma.$transaction(ops);
    return { message: 'Прайс скопійовано', clientsCount: targets.length, pricesCount: source.length };
  }

  async deletePrice(clientId: string, productId: string, form: string) {
    return this.prisma.clientPrice.deleteMany({
      where: { clientId, productId, form: form as any },
    });
  }

  private async findOneOrFail(id: string) {
    const client = await this.prisma.client.findUnique({ where: { id } });
    if (!client) throw new NotFoundException('Клієнта не знайдено');
    return client;
  }

  async getDeliveryPoints(clientId: string) {
    return this.prisma.deliveryPoint.findMany({
      where: { clientId, isActive: true },
      orderBy: { name: 'asc' },
    });
  }

  async createDeliveryPoint(
    clientId: string,
    dto: { name: string; address?: string },
  ) {
    return this.prisma.deliveryPoint.create({
      data: { clientId, name: dto.name, address: dto.address },
    });
  }

  async updateDeliveryPoint(
    pointId: string,
    dto: { name?: string; address?: string },
  ) {
    return this.prisma.deliveryPoint.update({
      where: { id: pointId },
      data: dto,
    });
  }

  async toggleDeliveryPoint(pointId: string) {
    const point = await this.prisma.deliveryPoint.findUnique({
      where: { id: pointId },
    });
    return this.prisma.deliveryPoint.update({
      where: { id: pointId },
      data: { isActive: !point!.isActive },
    });
  }
}
