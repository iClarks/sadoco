export function resolvePgSsl(env: {
  DATABASE_URL?: string;
  PGSSL?: string;
}): false | { rejectUnauthorized: boolean } | undefined;
