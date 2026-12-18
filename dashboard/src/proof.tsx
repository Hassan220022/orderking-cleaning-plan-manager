import { useEffect, useState } from 'react';
import {
  ArrowDownToLine,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Fingerprint,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { api, isUnauthorized, download, getProof, list, query } from './api';
import type { Audit, AuditEntry, List, Miss, Room, Scan, Staff } from './api';
import { useData } from './hooks';
import type { PageProps } from './rooms';
import {
  Badge,
  Busy,
  Field,
  Intro,
  Modal,
  Panel,
  Placeholder,
  Spinner,
} from './ui';
import { cairoDate, hm, timestamp } from './time';

const LIMIT = 15;
type Filters = { room_id: string; user_id: string; from: string; to: string };
const defaultFilters: Filters = { room_id: '', user_id: '', from: '', to: '' };
const message = (e: unknown) =>
  e instanceof Error ? e.message : 'Something went wrong.';

export function OverdueTable({ entries }: { entries: Miss[] }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Room</th>
            <th>Assigned staff</th>
            <th>Window</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((m, i) => (
            <tr key={m.schedule_id + '-' + (m.occurrence_date ?? m.date ?? i)}>
              <td>
                <strong>{m.room_name ?? 'Room'}</strong>
                <small>{m.occurrence_date ?? m.date ?? ''}</small>
              </td>
              <td>{m.staff_name ?? '—'}</td>
              <td>
                {m.window_start && m.window_end
                  ? hm(m.window_start) + ' – ' + hm(m.window_end)
                  : '—'}
              </td>
              <td>
                <Badge
                  label={
                    m.missed || m.status === 'missed' ? 'Missed' : 'Overdue'
                  }
                  tone={m.missed || m.status === 'missed' ? 'danger' : 'warn'}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function ProofPage({
  token,
  onUnauthorized,
  notify,
  live,
  liveRevision = 0,
}: PageProps) {
  const [filters, setFilters] = useState<Filters>(defaultFilters);
  const [tab, setTab] = useState<'scans' | 'overdue' | 'audit'>('scans');
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const evidenceRevision = refresh + liveRevision;
  const [audit, setAudit] = useState<Audit>();
  const [checking, setChecking] = useState(false);
  const [exporting, setExporting] = useState<'pdf' | 'csv'>();
  const [selectedId, setSelectedId] = useState<string>();
  const dateError = filters.from && filters.to && filters.from > filters.to;
  const refetch = () => setRefresh((n) => n + 1);
  const rooms = useData<List<Room>>('/rooms', token, refresh, onUnauthorized);
  const staff = useData<List<Staff>>('/staff', token, refresh, onUnauthorized);
  const scans = useData<List<Scan>>(
    '/scans' + query({ ...filters, page, limit: LIMIT }),
    token,
    evidenceRevision,
    onUnauthorized,
    tab === 'scans' && !dateError,
  );
  const overdue = useData<List<Miss>>(
    '/reports/overdue' + query(filters),
    token,
    evidenceRevision,
    onUnauthorized,
    tab === 'overdue' && !dateError,
  );
  const events = useData<List<AuditEntry>>(
    '/audit' + query({ ...filters, page, limit: LIMIT }),
    token,
    evidenceRevision,
    onUnauthorized,
    tab === 'audit' && !dateError,
  );
  const roomRows = rooms.data ? list(rooms.data) : [];
  const staffRows = staff.data ? list(staff.data) : [];
  const staffName = (id: string) => staffRows.find((s) => s.id === id)?.name;
  const roomName = (id: string) => roomRows.find((r) => r.id === id)?.name;
  const rows = scans.data ? list(scans.data) : [];
  const selected = rows.find((scan) => scan.id === selectedId);
  useEffect(() => {
    if (selectedId && scans.data && !scans.pending && !selected)
      setSelectedId(undefined);
  }, [scans.data, scans.pending, selected, selectedId]);
  const misses = overdue.data ? list(overdue.data) : [];
  const auditRows = events.data ? list(events.data) : [];
  const state = tab === 'scans' ? scans : tab === 'overdue' ? overdue : events;
  const total =
    state.data && !Array.isArray(state.data) ? state.data.total : undefined;
  const count = tab === 'scans' ? rows.length : auditRows.length;
  const change = (key: keyof Filters, value: string) => {
    setPage(1);
    setSelectedId(undefined);
    setFilters((s) => ({ ...s, [key]: value }));
  };
  async function verify() {
    setChecking(true);
    try {
      const check = await api<Audit>('/audit/verify', token);
      setAudit(check);
      notify(
        check.valid
          ? 'Audit chain verified.'
          : 'Audit chain verification found a discrepancy.',
        !check.valid,
      );
    } catch (e) {
      if (isUnauthorized(e)) onUnauthorized();
      else notify(message(e), true);
    } finally {
      setChecking(false);
    }
  }
  async function exportFile(format: 'csv' | 'pdf') {
    if (!filters.room_id || dateError) return;
    setExporting(format);
    try {
      const blob = await getProof(token, filters, format);
      if (!blob.size) throw new Error('The export returned an empty file.');
      const active = roomName(filters.room_id) ?? 'room';
      const name =
        active
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'room';
      download(
        blob,
        'cleaning-proof-' + name + '-' + cairoDate() + '.' + format,
      );
      notify(format.toUpperCase() + ' proof downloaded.');
    } catch (e) {
      if (isUnauthorized(e)) onUnauthorized();
      else notify(message(e), true);
    } finally {
      setExporting(undefined);
    }
  }
  return (
    <>
      <Intro
        eyebrow="Operations / Evidence"
        title="Proof trail"
        text="Trace completed cleanings, review missed windows, and export room-level evidence."
        actions={
          <>
            <button className="button secondary" onClick={refetch}>
              <RefreshCw size={16} /> Refresh
            </button>
            <button
              className="button primary"
              onClick={() => void verify()}
              disabled={checking}
            >
              {checking ? <Spinner /> : <ShieldCheck size={18} />} Verify audit
              chain
            </button>
          </>
        }
      />
      {audit && (
        <div
          className={'audit-banner ' + (audit.valid ? 'verified' : 'invalid')}
          role="status"
        >
          <Fingerprint size={21} />
          <div>
            <strong>
              {audit.valid ? 'Audit chain verified' : 'Audit chain mismatch'}
            </strong>
            <p>
              {(audit.checked ?? audit.count ?? 0).toLocaleString()} entries
              checked
              {audit.first_invalid_id
                ? ' · First invalid entry ' + audit.first_invalid_id
                : ''}
              .
            </p>
          </div>
        </div>
      )}
      <Panel
        title="Cleaning evidence"
        caption="Exports use the selected room, staff, and inclusive dates in Africa/Cairo."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {live && live !== 'disabled' && (
              <Badge
                label={
                  live === 'live'
                    ? 'Live'
                    : live === 'connecting'
                      ? 'Connecting'
                      : 'Manual refresh'
                }
                tone={live === 'live' ? 'good' : 'quiet'}
              />
            )}
            <button
              className="button secondary small"
              data-testid="proof-csv"
              disabled={!filters.room_id || !!exporting || !!dateError}
              onClick={() => void exportFile('csv')}
            >
              {exporting === 'csv' ? (
                <Spinner />
              ) : (
                <ArrowDownToLine size={15} />
              )}{' '}
              CSV
            </button>
            <button
              className="button secondary small"
              data-testid="proof-pdf"
              disabled={!filters.room_id || !!exporting || !!dateError}
              onClick={() => void exportFile('pdf')}
            >
              {exporting === 'pdf' ? (
                <Spinner />
              ) : (
                <ArrowDownToLine size={15} />
              )}{' '}
              PDF
            </button>
          </div>
        }
      >
        <div className="filters grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Field label="Room">
            <select
              data-testid="proof-room"
              value={filters.room_id}
              onChange={(e) => change('room_id', e.target.value)}
            >
              <option value="">All rooms</option>
              {roomRows.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Staff">
            <select
              data-testid="proof-staff"
              value={filters.user_id}
              onChange={(e) => change('user_id', e.target.value)}
            >
              <option value="">All staff</option>
              {staffRows.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="From">
            <input
              type="date"
              value={filters.from}
              onChange={(e) => change('from', e.target.value)}
            />
          </Field>
          <Field label="Through">
            <input
              type="date"
              value={filters.to}
              onChange={(e) => change('to', e.target.value)}
            />
          </Field>
        </div>
        {(rooms.error || staff.error) && (
          <p role="alert" className="filter-note error-color">
            Some filter options could not load.{' '}
            <button className="text-button" onClick={refetch}>
              Retry
            </button>
          </p>
        )}
        {!filters.room_id && (
          <p className="filter-note muted">
            Choose a room to enable PDF and CSV exports.
          </p>
        )}
        <div
          className="tabs flex flex-wrap gap-1"
          aria-label="Proof trail views"
        >
          {(
            [
              ['scans', 'Confirmed scans'],
              ['overdue', 'Overdue / missed'],
              ['audit', 'Audit log'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              className={tab === key ? 'selected' : ''}
              aria-pressed={tab === key}
              onClick={() => {
                setTab(key);
                setSelectedId(undefined);
                setPage(1);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {dateError ? (
          <Placeholder
            title="Check your date range"
            text="The start date cannot be after the end date."
            error
          />
        ) : state.error ? (
          <Placeholder
            title="Evidence unavailable"
            text={state.error}
            error
            retry={refetch}
          />
        ) : state.pending || !state.data ? (
          <Busy />
        ) : tab === 'scans' ? (
          rows.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Room</th>
                    <th>Staff</th>
                    <th>Scanned at</th>
                    <th>Synced at</th>
                    <th>Proof</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((s) => (
                    <tr key={s.id} data-testid="proof-row">
                      <td>
                        <strong>
                          {s.room_name ?? roomName(s.room_id) ?? 'Room'}
                        </strong>
                        <small className="mono">{s.id.slice(0, 8)}</small>
                        {s.is_late && (
                          <Badge label="Completed late" tone="warn" />
                        )}
                      </td>
                      <td>{s.staff_name ?? staffName(s.user_id) ?? '—'}</td>
                      <td>{timestamp(s.scanned_at)}</td>
                      <td>{timestamp(s.synced_at)}</td>
                      <td>
                        <button
                          className="button secondary small"
                          onClick={() => setSelectedId(s.id)}
                        >
                          {s.photo_signed_url ? (
                            <Camera size={15} />
                          ) : (
                            <Check size={15} />
                          )}{' '}
                          View proof
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Placeholder
              title="No scans found"
              text="Confirmed scans appear here when the staff device syncs. Try adjusting the filters."
            />
          )
        ) : tab === 'overdue' ? (
          misses.length ? (
            <OverdueTable entries={misses} />
          ) : (
            <Placeholder
              title="No overdue rooms"
              text="No missed cleaning windows match these filters."
            />
          )
        ) : auditRows.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Action</th>
                  <th>Room</th>
                  <th>Actor</th>
                  <th>Time</th>
                  <th>Hash</th>
                </tr>
              </thead>
              <tbody>
                {auditRows.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <strong>{a.action.replaceAll('_', ' ')}</strong>
                      <small className="mono">{a.scan_id?.slice(0, 8)}</small>
                    </td>
                    <td>{a.room_name ?? '—'}</td>
                    <td>
                      {a.actor_name ??
                        a.staff_name ??
                        staffName(a.actor_id) ??
                        '—'}
                    </td>
                    <td>{timestamp(a.created_at)}</td>
                    <td>
                      <code title={a.hash}>{a.hash?.slice(0, 12)}…</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Placeholder
            title="No audit entries found"
            text="No events match the selected filters."
          />
        )}
        {tab !== 'overdue' && state.data && !dateError && (
          <div className="pagination flex items-center justify-between gap-3">
            <span>
              {total === undefined
                ? 'Page ' + page
                : total + ' records · Page ' + page}
            </span>
            <div className="flex gap-1">
              <button
                className="icon-button"
                aria-label="Previous page"
                disabled={page === 1 || state.pending}
                onClick={() => { setSelectedId(undefined); setPage((p) => p - 1); }}
              >
                <ChevronLeft size={18} />
              </button>
              <button
                className="icon-button"
                aria-label="Next page"
                disabled={
                  state.pending ||
                  (total === undefined ? count < LIMIT : page * LIMIT >= total)
                }
                onClick={() => { setSelectedId(undefined); setPage((p) => p + 1); }}
              >
                <ChevronRight size={18} />
              </button>
            </div>
          </div>
        )}
      </Panel>
      {selected && (
        <Modal
          title="Scan evidence"
          caption={selected.room_name ?? roomName(selected.room_id) ?? 'Room'}
          close={() => setSelectedId(undefined)}
        >
          <div className="evidence-detail">
            <p>
              <Clock size={15} /> Scanned {timestamp(selected.scanned_at)} ·
              Synced {timestamp(selected.synced_at)}
            </p>
            <p>
              <strong>Scan ID:</strong> <code>{selected.id}</code>
            </p>
            {selected.checklist &&
              Object.keys(selected.checklist).length > 0 && (
                <div className="checklist">
                  <h3>Recorded checklist</h3>
                  {Object.entries(selected.checklist).map(([key, value]) => (
                    <p key={key}>
                      {value === true ? (
                        <Check size={15} />
                      ) : (
                        <span aria-hidden="true">○</span>
                      )}{' '}
                      {key.replaceAll('_', ' ')}
                      {typeof value === 'string' || typeof value === 'number'
                        ? ' · ' + value
                        : ''}
                    </p>
                  ))}
                </div>
              )}
            {selected.photo_signed_url &&
            /^https?:\/\//.test(selected.photo_signed_url) ? (
              <img
                className="proof-photo"
                alt="Private cleaning proof uploaded by staff"
                src={selected.photo_signed_url}
                referrerPolicy="no-referrer"
              />
            ) : (
              <p className="muted">No proof photo was attached.</p>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
