import {
  IsString,
  IsOptional,
  IsArray,
  ValidateNested,
  IsNumber,
  Min,
  MaxLength,
} from 'class-validator';
import { Type } from 'class-transformer';

class UpdateOrderItemDto {
  @IsOptional()
  @IsString()
  id?: string;

  @IsString()
  productId: string;

  @IsNumber()
  @Min(0)
  plannedWeight: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  actualWeight?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  returnedWeight?: number;

  @IsOptional()
  @IsString()
  displayUnit?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  pricePerKg?: number;
}

export class UpdateOrderDto {
  @IsOptional()
  @IsString()
  clientId?: string;

  @IsOptional()
  @IsNumber()
  numberForm?: number;

  @IsOptional()
  @IsString()
  driverName?: string;

  @IsOptional()
  @IsString()
  carNumber?: string;

  @IsOptional()
  @IsString()
  deliveryAddress?: string;

  @IsOptional()
  @IsString()
  deliveryPointId?: string;

  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsString()
  plannedDate?: string;

  @IsOptional()
  @IsString()
  invoiceDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  numberSuffix?: string;

  @IsOptional()
  @IsOptional()
  @IsString()
  fopId?: string | null;

  @IsOptional()
  @IsString()
  carrierId?: string | null;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateOrderItemDto)
  items?: UpdateOrderItemDto[];
}
