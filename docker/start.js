// Serves NINA inside its container (compose.app.yml).
//
// account:create and the seed accept only a database on a loopback address. This
// passes 127.0.0.1:5432 on to the postgres container, which keeps that rule and
// lets either container restart on its own.
const { spawn } = require('node:child_process');
const net = require('node:net');
const process = require('node:process');

const database = net.createServer((client) => {
  const server = net.connect(5432, 'postgres');
  client.on('error', () => server.destroy());
  server.on('error', () => client.destroy());
  client.pipe(server).pipe(client);
});

database.listen(5432, '127.0.0.1', () => {
  const migrate = spawn(
    'npm',
    [
      ...['--workspace', '@nina/api', 'exec', '--'],
      ...['prisma', 'migrate', 'deploy', '--schema', 'prisma/schema.prisma'],
    ],
    { cwd: '/app', stdio: 'inherit' },
  );
  migrate.on('exit', (code) => {
    if (code !== 0) process.exit(1);
    require('/app/apps/api/dist/main');
  });
});
