import { readFile } from 'node:fs/promises';
import bcrypt from 'bcryptjs';

const staff = process.env.CLEANING_DEMO_STAFF_PASSWORD;
const admin = process.env.CLEANING_DEMO_ADMIN_PASSWORD;
function valid(value: string | undefined): value is string {
  return !!value && Buffer.byteLength(value) >= 16 && Buffer.byteLength(value) <= 72;
}
if (!valid(staff) || !valid(admin) || staff === admin) {
  console.error(
    'Set distinct CLEANING_DEMO_STAFF_PASSWORD and CLEANING_DEMO_ADMIN_PASSWORD (16–72 bytes).',
  );
  process.exitCode = 1;
} else {
  const template = await readFile(new URL('./seed.template.sql', import.meta.url), 'utf8');
  const [staffHash, adminHash] = await Promise.all([
    bcrypt.hash(staff, 12),
    bcrypt.hash(admin, 12),
  ]);
  process.stdout.write(
    template
      .replace('__STAFF_PASSWORD_HASH__', () => staffHash)
      .replace('__ADMIN_PASSWORD_HASH__', () => adminHash),
  );
}
