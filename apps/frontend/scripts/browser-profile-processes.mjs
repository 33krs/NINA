import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Best-effort Linux diagnostics: never include process arguments in output.
export async function profileProcessIds(profile, procRoot = '/proc') {
  let entries;
  try {
    entries = await readdir(procRoot);
  } catch {
    return null;
  }
  const ids = [];
  for (const id of entries) {
    if (!/^[1-9][0-9]*$/.test(id)) continue;
    try {
      const args = (await readFile(join(procRoot, id, 'cmdline'), 'utf8')).split('\0');
      if (args.includes(`--user-data-dir=${profile}`)) ids.push(id);
    } catch {
      // Processes may exit while /proc is being inspected.
    }
  }
  return ids.sort((a, b) => Number(a) - Number(b));
}

async function processStat(id, procRoot) {
  const text = await readFile(join(procRoot, id, 'stat'), 'utf8');
  const end = text.lastIndexOf(')');
  if (end < 0) throw new Error('Invalid process stat');
  const fields = text.slice(end + 1).trim().split(/\s+/);
  if (!/^[0-9]+$/.test(fields[1] ?? '') || !/^[0-9]+$/.test(fields[19] ?? ''))
    throw new Error('Invalid process stat');
  return { id, parent: fields[1], start: fields[19] };
}

export async function captureProcessTree(rootPid, procRoot = '/proc') {
  if (!Number.isSafeInteger(rootPid) || rootPid < 1) return null;
  let entries;
  try {
    entries = await readdir(procRoot);
  } catch {
    return null;
  }
  const processes = [];
  for (const id of entries) {
    if (!/^[1-9][0-9]*$/.test(id)) continue;
    try {
      processes.push(await processStat(id, procRoot));
    } catch {
      // The process exited while the listing was being read.
    }
  }
  const known = new Set([String(rootPid)]);
  const result = [];
  let added;
  do {
    added = false;
    for (const p of processes) {
      if (known.has(p.parent) && !known.has(p.id)) {
        known.add(p.id);
        result.push({ id: p.id, start: p.start });
        added = true;
      }
    }
  } while (added);
  return result.sort((a, b) => Number(a.id) - Number(b.id));
}

export async function survivingProcessIds(tree, procRoot = '/proc') {
  if (tree === null) return null;
  const ids = [];
  for (const process of tree) {
    try {
      if ((await processStat(process.id, procRoot)).start === process.start)
        ids.push(process.id);
    } catch {
      // A process that cannot be read has exited, so it does not survive.
    }
  }
  return ids;
}
