import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

// Exercise the real runner with an owned fake Chromium that leaves a writer
// behind when its direct process exits. The runner must stop that writer.
test(
  'browser cleanup stops a profile writer after the browser exits',
  { skip: process.platform !== 'linux', timeout: 15000 },
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'nina-cleanup-regression-'));
    const scripts = join(root, 'apps/frontend/scripts');
    const api = join(root, 'apps/api');
    const bin = join(root, 'bin');
    const control = join(root, 'writer.pid');
    const source = dirname(fileURLToPath(import.meta.url));
    let runner;
    let writerPid;
    let stderr = '';
    try {
      await Promise.all([
        mkdir(scripts, { recursive: true }),
        mkdir(join(api, 'dist'), { recursive: true }),
        mkdir(join(api, 'scripts'), { recursive: true }),
        mkdir(bin),
        mkdir(join(root, 'node_modules/express'), { recursive: true }),
      ]);
      for (const name of [
        'simulation-browser.e2e.mjs',
        'browser-devtools.mjs',
        'browser-profile-processes.mjs',
        'browser-process-cleanup.mjs',
        'browser-process-supervisor.mjs',
      ])
        await cp(join(source, name), join(scripts, name));
      await writeFile(
        join(root, 'node_modules/express/index.js'),
        'module.exports = function() {};\n',
      );
      await writeFile(
        join(api, 'dist/frontend-static.js'),
        'exports.mountFrontendStatic = () => {};\n',
      );
      await writeFile(
        join(api, 'scripts/simulation-real-api.cjs'),
        'exports.startSimulationApi = async () => ({ getHttpServer: () => ({ closeAllConnections() {} }), close: async () => {} });\n',
      );
      await writeFile(
        join(api, 'scripts/simulation-real-lock.cjs'),
        'exports.startLockServer = async () => ({ url: "redis://127.0.0.1:1", close: async () => {} });\n',
      );
      for (const name of ['openssl', 'certutil'])
        await writeFile(join(bin, name), '#!/bin/sh\nexit 0\n', {
          mode: 0o755,
        });
      const writer = `const fs=require('node:fs');const [profile,pidfile]=process.argv.slice(1);fs.mkdirSync(profile,{recursive:true});fs.writeFileSync(pidfile,String(process.pid));setInterval(()=>{try{fs.writeFileSync(profile+'/active-'+Math.random(),'x')}catch{}},1);`;
      const chromium = `#!${process.execPath}\nconst {spawn}=require('node:child_process');const fs=require('node:fs');const profile=process.argv.find(x=>x.startsWith('--user-data-dir=')).slice(16);const child=spawn(process.execPath,['-e',${JSON.stringify(writer)},profile,${JSON.stringify(control)}],{stdio:'ignore'});child.unref();const t=setInterval(()=>{if(fs.existsSync(${JSON.stringify(control)})){clearInterval(t);process.exit(1)}},5);\n`;
      await writeFile(join(bin, 'chromium'), chromium, { mode: 0o755 });
      runner = spawn(
        process.execPath,
        [join(scripts, 'simulation-browser.e2e.mjs')],
        {
          detached: true,
          stdio: ['ignore', 'ignore', 'pipe'],
          env: {
            ...process.env,
            PATH: `${bin}:${process.env.PATH}`,
            TMPDIR: root,
            NINA_SIMULATION_REAL_BROWSER: '1',
          },
        },
      );
      runner.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });
      const exit = new Promise((resolve, reject) => {
        runner.once('error', reject);
        runner.once('close', resolve);
      });
      for (let i = 0; i < 100; i++) {
        try {
          writerPid = Number(await readFile(control, 'utf8'));
          break;
        } catch {
          await delay(25);
        }
      }
      assert.ok(
        Number.isSafeInteger(writerPid) && writerPid > 0,
        'fake Chromium started its profile writer',
      );
      await Promise.race([
        exit,
        delay(8000, undefined, { ref: false }).then(() => {
          throw new Error('runner did not exit');
        }),
      ]);
      assert.doesNotMatch(
        stderr,
        /ENOTEMPTY/,
        'profile removal must not race the owned writer',
      );
      let alive = false;
      try {
        const stat = await readFile(`/proc/${writerPid}/stat`, 'utf8');
        alive =
          stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3) !==
          'Z';
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      assert.equal(
        alive,
        false,
        'cleanup must stop the owned profile writer before returning',
      );
    } finally {
      if (writerPid)
        try {
          process.kill(writerPid, 'SIGKILL');
        } catch {
          // The writer may already have exited.
        }
      if (runner?.pid)
        try {
          process.kill(-runner.pid, 'SIGKILL');
        } catch {
          // The runner group may already be gone.
        }
      await rm(root, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      });
    }
  },
);

// If process inspection fails, termination is still attempted and the error
// remains visible so the caller does not remove an unverified profile.
test(
  'inspection failure terminates the owned supervisor and is reported',
  { skip: process.platform !== 'linux', timeout: 5000 },
  async () => {
    const { stopBrowserGroup } = await import('./browser-process-cleanup.mjs');
    const child = spawn(
      process.execPath,
      ['-e', 'setInterval(() => {}, 1000)'],
      { detached: true, stdio: 'ignore' },
    );
    const closed = new Promise((resolve, reject) => {
      child.once('close', resolve);
      child.once('error', reject);
    });
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    await assert.rejects(
      stopBrowserGroup(child, closed, {
        procRoot: '/nonexistent-nina-proc-test',
      }),
      { code: 'ENOENT' },
    );
    assert.notEqual(child.signalCode, null);
  },
);

test(
  'unreadable unrelated process does not prevent group inspection',
  { skip: process.platform !== 'linux' },
  async () => {
    const { activeGroupMembers } =
      await import('./browser-process-cleanup.mjs');
    const denied = Object.assign(new Error('denied'), { code: 'EACCES' });
    const fake = {
      readdir: async () => ['1', '2'],
      readFile: async (path) => {
        if (path.endsWith('/1/stat')) throw denied;
        return '2 (worker) S 1 99 0';
      },
      statPath: async () => ({ uid: process.getuid() + 1 }),
    };
    assert.deepEqual(await activeGroupMembers(99, 98, '/test-proc', fake), [
      '2',
    ]);
    fake.statPath = async () => ({ uid: process.getuid() });
    await assert.rejects(activeGroupMembers(99, 98, '/test-proc', fake), {
      code: 'EACCES',
    });
  },
);

test(
  'supervisor terminates its group if the owner disconnects',
  { skip: process.platform !== 'linux', timeout: 5000 },
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'nina-disconnect-regression-'));
    let supervisor;
    try {
      const bin = join(root, 'bin');
      await mkdir(bin);
      await writeFile(join(bin, 'chromium'), '#!/bin/sh\nexec sleep 30\n', {
        mode: 0o755,
      });
      supervisor = spawn(
        process.execPath,
        [
          join(
            dirname(fileURLToPath(import.meta.url)),
            'browser-process-supervisor.mjs',
          ),
        ],
        {
          detached: true,
          stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
          env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
        },
      );
      const closed = new Promise((resolve, reject) => {
        supervisor.once('exit', resolve);
        supervisor.once('error', reject);
      });
      const { captureProcessTree, survivingProcessIds } =
        await import('./browser-profile-processes.mjs');
      let tree = [];
      for (let i = 0; i < 100 && !tree.length; i++) {
        await delay(10);
        tree = (await captureProcessTree(supervisor.pid)) ?? [];
      }
      assert.ok(tree.length, 'supervisor started Chromium');
      supervisor.disconnect();
      await Promise.race([
        closed,
        delay(2000, undefined, { ref: false }).then(() => {
          throw new Error('supervisor survived disconnect');
        }),
      ]);
      for (const id of await survivingProcessIds(tree)) {
        const stat = await readFile(`/proc/${id}/stat`, 'utf8').catch(() => '');
        assert.ok(
          !stat ||
            stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3) ===
              'Z',
          'browser survived disconnect',
        );
      }
    } finally {
      if (supervisor?.pid)
        try {
          process.kill(-supervisor.pid, 'SIGKILL');
        } catch {
          // The supervisor group may already be gone.
        }
      await rm(root, { recursive: true, force: true });
    }
  },
);

test(
  'signals the whole group even when a scan misses a live child',
  { skip: process.platform !== 'linux', timeout: 5000 },
  async () => {
    const { stopBrowserGroup } = await import('./browser-process-cleanup.mjs');
    const root = await mkdtemp(join(tmpdir(), 'nina-scan-race-'));
    const childCode =
      "process.on('SIGTERM',()=>{});process.send('ready');setInterval(()=>{},1000)";
    const supervisorCode = `const {spawn}=require('node:child_process');process.on('SIGTERM',()=>{});const c=spawn(process.execPath,['-e',${JSON.stringify(childCode)}],{stdio:['ignore','ignore','ignore','ipc']});c.on('message',()=>process.send(c.pid));setInterval(()=>{},1000)`;
    const supervisor = spawn(process.execPath, ['-e', supervisorCode], {
      detached: true,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    const closed = new Promise((resolve, reject) => {
      supervisor.once('close', resolve);
      supervisor.once('error', reject);
    });
    try {
      const pid = await new Promise((resolve, reject) => {
        supervisor.once('message', resolve);
        supervisor.once('error', reject);
      });
      await stopBrowserGroup(supervisor, closed, { procRoot: root });
      let alive = true;
      for (let i = 0; i < 50 && alive; i++) {
        const stat = await readFile(`/proc/${pid}/stat`, 'utf8').catch(
          () => '',
        );
        alive =
          Boolean(stat) &&
          stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3) !==
            'Z';
        if (alive) await delay(10);
      }
      assert.equal(
        alive,
        false,
        'a missed group member must not survive cleanup',
      );
    } finally {
      try {
        process.kill(-supervisor.pid, 'SIGKILL');
      } catch {
        // The supervisor group may already be gone.
      }
      await rm(root, { recursive: true, force: true });
    }
  },
);
