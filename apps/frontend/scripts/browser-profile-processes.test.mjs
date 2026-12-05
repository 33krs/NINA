import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { profileProcessIds } from './browser-profile-processes.mjs';

test('reports only numeric process IDs with the exact owned profile argument', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nina-proc-test-'));
  try {
    for (const name of ['10', '20', '30', 'not-a-pid'])
      await mkdir(join(root, name));
    await writeFile(join(root, '10', 'cmdline'), 'chrome\0--user-data-dir=/tmp/profile\0--token=secret\0');
    await writeFile(join(root, '20', 'cmdline'), 'chrome\0--user-data-dir=/tmp/profile-other\0');
    await writeFile(join(root, 'not-a-pid', 'cmdline'), 'chrome\0--user-data-dir=/tmp/profile\0');
    assert.deepEqual(await profileProcessIds('/tmp/profile', root), ['10']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
