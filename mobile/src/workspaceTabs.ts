import type { ReactElement } from 'react';

export const workspaceTabs = [
  {
    id: 'rooms',
    label: 'Rooms',
    icon: 'business-outline',
    symbol: 'building.2',
    test: 'rooms-tab',
  },
  {
    id: 'scan',
    label: 'Scan',
    icon: 'scan-outline',
    symbol: 'qrcode.viewfinder',
    test: 'scan-tab',
  },
  {
    id: 'history',
    label: 'History',
    icon: 'time-outline',
    symbol: 'clock',
    test: 'scan-history-tab',
  },
  {
    id: 'profile',
    label: 'Profile',
    icon: 'person-circle-outline',
    symbol: 'person.crop.circle',
    test: 'profile-tab',
  },
] as const;

export type WorkspaceTab = (typeof workspaceTabs)[number]['id'];

export function isWorkspaceTab(value: string): value is WorkspaceTab {
  return workspaceTabs.some((tab) => tab.id === value);
}

export type WorkspaceTabsProps = {
  selected: WorkspaceTab;
  onSelect: (tab: WorkspaceTab) => void;
  dark: boolean;
  /** Every tab stays mounted so scroll position, filters and forms survive switches. */
  renderTab: (tab: WorkspaceTab) => ReactElement;
};
