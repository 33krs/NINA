import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import express from 'express';
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mountFrontendStatic } from './frontend-static';

const { fetch } = globalThis;
let temporary: string;
let server: Server;
let base: string;

beforeAll(async () => {
  temporary = mkdtempSync(join(tmpdir(), 'nina-frontend-static-'));
  const root = join(temporary, 'out');
  mkdirSync(join(root, '_next', 'static', 'chunks'), { recursive: true });
  writeFileSync(
    join(root, 'practice.html'),
    '<html><body>Practice UI</body></html>',
  );
  writeFileSync(
    join(root, '_next', 'static', 'chunks', 'app.js'),
    'console.log(1);',
  );
  writeFileSync(join(temporary, 'outside.txt'), 'outside fixture');
  symlinkSync(
    join(temporary, 'outside.txt'),
    join(root, '_next', 'static', 'escape.js'),
  );
  const app = express();
  mountFrontendStatic(app, root);
  app.get('/', (_req, res) => res.status(200).json({ health: 'ok' }));
  app.post('/simulation/patients/list', (_req, res) => res.sendStatus(204));
  server = await new Promise<Server>((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  rmSync(temporary, { recursive: true, force: true });
});

describe('same-origin static frontend', () => {
  it('serves only the fixed practice page and Next assets without changing existing routes', async () => {
    const page = await fetch(`${base}/practice`);
    expect(page.status).toBe(200);
    expect(page.headers.get('cache-control')).toBe('no-store');
    expect(await page.text()).toContain('Practice UI');
    expect((await fetch(`${base}/_next/static/chunks/app.js`)).status).toBe(
      200,
    );
    expect(await (await fetch(`${base}/`)).json()).toEqual({ health: 'ok' });
    expect(
      (await fetch(`${base}/simulation/patients/list`, { method: 'POST' }))
        .status,
    ).toBe(204);
    expect((await fetch(`${base}/practice/other`)).status).toBe(404);
  });
  it('fails closed when the export is missing or its root is a symlink', async () => {
    const app = express();
    expect(() => mountFrontendStatic(app, 'relative')).toThrow();
    const redirected = join(temporary, 'redirected-export');
    symlinkSync(temporary, redirected);
    mountFrontendStatic(app, redirected);
    const extra = await new Promise<Server>((resolve) => {
      const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    try {
      expect(
        (
          await fetch(
            `http://127.0.0.1:${(extra.address() as AddressInfo).port}/practice`,
          )
        ).status,
      ).toBe(503);
    } finally {
      await new Promise<void>((resolve, reject) =>
        extra.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
  it('keeps the server available when the frontend has not been built', async () => {
    const app = express();
    mountFrontendStatic(app, join(temporary, 'missing-export'));
    app.get('/', (_req, res) => res.json({ health: 'ok' }));
    const extra = await new Promise<Server>((resolve) => {
      const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    try {
      const url = `http://127.0.0.1:${(extra.address() as AddressInfo).port}`;
      expect((await fetch(`${url}/practice`)).status).toBe(503);
      expect((await fetch(`${url}/`)).status).toBe(200);
    } finally {
      await new Promise<void>((resolve, reject) =>
        extra.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
  it('does not accept an asset root redirected outside the export', async () => {
    const root = join(temporary, 'other-export');
    const outside = join(temporary, 'outside-assets');
    mkdirSync(join(root, '_next'), { recursive: true });
    mkdirSync(outside);
    writeFileSync(join(outside, 'leak.js'), 'outside asset');
    symlinkSync(outside, join(root, '_next', 'static'));
    const app = express();
    mountFrontendStatic(app, root);
    const extra = await new Promise<Server>((resolve) => {
      const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    try {
      const url = `http://127.0.0.1:${(extra.address() as AddressInfo).port}/_next/static/leak.js`;
      expect((await fetch(url)).status).toBe(404);
    } finally {
      await new Promise<void>((resolve, reject) =>
        extra.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
  it('does not serve symlinks escaping the trusted asset root', async () => {
    const response = await fetch(`${base}/_next/static/escape.js`);
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain('outside fixture');
  });
});
