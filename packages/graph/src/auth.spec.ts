import {
  exportJWK,
  generateKeyPair,
  createLocalJWKSet,
  SignJWT,
  type JWK,
} from 'jose';
import {
  AuthError,
  authFromEnv,
  createVerifier,
  discoverKeys,
} from './auth.js';

const issuer = 'https://id.example.com';

async function keys() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = {
    ...(await exportJWK(publicKey)),
    kid: 'a',
    alg: 'RS256',
  } as JWK;
  const sign = (claims: Record<string, unknown>, aud = 'api') =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'a' })
      .setIssuer(issuer)
      .setAudience(aud)
      .setSubject('u1')
      .setExpirationTime('5m')
      .sign(privateKey);
  return { set: createLocalJWKSet({ keys: [jwk] }), sign };
}

describe('OIDC settings', () => {
  it('fails closed: staff roles for internal, a tenant claim for client', () => {
    const base = { OIDC_ISSUER_URL: issuer, OIDC_AUDIENCE: 'api' };
    expect(() => authFromEnv({}, 'internal')).toThrow(/OIDC_ISSUER_URL/);
    expect(() => authFromEnv(base, 'internal')).toThrow(/OIDC_ALLOWED_ROLES/);
    expect(() => authFromEnv(base, 'client')).toThrow(/OIDC_TENANT_CLAIM/);
    expect(
      authFromEnv(
        {
          ...base,
          OIDC_ROLE_CLAIM: 'roles',
          OIDC_ALLOWED_ROLES: 'support, eng',
        },
        'internal',
      ).allowedRoles,
    ).toEqual(['support', 'eng']);
  });

  it('names an unreachable issuer instead of crashing', async () => {
    const failing = (async () => {
      throw new Error('getaddrinfo ENOTFOUND');
    }) as typeof fetch;
    await expect(discoverKeys(issuer, failing)).rejects.toThrow(
      'OIDC discovery failed: cannot reach https://id.example.com/.well-known/openid-configuration',
    );
  });
});

describe('token verification', () => {
  it('takes tenant and roles from the token, in any claim shape', async () => {
    const k = await keys();
    const verify = createVerifier(
      {
        issuer,
        audience: 'api',
        tenantClaim: 'https://example.com/tenant',
        roleClaim: 'scp',
        allowedRoles: [],
      },
      'client',
      k.set,
    );
    expect(
      await verify(
        `Bearer ${await k.sign({ 'https://example.com/tenant': 't-9', scp: 'read write' })}`,
      ),
    ).toEqual({ subject: 'u1', tenant: 't-9', roles: ['read', 'write'] });
  });

  it('rejects missing, foreign-audience and tenantless tokens, and the wrong roles', async () => {
    const k = await keys();
    const client = createVerifier(
      {
        issuer,
        audience: 'api',
        tenantClaim: 'tid',
        roleClaim: 'roles',
        allowedRoles: [],
      },
      'client',
      k.set,
    );
    const status = async (p: Promise<unknown>) =>
      p.then(
        () => 200,
        (e) => (e instanceof AuthError ? e.status : 500),
      );
    expect(await status(client(undefined))).toBe(401);
    expect(await status(client('Basic abc'))).toBe(401);
    expect(
      await status(client(`Bearer ${await k.sign({ tid: 't' }, 'other')}`)),
    ).toBe(401);
    expect(await status(client(`Bearer ${await k.sign({})}`))).toBe(403);
    const staff = createVerifier(
      {
        issuer,
        audience: 'api',
        tenantClaim: null,
        roleClaim: 'roles',
        allowedRoles: ['staff'],
      },
      'internal',
      k.set,
    );
    expect(
      await status(staff(`Bearer ${await k.sign({ roles: ['customer'] })}`)),
    ).toBe(403);
    expect(
      await status(staff(`Bearer ${await k.sign({ roles: ['staff'] })}`)),
    ).toBe(200);
  });
});
