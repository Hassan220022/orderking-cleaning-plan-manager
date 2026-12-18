import type { z } from 'zod';

export type Row = Record<string, unknown>;
export type ProviderError = {
  name?: string;
  code?: string;
  message?: string;
  status?: number | string;
  statusCode?: number | string;
};

export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

const errorNames: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  413: 'Payload Too Large',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
};

export function upstreamUnavailable(error?: ProviderError | null) {
  return (
    !!error &&
    (Number(error.status) >= 500 ||
      Number(error.status) === 0 ||
      error.name === 'AuthRetryableFetchError')
  );
}

/**
 * PostgREST answers 416 / PGRST103 when a page starts past the last row,
 * which can also happen on an exact multiple of the page size. Callers treat
 * that as an empty page instead of surfacing a server error.
 */
export function isRangeUnsatisfiable(error?: ProviderError | null) {
  return !!error && (error.code === 'PGRST103' || Number(error.status) === 416);
}

export function cleanError(statusCode: number, message: string) {
  return { statusCode, error: errorNames[statusCode] ?? 'Error', message };
}

export function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const output = schema.safeParse(input);
  if (!output.success) {
    const errors = output.error.issues
      .slice(0, 3)
      .map((x) => `${x.path.join('.') || 'request'}: ${x.message}`);
    throw new HttpError(400, errors.join('; '));
  }
  return output.data;
}

export function dbError(
  error: ProviderError | null | undefined,
  fallback = 'The database could not complete the request',
): void {
  if (!error) return;
  const raw = error.message ?? '';
  if (error.code === '42501')
    throw new HttpError(403, 'You do not have permission for this action.');
  if (error.code === 'P0002' || error.code === 'PGRST116') {
    throw new HttpError(
      404,
      raw.includes('QR') ? 'Invalid or inactive room QR.' : 'Record not found.',
    );
  }
  if (error.code === '23505') {
    const message = raw.includes('scheduled cleaning')
      ? 'This scheduled cleaning is already confirmed.'
      : raw.includes('already has proof')
        ? 'This scan already has proof.'
        : 'This record conflicts with an existing record.';
    throw new HttpError(409, message);
  }
  if (error.code === '22023') {
    const approved = [
      'No assignment is active',
      'Scan timestamp outside',
      'Schedules must be assigned',
      'Invalid proof object path',
      'An invalid checklist',
      'A scan ID is required',
    ];
    throw new HttpError(
      400,
      approved.some((x) => raw.startsWith(x)) ? raw : 'The supplied details are invalid.',
    );
  }
  if (error.code === 'PGRST103' || Number(error.status) === 416) {
    throw new HttpError(416, 'The requested page is outside the available records.');
  }
  if (['23514', '23503', '22P02', '22007', '22008'].includes(error.code ?? '')) {
    throw new HttpError(400, 'The supplied details violate a data rule.');
  }
  if (error.code === 'PGRST301' || error.status === 401) throw new HttpError(401, 'Sign in again.');
  throw new HttpError(502, fallback);
}

export function first<T>(data: T | T[] | null): T | null {
  return Array.isArray(data) ? (data[0] ?? null) : data;
}

export function row<T>(data: T | null): NonNullable<T> {
  if (data == null) throw new HttpError(404, 'Record not found.');
  return data;
}

export function isRow(val: unknown): val is Row {
  return !!val && typeof val === 'object' && !Array.isArray(val);
}

export function rows(data: unknown): Row[] {
  return Array.isArray(data) ? data.filter(isRow) : [];
}

export function timedLimits(max: number) {
  return { rateLimit: { max, timeWindow: '1 minute' } };
}

/** Combine an optional caller signal with a hard upstream timeout. */
export function timeoutSignal(timeoutMs: number, signal?: AbortSignal) {
  const limit = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, limit]) : limit;
}
