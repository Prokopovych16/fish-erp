import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma.service';

type CarrierDto = { name?: string; edrpou?: string | null; isDefault?: boolean };

@Injectable()
export class CarriersService {
  constructor(private prisma: PrismaService) {}

  findAll() {
    return this.prisma.carrier.findMany({
      orderBy: [{ isDefault: 'desc' }, { isActive: 'desc' }, { name: 'asc' }],
    });
  }

  getDefault() {
    return this.prisma.carrier.findFirst({ where: { isDefault: true, isActive: true } });
  }

  async create(dto: CarrierDto) {
    const name = dto.name?.trim();
    if (!name) throw new BadRequestException('Вкажіть назву перевізника');
    return this.prisma.$transaction(async (tx) => {
      // Перший перевізник автоматично стає перевізником за замовчуванням
      const hasDefault = await tx.carrier.count({ where: { isDefault: true } });
      const isDefault = !!dto.isDefault || hasDefault === 0;
      if (isDefault) await tx.carrier.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
      return tx.carrier.create({
        data: { name, edrpou: dto.edrpou?.trim() || null, isDefault },
      });
    });
  }

  async update(id: string, dto: CarrierDto) {
    const carrier = await this.prisma.carrier.findUnique({ where: { id } });
    if (!carrier) throw new NotFoundException('Перевізника не знайдено');
    if (dto.name !== undefined && !dto.name.trim()) throw new BadRequestException('Вкажіть назву перевізника');
    return this.prisma.carrier.update({
      where: { id },
      data: {
        ...(dto.name !== undefined && { name: dto.name.trim() }),
        ...(dto.edrpou !== undefined && { edrpou: dto.edrpou?.trim() || null }),
      },
    });
  }

  // Встановити перевізника за замовчуванням (лише один)
  async setDefault(id: string) {
    const carrier = await this.prisma.carrier.findUnique({ where: { id } });
    if (!carrier) throw new NotFoundException('Перевізника не знайдено');
    return this.prisma.$transaction(async (tx) => {
      await tx.carrier.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
      return tx.carrier.update({ where: { id }, data: { isDefault: true, isActive: true } });
    });
  }

  async toggle(id: string) {
    const c = await this.prisma.carrier.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Перевізника не знайдено');
    // Деактивований перевізник не може лишатися за замовчуванням
    return this.prisma.carrier.update({
      where: { id },
      data: { isActive: !c.isActive, ...(c.isActive && { isDefault: false }) },
    });
  }
}
