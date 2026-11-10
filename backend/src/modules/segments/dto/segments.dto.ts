import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import {
  MAX_RULE_CONDITIONS,
  RULE_COMBINATORS,
  RULE_FIELDS,
  RULE_OPERATORS,
  RuleCombinator,
  RuleField,
  RuleOperator,
  RuleValue,
} from '../rules/segment-rule.types';

// The class-validator layer checks shape and enums. Field and operator compatibility, value types,
// nesting depth and the condition budget are checked by validateSegmentRules in the service.
export class RuleConditionDto {
  @ApiProperty({ enum: RULE_FIELDS })
  @IsIn(RULE_FIELDS)
  field!: RuleField;

  @ApiPropertyOptional({ description: 'Required when field is attribute' })
  @IsOptional()
  @IsString()
  @Matches(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/)
  attributeKey?: string;

  @ApiProperty({ enum: RULE_OPERATORS })
  @IsIn(RULE_OPERATORS)
  operator!: RuleOperator;

  @ApiPropertyOptional({ description: 'Scalar, array for in/not_in/between, omitted for is_set' })
  @IsOptional()
  value?: RuleValue;
}

export class RuleGroupDto {
  @ApiProperty({ enum: RULE_COMBINATORS })
  @IsIn(RULE_COMBINATORS)
  combinator!: RuleCombinator;

  @ApiProperty({ type: [RuleConditionDto] })
  @IsArray()
  @ArrayMaxSize(MAX_RULE_CONDITIONS)
  @ValidateNested({ each: true })
  @Type(() => RuleConditionDto)
  conditions!: RuleConditionDto[];

  @ApiPropertyOptional({ type: [RuleGroupDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => RuleGroupDto)
  groups?: RuleGroupDto[];
}

export class CreateSegmentDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({ type: RuleGroupDto })
  @IsObject()
  @ValidateNested()
  @Type(() => RuleGroupDto)
  rules!: RuleGroupDto;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isDynamic?: boolean;
}

export class UpdateSegmentDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ type: RuleGroupDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => RuleGroupDto)
  rules?: RuleGroupDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isDynamic?: boolean;
}

export class PreviewSegmentDto {
  @ApiProperty({ type: RuleGroupDto })
  @IsObject()
  @ValidateNested()
  @Type(() => RuleGroupDto)
  rules!: RuleGroupDto;
}

export class ListSegmentsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class SegmentContactsQueryDto extends PaginationQueryDto {}
