import React, { useMemo, useState } from 'react';
import {
  Image,
  Platform,
  Pressable,
  ScrollView,
  Switch,
  View,
} from 'react-native';
import type {
  Pending,
  Photo,
  Receipt,
  Room,
  RoomIdentity,
  Scan,
  Session,
} from './domain';
import {
  formatScanTime,
  labelTime,
  matches,
  previewChecklists,
} from './domain';
import { choosePhoto } from './photo';
import { failure } from './api';
import { Scanner } from './Scanner';
import {
  Box,
  Button,
  Chip,
  Copy,
  Empty,
  Field,
  Glyph,
  Notice,
  Pill,
  Skeleton,
  layout,
  usePalette,
} from './ui';
export type ThemeMode = 'system' | 'light' | 'dark';
export function RoomScreen({
  rooms,
  loading,
  error,
  refresh,
  scan,
}: {
  rooms: Room[];
  loading: boolean;
  error: string;
  refresh: () => void;
  scan: () => void;
}) {
  const p = usePalette(),
    [q, setQ] = useState(''),
    [floor, setFloor] = useState('All'),
    [status, setStatus] = useState('All');
  const floors = useMemo(
    () =>
      [...new Set(rooms.map((r) => r.floor))].sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true }),
      ),
    [rooms],
  );
  const filtered = rooms.filter((r) => matches(r, q, floor, status));
  const stats = [
    ['Due', rooms.filter((x) => x.status === 'due').length],
    ['Done', rooms.filter((x) => x.status === 'done').length],
    ['Overdue', rooms.filter((x) => x.status === 'overdue').length],
  ] as const;
  return (
    <>
      <View
        style={{
          borderRadius: 18,
          backgroundColor: '#113f36',
          padding: 15,
          gap: 8,
        }}
      >
        <Copy kind="eyebrow" color={p.accent}>
          Today • Cairo time
        </Copy>
        <Copy kind="hero" color="#f5fff6">
          Your rooms
        </Copy>
        <View style={{ flexDirection: 'row', gap: 7, marginTop: 3 }}>
          {stats.map(([name, count]) => (
            <View
              key={name}
              style={{
                flex: 1,
                backgroundColor: p.accentInk,
                borderRadius: 12,
                paddingHorizontal: 9,
                paddingVertical: 8,
              }}
            >
              <Copy kind="section" color={p.accent}>
                {count}
              </Copy>
              <Copy kind="small" color="#e2f4e6">
                {name}
              </Copy>
            </View>
          ))}
        </View>
      </View>
      <Field
        label="Search rooms"
        testID="room-search"
        placeholder="Search name or floor"
        value={q}
        onChangeText={setQ}
        autoCapitalize="none"
      />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: 7 }}
      >
        {['All', 'Due', 'Done', 'Overdue'].map((s) => (
          <Chip
            key={s}
            label={s === 'All' ? 'All statuses' : s}
            selected={s === status}
            onPress={() => setStatus(s)}
          />
        ))}
      </ScrollView>
      {floors.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ gap: 7 }}
        >
          <Chip
            label="All floors"
            selected={floor === 'All'}
            onPress={() => setFloor('All')}
          />
          {floors.map((f) => (
            <Chip
              key={f}
              label={/^\d+$/.test(f) ? `Floor ${f}` : f}
              selected={floor === f}
              onPress={() => setFloor(f)}
            />
          ))}
        </ScrollView>
      ) : null}
      {error ? (
        <>
          <Notice message={error} tone="bad" />
          <Button
            label="Refresh rooms"
            mode="light"
            icon="refresh-outline"
            onPress={refresh}
          />
        </>
      ) : null}
      {loading && rooms.length === 0 ? (
        <Skeleton />
      ) : filtered.length === 0 ? (
        <Empty
          icon="business-outline"
          title={rooms.length ? 'No matching rooms' : 'No assigned rooms'}
          body={
            rooms.length
              ? 'Try a different search or one fewer filter.'
              : 'New assignments will appear here when your plan is available.'
          }
        />
      ) : null}
      {filtered.map((room, i) => (
        <Box
          key={`${room.id}-${room.window_start}-${i}`}
          testID="assigned-room"
          style={{ gap: 7 }}
        >
          <View style={layout.between}>
            <View style={{ flex: 1, gap: 3 }}>
              <Copy kind="section">{room.name}</Copy>
              <Copy kind="muted">
                {/^\d+$/.test(room.floor) ? `Floor ${room.floor}` : room.floor}
              </Copy>
            </View>
            <Pill value={room.status} />
          </View>
          <View style={layout.row}>
            <Glyph name="time-outline" size={15} />
            <Copy kind="small" color={p.faint}>
              {labelTime(room.window_start)} to {labelTime(room.window_end)}
            </Copy>
          </View>
        </Box>
      ))}
      <Button label="Scan a room QR" icon="scan-outline" onPress={scan} />
    </>
  );
}
export function ScanScreen({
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
  read: (s: string) => void;
  captured: boolean;
  invalid: boolean;
  reset: () => void;
  confirm: (
    checklist: Record<string, boolean>,
    photo: Photo | undefined,
  ) => void;
  busy: boolean;
  error: string;
  online: boolean;
  room?: RoomIdentity;
  resolving: boolean;
  queueReady: boolean;
}) {
  const p = usePalette(),
    [checks, setChecks] = useState<Record<string, boolean>>({}),
    [photo, setPhoto] = useState<Photo>(),
    [proofError, setProofError] = useState(''),
    [proofBusy, setProofBusy] = useState(false);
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
        <Copy kind="muted">
          A cleaning can only be confirmed after a room QR is scanned.
        </Copy>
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
            {room?.name ??
              (resolving ? 'Checking room…' : 'Room not verified yet')}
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
              onPress={() => setChecks((x) => ({ ...x, [label]: !x[label] }))}
              style={[layout.row, { minHeight: 37 }]}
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
              <Button
                label="Remove photo"
                mode="light"
                onPress={() => setPhoto(undefined)}
              />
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
          <Button
            label="Cancel scan"
            mode="light"
            disabled={busy}
            onPress={resetAll}
          />
        </Box>
      ) : (
        <Scanner onRead={read} />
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
    description:
      'Pending sync. This cleaning is not confirmed until the server accepts it.',
    tone: 'info',
  },
  'proof-pending': {
    title: 'Cleaning confirmed',
    description:
      'The server saved your cleaning. The proof photo is still waiting to upload.',
    tone: 'info',
  },
  synced: {
    title: 'Cleaning synced',
    description:
      'The server accepted your scan. It’s now in your cleaning history.',
    tone: 'good',
  },
  rejected: {
    title: 'Scan not accepted',
    description:
      'This attempt did not count as a cleaning. Review the reason before trying again.',
    tone: 'bad',
  },
  'proof-rejected': {
    title: 'Cleaning confirmed, photo rejected',
    description:
      'The cleaning counts. The server did not accept the optional proof photo.',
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
  const p = usePalette(),
    copy = receiptCopy[receipt.state];
  const background =
    copy.tone === 'bad'
      ? p.badBg
      : copy.tone === 'good'
        ? p.goodBg
        : p.surface2;
  const foreground =
    copy.tone === 'bad' ? p.bad : copy.tone === 'good' ? p.good : p.brand;
  const icon =
    copy.tone === 'bad'
      ? 'alert-circle-outline'
      : copy.tone === 'good'
        ? 'checkmark-circle-outline'
        : 'cloud-upload-outline';
  return (
    <>
      <Box
        testID="scan-confirmation"
        style={{ marginTop: 8, padding: 20, gap: 12 }}
      >
        <View style={[layout.iconBox, { backgroundColor: background }]}>
          <Glyph name={icon} color={foreground} />
        </View>
        <Copy kind="eyebrow">Scan receipt</Copy>
        <Copy kind="title">{copy.title}</Copy>
        <Copy>{copy.description}</Copy>
        <View
          style={{
            backgroundColor: p.surface2,
            borderRadius: 12,
            padding: 12,
            gap: 3,
          }}
        >
          <Copy kind="small">ROOM</Copy>
          <Copy kind="section">{receipt.room?.name ?? 'Unknown room'}</Copy>
          {receipt.room?.floor ? (
            <Copy kind="muted">Floor {receipt.room.floor}</Copy>
          ) : null}
          <Copy kind="muted">{formatScanTime(receipt.scannedAt)}</Copy>
        </View>
        {receipt.error ? <Notice message={receipt.error} tone="bad" /> : null}
      </Box>
      <Button label="Scan another room" icon="scan-outline" onPress={next} />
      <Button
        label="Open History"
        mode="light"
        icon="time-outline"
        onPress={history}
      />
    </>
  );
}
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
  const waiting = pending.filter((x) => !x.error);
  return (
    <>
      <View style={{ gap: 4 }}>
        <Copy kind="eyebrow">Activity record</Copy>
        <Copy kind="title">Cleaning history</Copy>
        <Copy kind="muted">
          Confirmed cleanings and scans waiting on this device.
        </Copy>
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
            <Pill
              value={
                item.error
                  ? 'failed'
                  : item.scanSynced
                    ? 'proof pending'
                    : 'pending'
              }
            />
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
      {history.map((x) => (
        <Box key={x.id} testID="confirmed-cleaning">
          <View style={layout.between}>
            <Copy kind="section" style={{ flex: 1 }}>
              {x.room_name ?? x.room?.name ?? 'Room cleaning'}
            </Copy>
            <Pill value="done" />
          </View>
          <Copy kind="muted">{formatScanTime(x.scanned_at)}</Copy>
          {x.has_photo || x.photo_signed_url || x.photo_url ? (
            <Copy kind="small" color={p.good}>
              Proof photo stored
            </Copy>
          ) : null}
        </Box>
      ))}
      {more ? (
        <Button mode="light" label="Load more" onPress={next} busy={loading} />
      ) : null}
    </>
  );
}
export function ProfileScreen({
  session,
  theme,
  onTheme,
  reminders,
  onReminders,
  onSignOut,
  online,
  setting,
  error,
}: {
  session: Session;
  theme: ThemeMode;
  onTheme: (x: ThemeMode) => void;
  reminders: boolean;
  onReminders: () => void;
  onSignOut: () => void;
  online: boolean;
  setting: boolean;
  error: string;
}) {
  const p = usePalette();
  return (
    <>
      <View style={{ gap: 4 }}>
        <Copy kind="eyebrow">Your workspace</Copy>
        <Copy kind="title">Profile</Copy>
      </View>
      <Box>
        <View style={layout.row}>
          <View style={[layout.iconBox, { backgroundColor: p.surface2 }]}>
            <Glyph name="person-outline" />
          </View>
          <View style={{ flex: 1 }}>
            <Copy kind="section">{session.profile.name}</Copy>
            {session.profile.email ? (
              <Copy kind="muted">{session.profile.email}</Copy>
            ) : null}
          </View>
        </View>
        <Copy kind="small" color={p.brand}>
          {session.profile.role === 'admin'
            ? 'Administrator'
            : 'Cleaning staff'}
        </Copy>
      </Box>
      <Box>
        <Copy kind="section">Appearance</Copy>
        <View style={layout.row}>
          {(['system', 'light', 'dark'] as const).map((x) => (
            <Chip
              key={x}
              label={x.charAt(0).toUpperCase() + x.slice(1)}
              selected={x === theme}
              onPress={() => onTheme(x)}
            />
          ))}
        </View>
      </Box>
      {Platform.OS !== 'web' ? (
        <Box>
          <View style={layout.between}>
            <View style={{ flex: 1 }}>
              <Copy kind="section">Overdue reminders</Copy>
              <Copy kind="muted">
                Device reminders when a loaded room window ends.
              </Copy>
            </View>
            <Switch
              accessibilityLabel="Overdue reminders"
              value={reminders}
              disabled={setting}
              onValueChange={onReminders}
              trackColor={{ true: p.brand }}
            />
          </View>
          {error ? <Notice message={error} tone="bad" /> : null}
        </Box>
      ) : null}
      <Box>
        <Copy kind="section">Sync and security</Copy>
        <Copy kind="muted">
          {online ? 'Connected' : 'Offline'} · queued scans are kept on this
          device for this account.
        </Copy>
        <Copy kind="muted">
          {Platform.OS === 'web'
            ? 'The browser test keeps the sign-in in memory only.'
            : 'The app signs out when your secure session expires.'}
        </Copy>
      </Box>
      <Button
        label="Sign out"
        icon="log-out-outline"
        mode="danger"
        onPress={onSignOut}
      />
    </>
  );
}
