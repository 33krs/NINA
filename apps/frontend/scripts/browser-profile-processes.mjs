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
