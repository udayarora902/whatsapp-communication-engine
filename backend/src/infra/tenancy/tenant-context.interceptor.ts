import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Request } from 'express';
import { Observable } from 'rxjs';
import { runWithTenant } from './tenant-context';

// Guards cannot wrap the handler in an AsyncLocalStorage scope, because their async continuation
// is not the one the handler runs in. This interceptor runs after AuthGuard has resolved the
// organization and executes the rest of the request inside the tenant context.
@Injectable()
export class TenantContextInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }
    const request = context.switchToHttp().getRequest<Request>();
    const organizationId = request.organizationId;
    if (!organizationId) {
      return next.handle();
    }
    return new Observable((subscriber) => {
      const subscription = runWithTenant(organizationId, () => next.handle().subscribe(subscriber));
      return () => subscription.unsubscribe();
    });
  }
}
