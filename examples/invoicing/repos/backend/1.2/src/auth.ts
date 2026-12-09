import { jwtBearer } from './framework';
import { settings } from './config';

export const auth = jwtBearer({
  issuer: settings.authIssuer,
  audience: settings.authAudience,
  jwksUri: settings.authJwksUrl,
  rolesClaim: 'roles',
});
