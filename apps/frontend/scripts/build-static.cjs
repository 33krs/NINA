const { spawnSync } = require('node:child_process');
const process = require('node:process');
const console = require('node:console');

const next = require.resolve('next/dist/bin/next');
const result = spawnSync(process.execPath, [next, 'build'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    NINA_STATIC_EXPORT: '1',
    NEXT_TELEMETRY_DISABLED: '1',
  },
});
if (result.error) {
  console.error('Unable to start the static frontend build');
}
process.exitCode = result.status ?? 1;
