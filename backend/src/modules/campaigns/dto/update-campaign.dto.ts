import { PartialType } from '@nestjs/swagger';
import { CreateCampaignDto } from './create-campaign.dto';

// Every field is optional on update. Which statuses accept edits is decided by the state machine.
export class UpdateCampaignDto extends PartialType(CreateCampaignDto) {}
