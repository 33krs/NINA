import { IsAccountId } from '../../common/is-account-id';
import { IsUUID } from 'class-validator';

export class ListWaitlistQueryDto {
  @IsAccountId()
  professionalId!: string;
}

export class AddWaitlistEntryDto extends ListWaitlistQueryDto {
  @IsUUID()
  patientId!: string;
}
