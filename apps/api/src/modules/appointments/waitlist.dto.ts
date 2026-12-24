import { IsUUID } from 'class-validator';

export class ListWaitlistQueryDto {
  @IsUUID()
  professionalId!: string;
}

export class AddWaitlistEntryDto extends ListWaitlistQueryDto {
  @IsUUID()
  patientId!: string;
}
