import {
  ConflictException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, RequestHandler, Response } from 'express';
import {
  createBrowserAuthJson,
  type BrowserAuthJsonLimits,
} from '../auth/browser-auth-json.middleware';
import { browserAuthNoStore } from '../auth/browser-auth-no-store.middleware';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';
import { BrowserSessionCookieReader } from '../auth/browser-session-cookie-reader';
import type { SimulationOperations } from './simulation-operations';
import type { SimulatedImmunizationInput } from './simulated-immunization';

export interface SimulationHttpConfig {
  canonicalOrigin: string;
  jsonLimits: BrowserAuthJsonLimits;
}
export interface SimulationHttpHandlers {
  listPatients: RequestHandler;
  listImmunizations: RequestHandler;
  register: RequestHandler;
  classify: RequestHandler;
}
type Action = keyof SimulationHttpHandlers;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fields(
  value: unknown,
  names: string[],
): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === names.length &&
    names.every((name) => Object.hasOwn(value, name))
  );
}
function patientId(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}
function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}
function registration(value: unknown): value is SimulatedImmunizationInput {
  return (
    fields(value, ['patientId', 'vaccineCode', 'dateAdministered']) &&
    patientId(value.patientId) &&
    typeof value.vaccineCode === 'string' &&
    value.vaccineCode.length <= 120 &&
    value.vaccineCode.trim().length > 0 &&
    ![...value.vaccineCode].some(
      (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
    ) &&
    validDate(value.dateAdministered)
  );
}
function available(response: Response): boolean {
  return (
    !response.destroyed && !response.writableEnded && !response.headersSent
  );
}
function deny(response: Response, status: number): void {
  if (!available(response)) return;
  response.shouldKeepAlive = false;
  response.setHeader('Connection', 'close');
  response.status(status).json({ message: 'Request could not be completed' });
}

/** Unmounted handlers: caller must mount before all other body parsers. */
export function createSimulationHttpHandlers(
  operations: Pick<
    SimulationOperations,
    'listPatients' | 'listImmunizations' | 'register' | 'classify'
  >,
  config: SimulationHttpConfig,
): SimulationHttpHandlers {
  const admission = new BrowserRequestPolicy(config.canonicalOrigin);
  const read = createBrowserAuthJson(config.jsonLimits);
  const cookies = new BrowserSessionCookieReader();

  async function dispatch(
    action: Action,
    token: string,
    request: Request,
    response: Response,
  ): Promise<void> {
    try {
      if (!available(response)) return;
      const body: unknown = request.body;
      if (action === 'listPatients') {
        if (!fields(body, [])) return deny(response, 400);
        const patients = await operations.listPatients(token);
        if (available(response))
          response.status(200).json({ kind: 'simulation', patients });
      } else if (action === 'register') {
        if (!registration(body)) return deny(response, 400);
        const key = request.headers['x-nina-idempotency-key'];
        if (key !== undefined && (typeof key !== 'string' || !UUID.test(key)))
          return deny(response, 400);
        if (key === undefined) await operations.register(token, body);
        else if (typeof key === 'string')
          await operations.register(token, body, key.toLowerCase());
        if (available(response)) response.status(204).end();
      } else {
        if (!fields(body, ['patientId']) || !patientId(body.patientId))
          return deny(response, 400);
        if (action === 'classify') {
          await operations.classify(token, body.patientId);
          if (available(response)) response.status(204).end();
        } else {
          const immunizations = await operations.listImmunizations(
            token,
            body.patientId,
          );
          if (available(response))
            response.status(200).json({ kind: 'simulation', immunizations });
        }
      }
    } catch (error) {
      if (error instanceof UnauthorizedException) return deny(response, 401);
      if (error instanceof ConflictException) return deny(response, 409);
      if (error instanceof NotFoundException) return deny(response, 404);
      deny(response, 500);
    }
  }

  function handler(action: Action): RequestHandler {
    return (request, response) => {
      try {
        browserAuthNoStore(request, response, () => {
          if (!admission.allowsAuthenticationPost(request))
            return deny(response, 403);
          const token = cookies.read(request)?.accessToken;
          if (!token) return deny(response, 401);
          read(request, response, () => {
            void dispatch(action, token, request, response);
          });
        });
      } catch {
        response.destroy();
      }
    };
  }
  return {
    listPatients: handler('listPatients'),
    listImmunizations: handler('listImmunizations'),
    register: handler('register'),
    classify: handler('classify'),
  };
}
