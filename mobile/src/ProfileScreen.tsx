import { Platform, Switch, View } from 'react-native';
import type { Session } from './domain';
import { Box, Button, Chip, Copy, Glyph, layout, Notice, usePalette } from './ui';

export type ThemeMode = 'system' | 'light' | 'dark';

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
  onTheme: (value: ThemeMode) => void;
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
            {session.profile.email ? <Copy kind="muted">{session.profile.email}</Copy> : null}
          </View>
        </View>
        <Copy kind="small" color={p.brand}>
          {session.profile.role === 'admin' ? 'Administrator' : 'Cleaning staff'}
        </Copy>
      </Box>
      <Box>
        <Copy kind="section">Appearance</Copy>
        <View style={layout.row}>
          {(['system', 'light', 'dark'] as const).map((option) => (
            <Chip
              key={option}
              label={option.charAt(0).toUpperCase() + option.slice(1)}
              selected={option === theme}
              onPress={() => onTheme(option)}
            />
          ))}
        </View>
      </Box>
      {Platform.OS !== 'web' ? (
        <Box>
          <View style={layout.between}>
            <View style={{ flex: 1 }}>
              <Copy kind="section">Overdue reminders</Copy>
              <Copy kind="muted">Device reminders when a loaded room window ends.</Copy>
            </View>
            <Switch
              accessibilityLabel="Overdue reminders"
              value={reminders}
              disabled={setting}
              onValueChange={onReminders}
              trackColor={{ true: p.brand, false: p.line }}
            />
          </View>
          {error ? <Notice message={error} tone="bad" /> : null}
        </Box>
      ) : null}
      <Box>
        <Copy kind="section">Sync and security</Copy>
        <Copy kind="muted">
          {online ? 'Connected' : 'Offline'} · queued scans are kept on this device for this
          account.
        </Copy>
        <Copy kind="muted">
          {Platform.OS === 'web'
            ? 'The browser test keeps the sign-in in memory only.'
            : 'The app renews your session before it expires and signs out if renewal fails.'}
        </Copy>
      </Box>
      <Button label="Sign out" icon="log-out-outline" mode="danger" onPress={onSignOut} />
    </>
  );
}
