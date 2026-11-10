import { SetMetadata } from '@nestjs/common';

export const PERMISSIONS_KEY = 'requiredPermissions';
export const RequirePermissions = (...permissions: string[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

export const ALLOW_API_KEY = 'allowApiKey';
export const AllowApiKey = () => SetMetadata(ALLOW_API_KEY, true);

export const SKIP_ORG_KEY = 'skipOrganizationScope';
export const SkipOrganizationScope = () => SetMetadata(SKIP_ORG_KEY, true);

export const PLATFORM_ADMIN_KEY = 'platformAdminOnly';
export const PlatformAdminOnly = () => SetMetadata(PLATFORM_ADMIN_KEY, true);
