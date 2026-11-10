import { ApiPropertyOptional } from '@nestjs/swagger';
import { DataRequestStatus, DataRequestType } from '@prisma/client';
import { IsEnum, IsOptional, IsUUID } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export class ListPrivacyRequestsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: DataRequestType })
  @IsOptional()
  @IsEnum(DataRequestType)
  type?: DataRequestType;

  @ApiPropertyOptional({ enum: DataRequestStatus })
  @IsOptional()
  @IsEnum(DataRequestStatus)
  status?: DataRequestStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  contactId?: string;
}

export interface PrivacyRequestView {
  id: string;
  type: DataRequestType;
  status: DataRequestStatus;
  contactId: string | null;
  requestedById: string | null;
  error: string | null;
  hasResult: boolean;
  createdAt: Date;
  completedAt: Date | null;
  downloadUrl?: string;
  downloadExpiresAt?: string;
}
