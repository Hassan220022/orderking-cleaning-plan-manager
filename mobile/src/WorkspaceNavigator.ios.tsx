import { Host, RNHostView, TabView } from '@expo/ui/swift-ui';
import {
  background,
  frame,
  tabViewStyle,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import { View } from 'react-native';
import { usePalette } from './ui';
import {
  isWorkspaceTab,
  workspaceTabs,
  type WorkspaceTabsProps,
} from './workspaceTabs';

const tabStyle = [
  tabViewStyle({ type: 'automatic' }),
  frame({ maxWidth: Infinity, maxHeight: Infinity }),
];

export function WorkspaceNavigator({
  selected,
  onSelect,
  dark,
  children,
}: WorkspaceTabsProps) {
  const palette = usePalette();
  return (
    <Host
      style={{ flex: 1, backgroundColor: palette.background }}
      colorScheme={dark ? 'dark' : 'light'}
    >
      <TabView
        modifiers={[
          ...tabStyle,
          // Paint behind the tab bar and home indicator without changing layout insets.
          background(palette.background, { ignoresSafeAreaEdges: 'bottom' }),
          tint(palette.brand),
        ]}
        selection={selected}
        onSelectionChange={(value) => {
          if (isWorkspaceTab(value)) onSelect(value);
        }}
      >
        {workspaceTabs.map(({ id, label, symbol }) => (
          <TabView.Tab key={id} value={id} label={label} systemImage={symbol}>
            <RNHostView>
              <View collapsable={false} style={{ flex: 1 }}>
                {selected === id ? children : null}
              </View>
            </RNHostView>
          </TabView.Tab>
        ))}
      </TabView>
    </Host>
  );
}
