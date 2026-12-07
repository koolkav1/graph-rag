export const settings = {
  databaseHost: process.env.INVOICING_DB_HOST,
  databaseName: process.env.INVOICING_DB_NAME,
  authIssuer: process.env.AUTH_ISSUER,
  authAudience: process.env.AUTH_AUDIENCE,
  authJwksUrl: process.env.AUTH_JWKS_URL,
};
