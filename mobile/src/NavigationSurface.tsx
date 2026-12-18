import { useEffect, useState, type PropsWithChildren } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, View } from 'react-native';
import { shouldUseNativeGlass } from './navigationAppearance';
import { nightPalette, usePalette } from './ui';

export function NavigationSurface({ children }: PropsWithChildren) {
  const palette = usePalette();
  const [reduceTransparency, setReduceTransparency] = useState<boolean>();
  const [nativeGlass, setNativeGlass] =
    useState<typeof import('expo-glass-effect')>();

  useEffect(() => {
    if (Platform.OS !== 'ios') return;

    let mounted = true;
    void import('expo-glass-effect')
      .then((module) => {
        if (
          mounted &&
          module.isLiquidGlassAvailable() &&
          module.isGlassEffectAPIAvailable()
        ) {
          setNativeGlass(module);
        }
      })
      .catch(() => {
        // Existing iOS binaries may not include the new native module.
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!nativeGlass) return;

    let mounted = true;
    let receivedEvent = false;
    const listener = AccessibilityInfo.addEventListener(
      'reduceTransparencyChanged',
      (enabled) => {
        receivedEvent = true;
        setReduceTransparency(enabled);
      },
    );
    void AccessibilityInfo.isReduceTransparencyEnabled()
      .then((enabled) => {
        if (mounted && !receivedEvent) setReduceTransparency(enabled);
      })
      .catch(() => {
        // If the preference cannot be read, keep the opaque surface.
      });

    return () => {
      mounted = false;
      listener.remove();
    };
  }, [nativeGlass]);

  const glass = shouldUseNativeGlass(
    Platform.OS,
    !!nativeGlass,
    !!nativeGlass,
    reduceTransparency,
  );

  const GlassView = nativeGlass?.GlassView;

  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel="Navigation"
      style={[
        styles.bar,
        !glass && {
          backgroundColor: palette.surface,
          borderColor: palette.line,
        },
      ]}
    >
      {glass && GlassView && (
        <GlassView
          glassEffectStyle="regular"
          colorScheme={palette === nightPalette ? 'dark' : 'light'}
          isInteractive={false}
          pointerEvents="none"
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          style={styles.glass}
        />
      )}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    justifyContent: 'space-evenly',
    borderRadius: 28,
    borderWidth: 1,
    borderColor: 'transparent',
    marginHorizontal: 12,
    marginVertical: 4,
    paddingHorizontal: 5,
    paddingVertical: 3,
  },
  glass: { ...StyleSheet.absoluteFill, borderRadius: 28 },
});
