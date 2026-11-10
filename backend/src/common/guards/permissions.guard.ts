import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { PERMISSIONS_KEY, PLATFORM_ADMIN_KEY } from '../decorators/permissions.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ForbiddenDomainError } from '../errors/domain.errors';
import { AuthorizationService } from '../../modules/rbac/authorization.service';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly authorization: AuthorizationService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) {
      return true;
    }
    const request = context.switchToHttp().getRequest<Request>();
    const principal = request.principal;
    if (!principal) {
      return false;
    }
    if (
      this.reflector.getAllAndOverride<boolean>(PLATFORM_ADMIN_KEY, targets) &&
      !principal.isPlatformAdmin
    ) {
      throw new ForbiddenDomainError('Platform administrator access required');
    }
    const required = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, targets) ?? [];
    if (required.length === 0) {
      return true;
    }
    if (!this.authorization.hasAll(principal, required)) {
      throw new ForbiddenDomainError(`Missing permission: ${required.join(', ')}`);
    }
    return true;
  }
}
