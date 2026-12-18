import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { MAX_UNITS_PER_PURCHASE } from '../../../../domain/value-objects/quantity';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** Letters (any language), spaces and a few name punctuation marks. */
const PERSON_NAME = /^[\p{L} .'-]+$/u;
/** Printable text without angle brackets or control characters. */
const SAFE_TEXT = /^[^<>\p{Cc}]+$/u;
const PHONE = /^\+?\d{7,15}$/;

export class CreateCustomerDto {
  @ApiProperty({ example: 'Ana Gómez' })
  @Transform(trim)
  @IsString()
  @Length(3, 120)
  @Matches(PERSON_NAME, { message: 'fullName contains invalid characters' })
  fullName: string;

  @ApiProperty({ example: 'ana@example.com' })
  @Transform(trim)
  @IsEmail()
  @MaxLength(254)
  email: string;

  @ApiProperty({ example: '3001234567' })
  @Transform(trim)
  @Matches(PHONE, { message: 'phone must have 7 to 15 digits' })
  phone: string;
}

export class ShippingDto {
  @ApiProperty({ example: 'Ana Gómez' })
  @Transform(trim)
  @IsString()
  @Length(3, 120)
  @Matches(PERSON_NAME, { message: 'recipientName contains invalid characters' })
  recipientName: string;

  @ApiProperty({ example: 'Calle 10 # 43-12, apto 301' })
  @Transform(trim)
  @IsString()
  @Length(5, 200)
  @Matches(SAFE_TEXT, { message: 'address contains invalid characters' })
  address: string;

  @ApiProperty({ example: 'Medellín' })
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  @Matches(SAFE_TEXT, { message: 'city contains invalid characters' })
  city: string;

  @ApiProperty({ example: 'Antioquia' })
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  @Matches(SAFE_TEXT, { message: 'department contains invalid characters' })
  department: string;

  @ApiPropertyOptional({ example: '050021', description: 'Colombian postal code (6 digits)' })
  @IsOptional()
  @Transform(trim)
  @Matches(/^\d{6}$/, { message: 'postalCode must have 6 digits' })
  postalCode?: string;

  @ApiProperty({ example: '3001234567' })
  @Transform(trim)
  @Matches(PHONE, { message: 'phone must have 7 to 15 digits' })
  phone: string;
}

export class CreateTransactionDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  productId: string;

  @ApiProperty({ format: 'uuid', description: 'Id returned by POST /api/customers' })
  @IsUUID()
  customerId: string;

  @ApiProperty({ minimum: 1, maximum: MAX_UNITS_PER_PURCHASE, example: 1 })
  @IsInt()
  @Min(1)
  @Max(MAX_UNITS_PER_PURCHASE)
  quantity: number;

  @ApiProperty({ type: ShippingDto })
  @ValidateNested()
  @Type(() => ShippingDto)
  shipping: ShippingDto;
}

export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
