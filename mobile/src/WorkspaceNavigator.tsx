import { Pressable, StyleSheet, View } from 'react-native';
import { Copy, Glyph, usePalette } from './ui';
import { type WorkspaceTabsProps, workspaceTabs } from './workspaceTabs';

export function WorkspaceNavigator({ selected, onSelect, renderTab }: WorkspaceTabsProps) {
  const palette = usePalette();
  return (
    <>
      {workspaceTabs.map((tab) => (
        <View
          key={tab.id}
          accessibilityElementsHidden={selected !== tab.id}
          importantForAccessibility={selected === tab.id ? 'auto' : 'no-hide-descendants'}
          style={{ flex: 1, display: selected === tab.id ? 'flex' : 'none' }}
        >
          {renderTab(tab.id)}
        </View>
      ))}
      <View
        accessibilityRole="tablist"
        accessibilityLabel="Navigation"
        style={[styles.bar, { backgroundColor: palette.surface, borderTopColor: palette.line }]}
      >
        {workspaceTabs.map((tab) => {
          const active = selected === tab.id;
          return (
            <Pressable
              key={tab.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              aria-selected={active}
              accessibilityLabel={tab.label}
              testID={tab.test}
              onPress={() => onSelect(tab.id)}
              style={styles.tab}
            >
              <Glyph name={tab.icon} color={active ? palette.brand : palette.ink} size={22} />
              <Copy
                kind="small"
                color={active ? palette.brand : palette.ink}
                style={active ? styles.selectedLabel : undefined}
              >
                {tab.label}
              </Copy>
            </Pressable>
          );
        })}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    borderTopWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 47,
    gap: 2,
  },
  selectedLabel: { fontWeight: '800' },
});
