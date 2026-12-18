import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Building2,
  CalendarPlus,
  Download,
  Pencil,
  Plus,
  Printer,
  QrCode,
  Search,
} from 'lucide-react';
import QRCode from 'qrcode';
import { api, isUnauthorized, list, download } from './api';
import type { List, Room, Schedule, Staff } from './api';
import { useData } from './hooks';
import {
  Badge,
  Busy,
  Field,
  FormActions,
  Intro,
  Modal,
  Panel,
  Placeholder,
  Spinner,
  formValues,
} from './ui';
import { hm } from './time';
import type { LiveStatus } from './realtime';

export type Notify = (text: string, error?: boolean) => void;
export type PageProps = {
  token: string;
  onUnauthorized: () => void;
  notify: Notify;
  live?: LiveStatus;
  liveRevision?: number;
};

type Dialog =
  | { kind: 'room'; room?: Room }
  | { kind: 'qr'; room: Room }
  | { kind: 'schedule'; room: Room; schedule?: Schedule };
const describe = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong.';
const DAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];
const labelFrequency = (frequency: string, weekday?: number | null) =>
  frequency === 'weekly' && weekday && DAYS[weekday - 1]
    ? 'Weekly · ' + DAYS[weekday - 1]
    : ({
        daily: 'Daily',
        weekly: 'Weekly',
        weekdays: 'Weekdays',
        once: 'One time',
      }[frequency] ?? frequency);
export function RoomsPage({ token, onUnauthorized, notify }: PageProps) {
  const [refresh, setRefresh] = useState(0);
  const [filter, setFilter] = useState('');
  const [floor, setFloor] = useState('');
  const [dialog, setDialog] = useState<Dialog>();
  const rooms = useData<List<Room>>('/rooms', token, refresh, onUnauthorized);
  const staff = useData<List<Staff>>('/staff', token, refresh, onUnauthorized);
  const rows = rooms.data ? list(rooms.data) : [];
  const plans = rows.flatMap((r) => r.schedules ?? []);
  const people = staff.data ? list(staff.data) : [];
  const local = rows.filter(
    (r) =>
      r.name.toLowerCase().includes(filter.trim().toLowerCase()) &&
      (!floor || String(r.floor) === floor),
  );
  const floors = [...new Set(rows.map((r) => String(r.floor)))].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  );
  const reload = () => setRefresh((n) => n + 1);
  const done = (message: string) => {
    setDialog(undefined);
    notify(message);
    reload();
  };
  return (
    <>
      <Intro
        eyebrow="Operations / Facilities"
        title="Rooms & schedules"
        text="Manage locations, assignment windows, and the QR codes staff scan on entry."
        actions={
          <button
            className="button primary"
            onClick={() => setDialog({ kind: 'room' })}
          >
            <Plus size={17} /> Add room
          </button>
        }
      />
      <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
        <Panel
          title="Room directory"
          caption="Each active room has a unique QR code."
          action={<span className="count-pill">{rows.length} rooms</span>}
        >
          <div className="toolbar flex flex-wrap gap-3">
            <label className="searchbox">
              <Search size={16} />
              <input
                aria-label="Search rooms"
                placeholder="Search rooms…"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </label>
            <select
              aria-label="Filter floor"
              value={floor}
              onChange={(e) => setFloor(e.target.value)}
            >
              <option value="">All floors</option>
              {floors.map((f) => (
                <option key={f} value={f}>
                  Floor {f}
                </option>
              ))}
            </select>
          </div>
          {rooms.error ? (
            <Placeholder
              title="Rooms unavailable"
              text={rooms.error}
              error
              retry={reload}
            />
          ) : rooms.pending ? (
            <Busy />
          ) : local.length === 0 ? (
            <Placeholder
              title={rows.length ? 'No rooms match' : 'No rooms yet'}
              text={
                rows.length
                  ? 'Try a different search or floor.'
                  : 'Add a room to generate its first QR code.'
              }
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Room</th>
                    <th>Status</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {local.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <div className="flex items-center gap-3">
                          <span className="room-icon">
                            <Building2 size={16} />
                          </span>
                          <span>
                            <strong>{r.name}</strong>
                            <small>Floor {r.floor}</small>
                          </span>
                        </div>
                      </td>
                      <td>
                        <Badge
                          label={r.is_active ? 'Active' : 'Inactive'}
                          tone={r.is_active ? 'good' : 'quiet'}
                        />
                      </td>
                      <td className="actions">
                        <div className="flex justify-end gap-1">
                          <button
                            className="icon-button"
                            title="View QR code"
                            aria-label={'QR code for ' + r.name}
                            onClick={() => setDialog({ kind: 'qr', room: r })}
                          >
                            <QrCode size={17} />
                          </button>
                          <button
                            className="icon-button"
                            title="Add schedule"
                            aria-label={'Add schedule for ' + r.name}
                            onClick={() =>
                              setDialog({ kind: 'schedule', room: r })
                            }
                          >
                            <CalendarPlus size={17} />
                          </button>
                          <button
                            className="icon-button"
                            title="Edit room"
                            aria-label={'Edit ' + r.name}
                            onClick={() => setDialog({ kind: 'room', room: r })}
                          >
                            <Pencil size={16} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
        <Panel
          title="Cleaning schedules"
          caption="Assigned people and local Cairo time windows."
          action={<span className="count-pill">{plans.length} schedules</span>}
        >
          {rooms.error ? (
            <Placeholder
              title="Schedules unavailable"
              text={rooms.error}
              error
              retry={reload}
            />
          ) : rooms.pending ? (
            <Busy />
          ) : plans.length === 0 ? (
            <Placeholder
              title="No schedules yet"
              text="Select the calendar button beside a room to assign a time window."
            />
          ) : (
            <div className="divide-y divide-[var(--line)]">
              {plans.map((p) => {
                const room = rows.find((r) => r.id === p.room_id);
                const staffName = people.find(
                  (x) => x.id === p.assigned_to,
                )?.name;
                return (
                  <article
                    className="schedule-line flex items-center justify-between gap-3"
                    key={p.id}
                  >
                    <div className="min-w-0">
                      <strong>{room?.name ?? 'Room'}</strong>
                      <p>
                        {hm(p.window_start)} – {hm(p.window_end)} ·{' '}
                        {labelFrequency(p.frequency, p.weekday)}
                        {staffName ? ' · ' + staffName : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <Badge
                        label={p.is_active ? 'Scheduled' : 'Inactive'}
                        tone={p.is_active ? 'good' : 'quiet'}
                      />
                      {room && (
                        <button
                          className="icon-button"
                          aria-label={'Edit schedule for ' + room.name}
                          onClick={() =>
                            setDialog({ kind: 'schedule', room, schedule: p })
                          }
                        >
                          <Pencil size={16} />
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </Panel>
      </div>
      {dialog?.kind === 'room' && (
        <RoomForm
          token={token}
          onUnauthorized={onUnauthorized}
          notify={notify}
          room={dialog.room}
          close={() => setDialog(undefined)}
          done={done}
        />
      )}
      {dialog?.kind === 'qr' && (
        <QrDialog
          token={token}
          onUnauthorized={onUnauthorized}
          notify={notify}
          room={dialog.room}
          close={() => setDialog(undefined)}
          reload={reload}
        />
      )}
      {dialog?.kind === 'schedule' && (
        <ScheduleForm
          token={token}
          onUnauthorized={onUnauthorized}
          notify={notify}
          room={dialog.room}
          schedule={dialog.schedule}
          people={people}
          staffError={staff.error}
          staffPending={staff.pending}
          close={() => setDialog(undefined)}
          done={done}
        />
      )}
    </>
  );
}
type FormProps = PageProps & {
  close: () => void;
  done: (message: string) => void;
};
function RoomForm({
  token,
  onUnauthorized,
  room,
  close,
  done,
}: FormProps & { room?: Room }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(e: FormEvent<HTMLFormElement>) {
    const f = formValues(e);
    setError('');
    setBusy(true);
    try {
      await api(room ? '/rooms/' + room.id : '/rooms', token, {
        method: room ? 'PATCH' : 'POST',
        body: {
          name: String(f.get('name')).trim(),
          floor: String(f.get('floor')).trim(),
          ...(room ? { is_active: f.has('active') } : {}),
        },
      });
      done(room ? 'Room updated.' : 'Room created with its own QR code.');
    } catch (e) {
      if (isUnauthorized(e)) onUnauthorized();
      else setError(describe(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={room ? 'Edit room' : 'Add a room'}
      caption="Create a location that staff can identify with an on-site QR scan."
      close={close}
    >
      <form className="form-stack" onSubmit={save}>
        <Field label="Room name">
          <input
            name="name"
            required
            maxLength={120}
            defaultValue={room?.name}
            placeholder="e.g. North lobby"
          />
        </Field>
        <Field label="Floor">
          <input
            name="floor"
            required
            maxLength={32}
            defaultValue={room?.floor}
            placeholder="e.g. 1"
          />
        </Field>
        {room && (
          <label className="checkbox">
            <input
              type="checkbox"
              name="active"
              defaultChecked={room.is_active}
            />{' '}
            Room is active
          </label>
        )}
        {error && (
          <p className="error-color" role="alert">
            {error}
          </p>
        )}
        <FormActions
          close={close}
          pending={busy}
          label={room ? 'Save room' : 'Create room'}
        />
      </form>
    </Modal>
  );
}
function ScheduleForm({
  token,
  onUnauthorized,
  room,
  schedule,
  people,
  staffError,
  staffPending,
  close,
  done,
}: FormProps & {
  room: Room;
  schedule?: Schedule;
  people: Staff[];
  staffError?: string;
  staffPending: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [frequency, setFrequency] = useState(schedule?.frequency ?? 'daily');
  async function save(e: FormEvent<HTMLFormElement>) {
    const f = formValues(e);
    setError('');
    const start = String(f.get('start')),
      end = String(f.get('end'));
    if (start === end) {
      setError('Start and end times must differ.');
      return;
    }
    setBusy(true);
    try {
      const body = {
        assigned_to: String(f.get('staff')),
        frequency: String(f.get('frequency')),
        window_start: start,
        window_end: end,
        ...(frequency === 'weekly'
          ? { weekday: Number(f.get('weekday')) }
          : {}),
        ...(schedule ? { is_active: f.has('active') } : {}),
      };
      await api(
        schedule
          ? '/schedules/' + schedule.id
          : '/rooms/' + room.id + '/schedules',
        token,
        { method: schedule ? 'PATCH' : 'POST', body },
      );
      done(schedule ? 'Schedule updated.' : 'Schedule added.');
    } catch (e) {
      if (isUnauthorized(e)) onUnauthorized();
      else setError(describe(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={schedule ? 'Edit schedule' : 'Add schedule'}
      caption={room.name + ' · Floor ' + room.floor}
      close={close}
    >
      <form className="form-stack" onSubmit={save}>
        <Field label="Assigned staff">
          <select
            name="staff"
            required
            defaultValue={schedule?.assigned_to ?? ''}
          >
            <option value="" disabled>
              {staffPending ? 'Loading staff…' : 'Choose a staff member'}
            </option>
            {people
              .filter((p) => p.role !== 'admin')
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        </Field>
        {staffError && (
          <p className="error-color" role="alert">
            {staffError}
          </p>
        )}
        <Field label="Frequency">
          <select
            name="frequency"
            value={frequency}
            onChange={(e) => setFrequency(e.target.value)}
          >
            <option value="daily">Daily</option>
            <option value="weekdays">Weekdays</option>
            <option value="weekly">Weekly</option>
          </select>
        </Field>
        {frequency === 'weekly' && (
          <Field label="Day of week">
            <select name="weekday" defaultValue={schedule?.weekday ?? 1}>
              {DAYS.map((day, i) => (
                <option key={day} value={i + 1}>
                  {day}
                </option>
              ))}
            </select>
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Window starts">
            <input
              type="time"
              name="start"
              required
              defaultValue={schedule ? hm(schedule.window_start) : '08:00'}
            />
          </Field>
          <Field label="Window ends">
            <input
              type="time"
              name="end"
              required
              defaultValue={schedule ? hm(schedule.window_end) : '10:00'}
            />
          </Field>
        </div>
        {schedule && (
          <label className="checkbox">
            <input
              type="checkbox"
              name="active"
              defaultChecked={schedule.is_active}
            />{' '}
            Schedule is active
          </label>
        )}
        {error && (
          <p className="error-color" role="alert">
            {error}
          </p>
        )}
        <FormActions
          pending={busy || staffPending || !!staffError}
          close={close}
          label={schedule ? 'Save schedule' : 'Create schedule'}
        />
      </form>
    </Modal>
  );
}
function QrDialog({
  token,
  onUnauthorized,
  notify,
  room,
  close,
  reload,
}: PageProps & { room: Room; close: () => void; reload: () => void }) {
  const [current, setCurrent] = useState(room);
  const [qr, setQr] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    setQr('');
    QRCode.toDataURL(current.qr_token, {
      width: 480,
      margin: 3,
      errorCorrectionLevel: 'M',
      color: { dark: '#102019', light: '#ffffff' },
    })
      .then((s) => {
        if (alive) setQr(s);
      })
      .catch(() => {
        if (alive) notify('Could not generate this room’s QR image.', true);
      });
    return () => {
      alive = false;
    };
  }, [current.qr_token, notify]);
  async function regen() {
    setBusy(true);
    setError('');
    try {
      const next = await api<Room | { room: Room }>(
        '/rooms/' + room.id,
        token,
        { method: 'PATCH', body: { regenerate_qr: true } },
      );
      setCurrent('room' in next ? next.room : next);
      setConfirm(false);
      reload();
      notify('New QR generated. Replace any printed copies.');
    } catch (e) {
      if (isUnauthorized(e)) onUnauthorized();
      else setError(describe(e));
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    const blob = await fetch(qr).then((r) => r.blob());
    const slug =
      current.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'room';
    download(blob, slug + '-qr.png');
    notify('QR image downloaded.');
  }
  return (
    <Modal
      title="Room QR code"
      caption="Print this label and place it at the room entrance."
      close={close}
    >
      <div className="print-label">
        <span className="eyebrow">Room check-in</span>
        <h3>{current.name}</h3>
        <p>Floor {current.floor}</p>
        {qr ? (
          <img src={qr} alt={'Scannable QR for ' + current.name} />
        ) : (
          <Spinner label="Generating QR" />
        )}
        <p>Scan with the Cleaning Plan mobile app.</p>
      </div>
      <div className="qr-actions flex flex-wrap items-center gap-2">
        <button
          className="button primary"
          disabled={!qr}
          onClick={() => window.print()}
        >
          <Printer size={17} /> Print label
        </button>
        <button
          className="button secondary"
          disabled={!qr}
          onClick={() => {
            void save().catch(() => notify('QR download failed.', true));
          }}
        >
          <Download size={17} /> Download PNG
        </button>
        <button
          className="button secondary"
          disabled={busy}
          onClick={() => setConfirm(!confirm)}
        >
          Regenerate QR
        </button>
      </div>
      {error && (
        <p className="error-color mt-3" role="alert">
          {error}
        </p>
      )}
      {confirm && (
        <div className="warn-block mt-3">
          <p>
            The current QR will stop accepting new scans. Replace printed copies
            and have staff sync any queued scans first.
          </p>
          <button
            className="button danger small"
            onClick={() => void regen()}
            disabled={busy}
          >
            {busy && <Spinner />} Generate replacement
          </button>
        </div>
      )}
    </Modal>
  );
}
