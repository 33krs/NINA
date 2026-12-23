import { IsString, IsUUID, Matches, MaxLength } from 'class-validator';

export class ListWaitlistQueryDto {
  @IsString()
  @Matches(/\S/)
  @MaxLength(128)
  professionalId!: string;
}

export class AddWaitlistEntryDto extends ListWaitlistQueryDto {
  @IsUUID()
  patientId!: string;
}
