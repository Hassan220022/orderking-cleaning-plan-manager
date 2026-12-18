import { Ionicons } from '@expo/vector-icons';
import type React from 'react';
import { createContext, useContext } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  View,
  type ViewProps,
} from 'react-native';
import type { RoomStatus } from './domain';

export type Palette = {
  background: string;
  surface: string;
  surface2: string;
  ink: string;
  faint: string;
  muted: string;
  line: string;
  brand: string;
  brandText: string;
  accent: string;
  accentInk: string;
  bad: string;
  badBg: string;
  warn: string;
  warnBg: string;
  good: string;
  goodBg: string;
  shadow: string;
};

export const dayPalette: Palette = {
  background: '#f3f7f8',
  surface: '#ffffff',
  surface2: '#eff6f4',
  ink: '#122f2c',
  faint: '#557371',
  muted: '#5a6e6b',
  line: '#d9e5e4',
  brand: '#115c50',
  brandText: '#ffffff',
  accent: '#cbef8e',
  accentInk: '#163328',
  bad: '#ad3d29',
  badBg: '#fae9e0',
  warn: '#885b19',
  warnBg: '#fbefd5',
  good: '#17634d',
  goodBg: '#dcf3e8',
  shadow: '#1d504c',
};

export const nightPalette: Palette = {
  background: '#081f1e',
  surface: '#102c2a',
  surface2: '#163633',
  ink: '#e7f5ee',
  faint: '#afc6c0',
  muted: '#97b4aa',
  line: '#294643',
  brand: '#7ed9bf',
  brandText: '#09291f',
  accent: '#cbef8e',
  accentInk: '#163328',
  bad: '#f3ab9c',
  badBg: '#492722',
  warn: '#f2cd8c',
  warnBg: '#3f3221',
  good: '#8fe0bb',
  goodBg: '#183b30',
  shadow: '#050f11',
};

export const PaletteContext = createContext(dayPalette);
export const usePalette = () => useContext(PaletteContext);
export type Icon = React.ComponentProps<typeof Ionicons>['name'];

export function Glyph({ name, color, size = 21 }: { name: Icon; color?: string; size?: number }) {
  const p = usePalette();
  return <Ionicons name={name} size={size} color={color ?? p.brand} />;
}

const text = StyleSheet.create({
  hero: { fontSize: 29, lineHeight: 33, fontWeight: '800', letterSpacing: -0.9 },
  title: { fontSize: 24, lineHeight: 29, fontWeight: '800', letterSpacing: -0.5 },
  section: { fontSize: 17, lineHeight: 22, fontWeight: '800', letterSpacing: -0.2 },
  body: { fontSize: 15, lineHeight: 22 },
  muted: { fontSize: 13, lineHeight: 19 },
  small: { fontSize: 12, lineHeight: 17, fontWeight: '600' },
  eyebrow: {
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '800',
    letterSpacing: 1.5,
    textTransform: 'uppercase',
  },
});

export function Copy({
  children,
  kind = 'body',
  color,
  style,
}: {
  children: React.ReactNode;
  kind?: keyof typeof text;
  color?: string;
  style?: React.ComponentProps<typeof Text>['style'];
}) {
  const p = usePalette();
  return (
    <Text
      style={[
        text[kind],
        { color: color ?? (kind === 'muted' || kind === 'eyebrow' ? p.faint : p.ink) },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

export function Box({ children, style, ...rest }: ViewProps) {
  const p = usePalette();
  return (
    <View
      {...rest}
      style={[
        layout.card,
        { backgroundColor: p.surface, borderColor: p.line, shadowColor: p.shadow },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function Button({
  label,
  onPress,
  busy = false,
  disabled = false,
  mode = 'primary',
  icon,
  testID,
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  mode?: 'primary' | 'light' | 'danger';
  icon?: Icon;
  testID?: string;
}) {
  const p = usePalette();
  const color = mode === 'primary' ? p.brandText : mode === 'danger' ? p.bad : p.brand;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: busy || disabled }}
      testID={testID}
      disabled={busy || disabled}
      onPress={onPress}
      style={({ pressed }) => [
        layout.button,
        {
          backgroundColor: mode === 'primary' ? p.brand : mode === 'danger' ? p.badBg : p.surface2,
          opacity: disabled ? 0.55 : pressed ? 0.82 : 1,
        },
      ]}
    >
      {busy ? (
        <ActivityIndicator color={color} />
      ) : icon ? (
        <Glyph name={icon} color={color} size={18} />
      ) : null}
      <Copy kind="small" color={color} style={{ fontSize: 14 }}>
        {label}
      </Copy>
    </Pressable>
  );
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const p = usePalette();
  return (
    <View style={{ gap: 6 }}>
      <Copy kind="small">{label}</Copy>
      <TextInput
        {...props}
        accessibilityLabel={props.accessibilityLabel ?? label}
        placeholderTextColor={p.muted}
        style={[
          layout.input,
          { backgroundColor: p.surface, borderColor: p.line, color: p.ink },
          props.style,
        ]}
      />
    </View>
  );
}

export function Pill({ value }: { value: RoomStatus | 'pending' | 'failed' | 'proof pending' }) {
  const p = usePalette();
  const pair =
    value === 'done'
      ? [p.goodBg, p.good]
      : value === 'failed' || value === 'overdue'
        ? [p.badBg, p.bad]
        : [p.warnBg, p.warn];
  return (
    <View
      style={{
        paddingHorizontal: 9,
        paddingVertical: 4,
        borderRadius: 14,
        backgroundColor: pair[0],
      }}
    >
      <Copy kind="small" color={pair[1]}>
        {value === 'pending' ? 'Pending sync' : (value[0]?.toUpperCase() ?? '') + value.slice(1)}
      </Copy>
    </View>
  );
}

export function Chip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  const p = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={{
        height: 44,
        minWidth: 44,
        justifyContent: 'center',
        paddingHorizontal: 14,
        borderRadius: 22,
        backgroundColor: selected ? p.brand : p.surface,
        borderColor: p.line,
        borderWidth: 1,
      }}
    >
      <Copy kind="small" color={selected ? p.brandText : p.faint}>
        {label}
      </Copy>
    </Pressable>
  );
}

export function Notice({
  message,
  tone = 'info',
  testID,
}: {
  message: string;
  tone?: 'info' | 'bad' | 'good';
  testID?: string;
}) {
  const p = usePalette();
  const c = tone === 'bad' ? p.bad : tone === 'good' ? p.good : p.brand;
  const bg = tone === 'bad' ? p.badBg : tone === 'good' ? p.goodBg : p.surface2;
  const icon: Icon =
    tone === 'bad'
      ? 'alert-circle-outline'
      : tone === 'good'
        ? 'checkmark-circle-outline'
        : 'information-circle-outline';
  return (
    <View
      testID={testID}
      accessibilityRole={tone === 'info' ? 'text' : 'alert'}
      style={[layout.notice, { backgroundColor: bg }]}
    >
      <Glyph name={icon} color={c} size={18} />
      <Copy color={c} kind="small" style={{ flex: 1 }}>
        {message}
      </Copy>
    </View>
  );
}

export function Empty({
  title,
  body,
  icon = 'file-tray-outline',
}: {
  title: string;
  body: string;
  icon?: Icon;
}) {
  const p = usePalette();
  return (
    <Box style={{ alignItems: 'center', paddingVertical: 23 }}>
      <View style={[layout.iconBox, { backgroundColor: p.surface2 }]}>
        <Glyph name={icon} />
      </View>
      <Copy kind="section" style={{ textAlign: 'center' }}>
        {title}
      </Copy>
      <Copy kind="muted" style={{ textAlign: 'center' }}>
        {body}
      </Copy>
    </Box>
  );
}

export function Skeleton() {
  const p = usePalette();
  return (
    <View accessibilityLabel="Loading" style={{ gap: 11 }}>
      {[0, 1, 2].map((i) => (
        <Box key={i} style={{ height: 78, justifyContent: 'center' }}>
          <View style={{ width: '65%', height: 11, borderRadius: 9, backgroundColor: p.line }} />
          <View style={{ width: '38%', height: 9, borderRadius: 9, backgroundColor: p.surface2 }} />
        </Box>
      ))}
    </View>
  );
}

export const layout = StyleSheet.create({
  card: {
    padding: 15,
    gap: 9,
    borderRadius: 17,
    borderWidth: 1,
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 1,
  },
  button: {
    minHeight: 47,
    paddingVertical: 11,
    paddingHorizontal: 15,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 7,
  },
  input: {
    height: 48,
    borderWidth: 1,
    borderRadius: 11,
    paddingHorizontal: 13,
    fontSize: 15,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : {}),
  },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  page: { paddingHorizontal: 17, paddingBottom: 23, gap: 13 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 9 },
  notice: { borderRadius: 12, padding: 10, flexDirection: 'row', alignItems: 'center', gap: 8 },
});
