import { describe, expect, it } from '@jest/globals';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ListWaitlistQueryDto } from './waitlist.dto';

describe('account ids in requests', () => {
  const errors = (professionalId: string) =>
    validateSync(plainToInstance(ListWaitlistQueryDto, { professionalId }));

  it('accepts a hand-written id that is not an RFC UUID', () => {
    expect(errors('00000000-0000-0000-0000-000000000001')).toEqual([]);
  });

  it('refuses what is not shaped like an id', () => {
    expect(errors('someone')).toHaveLength(1);
  });
});
