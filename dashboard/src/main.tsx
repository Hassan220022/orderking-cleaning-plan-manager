import {
  ArrowDownRight,
  ArrowRight,
  BadgeCheck,
  Building2,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Clock3,
  Fingerprint,
  LayoutGrid,
  LogOut,
  Moon,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Sun,
  Users,
  Warehouse,
} from 'lucide-react';
import type { FormEvent, ReactNode } from 'react';
import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { AuthResponse, List, Miss, Scan, Summary } from './api';
import { api, isUnauthorized, list, query, refreshAccessToken } from './api';
import { useData } from './hooks';
import { OverdueTable, ProofPage } from './proof';
import { type ScanRefresh, useLiveScans } from './realtime';
import type { PageProps } from './rooms';
import { RoomsPage } from './rooms';
import type { Session } from './session';
import {
  isExpired,
  isStoredSession,
  readSession,
  requireAdmin,
  saveSession,
  storedFromAuth,
} from './session';
import { cairoDate, dateLabel, timestamp } from './time';
import {
  Badge,
  Busy,
  Field,
  formValues,
  Intro,
  LiveBadge,
  Notice,
  Panel,
  Placeholder,
  Spinner,
} from './ui';
import './style.css';

type Page = 'overview' | 'rooms' | 'proof';
const REFRESH_RETRY_MS = 15_000;
const REFRESH_RETRIES = 4;
const layoutClasses = {
  shell: [
    'grid min-h-screen grid-cols-[237px_minmax(0,1fr)]',
    'max-[960px]:grid-cols-[190px_minmax(0,1fr)] max-[720px]:block',
  ].join(' '),
  sidebar: [
    'sidebar sticky top-0 flex h-screen flex-col px-[17px] pb-5 pt-[29px]',
    'max-[720px]:static max-[720px]:h-auto max-[720px]:gap-2.5',
    'max-[720px]:px-[13px] max-[720px]:py-[11px]',
  ].join(' '),
  topbar: [
    'topbar flex min-h-[66px] items-center justify-between gap-4 px-[30px] py-[9px]',
    'max-[960px]:px-5 max-[720px]:min-h-[50px] max-[720px]:px-[13px] max-[720px]:py-[5px]',
  ].join(' '),
  content: [
    'mx-auto max-w-[1570px] px-[30px] pb-7 pt-[33px]',
    'max-[960px]:px-5 max-[960px]:py-6 max-[720px]:px-3 max-[720px]:py-[17px]',
  ].join(' '),
  loginHero: [
    'login-hero relative flex min-h-[390px] flex-col justify-center overflow-hidden',
    'rounded-[19px] p-[clamp(24px,5vw,54px)] max-[720px]:min-h-[220px]',
  ].join(' '),
};
type Theme = 'light' | 'dark';
const nav = [
  { id: 'overview', label: 'Overview', icon: LayoutGrid },
  { id: 'rooms', label: 'Rooms & schedules', icon: Building2 },
  { id: 'proof', label: 'Proof trail', icon: Fingerprint },
] as const;
const validPage = (): Page =>
  ['overview', 'rooms', 'proof'].includes(window.location.hash.slice(1))
    ? (window.location.hash.slice(1) as Page)
    : 'overview';
function Brand({ sub = 'OPERATIONS CONSOLE' }: { sub?: string }) {
  return (
    <div className="brand flex items-center gap-3">
      <div className="brand-mark">
        <QrCode size={23} strokeWidth={2.35} />
      </div>
      <div>
        <strong>Cleaning Plan</strong>
        <small>{sub}</small>
      </div>
    </div>
  );
}
function App() {
  const [session, setSession] = useState<Session>();
  const [restore, setRestore] = useState(readSession);
  const [restoreError, setRestoreError] = useState('');
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [liveRevision, setLiveRevision] = useState(0);
  const [newScanCue, setNewScanCue] = useState<number>();
  const onLiveScan = useCallback((reason: ScanRefresh) => {
    setLiveRevision((n) => n + 1);
    if (reason === 'insert') setNewScanCue((n) => (n ?? 0) + 1);
  }, []);
  const live = useLiveScans(session?.user.role === 'admin' ? session.token : undefined, onLiveScan);
  useEffect(() => {
    if (newScanCue === undefined) return;
    const timer = window.setTimeout(() => setNewScanCue(undefined), 4000);
    return () => window.clearTimeout(timer);
  }, [newScanCue]);
  const [page, setPage] = useState<Page>(validPage);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      return localStorage.getItem('cleaning-plan-theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('cleaning-plan-theme', theme);
    } catch {
      /* private storage */
    }
  }, [theme]);
  const notify = useCallback((text: string, error = false) => setMessage({ text, error }), []);
  const dismiss = useCallback(() => setMessage(undefined), []);
  const clearSession = useCallback(() => {
    saveSession();
    setSession(undefined);
    setNewScanCue(undefined);
    setRestore(undefined);
    setRestoreError('');
  }, []);
  const ready = useCallback((next: Session) => {
    saveSession(next);
    setSession(next);
  }, []);
  const logout = useCallback(() => {
    clearSession();
    notify('You have signed out.');
  }, [clearSession, notify]);
  const unauthorized = useCallback(() => {
    clearSession();
    notify(
      'Your session expired or no longer has administrator access. Please sign in again.',
      true,
    );
  }, [clearSession, notify]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: restoreAttempt re-runs verification when the admin chooses Try again
  useEffect(() => {
    if (!restore) {
      if (!session) saveSession();
      return;
    }
    if (!isStoredSession(restore)) {
      unauthorized();
      return;
    }
    const controller = new AbortController();
    setRestoreError('');
    const stored = restore;
    const expired = isExpired(stored);
    if (expired && !stored.refresh) {
      unauthorized();
      return;
    }
    void (async () => {
      // An expired access token can still be restored when a refresh token
      // survived the reload: trade it for a fresh session before verifying.
      let active = stored;
      if (expired) {
        const data = await refreshAccessToken(stored.refresh ?? '');
        if (controller.signal.aborted) return;
        active = storedFromAuth(data);
      }
      const profile = await api<unknown>('/auth/me', active.token, { signal: controller.signal });
      if (controller.signal.aborted) return;
      const user = requireAdmin(profile);
      ready({ ...active, user });
      setRestore(undefined);
    })().catch((error: unknown) => {
      if (controller.signal.aborted) return;
      if (isUnauthorized(error)) unauthorized();
      else
        setRestoreError(error instanceof Error ? error.message : 'Could not verify your session.');
    });
    return () => controller.abort();
  }, [restore, restoreAttempt, session, ready, unauthorized]);
  useEffect(() => {
    const onHash = () => setPage(validPage());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    if (!session?.expires) return;
    const wait = session.expires * 1000 - Date.now();
    if (wait <= 0) {
      unauthorized();
      return;
    }
    const id = window.setTimeout(unauthorized, Math.min(wait, 2_147_000_000));
    const checkExpiry = () => {
      if (session.expires * 1000 <= Date.now()) unauthorized();
    };
    document.addEventListener('visibilitychange', checkExpiry);
    window.addEventListener('pageshow', checkExpiry);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener('visibilitychange', checkExpiry);
      window.removeEventListener('pageshow', checkExpiry);
    };
  }, [session, unauthorized]);
  // Silently rotate the access token shortly before it expires so an admin
  // mid-edit is not signed out. Only a rejected refresh ends the session; a
  // transient network failure is retried with a bounded backoff.
  useEffect(() => {
    if (!session?.refresh) return;
    const refreshToken = session.refresh;
    const expiresAt = session.expires * 1000;
    const refreshAt = Math.max(0, expiresAt - Date.now() - 60_000);
    let cancelled = false;
    let timer: number | undefined;
    const attempt = (tries: number) => {
      void refreshAccessToken(refreshToken)
        .then((data) => {
          if (cancelled) return;
          const stored = storedFromAuth(data);
          ready({ ...stored, user: session.user });
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          if (isUnauthorized(error)) {
            unauthorized();
            return;
          }
          if (tries >= REFRESH_RETRIES || expiresAt <= Date.now()) return;
          timer = window.setTimeout(() => attempt(tries + 1), REFRESH_RETRY_MS);
        });
    };
    timer = window.setTimeout(() => attempt(0), Math.min(refreshAt, 2_147_000_000));
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [session, ready, unauthorized]);
  function navigate(next: Page) {
    setPage(next);
    window.location.hash = next;
  }
  const themeSwitch = (
    <button
      className="icon-button theme"
      type="button"
      title="Toggle color theme"
      aria-label={theme === 'light' ? 'Use dark theme' : 'Use light theme'}
      onClick={() => setTheme((p) => (p === 'light' ? 'dark' : 'light'))}
    >
      {theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}
    </button>
  );
  const props = session
    ? {
        token: session.token,
        onUnauthorized: unauthorized,
        notify,
        live,
        liveRevision,
      }
    : undefined;
  return (
    <>
      {session && props ? (
        <div className={layoutClasses.shell}>
          <aside className={layoutClasses.sidebar}>
            <Brand />
            <p className="side-label max-[720px]:hidden">WORKSPACE</p>
            <nav
              aria-label="Dashboard"
              className="flex flex-col gap-1.5 max-[720px]:flex-row max-[720px]:flex-wrap"
            >
              {nav.map(({ id, label, icon: Icon }) => (
                <button
                  type="button"
                  key={id}
                  data-testid={`nav-${id}`}
                  className={`nav-link ${page === id ? 'active' : ''}`}
                  aria-current={page === id ? 'page' : undefined}
                  onClick={() => navigate(id)}
                >
                  <Icon size={19} />
                  <span>{label}</span>
                  {page === id && <ChevronDown className="nav-indicator" size={15} />}
                </button>
              ))}
            </nav>
            <div className="mt-auto max-[720px]:hidden">
              <div className="workspace-tag flex items-center gap-2">
                <Warehouse size={17} />
                <span>
                  <strong>Facilities</strong>
                  <small>OrderKing workspace</small>
                </span>
              </div>
              <p className="side-note">
                <span /> Admin console
              </p>
            </div>
          </aside>
          <main className="main min-w-0">
            <header className={layoutClasses.topbar}>
              <div className="top-left flex items-center gap-2">
                <span>Facilities</span>
                <span aria-hidden="true">/</span>
                <strong>{nav.find((n) => n.id === page)?.label}</strong>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="top-date flex items-center gap-[5px] whitespace-nowrap max-[720px]:hidden">
                  <Clock3 size={15} /> Cairo time
                </span>
                <div className="identity">
                  <div className="avatar">{session.user.name.slice(0, 2).toUpperCase()}</div>
                  <span>
                    <strong>{session.user.name}</strong>
                    <small>Administrator</small>
                  </span>
                </div>
                {themeSwitch}
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Sign out"
                  onClick={logout}
                  title="Sign out"
                >
                  <LogOut size={17} />
                </button>
              </div>
            </header>
            <div className={layoutClasses.content}>
              {newScanCue !== undefined && (
                <div className="mb-4" role="status" data-testid="new-scan-cue">
                  <Badge label="New cleaning scan received" tone="good" />
                </div>
              )}
              {page === 'overview' ? (
                <Overview {...props} navigate={navigate} />
              ) : page === 'rooms' ? (
                <RoomsPage {...props} />
              ) : (
                <ProofPage {...props} />
              )}
            </div>
          </main>
        </div>
      ) : restore ? (
        <main className="mx-auto max-w-lg px-5 py-12">
          <div className="mb-5">
            <Brand />
          </div>
          <Panel title="Verifying administrator session">
            {restoreError ? (
              <div className="space-y-3 p-4" role="alert">
                <p className="error-color">{restoreError}</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="button secondary" onClick={clearSession}>
                    Use another account
                  </button>
                  <button
                    type="button"
                    className="button primary"
                    onClick={() => setRestoreAttempt((n) => n + 1)}
                  >
                    Try again
                  </button>
                </div>
              </div>
            ) : (
              <Busy />
            )}
          </Panel>
        </main>
      ) : (
        <Login ready={ready} themeSwitch={themeSwitch} />
      )}
      {message && <Notice text={message.text} error={message.error} dismiss={dismiss} />}
    </>
  );
}
function Login({
  ready,
  themeSwitch,
}: {
  ready: (session: Session) => void;
  themeSwitch: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    const f = formValues(e);
    setBusy(true);
    setError('');
    try {
      const data = await api<AuthResponse>('/auth/login', undefined, {
        method: 'POST',
        body: {
          email: String(f.get('email')).trim(),
          password: String(f.get('password')),
        },
      });
      const stored = storedFromAuth(data);
      const user = requireAdmin(await api<unknown>('/auth/me', stored.token));
      ready({ ...stored, user });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto max-w-[1120px] px-[min(5vw,45px)] pb-[35px] pt-[30px]">
      <div className="login-brand mb-[7vh] flex items-center justify-between max-[720px]:mb-4">
        <Brand />
        {themeSwitch}
      </div>
      <div className="grid grid-cols-[1.18fr_1fr] gap-[18px] max-[720px]:grid-cols-1">
        <section className={layoutClasses.loginHero}>
          <div className="eyebrow">ORDERKING / FACILITIES</div>
          <h1>
            Every room,
            <br />
            accounted for.
          </h1>
          <p>
            Plan cleaning windows, see what staff really scanned, and keep proof ready for review.
          </p>
          <div
            className="hero-detail mt-4 grid justify-items-center gap-1.5 self-end max-[720px]:hidden"
            aria-hidden="true"
          >
            <QrCode size={104} />
            <span>01 / ROOM CHECK-IN</span>
          </div>
        </section>
        <section className="login-card flex flex-col justify-center rounded-[19px] border p-[clamp(23px,5vw,50px)]">
          <span className="room-icon">
            <ShieldCheck size={22} />
          </span>
          <p className="eyebrow">ADMIN WORKSPACE</p>
          <h2>Sign in</h2>
          <p className="sub">Use the administrator account for this cleaning workspace.</p>
          <form className="form-stack" onSubmit={submit}>
            <Field label="Email address">
              <input
                name="email"
                data-testid="admin-email"
                type="email"
                autoComplete="username"
                placeholder="admin@example.com"
                required
              />
            </Field>
            <Field label="Password">
              <input
                name="password"
                data-testid="admin-password"
                type="password"
                autoComplete="current-password"
                placeholder="Enter your password"
                required
              />
            </Field>
            {error && (
              <p role="alert" className="error-color">
                {error}
              </p>
            )}
            <button
              type="submit"
              className="button primary sign-in"
              data-testid="admin-login"
              disabled={busy}
            >
              {busy ? <Spinner /> : <ArrowRight size={17} />} {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
          <p className="login-note">
            <ShieldCheck size={15} /> The API verifies your administrator role.
          </p>
        </section>
      </div>
    </main>
  );
}
function Overview({
  token,
  onUnauthorized,
  notify,
  live,
  liveRevision = 0,
  navigate,
}: PageProps & { navigate: (page: Page) => void }) {
  const [manualRefresh, setRefresh] = useState(0);
  const refresh = manualRefresh + liveRevision;
  const today = cairoDate();
  const stats = useData<Summary>('/dashboard/summary', token, refresh, onUnauthorized);
  const scans = useData<List<Scan>>(
    `/scans${query({ from: today, to: today, page: 1, limit: 8 })}`,
    token,
    refresh,
    onUnauthorized,
  );
  const overdue = useData<List<Miss>>(
    `/reports/overdue${query({ from: today, to: today })}`,
    token,
    refresh,
    onUnauthorized,
  );
  const refreshAll = () => {
    setRefresh((n) => n + 1);
    notify('Refreshing dashboard.');
  };
  const rows = scans.data ? list(scans.data) : [];
  const misses = overdue.data ? list(overdue.data) : [];
  const cards = [
    {
      title: 'Cleanings today',
      value: stats.data?.cleanings_today,
      label: 'Confirmed QR scans',
      icon: ClipboardCheck,
      tone: 'green',
    },
    {
      title: 'Overdue today',
      value: stats.data?.overdue_today,
      label: stats.data
        ? `${stats.data.missed_rooms} rooms missed on earlier days this week`
        : 'Rooms with overdue windows',
      icon: ArrowDownRight,
      tone: 'gold',
    },
    {
      title: 'Staff on duty',
      value: stats.data?.staff_on_duty,
      label: 'Staff assigned today',
      icon: Users,
      tone: 'blue',
    },
  ];
  return (
    <>
      <Intro
        eyebrow={`Daily operations / ${dateLabel()}`}
        title="Cleaning overview"
        text="See today’s room activity and review scans as they sync."
        actions={
          <>
            <button type="button" className="button secondary" onClick={refreshAll}>
              <RefreshCw size={17} /> Refresh
            </button>
            <button type="button" className="button primary" onClick={() => navigate('proof')}>
              <Fingerprint size={17} /> Open proof trail
            </button>
          </>
        }
      />
      {stats.error && !stats.data ? (
        <Panel title="Today’s metrics">
          <Placeholder title="Metrics unavailable" text={stats.error} error retry={refreshAll} />
        </Panel>
      ) : (
        <div className="metric-grid grid gap-4 md:grid-cols-3">
          {cards.map(({ title, value, label, icon: Icon, tone }) => (
            <section className="metric" key={title}>
              <div className="flex items-center justify-between gap-2">
                <p>{title}</p>
                <span className={`metric-icon ${tone}`}>
                  <Icon size={22} />
                </span>
              </div>
              <div className="metric-number">
                {stats.pending && !stats.data ? (
                  <span className="skeleton number" />
                ) : (
                  (value?.toLocaleString() ?? '—')
                )}
              </div>
              <small>{label}</small>
            </section>
          ))}
        </div>
      )}
      <div className="grid gap-5 xl:grid-cols-[1.25fr_1fr]">
        <Panel
          title="Recent cleanings"
          caption="Latest room scans received today."
          action={
            <div className="flex items-center gap-3">
              <LiveBadge status={live} />
              <button type="button" className="text-button" onClick={() => navigate('proof')}>
                All evidence <ArrowRight size={15} />
              </button>
            </div>
          }
        >
          {scans.error && !scans.data ? (
            <Placeholder title="Scans unavailable" text={scans.error} error retry={refreshAll} />
          ) : scans.pending && !scans.data ? (
            <Busy />
          ) : rows.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Room</th>
                    <th>Staff</th>
                    <th>Scanned at</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <strong>{s.room_name ?? 'Room'}</strong>
                        <small className="mono">{s.id.slice(0, 8)}</small>
                      </td>
                      <td>{s.staff_name ?? '—'}</td>
                      <td>{timestamp(s.scanned_at)}</td>
                      <td>
                        <Badge
                          label={s.is_late ? 'Confirmed late' : 'Confirmed'}
                          tone={s.is_late ? 'warn' : 'good'}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Placeholder
              title="No scans yet today"
              text="Confirmed cleanings appear after a staff device syncs."
            />
          )}
        </Panel>
        <Panel
          title="Overdue windows"
          caption="Rooms needing a follow-up."
          action={<span className="count-pill">{misses.length} open</span>}
        >
          {overdue.error && !overdue.data ? (
            <Placeholder
              title="Overdue list unavailable"
              text={overdue.error}
              error
              retry={refreshAll}
            />
          ) : overdue.pending && !overdue.data ? (
            <Busy />
          ) : misses.length ? (
            <OverdueTable entries={misses} />
          ) : (
            <div className="empty">
              <CheckCircle2 className="good-text" size={25} />
              <strong>Nothing overdue today</strong>
              <p>All relevant windows are covered or still open.</p>
            </div>
          )}
        </Panel>
      </div>
      <div className="hint flex items-center gap-2">
        <BadgeCheck size={17} /> Reports record scan and sync time separately so offline work
        remains traceable.
      </div>
    </>
  );
}

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
