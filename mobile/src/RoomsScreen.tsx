import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import type { Room } from './domain';
import { labelTime, matches } from './domain';
import {
  Box,
  Button,
  Chip,
  Copy,
  Empty,
  Field,
  Glyph,
  layout,
  Notice,
  Pill,
  Skeleton,
  usePalette,
} from './ui';

export function RoomsScreen({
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
  const p = usePalette();
  const [query, setQuery] = useState('');
  const [floor, setFloor] = useState('All');
  const [status, setStatus] = useState('All');
  const floors = useMemo(
    () =>
      [...new Set(rooms.map((room) => room.floor))].sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true }),
      ),
    [rooms],
  );
  const filtered = rooms.filter((room) => matches(room, query, floor, status));
  const stats = [
    ['Due', rooms.filter((room) => room.status === 'due').length],
    ['Done', rooms.filter((room) => room.status === 'done').length],
    ['Overdue', rooms.filter((room) => room.status === 'overdue').length],
  ] as const;
  return (
    <>
      <View style={{ borderRadius: 18, backgroundColor: '#113f36', padding: 15, gap: 8 }}>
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
        value={query}
        onChangeText={setQuery}
        autoCapitalize="none"
      />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: 7 }}
      >
        {['All', 'Due', 'Done', 'Overdue'].map((option) => (
          <Chip
            key={option}
            label={option === 'All' ? 'All statuses' : option}
            selected={option === status}
            onPress={() => setStatus(option)}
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
          <Chip label="All floors" selected={floor === 'All'} onPress={() => setFloor('All')} />
          {floors.map((entry) => (
            <Chip
              key={entry}
              label={/^\d+$/.test(entry) ? `Floor ${entry}` : entry}
              selected={floor === entry}
              onPress={() => setFloor(entry)}
            />
          ))}
        </ScrollView>
      ) : null}
      {error ? (
        <>
          <Notice message={error} tone="bad" />
          <Button label="Refresh rooms" mode="light" icon="refresh-outline" onPress={refresh} />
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
      {filtered.map((room) => (
        <Box
          key={`${room.id}-${room.window_start}-${room.window_end}`}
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
