import { lstat, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, resolve, sep } from 'node:path';
import type { Express, Request, Response } from 'express';

function available(response: Response): boolean {
  return (
    !response.destroyed && !response.writableEnded && !response.headersSent
  );
}

/**
 * The exported pages, by exact URL path without the leading slash; each is
 * the export's `<path>.html`. Only this list reaches the filesystem, never a
 * request value. Pages that share a name with an API route live under `app/`,
 * because this mount runs before Nest's router and would shadow the API.
 */
const FRONTEND_PAGES = [
  'practice',
  'app/patients',
  'app/agenda',
  'app/pharmacy',
  'app/accounts',
] as const;

/** Serve only the listed exported pages and files inside the Next static asset tree. */
export function mountFrontendStatic(app: Express, frontendRoot: string): void {
  if (!isAbsolute(frontendRoot))
    throw new TypeError('Absolute frontend path required');

  async function send(
    root: string,
    relative: string,
    response: Response,
    missingStatus: number,
  ): Promise<void> {
    try {
      const exportInfo = await lstat(frontendRoot);
      if (!exportInfo.isDirectory() || exportInfo.isSymbolicLink())
        throw new Error();
      const exportRoot = await realpath(frontendRoot);
      const actualRoot = await realpath(root);
      if (
        actualRoot !== exportRoot &&
        !actualRoot.startsWith(`${exportRoot}${sep}`)
      )
        throw new Error();
      const candidate = resolve(actualRoot, relative);
      if (!candidate.startsWith(`${actualRoot}${sep}`)) throw new Error();
      const actualFile = await realpath(candidate);
      if (
        !actualFile.startsWith(`${actualRoot}${sep}`) ||
        !(await stat(actualFile)).isFile()
      )
        throw new Error();
      if (!available(response)) return;
      response.setHeader('Cache-Control', 'no-store');
      response.sendFile(actualFile, (error) => {
        if (error && available(response)) response.sendStatus(missingStatus);
      });
    } catch {
      if (available(response)) response.sendStatus(missingStatus);
    }
  }

  for (const page of FRONTEND_PAGES) {
    app.get(
      new RegExp(`^/${page}$`),
      (_request: Request, response: Response) => {
        void send(frontendRoot, `${page}.html`, response, 503);
      },
    );
  }
  app.get(
    /^\/_next\/static\/([A-Za-z0-9._/-]+)$/,
    (request: Request, response: Response) => {
      const file = request.params[0];
      if (
        !file ||
        file.split('/').some((part) => !part || part.startsWith('.'))
      ) {
        response.sendStatus(404);
        return;
      }
      void send(join(frontendRoot, '_next', 'static'), file, response, 404);
    },
  );
}
