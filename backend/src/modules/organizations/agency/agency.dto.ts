import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';

export class CreateClientOrganizationDto {
  @ApiProperty()
  @IsString()
  @Length(2, 120)
  name!: string;

  @ApiPropertyOptional({ example: 'Asia/Kolkata' })
  @IsOptional()
  @IsString()
  @Length(2, 64)
  timezone?: string;

  @ApiPropertyOptional({ example: 'IN' })
  @IsOptional()
  @Matches(/^[A-Z]{2}$/)
  country?: string;
}

export class DetachClientDto {
  @ApiPropertyOptional({
    description: 'Active member of the client who becomes owner when the client has none',
  })
  @IsOptional()
  @IsUUID()
  newOwnerUserId?: string;
}
