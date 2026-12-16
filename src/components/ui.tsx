"use client";

import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ComponentPropsWithoutRef,
  type InputHTMLAttributes,
  type ReactNode,
  type RefObject,
} from "react";
import { cn } from "@/lib/cn";

/* ------------------------------------------------------------------ text */

export function PageHeader({
  eyebrow,
  title,
  subtitle,
  actions,
  className,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mb-5 flex flex-wrap items-end justify-between gap-4 lg:mb-7", className)}>
      <div className="min-w-0">
        {eyebrow ? <div className="eyebrow mb-1.5">{eyebrow}</div> : null}
        <h1 className="display text-[26px] font-semibold leading-[1.15] tracking-[-0.028em] text-ink lg:text-[32px]">
          {title}
        </h1>
        {subtitle ? <p className="mt-1.5 max-w-[62ch] text-[13px] text-muted lg:text-[13.5px]">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function SectionTitle({
  title,
  hint,
  action,
  className,
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-start justify-between gap-3", className)}>
      <div>
        <h2 className="text-[14px] font-semibold tracking-[-0.012em] text-ink">{title}</h2>
        {hint ? <p className="mt-0.5 text-[12px] text-muted">{hint}</p> : null}
      </div>
      {action}
    </div>
  );
}

/* --------------------------------------------------------------- buttons */

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  block?: boolean;
  icon?: LucideIcon;
  iconRight?: LucideIcon;
};

export function Button({
  variant = "secondary",
  size = "md",
  block,
  icon: Icon,
  iconRight: IconRight,
  className,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      className={cn(
        "btn",
        `btn-${variant}`,
        size === "sm" && "btn-sm",
        size === "lg" && "btn-lg",
        block && "btn-block",
        className,
      )}
      {...props}
    >
      {Icon ? <Icon aria-hidden /> : null}
      {children}
      {IconRight ? <IconRight aria-hidden /> : null}
    </button>
  );
}

/* ----------------------------------------------------------------- cards */

export function Card({
  children,
  className,
  pad = true,
  hover,
  ...props
}: ComponentPropsWithoutRef<"div"> & {
  pad?: boolean;
  hover?: boolean;
}) {
  return (
    <div {...props} className={cn("card", pad && "card-pad", hover && "card-hover", className)}>
      {children}
    </div>
  );
}

/* ---------------------------------------------------------------- badges */

export function Badge({
  children,
  tone = "neutral",
  dot,
  className,
}: {
  children: ReactNode;
  tone?: "neutral" | "good" | "warn" | "bad" | "info" | "accent";
  dot?: boolean;
  className?: string;
}) {
  return (
    <span className={cn("badge", `badge-${tone}`, dot && "badge-dot", className)}>{children}</span>
  );
}

/* ----------------------------------------------------------------- stats */

export function Trend({ value, good, className }: { value: string; good: boolean; className?: string }) {
  const up = value.trim().startsWith("+");
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full px-1.5 py-[3px] text-[11.5px] font-semibold tabular-nums",
        good ? "bg-[var(--good-soft)] text-[var(--good)]" : "bg-[var(--bad-soft)] text-[var(--bad)]",
        className,
      )}
    >
      <Icon className="h-3 w-3" aria-hidden />
      {value}
    </span>
  );
}

export function Stat({
  label,
  value,
  delta,
  good = true,
  footer,
  children,
  className,
}: {
  label: string;
  value: string;
  delta?: string;
  good?: boolean;
  footer?: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("card card-pad flex flex-col justify-between gap-4", className)}>
      <div>
        <div className="text-[12.5px] font-medium text-muted">{label}</div>
        <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <div className="tnum text-[22px] font-semibold leading-none tracking-[-0.032em] text-ink sm:text-[26px] lg:text-[28px]">
            {value}
          </div>
          {delta ? <Trend value={delta} good={good} /> : null}
        </div>
      </div>
      <div className="flex items-end justify-between gap-3">
        {footer ? <div className="text-[11.5px] leading-tight text-muted">{footer}</div> : <div />}
        {children}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- fields */

export function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
  className,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <label className="label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {error ? <p className="mt-1.5 text-[11.5px] font-medium text-[var(--bad)]">{error}</p> : null}
      {!error && hint ? <p className="hint">{hint}</p> : null}
    </div>
  );
}

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn("input", className)} {...props} />;
}

export function Select({
  children,
  className,
  ...props
}: InputHTMLAttributes<HTMLSelectElement> & { children: ReactNode }) {
  return (
    <div className="relative">
      <select className={cn("input select", className)} {...props}>
        {children}
      </select>
      <ChevronDown
        className="pointer-events-none absolute end-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
        aria-hidden
      />
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-[22px] w-[38px] shrink-0 rounded-full border transition-colors duration-150",
        checked ? "border-transparent bg-[var(--accent)]" : "border-[var(--line-strong)] bg-[var(--surface-3)]",
      )}
    >
      <span
        className={cn(
          "absolute top-[2px] h-4 w-4 rounded-full bg-white shadow-sm transition-[inset-inline-start] duration-150",
          checked ? "start-[19px]" : "start-[2px]",
        )}
      />
    </button>
  );
}

/* ------------------------------------------------------------- segmented */

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  size = "md",
  className,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <div className={cn("segmented", size === "sm" && "text-[12px]", className)}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          data-active={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------- progress */

export function Progress({ value, className }: { value: number; className?: string }) {
  return (
    <div className={cn("track", className)}>
      <span style={{ width: `${Math.min(100, Math.max(0, value * 100))}%` }} />
    </div>
  );
}

/* ---------------------------------------------------------------- avatar */

export function Avatar({
  initials,
  size = 32,
  accent,
  className,
}: {
  initials: string;
  size?: number;
  accent?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn("avatar", accent && "avatar-accent", className)}
      style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.36)) }}
      aria-hidden
    >
      {initials}
    </span>
  );
}

/* ------------------------------------------------------------ empty state */

export function EmptyState({
  icon: Icon,
  title,
  body,
  action,
  className,
}: {
  icon: LucideIcon;
  title: string;
  body: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center px-6 py-14 text-center", className)}>
      <div className="relative mb-4 grid h-16 w-16 place-items-center rounded-2xl border border-line bg-[var(--surface-2)]">
        <div className="absolute inset-0 rounded-2xl border border-dashed border-[var(--line-strong)] opacity-60" />
        <Icon className="h-6 w-6 text-muted" aria-hidden />
        <span className="absolute -end-1 -top-1 h-2.5 w-2.5 rounded-full bg-[var(--accent)]" />
      </div>
      <h3 className="text-[14px] font-semibold text-ink">{title}</h3>
      <p className="mt-1.5 max-w-[38ch] text-[12.5px] leading-relaxed text-muted">{body}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

/* -------------------------------------------------------------- overlays */

function focusableIn(panel: HTMLElement | null) {
  if (!panel) return [];
  return Array.from(
    panel.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => element.offsetParent !== null);
}

/** Focus the panel on open, keep Tab inside it, close on Escape and restore focus on close. */
function useDialogFocus(open: boolean, onClose: () => void, panelRef: RefObject<HTMLDivElement | null>) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const lastTargetRef = useRef<HTMLElement | null>(null);

  // Remember the control that opened the dialog: by the time the dialog mounts,
  // an autoFocus inside it has already moved document.activeElement.
  useEffect(() => {
    const remember = (event: Event) => {
      const target = event.target;
      if (target instanceof HTMLElement && !target.closest('[role="dialog"]')) {
        lastTargetRef.current = target;
      }
    };
    document.addEventListener("pointerdown", remember, true);
    document.addEventListener("keydown", remember, true);
    return () => {
      document.removeEventListener("pointerdown", remember, true);
      document.removeEventListener("keydown", remember, true);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const remembered = lastTargetRef.current;
    const previous = (
      remembered?.isConnected ? remembered : document.activeElement
    ) as HTMLElement | null;
    const panel = panelRef.current;

    if (panel && !panel.contains(document.activeElement)) {
      (focusableIn(panel)[0] ?? panel).focus();
    }

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusableIn(panelRef.current);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      previous?.focus?.();
    };
  }, [open, panelRef]);
}

export function Sheet({
  open,
  onClose,
  title,
  description,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogFocus(open, onClose, panelRef);

  if (!open) return null;

  return (
    <>
      <div className="overlay" onClick={onClose} />
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={panelRef}>
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div>
            <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-ink">{title}</h2>
            {description ? <p className="mt-0.5 text-[12px] text-muted">{description}</p> : null}
          </div>
          <button className="icon-btn -me-1 -mt-1" onClick={onClose} aria-label="Close">
            <X />
          </button>
        </div>
        <div className="px-5 py-5">{children}</div>
        {footer ? <div className="border-t border-line px-5 py-4">{footer}</div> : null}
      </div>
    </>
  );
}

export function Dialog({
  open,
  onClose,
  children,
  label,
  width = 480,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  label: string;
  width?: number;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogFocus(open, onClose, panelRef);

  if (!open) return null;

  return (
    <>
      <div className="overlay" onClick={onClose} />
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label={label}
        style={{ maxWidth: width }}
        tabIndex={-1}
        ref={panelRef}
      >
        {children}
      </div>
    </>
  );
}

/* ---------------------------------------------------------------- toasts */

type ToastPayload = { message: string; actionLabel?: string; onAction?: () => void };

export function toast(message: string, options?: { actionLabel?: string; onAction?: () => void }) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<ToastPayload>("app:toast", {
      detail: { message, actionLabel: options?.actionLabel, onAction: options?.onAction },
    }),
  );
}

export function Toaster() {
  const [items, setItems] = useState<Array<ToastPayload & { id: number }>>([]);

  useEffect(() => {
    let counter = 0;
    const onToast = (event: Event) => {
      const detail = (event as CustomEvent<ToastPayload>).detail;
      const id = ++counter;
      setItems((current) => [...current.slice(-1), { ...detail, id }]);
      window.setTimeout(() => {
        setItems((current) => current.filter((item) => item.id !== id));
      }, 4200);
    };
    window.addEventListener("app:toast", onToast);
    return () => window.removeEventListener("app:toast", onToast);
  }, []);

  return (
    <div aria-live="polite" aria-atomic="true">
      {items.map((item) => (
        <div className="toast" key={item.id} data-testid="toast">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--good-soft)] text-[var(--good)]">
            <Check className="h-3.5 w-3.5" aria-hidden />
          </span>
          <span className="min-w-0 flex-1 text-[12.5px] font-medium text-ink">{item.message}</span>
          {item.actionLabel ? (
            <button
              className="text-[12.5px] font-semibold text-[var(--accent-soft-ink)]"
              onClick={() => {
                item.onAction?.();
                setItems((current) => current.filter((entry) => entry.id !== item.id));
              }}
            >
              {item.actionLabel}
            </button>
          ) : null}
          <button
            className="icon-btn h-7 w-7"
            onClick={() => setItems((current) => current.filter((entry) => entry.id !== item.id))}
            aria-label="Dismiss"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
