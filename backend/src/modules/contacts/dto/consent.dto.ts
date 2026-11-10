import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export class ConsentChangeDto {
  @ApiProperty({ description: 'Where the consent came from, for example web_form, agent, import' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  source!: string;

  @ApiPropertyOptional({
    type: Object,
    description: 'Free-form proof such as form id, ip, message id',
  })
  @IsOptional()
  @IsObject()
  evidence?: Record<string, unknown>;
}

export class AddSuppressionDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  phone!: string;

  @ApiPropertyOptional({ default: 'manual' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  reason?: string;
}

export class ListSuppressionsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  search?: string;
}
