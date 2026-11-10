import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BillingInterval } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class ChangePlanDto {
  @ApiProperty({ example: 'growth' })
  @IsString()
  @MaxLength(40)
  planKey!: string;

  @ApiProperty({ enum: BillingInterval })
  @IsEnum(BillingInterval)
  billingInterval!: BillingInterval;
}

export class CancelSubscriptionDto {
  @ApiProperty({
    description: 'True keeps access until the period ends, false cancels immediately',
  })
  @IsBoolean()
  atPeriodEnd!: boolean;
}

export class CheckoutDto {
  @ApiProperty({ example: 'growth' })
  @IsString()
  @MaxLength(40)
  planKey!: string;

  @ApiProperty({ enum: BillingInterval })
  @IsEnum(BillingInterval)
  billingInterval!: BillingInterval;

  @ApiPropertyOptional({ enum: ['mock', 'razorpay', 'stripe'] })
  @IsOptional()
  @IsIn(['mock', 'razorpay', 'stripe'])
  provider?: 'mock' | 'razorpay' | 'stripe';
}

export class UsageQueryDto {
  @ApiPropertyOptional({
    example: '2026-11',
    description: 'UTC month, defaults to the current month',
  })
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  period?: string;
}

export class UsageHistoryQueryDto {
  @ApiPropertyOptional({ default: 6, minimum: 1, maximum: 24 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(24)
  months = 6;
}

export class UpdateTaxDetailsDto {
  @ApiPropertyOptional({
    example: '29ABCDE1234F1Z5',
    description: 'GSTIN of the customer, null to clear',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/)
  gstin?: string | null;

  @ApiProperty({ example: 'KA', description: 'Two letter Indian state code (place of supply)' })
  @IsString()
  @Matches(/^[A-Z]{2}$/)
  state!: string;
}
