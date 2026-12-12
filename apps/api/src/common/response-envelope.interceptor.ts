import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { map, type Observable } from 'rxjs';
import { Paginated } from './paginated';

/** Wraps every successful HTTP result as `{ data }`, or `{ data, meta }` for a page. */
@Injectable()
export class ResponseEnvelopeInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    return next
      .handle()
      .pipe(
        map((result: unknown) =>
          result instanceof Paginated
            ? { data: result.items, meta: result.meta }
            : { data: result ?? null },
        ),
      );
  }
}
