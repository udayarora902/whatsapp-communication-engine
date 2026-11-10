import { AuthPrincipal } from './auth-principal';

declare global {
  namespace Express {
    interface Request {
      principal?: AuthPrincipal;
      organizationId?: string;
      rawBody?: Buffer;
      id?: string;
    }
  }
}

export {};
