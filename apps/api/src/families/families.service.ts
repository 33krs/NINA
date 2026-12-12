import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ApiErrorCode, apiError } from '../common/api-error';
import { CreateFamilyDto } from './dto/create-family.dto';
import { UpdateFamilyDto } from './dto/update-family.dto';

// Every role works only with simulated families; real families behave as absent.
const SIMULATED = { isSimulated: true } as const;

@Injectable()
export class FamiliesService {
  constructor(private readonly prisma: PrismaService) {}

  create(input: CreateFamilyDto) {
    return this.prisma.family.create({ data: { ...input, ...SIMULATED } });
  }

  findAll() {
    return this.prisma.family.findMany({ where: SIMULATED });
  }

  async findOne(id: string) {
    const family = await this.prisma.family.findUnique({
      where: { id, ...SIMULATED },
    });
    if (!family) {
      throw new NotFoundException(
        apiError(
          ApiErrorCode.FAMILY_NOT_FOUND,
          `Family with id ${id} was not found`,
        ),
      );
    }
    return family;
  }

  async update(id: string, input: UpdateFamilyDto) {
    await this.findOne(id);
    return this.prisma.family.update({
      where: { id, ...SIMULATED },
      data: { ...input, ...SIMULATED },
    });
  }

  async remove(id: string) {
    await this.findOne(id);
    return this.prisma.family.delete({ where: { id, ...SIMULATED } });
  }
}
