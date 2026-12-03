// A required environment variable: a missing one fails at the first call, with its name, not mid-run. The
// handler passes `process.env`; this module reads no global.
export function requiredEnv(env: Readonly<Record<string, string | undefined>>, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`missing required env var: ${name}`);
  return value;
}

/** A required integer variable (a number of seconds). */
export function requiredInt(env: Readonly<Record<string, string | undefined>>, name: string): number {
  const text = requiredEnv(env, name);
  const value = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(value)) throw new Error(`env var ${name} must be a whole number of at least 0, got ${JSON.stringify(text)}`);
  return value;
}
