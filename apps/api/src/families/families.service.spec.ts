import { NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { FamiliesService } from './families.service';

describe('FamiliesService', () => {
  const family = {
    id: 'family-id',
    code: 'FAM-001',
    address: '1 Main Street',
    socialRiskLevel: 2,
  };

  const prisma = {
    family: {
      create: jest.fn<() => Promise<unknown>>(),
      findMany: jest.fn<() => Promise<unknown>>(),
      findUnique: jest.fn<() => Promise<unknown>>(),
      update: jest.fn<() => Promise<unknown>>(),
      delete: jest.fn<() => Promise<unknown>>(),
    },
  };

  let service: FamiliesService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new FamiliesService(prisma as never);
  });

  it('creates a family and always stores it as simulated', async () => {
    prisma.family.create.mockResolvedValue(family);

    await expect(service.create(family)).resolves.toEqual(family);
    expect(prisma.family.create).toHaveBeenCalledWith({
      data: { ...family, isSimulated: true },
    });

    // The marker is never taken from the caller, even if a payload slips it in.
    await service.create({ ...family, isSimulated: false } as never);
    expect(prisma.family.create).toHaveBeenLastCalledWith({
      data: { ...family, isSimulated: true },
    });
  });

  it('lists only simulated families', async () => {
    prisma.family.findMany.mockResolvedValue([family]);

    await expect(service.findAll()).resolves.toEqual([family]);
    expect(prisma.family.findMany).toHaveBeenCalledWith({
      where: { isSimulated: true },
    });
  });

  it('treats a real or missing family as not found', async () => {
    prisma.family.findUnique.mockResolvedValue(null);

    await expect(service.findOne('missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.findOne('missing')).rejects.toMatchObject({
      response: { code: 'FAMILY_NOT_FOUND' },
    });
    expect(prisma.family.findUnique).toHaveBeenCalledWith({
      where: { id: 'missing', isSimulated: true },
    });
  });

  it('updates and deletes only a simulated family by id', async () => {
    prisma.family.findUnique.mockResolvedValue(family);
    prisma.family.update.mockResolvedValue(family);
    prisma.family.delete.mockResolvedValue(family);

    await expect(
      service.update('family-id', { address: '2 Main Street' }),
    ).resolves.toEqual(family);
    expect(prisma.family.update).toHaveBeenCalledWith({
      where: { id: 'family-id', isSimulated: true },
      data: { address: '2 Main Street', isSimulated: true },
    });

    // An update can never change the marker, even if a payload slips it in.
    await service.update('family-id', { isSimulated: false } as never);
    expect(prisma.family.update).toHaveBeenLastCalledWith({
      where: { id: 'family-id', isSimulated: true },
      data: { isSimulated: true },
    });
    await expect(service.remove('family-id')).resolves.toEqual(family);
    expect(prisma.family.delete).toHaveBeenCalledWith({
      where: { id: 'family-id', isSimulated: true },
    });
  });

  it('does not touch a real family on update or delete', async () => {
    prisma.family.findUnique.mockResolvedValue(null);

    await expect(
      service.update('real-id', { address: 'x' }),
    ).rejects.toMatchObject({ response: { code: 'FAMILY_NOT_FOUND' } });
    await expect(service.remove('real-id')).rejects.toMatchObject({
      response: { code: 'FAMILY_NOT_FOUND' },
    });
    expect(prisma.family.update).not.toHaveBeenCalled();
    expect(prisma.family.delete).not.toHaveBeenCalled();
  });
});
