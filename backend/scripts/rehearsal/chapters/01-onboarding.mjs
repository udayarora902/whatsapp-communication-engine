import { api, check, get, post, request, session } from '../lib/http.mjs';
import { step } from '../lib/report.mjs';
import { totp } from '../lib/totp.mjs';

const PASSWORD = 'Rehearsal-password-2026';

function register(email, fullName, organizationName) {
  return post(api('/auth/register'), { email, password: PASSWORD, fullName, organizationName }, undefined, 201);
}

// A business signs up, verifies its email, brings in a support agent and turns on MFA.
export async function onboarding(state) {
  const ownerEmail = `owner.${state.runId}@rehearsal.example.com`;
  const agentEmail = `agent.${state.runId}@rehearsal.example.com`;

  await step('register the owner with an organization', async () => {
    const body = await register(ownerEmail, 'Olivia Owner', `Rehearsal Retail ${state.runId}`);
    check(body.organization?.id && body.tokens?.accessToken, 'register returned no organization or tokens');
    check(typeof body.emailVerificationToken === 'string', 'dev verification token was not exposed');
    state.orgId = body.organization.id;
    state.ownerId = body.user.id;
    state.ownerEmail = ownerEmail;
    state.owner = session({ token: body.tokens.accessToken, organizationId: state.orgId });
    state.verificationToken = body.emailVerificationToken;
  });

  await step('verify the owner email with the dev token', async () => {
    await post(api('/auth/verify-email'), { token: state.verificationToken });
  });

  await step('read /auth/me and see the verified owner of the organization', async () => {
    const me = await get(api('/auth/me'), state.owner);
    check(me.email === ownerEmail, `me returned ${me.email}`);
    check(me.emailVerified === true, 'email is not verified after verification', me);
    const membership = me.organizations?.find((o) => o.id === state.orgId);
    check(membership?.role === 'owner', `owner membership missing: ${JSON.stringify(me.organizations)}`);
  });

  await step('invite a support agent', async () => {
    const body = await post(api('/members/invitations'), { email: agentEmail, role: 'support_agent' }, state.owner, 201);
    check(typeof body.token === 'string', 'dev invitation token was not exposed');
    state.invitationToken = body.token;
  });

  await step('register the agent without an organization', async () => {
    const body = await register(agentEmail, 'Arjun Agent');
    check(body.organization === null, 'agent should not get an organization of their own');
    state.agentId = body.user.id;
    state.agentEmail = agentEmail;
    state.agentToken = body.tokens.accessToken;
  });

  await step('agent accepts the invitation', async () => {
    const member = await post(api('/organizations/invitations/accept'), { token: state.invitationToken }, session({ token: state.agentToken }));
    check(member.organizationId === state.orgId, 'membership is for another organization');
  });

  await step('agent logs in and has the support_agent role in the organization', async () => {
    const login = await post(api('/auth/login'), { email: agentEmail, password: PASSWORD });
    state.agent = session({ token: login.tokens.accessToken, organizationId: state.orgId });
    const current = await get(api(`/organizations/${state.orgId}/current`), state.agent);
    check(current.role === 'support_agent', `agent role is ${current.role}`);
    check(current.permissions.includes('inbox:read'), 'agent cannot read the inbox');
    check(!current.permissions.includes('billing:manage'), 'agent should not manage billing');
  });

  await step('owner enables MFA with a TOTP code computed by the script', async () => {
    const setup = await post(api('/auth/mfa/setup'), undefined, state.owner);
    check(/^otpauth:\/\/totp\//.test(setup.otpauthUrl), 'setup returned no otpauth url');
    state.mfaSecret = setup.secret;
    const enabled = await post(api('/auth/mfa/enable'), { code: totp(setup.secret) }, state.owner);
    check(enabled.enabled === true && enabled.recoveryCodes?.length > 0, 'MFA was not enabled');
  });

  await step('password login now returns an MFA challenge', async () => {
    const login = await post(api('/auth/login'), { email: ownerEmail, password: PASSWORD });
    check(login.mfaRequired === true && login.mfaToken, 'login did not ask for a second factor');
    check(!login.tokens, 'tokens were issued before the second factor');
    state.mfaToken = login.mfaToken;
  });

  await step('a wrong code is rejected and the right code completes the login', async () => {
    const wrong = await request('POST', api('/auth/login/mfa'), { body: { mfaToken: state.mfaToken, code: '000000' } });
    check(wrong.status === 401 || wrong.status === 400, `wrong code returned ${wrong.status}`, wrong);
    // The enable step consumed the current time step, so the next one is used to avoid replay.
    const ok = await post(api('/auth/login/mfa'), { mfaToken: state.mfaToken, code: totp(state.mfaSecret, 1) });
    check(ok.tokens?.accessToken, 'MFA login returned no tokens');
    state.owner = session({ token: ok.tokens.accessToken, organizationId: state.orgId });
    const status = await get(api('/auth/mfa'), state.owner);
    check(status.enabled === true, 'MFA status is not enabled');
  });
}
