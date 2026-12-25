import { describe, expect, it } from '@jest/globals';
import {
  planDispatch,
  type DispatchItem,
  type RequestedItem,
  type Shelf,
} from './dispatch-plan';

const WAREHOUSE = 'central';
const lot = (
  id: string,
  medicationId: string,
  stock: number,
  expires = '2040-01-01',
  warehouseId = WAREHOUSE,
) => ({
  id,
  medicationId,
  warehouseId,
  lotNumber: id,
  expirationDate: new Date(expires),
  stock,
});
const item = (
  id: string,
  medicationId: string,
  pending: number,
  reservedQuantity = pending,
): DispatchItem => ({ id, medicationId, pending, reservedQuantity });
const take = (itemId: string, ...lots: [string, number][]): RequestedItem => ({
  itemId,
  lots: lots.map(([batchId, quantity]) => ({ batchId, quantity })),
});

describe('planning the dispatch of a prescription', () => {
  const batches = [
    lot('soon', 'a', 4, '2030-01-01'),
    lot('late', 'a', 10),
    lot('other', 'b', 10),
    lot('gone', 'a', 9, '2020-01-01'),
    lot('empty', 'a', 0),
    lot('elsewhere', 'a', 10, '2040-01-01', 'annex'),
  ];
  const items = [item('i1', 'a', 6), item('i2', 'b', 3)];
  const shelf = (reserved: Record<string, number> = { a: 6, b: 3 }): Shelf => ({
    warehouseId: WAREHOUSE,
    batches,
    stock: new Map(
      Object.entries(reserved).map(([medicationId, held]) => [
        medicationId,
        { eligible: medicationId === 'a' ? 24 : 10, reserved: held },
      ]),
    ),
    now: new Date('2026-12-25T12:00:00Z'),
  });
  const refusal = (code: string) =>
    expect.objectContaining({ response: expect.objectContaining({ code }) });

  it('takes the lots chosen, combined or not the first to expire', () => {
    const plan = planDispatch(
      items,
      [take('i1', ['late', 5], ['soon', 1]), take('i2', ['other', 3])],
      shelf(),
    );

    expect(plan).toEqual({
      lines: [
        { itemId: 'i1', batchId: 'late', quantity: 5 },
        { itemId: 'i1', batchId: 'soon', quantity: 1 },
        { itemId: 'i2', batchId: 'other', quantity: 3 },
      ],
      shortages: [],
      reservations: [
        { itemId: 'i1', reservedQuantity: 0 },
        { itemId: 'i2', reservedQuantity: 0 },
      ],
      complete: true,
    });
  });

  it('keeps what is not delivered pending and reserved, with its reason', () => {
    const plan = planDispatch(
      items,
      [
        { ...take('i1', ['soon', 2]), reason: 'PATIENT_HAS_TREATMENT' },
        { itemId: 'i2', lots: [], reason: 'OUT_OF_STOCK' },
      ],
      shelf(),
    );

    expect(plan.shortages).toEqual([
      { itemId: 'i1', reason: 'PATIENT_HAS_TREATMENT' },
      { itemId: 'i2', reason: 'OUT_OF_STOCK' },
    ]);
    expect(plan.reservations).toEqual([{ itemId: 'i1', reservedQuantity: 4 }]);
    expect(plan.complete).toBe(false);
  });

  it('asks nothing for an item with nothing pending', () => {
    const done = [item('i1', 'a', 2), item('i2', 'b', 0)];

    expect(
      planDispatch(done, [take('i1', ['soon', 2])], shelf()).complete,
    ).toBe(true);
    expect(
      planDispatch(done, [take('i1', ['soon', 2]), take('i2')], shelf())
        .shortages,
    ).toEqual([]);
  });

  it.each<[string, RequestedItem[], string]>([
    [
      'an item left out',
      [take('i1', ['late', 6])],
      'DISPENSING_REASON_REQUIRED',
    ],
    [
      'less than pending without a reason',
      [take('i1', ['late', 5]), take('i2', ['other', 3])],
      'DISPENSING_REASON_REQUIRED',
    ],
    [
      'a reason for what is delivered whole',
      [
        { ...take('i1', ['late', 6]), reason: 'OUT_OF_STOCK' },
        take('i2', ['other', 3]),
      ],
      'DISPENSING_REASON_NOT_EXPECTED',
    ],
    [
      'more than pending',
      [take('i1', ['late', 7]), take('i2', ['other', 3])],
      'DISPENSING_EXCEEDS_PENDING',
    ],
    [
      'an item of another prescription',
      [take('i1', ['late', 6]), take('i2', ['other', 3]), take('i9')],
      'PRESCRIPTION_ITEM_NOT_FOUND',
    ],
    ...['gone', 'empty', 'elsewhere', 'other', 'nowhere'].map(
      (batchId): [string, RequestedItem[], string] => [
        `the lot "${batchId}" for that item`,
        [take('i1', [batchId, 6]), take('i2', ['other', 3])],
        'LOT_NOT_AVAILABLE',
      ],
    ),
    [
      'more than a lot holds',
      [take('i1', ['soon', 6]), take('i2', ['other', 3])],
      'INSUFFICIENT_STOCK',
    ],
  ])('refuses %s', (_label, requested, code) => {
    expect(() => planDispatch(items, requested, shelf())).toThrow(
      refusal(code),
    );
  });

  it('never takes what is reserved for another prescription', () => {
    const whole = [take('i1', ['late', 6]), take('i2', ['other', 3])];

    // 24 units, 22 held by others and 6 by this one: only its own 6.
    expect(planDispatch(items, whole, shelf({ a: 28, b: 3 })).complete).toBe(
      true,
    );
    // Holding none, it may take only what nobody holds: 24 - 19 = 5.
    const unheld = [item('i1', 'a', 6, 0), items[1]];
    expect(() => planDispatch(unheld, whole, shelf({ a: 19, b: 3 }))).toThrow(
      refusal('STOCK_RESERVED'),
    );
    expect(planDispatch(unheld, whole, shelf({ a: 18, b: 3 })).complete).toBe(
      true,
    );
  });

  it('counts together two items of one article', () => {
    const twice = [item('i1', 'a', 3, 0), item('i2', 'a', 3, 0)];

    expect(() =>
      planDispatch(
        twice,
        [take('i1', ['soon', 3]), take('i2', ['soon', 3])],
        shelf({ a: 0 }),
      ),
    ).toThrow(refusal('INSUFFICIENT_STOCK'));
    expect(() =>
      planDispatch(
        twice,
        [take('i1', ['late', 3]), take('i2', ['late', 3])],
        shelf({ a: 19 }),
      ),
    ).toThrow(refusal('STOCK_RESERVED'));
  });

  describe('of an item delivered by periods', () => {
    // 20 pending, of which 6 are due now and 6 more come with the next one.
    const periodic = [{ ...item('i1', 'a', 20, 6), due: 6, upcoming: 6 }];
    const held = (a: number) => shelf({ a });
    const short = (units: number): RequestedItem => ({
      ...take('i1', ['soon', units]),
      reason: 'OUT_OF_STOCK',
    });

    it('delivers what is due, holding the delivery after', () => {
      const plan = planDispatch(periodic, [take('i1', ['late', 6])], held(6));

      expect(plan).toMatchObject({
        shortages: [],
        reservations: [{ itemId: 'i1', reservedQuantity: 6 }],
        complete: false,
      });
    });

    it.each<[string, RequestedItem, string]>([
      [
        'more than is due',
        take('i1', ['late', 7]),
        'DISPENSING_EXCEEDS_PENDING',
      ],
      [
        'less than is due without a reason',
        take('i1', ['late', 5]),
        'DISPENSING_REASON_REQUIRED',
      ],
      [
        'a reason for all that is due',
        { ...take('i1', ['late', 6]), reason: 'OUT_OF_STOCK' },
        'DISPENSING_REASON_NOT_EXPECTED',
      ],
    ])('refuses %s', (_label, asked, code) => {
      expect(() => planDispatch(periodic, [asked], held(6))).toThrow(
        refusal(code),
      );
    });

    it('says the limit is what is due, and what is pending otherwise', () => {
      const said = (items: DispatchItem[], asked: RequestedItem) => () =>
        planDispatch(items, [asked], held(6));
      const whole = [item('i1', 'a', 6)];

      expect(said(periodic, take('i1', ['late', 7]))).toThrow(
        'Requested quantity exceeds what is due',
      );
      expect(said(periodic, take('i1', ['late', 5]))).toThrow(
        'An item delivered below what is due needs a reason',
      );
      expect(said(whole, take('i1', ['late', 7]))).toThrow(
        'Requested quantity exceeds pending quantity',
      );
      expect(said(whole, take('i1', ['late', 5]))).toThrow(
        'An item delivered below what is pending needs a reason',
      );
    });

    it.each([
      ['what is short and the delivery after', 6, 8],
      ['only as much of them as is free', 20, 6],
      ['what it already held when nothing is free', 30, 2],
    ])('holds %s', (_label, reserved, holds) => {
      const plan = planDispatch(periodic, [short(4)], held(reserved));

      expect(plan.reservations).toEqual([
        { itemId: 'i1', reservedQuantity: holds },
      ]);
    });

    it('is complete only when nothing is left of the whole item', () => {
      const last = [{ ...item('i1', 'a', 2, 2), due: 2, upcoming: 0 }];

      expect(
        planDispatch(last, [take('i1', ['soon', 2])], held(2)),
      ).toMatchObject({
        reservations: [{ itemId: 'i1', reservedQuantity: 0 }],
        complete: true,
      });
    });
  });
});
