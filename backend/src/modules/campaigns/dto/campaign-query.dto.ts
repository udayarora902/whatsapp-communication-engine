import { ApiPropertyOptional } from '@nestjs/swagger';
import { CampaignRecipientStatus, CampaignStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export class ListCampaignsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: CampaignStatus })
  @IsOptional()
  @IsEnum(CampaignStatus)
  status?: CampaignStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  channelId?: string;

  @ApiPropertyOptional({ description: 'Case insensitive name search' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class ListRecipientsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: CampaignRecipientStatus })
  @IsOptional()
  @IsEnum(CampaignRecipientStatus)
  status?: CampaignRecipientStatus;
}
