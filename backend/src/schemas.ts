import { z } from 'zod';

const uuid = z.uuid();
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/, 'Use 24-hour HH:MM');
const short = z.string().trim().min(1).max(120);
/** Matches the Supabase Auth minimum password length configured for this project. */
export const MIN_PASSWORD_LENGTH = 8;
const newPassword = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters`)
  .max(128);
const email = z
  .string()
  .trim()
  .email()
  .max(254)
  .transform((x) => x.toLowerCase());
export const idParams = z.object({ id: uuid });
export const empty = z.object({}).strict();
export const login = z.object({ email, password: z.string().min(1).max(128) }).strict();
export const register = z.object({ email, password: newPassword, name: short }).strict();
export const forgot = z.object({ email }).strict();
export const reset = z
  .object({
    email,
    code: z
      .string()
      .trim()
      .regex(/^[0-9]{6,10}$/, 'Use the numeric recovery code'),
    password: newPassword,
  })
  .strict();
export const refresh = z.object({ refresh_token: z.string().min(20).max(4096) }).strict();
const floor = z
  .union([z.string().trim().min(1).max(50), z.number().int().min(-99).max(999)])
  .transform(String);
export const newRoom = z.object({ name: short, floor, is_active: z.boolean().optional() }).strict();
export const roomPatch = z
  .object({
    name: short.optional(),
    floor: floor.optional(),
    is_active: z.boolean().optional(),
    regenerate_qr: z.boolean().optional(),
  })
  .strict()
  .refine((x) => Object.keys(x).length > 0, 'Supply at least one room change');
const scheduleBase = z
  .object({
    assigned_to: uuid,
    frequency: z.enum(['daily', 'weekdays', 'weekly']),
    weekday: z.number().int().min(1).max(7).nullable().optional(),
    window_start: time,
    window_end: time,
    is_active: z.boolean().optional(),
  })
  .strict();
export const newSchedule = scheduleBase.superRefine((x, c) => {
  if ((x.frequency === 'weekly') !== (x.weekday != null))
    c.addIssue({
      code: 'custom',
      path: ['weekday'],
      message: 'Weekly schedules require an ISO weekday; other frequencies omit it',
    });
  if (x.window_start.slice(0, 5) === x.window_end.slice(0, 5))
    c.addIssue({
      code: 'custom',
      path: ['window_end'],
      message: 'Window must have a nonzero duration',
    });
});
export const schedulePatch = scheduleBase
  .partial()
  .refine((x) => Object.keys(x).length > 0, 'Supply at least one schedule change');
const checklist = z
  .record(
    z.string().min(1).max(80),
    z.union([z.boolean(), z.string().max(600), z.number().finite(), z.null()]),
  )
  .refine(
    (obj) => Object.keys(obj).length <= 30 && Buffer.byteLength(JSON.stringify(obj)) <= 8192,
    'Checklist is too large',
  );
export const resolveScan = z
  .object({
    qr_token: z.string().trim().min(8).max(300),
    scanned_at: z.iso.datetime({ offset: true }),
  })
  .strict();
export const scan = resolveScan.extend({
  scan_id: uuid,
  checklist: checklist.default({}),
});
export type ScanInput = z.infer<typeof scan>;
export const scanBatch = z.object({ scans: z.array(scan).min(1).max(25) }).strict();
export const photo = z
  .object({
    base64: z
      .string()
      .min(4)
      .max(6_990_512)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Expected raw base64'),
    mime_type: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  })
  .strict();
const date = z.iso.date();
const paging = {
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
};
const filterBase = z
  .object({
    room_id: uuid.optional(),
    user_id: uuid.optional(),
    staff_id: uuid.optional(),
    from: date.optional(),
    to: date.optional(),
  })
  .strict();
function checkPeriod(x: { from?: string; to?: string }, ctx: z.RefinementCtx) {
  if (x.from && x.to && x.from > x.to)
    ctx.addIssue({
      code: 'custom',
      path: ['to'],
      message: 'End date must not precede start date',
    });
}
export const listFilter = filterBase.extend(paging).superRefine(checkPeriod);
export const myFilter = z
  .object({ ...paging, from: date.optional(), to: date.optional() })
  .strict()
  .superRefine(checkPeriod);
export const overdueFilter = filterBase.superRefine(checkPeriod);
export const proofFilter = filterBase
  .extend({ room_id: uuid, format: z.enum(['csv', 'pdf']).default('pdf') })
  .superRefine(checkPeriod);
export const dashboardFilter = z.object({ date: date.optional() }).strict();
