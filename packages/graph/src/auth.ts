// Generic OIDC for the hosted server (D26). Any provider that publishes
// /.well-known/openid-configuration works: Entra ID, Cognito, Google, Okta,
// Auth0. The token decides who is calling, their tenant and their roles;
// nothing a model sends can change them.

import {
  createRemoteJWKSet,
  type JWTPayload,
  type JWTVerifyGetKey,
  jwtVerify,
} from 'jose';
import { UserError } from '@graph-rag-kit/tools/lib';
import type { Audience } from './retrieve.js';

export interface Principal {
  subject: string;
  tenant: string | null;
  roles: string[];
}

export interface AuthSettings {
  issuer: string;
  audience: string;
  tenantClaim: string | null;
  roleClaim: string | null;
  /** Roles allowed in; required for the internal audience, so a client's token cannot reach the internal graph. */
  allowedRoles: string[];
}

export class AuthError extends Error {
  constructor(
    message: string,
    readonly status: 401 | 403,
  ) {
    super(message);
  }
}

export function authFromEnv(
  env: NodeJS.ProcessEnv,
  audience: Audience,
): AuthSettings {
  const issuer = env.OIDC_ISSUER_URL?.trim();
  const aud = env.OIDC_AUDIENCE?.trim();
  if (!issuer || !aud)
    throw new UserError(
      'the HTTP server needs OIDC_ISSUER_URL and OIDC_AUDIENCE; use --stdio for local runs without sign-in',
    );
  const allowedRoles = (env.OIDC_ALLOWED_ROLES ?? '')
    .split(',')
    .map((r) => r.trim())
    .filter(Boolean);
  const s: AuthSettings = {
    issuer,
    audience: aud,
    tenantClaim: env.OIDC_TENANT_CLAIM?.trim() || null,
    roleClaim: env.OIDC_ROLE_CLAIM?.trim() || null,
    allowedRoles,
  };
  if (audience === 'internal' && (!s.roleClaim || !allowedRoles.length))
    throw new UserError(
      'the internal audience needs OIDC_ROLE_CLAIM and OIDC_ALLOWED_ROLES (the staff roles), so that client sign-ins cannot reach the internal graph',
    );
  if (audience === 'client' && !s.tenantClaim)
    throw new UserError(
      "the client audience needs OIDC_TENANT_CLAIM: every read is limited to the caller's tenant",
    );
  return s;
}

/** Signing keys from the issuer's discovery document. */
export async function discoverKeys(
  issuer: string,
  fetchImpl: typeof fetch = fetch,
): Promise<JWTVerifyGetKey> {
  const url = `${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`;
  let res: Response;
  try {
    res = await fetchImpl(url);
  } catch (err) {
    throw new UserError(
      `OIDC discovery failed: cannot reach ${url} (${(err as Error).message})`,
    );
  }
  if (!res.ok)
    throw new UserError(`OIDC discovery failed: ${url} answered ${res.status}`);
  const doc = (await res.json()) as { jwks_uri?: string; issuer?: string };
  if (!doc.jwks_uri) throw new UserError(`${url} has no jwks_uri`);
  return createRemoteJWKSet(new URL(doc.jwks_uri));
}

function claimList(payload: JWTPayload, claim: string | null): string[] {
  if (!claim) return [];
  const v = payload[claim];
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === 'string') return v.split(/[\s,]+/).filter(Boolean);
  return [];
}

export type Verifier = (
  authorization: string | undefined,
) => Promise<Principal>;

export function createVerifier(
  s: AuthSettings,
  audience: Audience,
  keys: JWTVerifyGetKey,
): Verifier {
  return async (authorization) => {
    const m = authorization?.match(/^Bearer\s+(.+)$/i);
    if (!m) throw new AuthError('a bearer token is required', 401);
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(m[1], keys, {
        issuer: s.issuer,
        audience: s.audience,
      }));
    } catch (err) {
      throw new AuthError(`invalid token: ${(err as Error).message}`, 401);
    }
    const roles = claimList(payload, s.roleClaim);
    if (s.allowedRoles.length && !roles.some((r) => s.allowedRoles.includes(r)))
      throw new AuthError('the token carries none of the allowed roles', 403);
    const tenant = s.tenantClaim
      ? (claimList(payload, s.tenantClaim)[0] ?? null)
      : null;
    if (audience === 'client' && !tenant)
      throw new AuthError(`the token has no ${s.tenantClaim} claim`, 403);
    return { subject: String(payload.sub ?? ''), tenant, roles };
  };
}
