import { IsInt, IsOptional, IsString, Min } from 'class-validator';

export class CreateClientDto {
  @IsString()
  name: string; // назва супермаркету або клієнта

  @IsOptional()
  @IsString()
  edrpou?: string; // ЄДРПОУ — необов'язковий

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  contact?: string; // телефон або email контактної особи

  @IsOptional()
  @IsString()
  bankAccount?: string;

  @IsOptional()
  @IsString()
  groupId?: string;

  @IsOptional()
  @IsString()
  contractNumber?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  paymentDelayDays?: number | null;
}
