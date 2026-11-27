import { NextResponse } from 'next/server';
import { callApi, clearSession, isSameOrigin, readRefreshToken, respondWithSession } from '@/lib/server/session';

// Thin backend for frontend: every route that creates or rotates a session passes through here
// so the refresh token can be kept in an httpOnly cookie.
const PASS_THROUGH: Record<string, string> = {
  login: '/auth/login',
  'login-mfa': '/auth/login/mfa',
  register: '/auth/register',
  'sso-exchange': '/auth/sso/exchange',
  google: '/auth/google',
};

function forbidden() {
  return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Cross origin request refused' } }, { status: 403 });
}

export async function POST(request: Request, ctx: { params: Promise<{ action: string }> }) {
  if (!isSameOrigin(request)) return forbidden();
  const { action } = await ctx.params;
  const forwarded = { 'user-agent': request.headers.get('user-agent') ?? 'whatsapp-communication-engine-web' };

  if (action in PASS_THROUGH) {
    const body = await request.json().catch(() => ({}));
    const res = await callApi(PASS_THROUGH[action] as string, { body, headers: forwarded });
    return respondWithSession(res.status, res.body);
  }

  if (action === 'refresh') {
    const refreshToken = await readRefreshToken();
    if (!refreshToken) {
      return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'No session' } }, { status: 401 });
    }
    const res = await callApi('/auth/refresh', { body: { refreshToken }, headers: forwarded });
    if (res.status !== 200) await clearSession();
    return respondWithSession(res.status, res.body);
  }

  if (action === 'logout') {
    const refreshToken = await readRefreshToken();
    if (refreshToken) await callApi('/auth/logout', { body: { refreshToken }, headers: forwarded });
    await clearSession();
    return new NextResponse(null, { status: 204 });
  }

  return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Unknown session action' } }, { status: 404 });
}
