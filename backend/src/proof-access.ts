import type { SupabaseClient } from '@supabase/supabase-js';
import type { Row } from './http.js';

export function redactProof(record: Row): Row {
  const { photo_url, photo_signed_url: _url, ...entry } = record;
  return {
    ...entry,
    has_photo: typeof photo_url === 'string' && photo_url.length > 0,
  };
}

/** Sign once per admin page rather than once for every record. */
export async function mapProofUrls(
  db: SupabaseClient,
  records: Row[],
): Promise<Map<string, string>> {
  const paths = [
    ...new Set(
      records.flatMap((record) =>
        typeof record.photo_url === 'string' && record.photo_url ? [record.photo_url] : [],
      ),
    ),
  ];
  if (!paths.length) return new Map();

  const signed = await db.storage.from('cleaning-proofs').createSignedUrls(paths, 300);
  if (signed.error) console.error('Failed to sign proof URLs', signed.error);
  const urls = new Map<string, string>();
  for (const item of signed.data ?? []) {
    if (item.path && item.signedUrl && !item.error) urls.set(item.path, item.signedUrl);
  }
  return urls;
}
