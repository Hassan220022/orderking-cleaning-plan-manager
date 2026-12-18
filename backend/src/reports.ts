import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { Buffer } from 'node:buffer';

export const zone = 'Africa/Cairo';
const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: zone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const isoClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: zone,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});
const proofClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: zone,
  timeZoneName: 'longOffset',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});
export function cairoToday(date = new Date()) {
  return dayFormat.format(date);
}
export function plusDay(day: string, delta: number) {
  const value = new Date(day + 'T12:00:00Z');
  value.setUTCDate(value.getUTCDate() + delta);
  return value.toISOString().slice(0, 10);
}
export function cairoBoundary(day: string) {
  const target = Date.parse(day + 'T00:00:00Z');
  let ms = target;
  for (let i = 0; i < 3; i++) {
    const p = Object.fromEntries(
      isoClock.formatToParts(ms).map((a) => [a.type, a.value]),
    );
    const actual = Date.parse(
      `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`,
    );
    const correction = target - actual;
    if (!correction) break;
    ms += correction;
  }
  // Egypt can advance its clocks at midnight, making 00:00 nonexistent.
  // Choose the first real minute with the requested date, never the day before it.
  if (cairoToday(new Date(ms)) < day) {
    let lo = ms,
      hi = ms + 4 * 3600_000;
    while (hi - lo > 1000) {
      const mid = Math.floor((hi + lo) / 2000) * 1000;
      if (mid <= lo) break;
      if (cairoToday(new Date(mid)) < day) lo = mid;
      else hi = mid;
    }
    ms = hi;
  }
  return new Date(ms).toISOString();
}
export function period(from?: string, to?: string): [string, string] {
  const last = to ?? cairoToday();
  const first = from ?? plusDay(last, -6);
  if (first > last || (Date.parse(last) - Date.parse(first)) / 86_400_000 > 31)
    throw new RangeError('Choose a report period of up to 32 days.');
  return [first, last];
}
function csvCell(value: unknown) {
  let str = value == null ? '' : String(value);
  if (/^\s*[=+\-@\t\r]/u.test(str)) str = "'" + str;
  return '"' + str.replaceAll('"', '""') + '"';
}
export type ProofRow = {
  id: string;
  room_name: string;
  staff_name: string;
  scanned_at: string;
  synced_at: string;
  checklist: unknown;
  has_photo: boolean;
};
function proofInstant(value: string) {
  // Supabase uses timestamptz. Do not interpret an offset-less string in the
  // API server's local zone if malformed data reaches an export.
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return null;
  const at = new Date(value);
  return Number.isFinite(at.getTime()) ? at : null;
}
export function formatCairoProofInstant(value: string) {
  const at = proofInstant(value);
  if (!at) return 'Unavailable';
  const local = Object.fromEntries(
    proofClock.formatToParts(at).map(({ type, value }) => [type, value]),
  );
  const offset = local.timeZoneName?.replace(/^GMT/, 'UTC') ?? '';
  return `${local.year}-${local.month}-${local.day} ${local.hour}:${local.minute} ${offset}`.trim();
}
export function proofCsv(rows: ProofRow[]) {
  const headings = [
    'Scan ID',
    'Room',
    'Staff',
    'Scanned at (UTC)',
    'Synced at (UTC)',
    'Checklist',
    'Photo on file',
  ];
  return (
    [
      headings,
      ...rows.map((r) => [
        r.id,
        r.room_name,
        r.staff_name,
        proofInstant(r.scanned_at)?.toISOString() ?? '',
        proofInstant(r.synced_at)?.toISOString() ?? '',
        JSON.stringify(r.checklist),
        r.has_photo ? 'Yes' : 'No',
      ]),
    ]
      .map((row) => row.map(csvCell).join(','))
      .join('\r\n') + '\r\n'
  );
}
function standardText(s: string) {
  return s.normalize('NFKD').replace(/[^\x20-\x7e]/g, '?');
}
export async function proofPdf(
  rows: ProofRow[],
  label: string,
  from: string,
  to: string,
) {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const pageSize: [number, number] = [595, 842];
  const ink = rgb(0.1, 0.19, 0.17),
    soft = rgb(0.36, 0.45, 0.42);
  let page = doc.addPage(pageSize);
  let y = 0;
  function heading() {
    y = 785;
    const line = (text: string, size: number, font = regular) => {
      page.drawText(standardText(text), {
        x: 47,
        y,
        size,
        font,
        color: ink,
        maxWidth: 502,
      });
      y -= size + 9;
    };
    line('ORDERKING / CLEANING PLAN', 11, bold);
    line('Cleaning proof report', 24, bold);
    line(`${label}  |  ${from} to ${to}  |  ${rows.length} confirmed`, 10);
    line(`Dates and times: ${zone} (24-hour)`, 10);
    page.drawLine({
      start: { x: 47, y },
      end: { x: 545, y },
      thickness: 0.65,
      color: soft,
    });
    y -= 24;
  }
  heading();
  if (!rows.length)
    page.drawText('No confirmed cleanings during this period.', {
      x: 47,
      y,
      size: 11,
      font: regular,
      color: soft,
    });
  for (const row of rows) {
    if (y < 102) {
      page = doc.addPage(pageSize);
      heading();
    }
    const item = [
      `Scanned ${formatCairoProofInstant(row.scanned_at)}  |  ${row.staff_name}`,
      `Scan ${row.id}  |  Proof photo: ${row.has_photo ? 'on file' : 'not supplied'}`,
      `Synced ${formatCairoProofInstant(row.synced_at)}  |  Checklist: ${JSON.stringify(row.checklist).slice(0, 92)}`,
    ];
    item.forEach((entry, index) => {
      page.drawText(standardText(entry).slice(0, 115), {
        x: 47,
        y,
        size: index === 0 ? 11 : 8,
        font: index === 0 ? bold : regular,
        color: index === 0 ? ink : soft,
        maxWidth: 498,
      });
      y -= 15;
    });
    y -= 14;
  }
  for (const [index, item] of doc.getPages().entries()) {
    item.drawText(
      `Private proof export  /  Page ${index + 1} of ${doc.getPageCount()}`,
      { x: 47, y: 33, size: 8, font: regular, color: soft },
    );
  }
  doc.setTitle('OrderKing Cleaning Proof Report');
  return Buffer.from(await doc.save());
}

/** "On duty" reflects distinct staff scheduled for the selected Cairo date. */
export function countAssignedStaff(
  rows: Array<{ occurrence_date?: unknown; assigned_to?: unknown }>,
  date: string,
) {
  return new Set(
    rows.flatMap((record) =>
      record.occurrence_date === date &&
      typeof record.assigned_to === 'string' &&
      record.assigned_to
        ? [record.assigned_to]
        : [],
    ),
  ).size;
}
