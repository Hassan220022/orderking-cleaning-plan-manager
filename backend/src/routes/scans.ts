import type { FastifyInstance } from 'fastify';
import type { AuthService } from '../auth.js';
import {
  cleanError,
  dbError,
  first,
  HttpError,
  type ProviderError,
  parse,
  type Row,
  row,
  timedLimits,
} from '../http.js';
import { redactProof } from '../proof-access.js';
import * as s from '../schemas.js';
import {
  confirmScan,
  isPhoto,
  listScanRows,
  qrToken,
  scanRoomLabels,
  withScanRoom,
} from '../services/scans.js';

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

export function registerScanRoutes(app: FastifyInstance, auth: AuthService) {
  app.post('/scans/resolve', { config: timedLimits(25) }, async (req) => {
    const b = parse(s.resolveScan, req.body);
    const { db } = await auth.requireAuth(req, 'staff');
    const { data, error } = await db.rpc('resolve_cleaning_qr', {
      p_qr_token: qrToken(b.qr_token),
      p_scanned_at: b.scanned_at,
    });
    dbError(error);
    return row(data);
  });

  app.post('/scans', async (req) => {
    const b = parse(s.scan, req.body);
    const { db } = await auth.requireAuth(req, 'staff');
    const record = await confirmScan(db, b);
    return withScanRoom(record, await scanRoomLabels(db, [record], false));
  });

  app.post('/scans/sync', async (req) => {
    const batch = parse(s.scanBatch, req.body);
    const { db } = await auth.requireAuth(req, 'staff');
    const items: Array<{
      scan_id: string;
      ok: boolean;
      scan?: Row;
      error?: ReturnType<typeof cleanError>;
    }> = [];
    for (const b of batch.scans) {
      try {
        items.push({ scan_id: b.scan_id, ok: true, scan: await confirmScan(db, b) });
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        items.push({
          scan_id: b.scan_id,
          ok: false,
          error: cleanError(error.statusCode, error.message),
        });
      }
    }
    const labels = await scanRoomLabels(
      db,
      items.flatMap((item) => (item.scan ? [item.scan] : [])),
      false,
    );
    return {
      items: items.map((item) =>
        item.scan ? { ...item, scan: withScanRoom(item.scan, labels) } : item,
      ),
    };
  });

  app.post('/scans/:id/photo', { bodyLimit: 7_100_000, config: timedLimits(30) }, async (req) => {
    const { id } = parse(s.idParams, req.params);
    const b = parse(s.photo, req.body);
    const { db, profile } = await auth.requireAuth(req, 'staff');
    const decoded = Buffer.from(b.base64, 'base64');
    if (decoded.length > MAX_PHOTO_BYTES) {
      throw new HttpError(413, 'Proof photo must be at most 5 MiB.');
    }
    if (
      decoded.toString('base64').replace(/=+$/, '') !== b.base64.replace(/=+$/, '') ||
      !isPhoto(decoded, b.mime_type)
    ) {
      throw new HttpError(400, 'File bytes do not match the declared image format.');
    }
    const result = await db
      .from('scans')
      .select('*')
      .eq('id', id)
      .eq('user_id', profile.id)
      .single();
    dbError(result.error);
    const previous = row(result.data);
    if (previous.photo_url) return redactProof(previous);
    const ext = b.mime_type === 'image/jpeg' ? 'jpg' : b.mime_type === 'image/png' ? 'png' : 'webp';
    const path = `${profile.id}/${id}/proof.${ext}`;
    const upload = await db.storage
      .from('cleaning-proofs')
      .upload(path, decoded, { contentType: b.mime_type, upsert: false });
    if (upload.error) {
      const info = upload.error as ProviderError;
      const duplicate =
        ['409', 'Duplicate'].includes(String(info.statusCode ?? info.code)) ||
        /already exists/i.test(info.message ?? '');
      if (!duplicate) {
        throw new HttpError(502, 'Photo storage is temporarily unavailable; retry the saved scan.');
      }
    }
    const attachment = await db.rpc('attach_cleaning_photo', {
      p_scan: id,
      p_path: path,
    });
    dbError(attachment.error);
    return redactProof(row(first<Row>(attachment.data)));
  });

  app.get('/scans/my', async (req) => {
    const b = parse(s.myFilter, req.query);
    const { db, profile } = await auth.requireAuth(req, 'staff');
    return listScanRows(db, b, profile.id);
  });

  app.get('/scans', async (req) => {
    const b = parse(s.listFilter, req.query);
    const { db } = await auth.requireAuth(req, 'admin');
    return listScanRows(db, b, undefined, true);
  });
}
