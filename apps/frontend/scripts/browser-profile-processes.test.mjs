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

test('tracks descendants after reparenting but excludes reused process IDs', async () => {
  const { captureProcessTree, survivingProcessIds } = await import('./browser-profile-processes.mjs');
  const root = await mkdtemp(join(tmpdir(), 'nina-tree-test-'));
  const stat = (pid, ppid, start) => `${pid} (chrome worker) S ${ppid} ${Array(17).fill('0').join(' ')} ${start} 0\n`;
  try {
    for (const pid of ['10', '20', '30', '40']) await mkdir(join(root, pid));
    await writeFile(join(root, '10', 'stat'), stat(10, 1, 100));
    await writeFile(join(root, '20', 'stat'), stat(20, 10, 200));
    await writeFile(join(root, '30', 'stat'), stat(30, 20, 300));
    await writeFile(join(root, '40', 'stat'), stat(40, 1, 400));
    const tree = await captureProcessTree(10, root);
    assert.deepEqual(tree, [{ id: '20', start: '200' }, { id: '30', start: '300' }]);
    await writeFile(join(root, '20', 'stat'), stat(20, 1, 200));
    await writeFile(join(root, '30', 'stat'), stat(30, 1, 999));
    assert.deepEqual(await survivingProcessIds(tree, root), ['20']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
