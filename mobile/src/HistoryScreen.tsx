import { View } from 'react-native';
import type { Pending, Scan } from './domain';
import { formatScanTime } from './domain';
import { Box, Button, Copy, Empty, layout, Notice, Pill, Skeleton, usePalette } from './ui';

export function HistoryScreen({
  history,
  pending,
  loading,
  more,
  error,
  refresh,
  next,
  sync,
  syncing,
  onRemove,
}: {
  history: Scan[];
  pending: Pending[];
  loading: boolean;
  more: boolean;
  error: string;
  refresh: () => void;
  next: () => void;
  sync: () => void;
  syncing: boolean;
  onRemove: (id: string) => void;
}) {
  const p = usePalette();
  const waiting = pending.filter((item) => !item.error);
  return (
    <>
      <View style={{ gap: 4 }}>
        <Copy kind="eyebrow">Activity record</Copy>
        <Copy kind="title">Cleaning history</Copy>
        <Copy kind="muted">Confirmed cleanings and scans waiting on this device.</Copy>
      </View>
      {waiting.length > 0 ? (
        <Button
          label="Sync now"
          mode="light"
          icon="cloud-upload-outline"
          onPress={sync}
          busy={syncing}
        />
      ) : null}
      {pending.map((item) => (
        <Box key={item.input.scan_id}>
          <View style={layout.between}>
            <Copy kind="section">{item.room?.name ?? 'Unknown room'}</Copy>
            <Pill value={item.error ? 'failed' : item.scanSynced ? 'proof pending' : 'pending'} />
          </View>
          <Copy kind="muted">{formatScanTime(item.input.scanned_at)}</Copy>
          <Copy kind="small" color={p.faint}>
            {item.error ??
              (item.scanSynced
                ? 'Cleaning saved. Photo will upload when connected.'
                : 'Stored on this device, awaiting server verification.')}
          </Copy>
          {item.error ? (
            <Button
              label="Dismiss rejected attempt"
              mode="light"
              onPress={() => onRemove(item.input.scan_id)}
            />
          ) : null}
        </Box>
      ))}
      {error ? (
        <>
          <Notice message={error} tone="bad" />
          <Button label="Retry history" mode="light" onPress={refresh} />
        </>
      ) : null}
      {loading && history.length === 0 ? (
        <Skeleton />
      ) : history.length === 0 && pending.length === 0 ? (
        <Empty
          icon="time-outline"
          title="Nothing recorded yet"
          body="A saved scan appears here while it waits for the server to confirm it."
        />
      ) : null}
      {history.map((scan) => (
        <Box key={scan.id} testID="confirmed-cleaning">
          <View style={layout.between}>
            <Copy kind="section" style={{ flex: 1 }}>
              {scan.room_name ?? scan.room?.name ?? 'Room cleaning'}
            </Copy>
            <Pill value="done" />
          </View>
          <Copy kind="muted">{formatScanTime(scan.scanned_at)}</Copy>
          {scan.has_photo || scan.photo_signed_url || scan.photo_url ? (
            <Copy kind="small" color={p.good}>
              Proof photo stored
            </Copy>
          ) : null}
        </Box>
      ))}
      {more ? <Button mode="light" label="Load more" onPress={next} busy={loading} /> : null}
    </>
  );
}
