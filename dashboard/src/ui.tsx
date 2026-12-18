import { CheckCircle2, CircleAlert, CircleHelp, LoaderCircle, RefreshCw, X } from 'lucide-react';
import type { FormEvent, ReactNode } from 'react';
import { useEffect, useRef } from 'react';

export function Intro({
  eyebrow,
  title,
  text,
  actions,
}: {
  eyebrow: string;
  title: string;
  text: string;
  actions?: ReactNode;
}) {
  return (
    <div className="intro flex flex-wrap items-end justify-between gap-5">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p className="sub">{text}</p>
      </div>
      {actions && <div className="flex flex-wrap gap-2.5">{actions}</div>}
    </div>
  );
}
export function Panel({
  title,
  caption,
  action,
  children,
  className = '',
}: {
  title: string;
  caption?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      <div className="panel-head flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2>{title}</h2>
          {caption && <p>{caption}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
export function Spinner({ label = 'Loading' }: { label?: string }) {
  return <LoaderCircle aria-label={label} className="spin" size={17} />;
}
export function Busy() {
  return (
    <div className="empty" role="status" aria-label="Loading records">
      <span className="skeleton" />
      <span className="skeleton" />
      <span className="skeleton" />
    </div>
  );
}
export function Placeholder({
  title,
  text,
  error,
  retry,
}: {
  title: string;
  text: string;
  error?: boolean;
  retry?: () => void;
}) {
  const Icon = error ? CircleAlert : CircleHelp;
  return (
    <div className="empty">
      <Icon size={25} className={error ? 'error-color' : 'muted'} />
      <strong>{title}</strong>
      <p>{text}</p>
      {retry && (
        <button type="button" className="button secondary small" onClick={retry}>
          <RefreshCw size={14} /> Try again
        </button>
      )}
    </div>
  );
}
export function Notice({
  text,
  error,
  dismiss,
}: {
  text: string;
  error?: boolean;
  dismiss: () => void;
}) {
  useEffect(() => {
    const id = window.setTimeout(dismiss, 5200);
    return () => window.clearTimeout(id);
  }, [dismiss]);
  const Icon = error ? CircleAlert : CheckCircle2;
  return (
    <div className={`toast ${error ? 'toast-error' : ''}`} role={error ? 'alert' : 'status'}>
      <Icon size={20} />
      <span>{text}</span>
      <button
        type="button"
        className="icon-button"
        aria-label="Dismiss notification"
        onClick={dismiss}
      >
        <X size={17} />
      </button>
    </div>
  );
}
export function LiveBadge({
  status,
}: {
  status?: 'disabled' | 'connecting' | 'live' | 'unavailable';
}) {
  if (!status || status === 'disabled') return null;
  return (
    <Badge
      label={status === 'live' ? 'Live' : 'Reconnecting'}
      tone={status === 'live' ? 'good' : 'quiet'}
    />
  );
}
export function Badge({
  label,
  tone = 'quiet',
}: {
  label: string;
  tone?: 'quiet' | 'good' | 'warn' | 'danger';
}) {
  return (
    <span className={`badge ${tone}`}>
      <span aria-hidden="true" />
      {label}
    </span>
  );
}
export function Modal({
  title,
  caption,
  close,
  children,
}: {
  title: string;
  caption?: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, []);
  return (
    <dialog
      className="modal"
      ref={ref}
      aria-labelledby="modal-heading"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close();
      }}
    >
      <div className="modal-body">
        <header className="flex items-start justify-between gap-6">
          <div>
            <h2 id="modal-heading">{title}</h2>
            {caption && <p className="sub">{caption}</p>}
          </div>
          <button className="icon-button" type="button" onClick={close} aria-label="Close dialog">
            <X size={19} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the label wraps the single form control it describes
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}
export function FormActions({
  pending,
  close,
  label = 'Save changes',
}: {
  pending: boolean;
  close: () => void;
  label?: string;
}) {
  return (
    <div className="flex justify-end gap-2.5 border-t border-[var(--line)] pt-4">
      <button type="button" className="button secondary" onClick={close} disabled={pending}>
        Cancel
      </button>
      <button type="submit" className="button primary" disabled={pending}>
        {pending && <Spinner />}
        {label}
      </button>
    </div>
  );
}
export const formValues = (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  return new FormData(event.currentTarget);
};
