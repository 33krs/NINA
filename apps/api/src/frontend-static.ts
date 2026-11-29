import { lstat, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, resolve, sep } from 'node:path';
import type { Express, Request, Response } from 'express';

function available(response: Response): boolean {
  return (
    !response.destroyed && !response.writableEnded && !response.headersSent
  );
}

/** Serve only the fixed exported page and files inside the Next static asset tree. */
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

  app.get(/^\/practice$/, (_request: Request, response: Response) => {
    void send(frontendRoot, 'practice.html', response, 503);
  });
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
