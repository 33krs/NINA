import { spawn } from 'node:child_process';
import process from 'node:process';
import { setInterval } from 'node:timers';

// Keep the process-group leader alive until its owner finishes group cleanup.
process.on('SIGTERM', () => {});
process.on('SIGINT', () => {});
// Losing the owner's IPC channel means it cannot perform normal group cleanup.
process.once('disconnect', () => {
  try {
    process.kill(-process.pid, 'SIGKILL');
  } catch {
    // The group may already be gone.
  }
});
const browser = spawn('chromium', process.argv.slice(2), { stdio: 'ignore' });
const reportExit = () => {
  if (process.connected) process.send({ browserExited: true });
};
browser.once('error', reportExit);
browser.once('exit', reportExit);
setInterval(() => {}, 1000);
