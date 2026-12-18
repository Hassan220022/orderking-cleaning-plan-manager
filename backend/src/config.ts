import { isIP } from 'node:net';
import { z } from 'zod';

const MAX_PROXY_ENTRIES = 20;
const MAX_PROXY_HOPS = 10;

function isProxyCidr(entry: string) {
  const [address, prefix, extra] = entry.split('/');
  if (extra !== undefined || !address || prefix === undefined) return false;
  if (!/^\d+$/.test(prefix)) return false;
  const family = isIP(address);
  if (!family) return false;
  const bits = Number(prefix);
  if (bits < 0) return false;
  // Reject a catch-all prefix: every client address would be treated as a trusted hop.
  return family === 4 ? bits >= 1 && bits <= 32 : bits >= 1 && bits <= 128;
}

function isTrustedProxyEntry(entry: string) {
  return isIP(entry) !== 0 || isProxyCidr(entry);
}

const trustProxy = z
  .string()
  .default('')
  .transform((raw) => raw.trim())
  .transform((raw, ctx) => {
    if (!raw) return false as const;
    if (/^\d+$/.test(raw)) {
      const hops = Number(raw);
      if (hops < 1 || hops > MAX_PROXY_HOPS) {
        ctx.addIssue({
          code: 'custom',
          message: `TRUST_PROXY accepts 1-${MAX_PROXY_HOPS} proxy hops, trusted proxy IPs or CIDRs`,
        });
        return z.NEVER;
      }
      return hops;
    }
    const entries = [...new Set(raw.split(',').map((entry) => entry.trim()))].filter(Boolean);
    if (
      entries.length === 0 ||
      entries.length > MAX_PROXY_ENTRIES ||
      entries.some((entry) => !isTrustedProxyEntry(entry))
    ) {
      ctx.addIssue({
        code: 'custom',
        message:
          `TRUST_PROXY accepts 1-${MAX_PROXY_HOPS} proxy hops or up to ${MAX_PROXY_ENTRIES} ` +
          'exact proxy IPs/CIDRs; wildcards, hostnames and catch-all prefixes are rejected',
      });
      return z.NEVER;
    }
    return entries;
  });

const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4100),
  HOST: z.string().default('0.0.0.0'),
  SUPABASE_URL: z
    .url()
    .refine(
      (x) =>
        x.startsWith('https://') ||
        new URL(x).hostname === 'localhost' ||
        new URL(x).hostname === '127.0.0.1',
      'Use HTTPS for hosted Supabase',
    ),
  SUPABASE_PUBLISHABLE_KEY: z
    .string()
    .min(20)
    .refine((x) => !x.startsWith('sb_secret_'), 'Do not use a secret key'),
  SUPABASE_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(10000),
  CORS_ORIGINS: z
    .string()
    .default(
      [
        'http://localhost:5174',
        'http://127.0.0.1:5174',
        'http://localhost:5173',
        'http://127.0.0.1:5173',
        'http://localhost:8081',
        'http://127.0.0.1:8081',
        'http://127.0.0.1:8082',
      ].join(','),
    ),
  PASSWORD_RESET_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((x) => x === 'true'),
  // Deprecated exact-IP allowlist kept for existing deployments. Prefer TRUST_PROXY.
  TRUSTED_PROXY_IPS: z
    .string()
    .default('')
    .transform((x) => [...new Set(x.split(',').map((ip) => ip.trim()))].filter(Boolean))
    .refine(
      (ips) => ips.length <= 10 && ips.every((ip) => !ip.includes('%') && isIP(ip) !== 0),
      'Supply up to ten exact proxy IP addresses; wildcards, hostnames and CIDRs are not accepted',
    ),
  TRUST_PROXY: trustProxy,
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type TrustProxySetting = number | string[] | false;
export type Config = Omit<z.infer<typeof schema>, 'TRUST_PROXY' | 'TRUSTED_PROXY_IPS'> & {
  /** Effective Fastify `trustProxy` value: hop count, trusted IP/CIDR list, or disabled. */
  TRUST_PROXY: TrustProxySetting;
  TRUSTED_PROXY_IPS: string[];
};

/** Decode the `role` claim from a legacy Supabase JWT, if the key is a JWT. */
export function keyRole(key: string): string | null {
  const payload = key.split('.')[1];
  if (!payload) return null;
  try {
    const decoded: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (decoded && typeof decoded === 'object' && 'role' in decoded) {
      const role = (decoded as { role?: unknown }).role;
      return typeof role === 'string' ? role : null;
    }
  } catch {
    // Publishable keys are opaque strings; only legacy keys carry a JWT payload.
  }
  return null;
}

export function parseConfig(env: Record<string, string | undefined>): Config {
  const result = schema.parse(env);
  const key = result.SUPABASE_PUBLISHABLE_KEY;
  if (key.startsWith('sb_secret_')) {
    throw new Error('A Supabase publishable key is required; secret keys are rejected');
  }
  const role = keyRole(key);
  if (role === 'service_role') {
    throw new Error('A Supabase service-role key must never be used by this server');
  }
  if (role && role !== 'anon') {
    throw new Error('A Supabase publishable or legacy anon key is required');
  }
  const effective: TrustProxySetting =
    result.TRUST_PROXY !== false
      ? result.TRUST_PROXY
      : result.TRUSTED_PROXY_IPS.length > 0
        ? result.TRUSTED_PROXY_IPS
        : false;
  return { ...result, TRUST_PROXY: effective };
}
