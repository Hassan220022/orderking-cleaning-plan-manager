import { useState } from 'react';
import { Image, Platform, Pressable, View } from 'react-native';
import { failure } from './api';
import type { Photo, Receipt, RoomIdentity } from './domain';
import { formatScanTime, previewChecklists } from './domain';
import { choosePhoto } from './photo';
import { Scanner } from './Scanner';
import { Box, Button, Copy, Glyph, layout, Notice, usePalette } from './ui';

export function ScanScreen({
  active,
  read,
  captured,
  invalid,
  reset,
  confirm,
  busy,
  error,
  online,
  room,
  resolving,
  queueReady,
}: {
  active: boolean;
  read: (s: string) => void;
  captured: boolean;
  invalid: boolean;
  reset: () => void;
  confirm: (checklist: Record<string, boolean>, photo: Photo | undefined) => void;
  busy: boolean;
  error: string;
  online: boolean;
  room?: RoomIdentity;
  resolving: boolean;
  queueReady: boolean;
}) {
  const p = usePalette();
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const [photo, setPhoto] = useState<Photo>();
  const [proofError, setProofError] = useState('');
  const [proofBusy, setProofBusy] = useState(false);
  const resetAll = () => {
    setChecks({});
    setPhoto(undefined);
    setProofError('');
    reset();
  };
  async function pick(camera: boolean) {
    setProofBusy(true);
    setProofError('');
    try {
      const selected = await choosePhoto(camera);
      if (selected) setPhoto(selected);
    } catch (e) {
      setProofError(failure(e));
    } finally {
      setProofBusy(false);
    }
  }
  return (
    <>
      <View style={{ gap: 4 }}>
        <Copy kind="eyebrow">Verify at the door</Copy>
        <Copy kind="title">Scan room QR</Copy>
        <Copy kind="muted">A cleaning can only be confirmed after a room QR is scanned.</Copy>
      </View>
      {!online ? (
        <Notice message="You’re offline. Scans stay on this device until you reconnect and the server accepts them." />
      ) : null}
      {invalid ? (
        <>
          <Notice
            message="That is not a Cleaning Plan room QR. Use the code posted at the assigned room."
            tone="bad"
          />
          <Button label="Try another QR" onPress={resetAll} />
        </>
      ) : captured ? (
        <Box style={{ gap: 12 }}>
          <View style={layout.row}>
            <Glyph name="checkmark-circle" color={p.good} />
            <Copy kind="section">QR captured</Copy>
          </View>
          <Copy kind="body" style={{ fontWeight: '700' }}>
            {room?.name ?? (resolving ? 'Checking room…' : 'Room not verified yet')}
          </Copy>
          <Copy kind="muted">
            {room?.floor ? `Floor ${room.floor} · ` : ''}
            {room
              ? 'Assignment checked. The server revalidates when saved.'
              : 'The server will check the room and time window when this syncs.'}
          </Copy>
          <Copy kind="section">
            Checklist <Copy kind="muted">· Optional</Copy>
          </Copy>
          {previewChecklists().map((label) => (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: !!checks[label] }}
              key={label}
              onPress={() => setChecks((state) => ({ ...state, [label]: !state[label] }))}
              style={[layout.row, { minHeight: 44 }]}
            >
              <Glyph
                name={checks[label] ? 'checkbox' : 'square-outline'}
                color={checks[label] ? p.brand : p.faint}
              />
              <Copy>{label}</Copy>
            </Pressable>
          ))}
          <Copy kind="section">
            Proof photo <Copy kind="muted">· Optional</Copy>
          </Copy>
          {photo ? (
            <>
              <Image
                accessibilityLabel="Selected proof photo"
                source={{ uri: `data:image/jpeg;base64,${photo.data}` }}
                style={{
                  height: 138,
                  width: '100%',
                  borderRadius: 11,
                  backgroundColor: p.surface2,
                }}
                resizeMode="cover"
              />
              <Button label="Remove photo" mode="light" onPress={() => setPhoto(undefined)} />
            </>
          ) : (
            <View style={layout.row}>
              <View style={{ flex: 1 }}>
                <Button
                  label="Choose photo"
                  mode="light"
                  busy={proofBusy}
                  onPress={() => {
                    void pick(false);
                  }}
                />
              </View>
              {Platform.OS !== 'web' ? (
                <View style={{ flex: 1 }}>
                  <Button
                    label="Take photo"
                    mode="light"
                    busy={proofBusy}
                    onPress={() => {
                      void pick(true);
                    }}
                  />
                </View>
              ) : null}
            </View>
          )}
          {proofError ? <Notice message={proofError} tone="bad" /> : null}
          {error ? <Notice message={error} tone="bad" /> : null}
          <Button
            label="Confirm cleaning"
            testID="scan-confirm"
            icon="checkmark-outline"
            busy={busy}
            disabled={proofBusy || !queueReady}
            onPress={() => confirm(checks, photo)}
          />
          <Button label="Cancel scan" mode="light" disabled={busy} onPress={resetAll} />
        </Box>
      ) : (
        <Scanner onRead={read} active={active} />
      )}
    </>
  );
}

const receiptCopy: Record<
  Receipt['state'],
  { title: string; description: string; tone: 'info' | 'good' | 'bad' }
> = {
  queued: {
    title: 'Scan saved on this device',
    description: 'Pending sync. This cleaning is not confirmed until the server accepts it.',
    tone: 'info',
  },
  'proof-pending': {
    title: 'Cleaning confirmed',
    description: 'The server saved your cleaning. The proof photo is still waiting to upload.',
    tone: 'info',
  },
  synced: {
    title: 'Cleaning synced',
    description: 'The server accepted your scan. It’s now in your cleaning history.',
    tone: 'good',
  },
  rejected: {
    title: 'Scan not accepted',
    description: 'This attempt did not count as a cleaning. Review the reason before trying again.',
    tone: 'bad',
  },
  'proof-rejected': {
    title: 'Cleaning confirmed, photo rejected',
    description: 'The cleaning counts. The server did not accept the optional proof photo.',
    tone: 'bad',
  },
};

export function ScanReceiptScreen({
  receipt,
  next,
  history,
}: {
  receipt: Receipt;
  next: () => void;
  history: () => void;
}) {
  const p = usePalette();
  const copy = receiptCopy[receipt.state];
  const background = copy.tone === 'bad' ? p.badBg : copy.tone === 'good' ? p.goodBg : p.surface2;
  const foreground = copy.tone === 'bad' ? p.bad : copy.tone === 'good' ? p.good : p.brand;
  const icon =
    copy.tone === 'bad'
      ? 'alert-circle-outline'
      : copy.tone === 'good'
        ? 'checkmark-circle-outline'
        : 'cloud-upload-outline';
  return (
    <>
      <Box testID="scan-confirmation" style={{ marginTop: 8, padding: 20, gap: 12 }}>
        <View style={[layout.iconBox, { backgroundColor: background }]}>
          <Glyph name={icon} color={foreground} />
        </View>
        <Copy kind="eyebrow">Scan receipt</Copy>
        <Copy kind="title">{copy.title}</Copy>
        <Copy>{copy.description}</Copy>
        <View style={{ backgroundColor: p.surface2, borderRadius: 12, padding: 12, gap: 3 }}>
          <Copy kind="small">ROOM</Copy>
          <Copy kind="section">{receipt.room?.name ?? 'Unknown room'}</Copy>
          {receipt.room?.floor ? <Copy kind="muted">Floor {receipt.room.floor}</Copy> : null}
          <Copy kind="muted">{formatScanTime(receipt.scannedAt)}</Copy>
        </View>
        {receipt.error ? <Notice message={receipt.error} tone="bad" /> : null}
      </Box>
      <Button label="Scan another room" icon="scan-outline" onPress={next} />
      <Button label="Open History" mode="light" icon="time-outline" onPress={history} />
    </>
  );
}
