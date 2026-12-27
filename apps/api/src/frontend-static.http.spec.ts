import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import express, { type Express } from 'express';
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mountFrontendStatic } from './frontend-static';

const { fetch, URL } = globalThis;
let temporary: string;
let server: Server;
let base: string;

/** Sends the path exactly as given: fetch would normalize dot segments away. */
function rawGet(
  url: string,
  path: string,
): Promise<{ status: number; body: string }> {
  const { hostname, port } = new URL(url);
  return new Promise((resolve, reject) => {
    const request = httpRequest({ host: hostname, port, path }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => (body += chunk));
      response.on('end', () =>
        resolve({ status: response.statusCode ?? 0, body }),
      );
    });
    request.on('error', reject);
    request.end();
  });
}

/** Builds an export in a fresh directory, mounts it and serves it. */
async function serveExport(
  build: (root: string, outside: string) => void,
): Promise<{ url: string; close: () => Promise<void> }> {
  const parent = mkdtempSync(join(temporary, 'case-'));
  const root = join(parent, 'out');
  const outside = join(parent, 'outside');
  mkdirSync(root);
  mkdirSync(outside);
  build(root, outside);
  const app: Express = express();
  mountFrontendStatic(app, root);
  const instance = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  return {
    url: `http://127.0.0.1:${(instance.address() as AddressInfo).port}`,
    close: () =>
      new Promise<void>((resolve, reject) =>
        instance.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}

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
  mkdirSync(join(root, 'app'));
  writeFileSync(
    join(root, 'app', 'patients.html'),
    '<html><body>Patients UI</body></html>',
  );
  writeFileSync(
    join(root, 'app', 'agenda.html'),
    '<html><body>Agenda UI</body></html>',
  );
  writeFileSync(
    join(root, 'app', 'pharmacy.html'),
    '<html><body>Pharmacy UI</body></html>',
  );
  writeFileSync(
    join(root, 'app', 'accounts.html'),
    '<html><body>Accounts UI</body></html>',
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
  // Registered after the static mount, as Nest's router is in production.
  app.get('/patients', (_req, res) => res.status(200).json({ source: 'api' }));
  app.get('/patients/:id', (_req, res) =>
    res.status(200).json({ source: 'api' }),
  );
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

describe('same-origin static frontend pages under /app', () => {
  it('serves each listed page, query included, and leaves the API paths alone', async () => {
    for (const [path, text] of [
      ['/app/patients', 'Patients UI'],
      ['/app/patients?id=7d1c', 'Patients UI'],
      ['/app/agenda', 'Agenda UI'],
      ['/app/pharmacy', 'Pharmacy UI'],
      ['/app/accounts', 'Accounts UI'],
    ] as const) {
      const page = await fetch(`${base}${path}`);
      expect(page.status).toBe(200);
      expect(page.headers.get('cache-control')).toBe('no-store');
      expect(await page.text()).toContain(text);
    }
    expect(await (await fetch(`${base}/patients`)).json()).toEqual({
      source: 'api',
    });
    expect(await (await fetch(`${base}/patients/7d1c`)).json()).toEqual({
      source: 'api',
    });
    expect((await fetch(`${base}/practice`)).status).toBe(200);
  });

  it('serves no path that is not exactly a listed page', async () => {
    for (const path of [
      '/app',
      '/app/',
      '/app/other',
      '/app/patients/',
      '/app/patients/extra',
      '/app/patients.html',
      '/app//patients',
      '/APP/patients',
      '/App/Agenda',
      '/app/../practice',
      '/app/patients/../agenda',
      '/app/%2e%2e/practice',
      '/app/..%2Fpractice',
      '/app/patients%2F..%2Fagenda',
      '/app/patients%00',
      '/app/%70atients',
      '/practice/../app/patients',
      '/practice/',
      '/PRACTICE',
      '/practice.html',
    ]) {
      const answer = await rawGet(base, path);
      expect({ path, status: answer.status }).toEqual({ path, status: 404 });
      expect(answer.body).not.toMatch(/Patients UI|Agenda UI|Practice UI/);
    }
  });

  it('does not serve a listed page that is a symlink outside the export or not a file', async () => {
    const served = await serveExport((root, outside) => {
      mkdirSync(join(root, 'app'));
      writeFileSync(join(outside, 'secret.html'), 'outside page');
      symlinkSync(
        join(outside, 'secret.html'),
        join(root, 'app', 'patients.html'),
      );
      mkdirSync(join(root, 'app', 'agenda.html'));
      symlinkSync(join(outside, 'secret.html'), join(root, 'practice.html'));
    });
    try {
      for (const path of ['/app/patients', '/app/agenda', '/practice']) {
        const response = await fetch(`${served.url}${path}`);
        expect({ path, status: response.status }).toEqual({
          path,
          status: 503,
        });
        expect(await response.text()).not.toContain('outside page');
      }
    } finally {
      await served.close();
    }
  });

  it('does not follow a page directory redirected outside the export', async () => {
    const served = await serveExport((root, outside) => {
      writeFileSync(join(outside, 'patients.html'), 'outside page');
      writeFileSync(join(outside, 'agenda.html'), 'outside page');
      symlinkSync(outside, join(root, 'app'));
    });
    try {
      for (const path of ['/app/patients', '/app/agenda']) {
        const response = await fetch(`${served.url}${path}`);
        expect({ path, status: response.status }).toEqual({
          path,
          status: 503,
        });
        expect(await response.text()).not.toContain('outside page');
      }
    } finally {
      await served.close();
    }
  });

  it('answers 503 for a listed page missing from the export and keeps serving the others', async () => {
    const served = await serveExport((root) => {
      mkdirSync(join(root, 'app'));
      writeFileSync(join(root, 'app', 'agenda.html'), 'Agenda UI');
    });
    try {
      expect((await fetch(`${served.url}/app/patients`)).status).toBe(503);
      expect((await fetch(`${served.url}/app/agenda`)).status).toBe(200);
    } finally {
      await served.close();
    }
  });
});
