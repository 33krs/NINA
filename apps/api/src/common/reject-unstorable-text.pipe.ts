import {
  BadRequestException,
  Injectable,
  type ArgumentMetadata,
  type PipeTransform,
} from '@nestjs/common';
import type { ValidationDetail } from './validation-exception';

const NUL = '\u0000';
/** Half of a surrogate pair: with the `u` flag, a whole one does not match. */
const LONE_SURROGATE = /\p{Surrogate}/u;

const problemOf = (text: string) => {
  if (text.includes(NUL)) return 'must not contain a NUL character';
  if (LONE_SURROGATE.test(text)) return 'must be well-formed Unicode text';
  return null;
};

/**
 * PostgreSQL text cannot hold a NUL character or half of a surrogate pair, so a
 * request that carries one would reach the database and fail as a 500. This pipe
 * turns it into the same field-level 400 the validation pipe answers. It runs
 * before that pipe, scans the value without changing it, and walks it
 * iteratively so deeply nested input cannot overflow the stack.
 */
@Injectable()
export class RejectUnstorableTextPipe implements PipeTransform {
  transform(value: unknown, metadata: ArgumentMetadata): unknown {
    if (metadata.type === 'custom') return value;
    const root = metadata.data ?? '';
    const details: ValidationDetail[] = [];
    const report = (path: string, problem: string) => {
      const field = path || metadata.type;
      details.push({ field, message: `${field} ${problem}` });
    };
    const child = (path: string, key: string) =>
      path ? `${path}.${key}` : key;

    const seen = new WeakSet<object>();
    // A stack of [path, value]; children are pushed in reverse so the first
    // one is visited first and details keep the input order.
    const pending: Array<[string, unknown]> = [[root, value]];
    while (pending.length > 0) {
      const [path, current] = pending.pop() as [string, unknown];
      if (typeof current === 'string') {
        const problem = problemOf(current);
        if (problem) report(path, problem);
        continue;
      }
      if (typeof current !== 'object' || current === null) continue;
      if (seen.has(current)) continue;
      seen.add(current);
      const entries: Array<[string, unknown]> = Array.isArray(current)
        ? current.map((item, index): [string, unknown] => [String(index), item])
        : Object.entries(current);
      for (let index = entries.length - 1; index >= 0; index--) {
        const [key, item] = entries[index];
        pending.push([child(path, key), item]);
        // A key is input too; it is reported (and visited) before its value.
        if (!Array.isArray(current) && problemOf(key)) {
          pending.push([child(path, key), key]);
        }
      }
    }
    if (details.length === 0) return value;
    throw new BadRequestException({
      message: details.map((detail) => detail.message),
      details,
    });
  }
}
