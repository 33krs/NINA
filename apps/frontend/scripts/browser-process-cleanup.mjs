import { readdir, readFile, stat as statPath } from 'node:fs/promises';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';

export async function activeGroupMembers(
  group,
  leader,
  procRoot,
  fs = { readdir, readFile, statPath },
) {
  const entries = await fs.readdir(procRoot);
  const members = [];
  for (const id of entries) {
    if (!/^[1-9][0-9]*$/.test(id) || Number(id) === leader) continue;
    let stat;
    try {
      stat = await fs.readFile(`${procRoot}/${id}/stat`, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ESRCH') continue;
      if (error.code === 'EACCES' || error.code === 'EPERM') {
        try {
          if ((await fs.statPath(`${procRoot}/${id}`)).uid !== process.getuid())
            continue;
        } catch (statError) {
          if (statError.code === 'ENOENT' || statError.code === 'ESRCH')
            continue;
        }
      }
      throw error;
    }
    const end = stat.lastIndexOf(')');
    if (end < 0)
      throw new Error('Invalid process status during browser cleanup');
    const fields = stat
      .slice(end + 1)
      .trim()
      .split(/\s+/);
    if (fields[2] === String(group) && fields[0] !== 'Z' && fields[0] !== 'X')
      members.push(id);
  }
  return members;
}

// Linux only: the supervisor remains group leader while signals are sent.
export async function stopBrowserGroup(
  supervisor,
  closed,
  { procRoot = '/proc' } = {},
) {
  if (
    !supervisor?.pid ||
    supervisor.exitCode !== null ||
    supervisor.signalCode !== null
  )
    throw new Error('Browser process supervisor is unavailable');
  const group = supervisor.pid;
  const signal = (value) => {
    try {
      process.kill(-group, value);
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  };
  try {
    signal('SIGTERM');
    let active = [];
    const deadline = Date.now() + 1500;
    do {
      active = await activeGroupMembers(group, group, procRoot);
      if (!active.length) break;
      await delay(25);
    } while (Date.now() < deadline);
    // Kill the entire group even if a scan missed a newly forked member.
    signal('SIGKILL');
    await closed;
    const killDeadline = Date.now() + 3000;
    do {
      active = await activeGroupMembers(group, group, procRoot);
      if (!active.length) return;
      await delay(25);
    } while (Date.now() < killDeadline);
    throw new Error('Browser process group did not stop');
  } catch (error) {
    // Fail closed: stop the owned group but leave profile removal to the caller.
    if (supervisor.exitCode === null && supervisor.signalCode === null) {
      signal('SIGKILL');
      await closed;
    }
    throw error;
  }
}
