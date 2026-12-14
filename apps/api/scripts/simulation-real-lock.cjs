const net = require('node:net');

// A stand-in for the Redis of the appointment lock, for the real-browser proof
// only: that proof has no Redis, and a reservation cannot be made without the
// lock. It speaks just what AppointmentLockService sends: SET key owner NX PX,
// and the release script, which deletes a key only for its owner, plus the
// handshake of the client (HELLO 3 and CLIENT ...), which is RESP3. Any other
// command or script is refused, so the stand-in can never pretend to be more
// than that. The exact-slot collision itself is decided by the database index,
// not by this lock.
const RELEASE_MARKER = "redis.call('get', KEYS[1]) == ARGV[1]";

const simple = (text) => `+${text}\r\n`;
const failure = (text) => `-ERR ${text}\r\n`;
// RESP3: a null is `_`, and the answer to HELLO is a map.
const NULL = '_\r\n';
const bulk = (text) => `$${Buffer.byteLength(text)}\r\n${text}\r\n`;
const HELLO_REPLY =
  `%7\r\n${bulk('server')}${bulk('redis')}${bulk('version')}${bulk('7.0.0')}` +
  `${bulk('proto')}:3\r\n${bulk('id')}:1\r\n${bulk('mode')}${bulk('standalone')}` +
  `${bulk('role')}${bulk('master')}${bulk('modules')}*0\r\n`;

/** One RESP array of bulk strings from the start of a buffer, or null if cut short. */
function readCommand(buffer) {
  if (buffer.length === 0) return null;
  if (buffer[0] !== 0x2a) throw new Error('protocol error');
  const header = buffer.indexOf('\r\n');
  if (header < 0) return null;
  const count = Number(buffer.toString('latin1', 1, header));
  let offset = header + 2;
  const parts = [];
  for (let index = 0; index < count; index++) {
    if (offset >= buffer.length) return null;
    if (buffer[offset] !== 0x24) throw new Error('protocol error');
    const end = buffer.indexOf('\r\n', offset);
    if (end < 0) return null;
    const length = Number(buffer.toString('latin1', offset + 1, end));
    const start = end + 2;
    if (buffer.length < start + length + 2) return null;
    parts.push(buffer.toString('utf8', start, start + length));
    offset = start + length + 2;
  }
  return { parts, rest: buffer.subarray(offset) };
}

async function startLockServer() {
  const leases = new Map();
  const sockets = new Set();
  const live = (key) => {
    const lease = leases.get(key);
    if (lease && lease.expiresAt <= Date.now()) leases.delete(key);
    return leases.get(key);
  };

  function answer([name, ...args]) {
    switch (name.toUpperCase()) {
      case 'SET': {
        const [key, value, ...options] = args;
        let nx = false;
        let ttl = 0;
        for (let index = 0; index < options.length; index++) {
          const option = options[index].toUpperCase();
          if (option === 'NX') nx = true;
          else if (
            option === 'PX' &&
            Number.isInteger(Number(options[index + 1]))
          )
            ttl = Number(options[++index]);
          else return failure(`unsupported SET option ${option}`);
        }
        if (!nx || ttl <= 0)
          return failure('unsupported SET without NX and PX');
        if (live(key)) return NULL;
        leases.set(key, { value, expiresAt: Date.now() + ttl });
        return simple('OK');
      }
      case 'EVAL': {
        const [script, keyCount, ...rest] = args;
        if (!script.includes(RELEASE_MARKER) || Number(keyCount) !== 1)
          return failure('unsupported script');
        const [key, owner] = rest;
        if (live(key)?.value !== owner) return ':0\r\n';
        leases.delete(key);
        return ':1\r\n';
      }
      case 'HELLO':
        return args[0] === '3'
          ? HELLO_REPLY
          : failure('unsupported protocol version');
      case 'CLIENT':
        return simple('OK');
      case 'PING':
        return simple('PONG');
      default:
        return failure(`unsupported command ${name}`);
    }
  }

  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    let pending = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      try {
        for (
          let read = readCommand(pending);
          read;
          read = readCommand(pending)
        ) {
          pending = read.rest;
          const quit = read.parts[0].toUpperCase() === 'QUIT';
          socket.write(quit ? simple('OK') : answer(read.parts));
          if (quit) return socket.end();
        }
      } catch {
        socket.destroy();
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: `redis://127.0.0.1:${server.address().port}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        for (const socket of sockets) socket.destroy();
      }),
  };
}

module.exports = { startLockServer };
