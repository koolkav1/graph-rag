import sql from 'mssql';
import { settings } from './config';

export const pool = new sql.ConnectionPool({
  server: settings.databaseHost,
  database: settings.databaseName,
  authentication: { type: 'azure-active-directory-default' },
  options: { encrypt: true },
  pool: { max: 10, min: 0, idleTimeoutMillis: 30000 },
});
