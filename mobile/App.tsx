import { randomUUID } from 'expo-crypto';
import * as Network from 'expo-network';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  useColorScheme,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Auth } from './src/Auth';
import { ApiError, api, failure, isConflict, isRetryable, now, syncOutcome } from './src/api';
import {
  type Pending,
  type Photo,
  parseQR,
  type Receipt,
  type Room,
  type RoomIdentity,
  type Scan,
  type Session,
} from './src/domain';
import { HistoryScreen } from './src/HistoryScreen';
import { ProfileScreen, type ThemeMode } from './src/ProfileScreen';
import {
  applyQueueChange,
  pendingStore,
  type QueueChange,
  syncPending,
  updateReceipt,
} from './src/queue';
import { RoomsScreen } from './src/RoomsScreen';
import { cancelReminders, planReminders, reminderKey, requestReminders } from './src/reminders';
import { ScanReceiptScreen, ScanScreen } from './src/ScanScreen';
import { cacheRooms, loadSession, readRooms, saveSession, storage } from './src/storage';
import {
  Button,
  Copy,
  dayPalette,
  Glyph,
  layout,
  Notice,
  nightPalette,
  PaletteContext,
  Skeleton,
  usePalette,
} from './src/ui';
import { WorkspaceNavigator } from './src/WorkspaceNavigator';
import type { WorkspaceTab } from './src/workspaceTabs';

const themeKey = 'cleanplan:v1:theme';
const SESSION_EXPIRED = 'Your session expired. Sign in again to sync saved scans.';
const BOOT_EXPIRED = 'Your session expired. Please sign in again.';
const REFRESH_RETRY_MS = 30_000;
const REFRESH_LEAD_MS = 60_000;

/** 'fresh' = a usable session is in hand, 'signed-out' = credentials rejected, 'retry' = transient. */
type RefreshOutcome = 'fresh' | 'signed-out' | 'retry';

function onlineFrom(x: Network.NetworkState) {
  if (Platform.OS === 'web' && typeof navigator !== 'undefined') return navigator.onLine;
  return x.isConnected !== false && x.isInternetReachable !== false;
}

/** Ask before signing out; queued scans stay on the device for the same account. */
function confirmSignOut(onConfirm: () => void) {
  if (Platform.OS === 'web') {
    if (
      typeof window === 'undefined' ||
      window.confirm('Sign out of Cleaning Plan on this device?')
    ) {
      onConfirm();
    }
    return;
  }
  Alert.alert('Sign out?', 'Saved scans stay on this device for this account.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Sign out', style: 'destructive', onPress: onConfirm },
  ]);
}

function Workspace({
  session,
  signOut,
  theme,
  onTheme,
  ensureFreshSession,
}: {
  session: Session;
  signOut: (reason?: string) => void;
  theme: ThemeMode;
  onTheme: (x: ThemeMode) => void;
  ensureFreshSession: () => Promise<RefreshOutcome>;
}) {
  const p = usePalette();
  const [tab, setTab] = useState<WorkspaceTab>('rooms');
  const [rooms, setRooms] = useState<Room[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(true);
  const [roomsError, setRoomsError] = useState('');
  const [history, setHistory] = useState<Scan[]>([]);
  const [histLoading, setHistLoading] = useState(false);
  const [histError, setHistError] = useState('');
  const [histMore, setHistMore] = useState(false);
  const [page, setPage] = useState(1);
  const [online, setOnline] = useState(
    Platform.OS === 'web' && typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [pending, setPending] = useState<Pending[]>([]);
  const [queueReady, setQueueReady] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [queueError, setQueueError] = useState('');
  const [syncError, setSyncError] = useState('');
  const pendingRef = useRef<Pending[]>([]);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [roomIdentity, setRoomIdentity] = useState<RoomIdentity>();
  const [resolving, setResolving] = useState(false);
  const [rawToken, setToken] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [scanErr, setScanErr] = useState('');
  const [scanBusy, setScanBusy] = useState(false);
  const [scanKey, setScanKey] = useState(0);
  const [reminders, setReminders] = useState(false);
  const [setting, setSetting] = useState(false);
  const [prefsError, setPrefsError] = useState('');
  const scanIdentity = useRef<{ scan_id: string; scanned_at: string } | null>(null);
  const onlineRef = useRef(online);
  const roomsRef = useRef(rooms);
  const tabRef = useRef(tab);
  const wasOnline = useRef(online);
  tabRef.current = tab;
  onlineRef.current = online;
  roomsRef.current = rooms;
  const syncLock = useRef(false);
  const confirmLock = useRef(false);
  const mounted = useRef(true);
  const roomSeq = useRef(0);
  const histSeq = useRef(0);
  const store = useMemo(() => pendingStore(storage, session.profile.id), [session.profile.id]);
  const live = useCallback(() => mounted.current && now() < session.expiresAt, [session.expiresAt]);
  const expired = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 401) {
        signOut(SESSION_EXPIRED);
        return true;
      }
      if (err instanceof ApiError && err.status === 403) {
        signOut('Your account no longer has cleaning staff access. Sign in again.');
        return true;
      }
      return false;
    },
    [signOut],
  );
  const loadQueue = useCallback(async () => {
    setQueueError('');
    try {
      const rows = await store.list();
      if (!mounted.current) return;
      pendingRef.current = rows;
      setPending(rows);
      setQueueReady(true);
    } catch {
      if (mounted.current) setQueueError('Could not open saved scans. Try loading them again.');
    }
  }, [store]);
  const applyChange = useCallback((change: QueueChange) => {
    if (!mounted.current) return;
    pendingRef.current = applyQueueChange(pendingRef.current, change);
    setPending(pendingRef.current);
    setReceipt((current) => updateReceipt(current, change));
  }, []);
  const refreshRooms = useCallback(async () => {
    const version = ++roomSeq.current;
    setRoomsLoading(true);
    setRoomsError('');
    try {
      const result = await api.rooms(session.token);
      if (version !== roomSeq.current || !live()) return;
      setRooms(result);
      void cacheRooms(session.profile.id, result).catch(() => {});
      void planReminders(session.profile.id, result).catch(() => {});
    } catch (err) {
      if (!expired(err) && live() && version === roomSeq.current) {
        setRoomsError(
          isRetryable(err)
            ? 'Can’t refresh rooms. Previously loaded rooms are shown if available.'
            : failure(err),
        );
      }
    } finally {
      if (mounted.current && version === roomSeq.current) setRoomsLoading(false);
    }
  }, [session.token, session.profile.id, expired, live]);
  const refreshHistory = useCallback(
    async (index = 1) => {
      const version = ++histSeq.current;
      setHistLoading(true);
      setHistError('');
      try {
        const result = await api.history(session.token, index);
        if (version !== histSeq.current || !live()) return;
        setHistory((previous) =>
          index === 1
            ? result.rows
            : [...new Map([...previous, ...result.rows].map((x) => [x.id, x])).values()],
        );
        setPage(index);
        setHistMore(result.more);
      } catch (err) {
        if (!expired(err) && live() && version === histSeq.current) setHistError(failure(err));
      } finally {
        if (mounted.current && version === histSeq.current) setHistLoading(false);
      }
    },
    [session.token, expired, live],
  );
  const sendPending = useCallback(async () => {
    const connected =
      Platform.OS === 'web' && typeof navigator !== 'undefined'
        ? navigator.onLine
        : onlineRef.current;
    const snapshot = pendingRef.current;
    if (!live() || syncLock.current || !connected || !snapshot.some((item) => !item.error)) return;
    syncLock.current = true;
    setSyncing(true);
    const roomNames = new Map(roomsRef.current.map((room) => [room.id, room.name]));
    try {
      const result = await syncPending(
        store,
        {
          sync: (input) => api.sync(session.token, input),
          photo: async (id, photo) => {
            try {
              return await api.photo(session.token, id, photo);
            } catch (e) {
              if (expired(e)) {
                return Promise.reject(new ApiError(0, 'Sign in again to sync proof.'));
              }
              throw e;
            }
          },
          outcome: (response, id) => syncOutcome(response, id, roomNames),
          retryable: isRetryable,
          isConflict,
          failure,
          shouldContinue: live,
          onChange: applyChange,
        },
        snapshot,
      );
      if (live()) {
        if (!result.waiting) setSyncError('');
        if (result.synced || result.rejected) {
          void refreshRooms();
          void refreshHistory();
        }
      }
    } catch (e) {
      if (!expired(e) && live() && !isRetryable(e)) setSyncError(failure(e));
    } finally {
      syncLock.current = false;
      if (mounted.current) setSyncing(false);
    }
  }, [live, store, session.token, expired, refreshRooms, refreshHistory, applyChange]);
  useEffect(() => {
    mounted.current = true;
    void readRooms(session.profile.id)
      .then((x) => {
        if (roomSeq.current === 0 && mounted.current) setRooms(x);
      })
      .finally(() => {
        if (mounted.current) void refreshRooms();
      });
    void loadQueue();
    void storage
      .getItem(reminderKey(session.profile.id))
      .then((x) => {
        if (mounted.current) setReminders(x === 'on');
      })
      .catch(() => {});
    return () => {
      mounted.current = false;
    };
  }, [session.profile.id, loadQueue, refreshRooms]);
  useEffect(() => {
    void Network.getNetworkStateAsync()
      .then((x) => setOnline(onlineFrom(x)))
      .catch(() => {});
    const network = Network.addNetworkStateListener((x) => setOnline(onlineFrom(x)));
    const listener = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      void (async () => {
        // Renew an aging token before anything else; only rejected credentials sign out.
        const outcome = await ensureFreshSession();
        if (outcome === 'signed-out') return;
        const net = await Network.getNetworkStateAsync().catch(() => null);
        if (net) {
          const next = onlineFrom(net);
          onlineRef.current = next;
          setOnline(next);
        }
        if (outcome !== 'fresh' && !live()) return;
        // Returning to the app refreshes assignments and retries the offline queue.
        void refreshRooms();
        if (tabRef.current === 'history') void refreshHistory();
        void sendPending();
      })();
    });
    const onWeb = () => {
      if (typeof navigator !== 'undefined') setOnline(navigator.onLine);
    };
    const webPoll =
      Platform.OS === 'web' && typeof window !== 'undefined' ? setInterval(onWeb, 2000) : null;
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.addEventListener('online', onWeb);
      window.addEventListener('offline', onWeb);
    }
    return () => {
      network.remove();
      listener.remove();
      if (webPoll !== null) clearInterval(webPoll);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.removeEventListener('online', onWeb);
        window.removeEventListener('offline', onWeb);
      }
    };
  }, [live, refreshRooms, refreshHistory, sendPending, ensureFreshSession]);
  useEffect(() => {
    // Connectivity restored: renew an aging token, pull assignments and flush the queue.
    if (online && !wasOnline.current) {
      void ensureFreshSession().then((outcome) => {
        if (outcome === 'signed-out') return;
        void refreshRooms();
        void sendPending();
      });
    }
    wasOnline.current = online;
  }, [online, refreshRooms, sendPending, ensureFreshSession]);
  const hasPending = pending.some((item) => !item.error);
  const hasRejected = pending.some((item) => Boolean(item.error));
  useEffect(() => {
    if (!queueReady || !online || !hasPending) return;
    void sendPending();
    const timer = setInterval(() => {
      void sendPending();
    }, 14000);
    return () => clearInterval(timer);
  }, [queueReady, online, hasPending, sendPending]);
  useEffect(() => {
    if (!rawToken || !scanIdentity.current || !online) {
      setResolving(false);
      return;
    }
    let ignore = false;
    setResolving(true);
    void api
      .resolveQr(session.token, rawToken, scanIdentity.current.scanned_at)
      .then((room) => {
        if (!ignore && live() && room) setRoomIdentity(room);
      })
      .catch((error) => {
        if (!ignore) expired(error);
      })
      .finally(() => {
        if (!ignore) setResolving(false);
      });
    return () => {
      ignore = true;
    };
  }, [rawToken, online, session.token, live, expired]);
  useEffect(() => {
    if (tab === 'history') void refreshHistory();
  }, [tab, refreshHistory]);
  const clearScan = () => {
    scanIdentity.current = null;
    setToken(null);
    setRoomIdentity(undefined);
    setResolving(false);
    setInvalid(false);
    setScanErr('');
    setScanKey((k) => k + 1);
  };
  const navigate = (next: WorkspaceTab) => {
    if (next !== tab && next !== 'scan') {
      clearScan();
      setReceipt(null);
    }
    setTab(next);
  };
  const onRead = (read: string) => {
    setReceipt(null);
    setRoomIdentity(undefined);
    setScanErr('');
    const token = parseQR(read);
    scanIdentity.current = token
      ? { scan_id: randomUUID(), scanned_at: new Date().toISOString() }
      : null;
    setInvalid(!token);
    setToken(token);
  };
  async function confirm(checklist: Record<string, boolean>, photo?: Photo) {
    if (!rawToken || !scanIdentity.current || !queueReady || !live() || confirmLock.current) return;
    confirmLock.current = true;
    setScanBusy(true);
    setScanErr('');
    try {
      const input = {
        ...scanIdentity.current,
        qr_token: rawToken,
        ...(Object.keys(checklist).length ? { checklist } : {}),
      };
      const item = {
        input,
        ...(photo ? { photo } : {}),
        ...(roomIdentity ? { room: roomIdentity } : {}),
      };
      await store.save(item);
      if (mounted.current) {
        setReceipt({
          id: input.scan_id,
          scannedAt: input.scanned_at,
          state: 'queued',
          room: roomIdentity,
        });
        applyChange({ id: input.scan_id, item });
        clearScan();
      }
    } catch (e) {
      setScanErr(`Could not save locally. Keep this screen open and try again. ${failure(e)}`);
    } finally {
      confirmLock.current = false;
      if (mounted.current) setScanBusy(false);
    }
  }
  async function toggleReminders() {
    setSetting(true);
    setPrefsError('');
    try {
      if (reminders) {
        await storage.setItem(reminderKey(session.profile.id), 'off');
        await cancelReminders(session.profile.id);
        setReminders(false);
      } else {
        if (!(await requestReminders())) {
          setPrefsError(
            'Enable notifications in your device Settings before turning on reminders.',
          );
          return;
        }
        await storage.setItem(reminderKey(session.profile.id), 'on');
        await planReminders(session.profile.id, rooms);
        setReminders(true);
      }
    } catch (e) {
      setPrefsError(failure(e));
    } finally {
      setSetting(false);
    }
  }
  const count = pending.filter((x) => !x.error).length;
  const renderTab = (which: WorkspaceTab) => (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1 }}
      // The iOS tab view lets content run under the floating tab bar, so the
      // scrollable area keeps room for it at the end of the list.
      contentContainerStyle={[
        layout.page,
        {
          paddingTop: 14,
          paddingBottom: Platform.OS === 'ios' ? 100 : layout.page.paddingBottom,
        },
      ]}
      refreshControl={
        which === 'rooms' || which === 'history' ? (
          <RefreshControl
            refreshing={which === 'rooms' ? roomsLoading : histLoading}
            onRefresh={() => {
              if (which === 'rooms') void refreshRooms();
              else void refreshHistory();
            }}
            tintColor={p.brand}
          />
        ) : undefined
      }
    >
      {queueError ? (
        <>
          <Notice message={queueError} tone="bad" />
          <Button
            label="Reload saved scans"
            mode="light"
            onPress={() => {
              void loadQueue();
            }}
          />
        </>
      ) : null}
      {syncError ? <Notice message={syncError} tone="bad" /> : null}
      {hasRejected ? (
        <View testID="scan-rejection-banner" style={{ gap: 6 }}>
          <Notice
            message="A saved scan or proof photo needs attention. See its reason in History."
            tone="bad"
          />
          {which !== 'history' ? (
            <Button
              label="Review rejected scans"
              mode="light"
              onPress={() => navigate('history')}
            />
          ) : null}
        </View>
      ) : null}
      {which === 'rooms' ? (
        <RoomsScreen
          rooms={rooms}
          loading={roomsLoading}
          error={roomsError}
          refresh={() => {
            void refreshRooms();
          }}
          scan={() => navigate('scan')}
        />
      ) : null}
      {which === 'scan' ? (
        receipt ? (
          <ScanReceiptScreen
            receipt={receipt}
            next={() => {
              setReceipt(null);
              clearScan();
            }}
            history={() => navigate('history')}
          />
        ) : (
          <ScanScreen
            key={scanKey}
            active={which === 'scan'}
            read={onRead}
            captured={rawToken !== null}
            invalid={invalid}
            reset={clearScan}
            confirm={(list, photo) => {
              void confirm(list, photo);
            }}
            busy={scanBusy}
            error={scanErr}
            online={online}
            room={roomIdentity}
            resolving={resolving}
            queueReady={queueReady}
          />
        )
      ) : null}
      {which === 'history' ? (
        <HistoryScreen
          history={history}
          pending={pending}
          loading={histLoading}
          more={histMore}
          error={histError}
          refresh={() => {
            void refreshHistory();
          }}
          next={() => {
            void refreshHistory(page + 1);
          }}
          sync={() => {
            void sendPending();
          }}
          syncing={syncing}
          onRemove={(id) => {
            void store
              .remove(id)
              .then(() => applyChange({ id, item: null }))
              .catch((e) => setSyncError(failure(e)));
          }}
        />
      ) : null}
      {which === 'profile' ? (
        <ProfileScreen
          session={session}
          theme={theme}
          onTheme={onTheme}
          reminders={reminders}
          onReminders={() => {
            void toggleReminders();
          }}
          onSignOut={() => {
            confirmSignOut(() => {
              void cancelReminders(session.profile.id).catch(() => {});
              signOut();
            });
          }}
          online={online}
          setting={setting}
          error={prefsError}
        />
      ) : null}
    </ScrollView>
  );
  return (
    <>
      <View style={[appStyles.header, { backgroundColor: p.surface, borderBottomColor: p.line }]}>
        <View style={layout.row}>
          <View style={[layout.iconBox, { backgroundColor: p.accent }]}>
            <Glyph name="scan-outline" color={p.accentInk} />
          </View>
          <View style={{ flex: 1 }}>
            <Copy kind="section">Cleaning Plan</Copy>
            <Copy kind="small" color={p.faint}>
              STAFF WORKSPACE
            </Copy>
          </View>
          <View style={{ alignItems: 'flex-end', gap: 3 }}>
            <View style={{ flexDirection: 'row', gap: 4, alignItems: 'center' }}>
              <View
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 5,
                  backgroundColor: online ? p.good : p.warn,
                }}
              />
              <Copy kind="small" color={online ? p.good : p.warn}>
                {online ? 'Online' : 'Offline'}
              </Copy>
            </View>
            <View testID="scan-pending-count">
              <Copy kind="small" color={count ? p.warn : p.faint}>
                {count} {count === 1 ? 'scan' : 'scans'} pending sync
              </Copy>
            </View>
          </View>
        </View>
      </View>
      <WorkspaceNavigator
        selected={tab}
        onSelect={navigate}
        dark={p === nightPalette}
        renderTab={renderTab}
      />
    </>
  );
}

export default function App() {
  const system = useColorScheme();
  const [theme, setTheme] = useState<ThemeMode>('system');
  const [session, setSession] = useState<Session | null>(null);
  const [boot, setBoot] = useState(true);
  const [notice, setNotice] = useState('');
  const dark = theme === 'dark' || (theme === 'system' && system === 'dark');
  const p = dark ? nightPalette : dayPalette;
  const sessionRef = useRef<Session | null>(null);
  const refreshLock = useRef<Promise<RefreshOutcome> | null>(null);
  sessionRef.current = session;
  const signOut = useCallback((reason?: string) => {
    sessionRef.current = null;
    setSession(null);
    setNotice(reason ?? '');
    void saveSession(null).catch(() => {});
  }, []);
  const ensureFreshSession = useCallback((): Promise<RefreshOutcome> => {
    const current = sessionRef.current;
    if (!current) return Promise.resolve('signed-out');
    if (current.expiresAt - now() > REFRESH_LEAD_MS) return Promise.resolve('fresh');
    const refreshToken = current.refreshToken;
    if (!refreshToken) {
      if (current.expiresAt > now()) return Promise.resolve('fresh');
      signOut(SESSION_EXPIRED);
      return Promise.resolve('signed-out');
    }
    if (refreshLock.current) return refreshLock.current;
    const task = (async (): Promise<RefreshOutcome> => {
      try {
        const next = await api.refresh(refreshToken);
        if (!next) {
          signOut(SESSION_EXPIRED);
          return 'signed-out';
        }
        await saveSession(next);
        sessionRef.current = next;
        setSession(next);
        return 'fresh';
      } catch (error) {
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          signOut(SESSION_EXPIRED);
          return 'signed-out';
        }
        return 'retry';
      } finally {
        refreshLock.current = null;
      }
    })();
    refreshLock.current = task;
    return task;
  }, [signOut]);
  const onAuth = useCallback(async (s: Session) => {
    await saveSession(s);
    setNotice('');
    setSession(s);
  }, []);
  const onTheme = useCallback((x: ThemeMode) => {
    setTheme(x);
    void storage.setItem(themeKey, x).catch(() => {});
  }, []);
  useEffect(() => {
    let active = true;
    void Promise.all([loadSession(), storage.getItem(themeKey)])
      .then(async ([s, x]) => {
        if (!active) return;
        if (x === 'light' || x === 'dark' || x === 'system') setTheme(x);
        if (!s) return;
        if (s.expiresAt > now()) {
          setSession(s);
          return;
        }
        if (!s.refreshToken) {
          signOut(BOOT_EXPIRED);
          return;
        }
        let next: Session | null;
        try {
          next = await api.refresh(s.refreshToken);
        } catch (error) {
          if (!active) return;
          // Offline start: keep the stored session so queued scans stay reachable.
          if (isRetryable(error)) setSession(s);
          else signOut(BOOT_EXPIRED);
          return;
        }
        if (!active) return;
        if (!next) {
          signOut(BOOT_EXPIRED);
          return;
        }
        await saveSession(next).catch(() => {});
        if (active) setSession(next);
      })
      .catch(() => {
        if (active) setNotice('Could not restore the saved session. Please sign in.');
      })
      .finally(() => {
        if (active) setBoot(false);
      });
    return () => {
      active = false;
    };
  }, [signOut]);
  useEffect(() => {
    // Renew the access token silently before expiry; an unreachable server retries
    // instead of ending the session, and only rejected credentials sign out.
    if (!session) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (ms: number) => {
      if (cancelled) return;
      timer = setTimeout(
        () => {
          void tick();
        },
        Math.max(0, Math.min(ms, 2_147_000_000)),
      );
    };
    const tick = async () => {
      if (cancelled) return;
      const lead = session.expiresAt - now() - REFRESH_LEAD_MS;
      if (lead > 0) {
        schedule(lead);
        return;
      }
      if (!session.refreshToken) {
        const remaining = session.expiresAt - now();
        if (remaining > 0) schedule(remaining + 1_000);
        else signOut(SESSION_EXPIRED);
        return;
      }
      const outcome = await ensureFreshSession();
      if (cancelled || outcome !== 'retry') return;
      schedule(REFRESH_RETRY_MS);
    };
    schedule(session.expiresAt - now() - REFRESH_LEAD_MS);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [session, ensureFreshSession, signOut]);
  return (
    <SafeAreaProvider style={{ backgroundColor: p.background }}>
      <PaletteContext.Provider value={p}>
        <StatusBar style={dark ? 'light' : 'dark'} />
        <SafeAreaView
          style={[appStyles.shell, { backgroundColor: p.background }]}
          edges={Platform.OS === 'ios' && !boot && session ? ['top'] : ['top', 'bottom']}
        >
          {boot ? (
            <View style={{ padding: 18, marginTop: 50 }}>
              <Copy kind="title">Cleaning Plan Manager</Copy>
              <Skeleton />
            </View>
          ) : session ? (
            <Workspace
              key={session.profile.id}
              session={session}
              signOut={signOut}
              theme={theme}
              onTheme={onTheme}
              ensureFreshSession={ensureFreshSession}
            />
          ) : (
            <Auth onAuth={onAuth} notice={notice} />
          )}
        </SafeAreaView>
      </PaletteContext.Provider>
    </SafeAreaProvider>
  );
}

const appStyles = StyleSheet.create({
  shell: { width: '100%', maxWidth: 470, alignSelf: 'center', flex: 1 },
  header: { borderBottomWidth: 1, paddingHorizontal: 15, paddingVertical: 8 },
});
