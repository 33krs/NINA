const assert = require('node:assert/strict');
const test = require('node:test');
const { observedWaiters } = require('./verify-pharmacy-contention.cjs');
const {
  assertPrescriptionCollision,
} = require('./verify-pharmacy-contention.cjs');

test('collision assertion rejects a generic service rejection', () => {
  assert.throws(() =>
    assertPrescriptionCollision(new Error('Insufficient stock')),
  );
});

test('collision assertion rejects uniqueness from a different model', () => {
  assert.throws(() =>
    assertPrescriptionCollision(
      Object.assign(new Error('Synthetic'), {
        code: 'P2002',
        meta: { modelName: 'Batch', target: ['stock'] },
      }),
    ),
  );
});

function collisionError(change = {}) {
  const { Prisma } = require('@prisma/client');
  return new Prisma.PrismaClientKnownRequestError('Synthetic', {
    clientVersion: 'test',
    code: 'P2002',
    meta: { modelName: 'PrescriptionDispensing', target: ['id'] },
    ...change,
  });
}

test('accepts the exact observed native event-ID constraint metadata', () => {
  assert.doesNotThrow(() => assertPrescriptionCollision(collisionError()));
});

test('rejects a plain Error impersonating otherwise correct constraint metadata', () => {
  assert.throws(() =>
    assertPrescriptionCollision(
      Object.assign(new Error('Synthetic'), {
        code: 'P2002',
        meta: { modelName: 'PrescriptionDispensing', target: ['id'] },
      }),
    ),
  );
});

for (const [name, change] of [
  ['transaction failure code', { code: 'P2034' }],
  ['missing metadata', { meta: undefined }],
  ['wrong model', { meta: { modelName: 'Batch', target: ['id'] } }],
  [
    'wrong target',
    {
      meta: { modelName: 'PrescriptionDispensing', target: ['prescriptionId'] },
    },
  ],
  [
    'extra target',
    {
      meta: {
        modelName: 'PrescriptionDispensing',
        target: ['id', 'prescriptionId'],
      },
    },
  ],
  [
    'string target instead of the observed array',
    { meta: { modelName: 'PrescriptionDispensing', target: 'id' } },
  ],
]) {
  test(`collision assertion rejects ${name}`, () => {
    assert.throws(() => assertPrescriptionCollision(collisionError(change)));
  });
}

const identities = [1, 2, 3].map((pid) => ({ pid, started: `start-${pid}` }));
function rows() {
  return identities.map((identity, index) => ({
    ...identity,
    state: 'active',
    wait: 'Lock',
    query: 'SELECT "id" FROM "Prescription" WHERE "id" = $1 FOR UPDATE',
    blockers: index ? [1] : [],
  }));
}

test('observes both exact writer identities blocked by the held backend', () => {
  assert.equal(observedWaiters(rows(), identities, 'Prescription'), true);
});

test('accepts a soft queue through the peer writer', () => {
  const snapshot = rows();
  snapshot[2].blockers = [2];
  assert.equal(observedWaiters(snapshot, identities, 'Prescription'), true);
});

// One writer holds the article and waits for the batch; the other waits for it.
function batchRows([first, second] = [1, 2]) {
  const snapshot = rows();
  snapshot[first].query = 'SELECT b."id" FROM "Batch" b FOR UPDATE OF b';
  snapshot[second].query =
    'SELECT 1 AS "locked" FROM pg_advisory_xact_lock(hashtextextended($1, 0))';
  snapshot[second].blockers = [snapshot[first].pid];
  return snapshot;
}

test('observes one writer on the shared batch and its peer on the article, in either order', () => {
  for (const order of [
    [1, 2],
    [2, 1],
  ]) {
    assert.equal(observedWaiters(batchRows(order), identities, 'Batch'), true);
    assert.equal(
      observedWaiters(batchRows(order), identities, 'Prescription'),
      false,
    );
  }
});

for (const [name, change] of [
  [
    'both writers on the batch, without the article lock',
    (snapshot) => {
      snapshot[2].query = snapshot[1].query;
      snapshot[2].blockers = [1];
    },
  ],
  [
    'both writers on the article',
    (snapshot) => {
      snapshot[1].query = snapshot[2].query;
    },
  ],
  [
    'an article held by the blocker instead of the peer',
    (snapshot) => (snapshot[2].blockers = [1]),
  ],
  [
    'an article also held by an unrelated backend',
    (snapshot) => snapshot[2].blockers.push(99),
  ],
  [
    'a batch held by an unrelated backend',
    (snapshot) => (snapshot[1].blockers = [99]),
  ],
  ['a peer that is not waiting', (snapshot) => (snapshot[2].wait = 'Client')],
]) {
  test(`rejects a batch race with ${name}`, () => {
    const snapshot = batchRows();
    change(snapshot);
    assert.equal(observedWaiters(snapshot, identities, 'Batch'), false);
  });
}

test('rejects unknown tables and duplicate expected identities', () => {
  assert.equal(observedWaiters(rows(), identities, 'Patient'), false);
  assert.equal(
    observedWaiters(
      rows(),
      [identities[0], identities[1], identities[1]],
      'Prescription',
    ),
    false,
  );
});

for (const [name, change] of [
  ['missing writer', (snapshot) => snapshot.pop()],
  ['changed backend identity', (snapshot) => (snapshot[1].started = 'other')],
  ['changed blocker identity', (snapshot) => (snapshot[0].started = 'other')],
  ['unrelated blocker', (snapshot) => (snapshot[1].blockers = [99])],
  ['mixed unrelated blocker', (snapshot) => snapshot[1].blockers.push(99)],
  [
    'cycle',
    (snapshot) => {
      snapshot[1].blockers = [3];
      snapshot[2].blockers = [2];
    },
  ],
  [
    'cycle despite a direct blocker path',
    (snapshot) => {
      snapshot[1].blockers = [1, 3];
      snapshot[2].blockers = [2];
    },
  ],
  [
    'wrong table',
    (snapshot) => (snapshot[1].query = 'SELECT * FROM "Batch" FOR UPDATE'),
  ],
  ['no row-lock query', (snapshot) => (snapshot[1].query = 'SELECT 1')],
  ['not active', (snapshot) => (snapshot[1].state = 'idle in transaction')],
  ['not waiting on a lock', (snapshot) => (snapshot[1].wait = 'Client')],
  [
    'peer not waiting on the expected lock',
    (snapshot) => {
      snapshot[2].blockers = [2];
      snapshot[1].query = 'SELECT 1';
    },
  ],
  ['no blocker', (snapshot) => (snapshot[1].blockers = [])],
  ['duplicate backend row', (snapshot) => snapshot.push(snapshot[1])],
]) {
  test(`rejects ${name}`, () => {
    const snapshot = rows();
    change(snapshot);
    assert.equal(observedWaiters(snapshot, identities, 'Prescription'), false);
  });
}
