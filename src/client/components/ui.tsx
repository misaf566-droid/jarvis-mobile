import { AnimatePresence, motion } from "motion/react";
import { ChevronLeft, Loader2, X } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { haptic } from "../lib/platform";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

export function Page({ title, back, actions, children, className, subtitle }: { title?: ReactNode; subtitle?: ReactNode; back?: boolean | string; actions?: ReactNode; children: ReactNode; className?: string }) {
  const nav = useNavigate();
  return (
    <div className={cx("pt-safe pb-tabbar mx-auto min-h-full w-full max-w-xl px-4", className)}>
      {(title || back || actions) && (
        <header className="sticky top-0 z-20 -mx-4 mb-3 flex min-h-14 items-center gap-2 bg-gradient-to-b from-ink-950 via-ink-950/95 to-ink-950/0 px-4 pb-2 pt-[max(var(--sat),12px)] backdrop-blur-sm" style={{ marginTop: "calc(-1 * max(var(--sat), 12px))" }}>
          {back && (
            <button
              onClick={() => (typeof back === "string" ? nav(back) : window.history.length > 1 ? nav(-1) : nav("/"))}
              className="-ml-2 grid h-10 w-10 place-items-center rounded-full text-ink-200 active:bg-white/5"
              aria-label="Назад"
            >
              <ChevronLeft size={24} />
            </button>
          )}
          <div className="min-w-0 flex-1">
            {title && <h1 className="truncate text-[22px] font-semibold tracking-tight text-white">{title}</h1>}
            {subtitle && <p className="truncate text-xs text-ink-300">{subtitle}</p>}
          </div>
          {actions && <div className="flex items-center gap-1">{actions}</div>}
        </header>
      )}
      {children}
    </div>
  );
}

export function IconButton({ label, onClick, children, className, disabled, active }: { label: string; onClick?: () => void; children: ReactNode; className?: string; disabled?: boolean; active?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => {
        haptic("light");
        onClick?.();
      }}
      className={cx(
        "grid h-10 w-10 shrink-0 place-items-center rounded-full transition active:scale-95 disabled:opacity-40",
        active ? "bg-accent-soft text-accent" : "text-ink-200 hover:bg-white/5 active:bg-white/10",
        className,
      )}
    >
      {children}
    </button>
  );
}

type BtnVariant = "primary" | "secondary" | "ghost" | "danger";
export function Button({ children, onClick, variant = "secondary", className, disabled, loading, type = "button", icon, full }: { children?: ReactNode; onClick?: () => void; variant?: BtnVariant; className?: string; disabled?: boolean; loading?: boolean; type?: "button" | "submit"; icon?: ReactNode; full?: boolean }) {
  const styles: Record<BtnVariant, string> = {
    primary: "bg-accent text-ink-950 font-semibold shadow-[0_0_24px_-6px_rgb(var(--accent)/0.8)] active:brightness-90",
    secondary: "bg-white/[0.06] text-ink-100 border border-white/[0.08] active:bg-white/10",
    ghost: "text-ink-200 active:bg-white/5",
    danger: "bg-red-500/12 text-red-300 border border-red-400/20 active:bg-red-500/20",
  };
  return (
    <button
      type={type}
      disabled={disabled || loading}
      onClick={() => {
        haptic("light");
        onClick?.();
      }}
      className={cx("inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl px-4 text-[15px] transition active:scale-[0.98] disabled:opacity-50", styles[variant], full && "w-full", className)}
    >
      {loading ? <Loader2 size={18} className="animate-spin" /> : icon}
      {children}
    </button>
  );
}

export function Toggle({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; description?: ReactNode; disabled?: boolean }) {
  return (
    <label className={cx("flex min-h-14 cursor-pointer items-center gap-3 py-2", disabled && "opacity-50")}>
      <div className="min-w-0 flex-1">
        <div className="text-[15px] text-ink-100">{label}</div>
        {description && <div className="mt-0.5 text-xs leading-snug text-ink-300">{description}</div>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => {
          haptic("light");
          onChange(!checked);
        }}
        className={cx("relative h-[30px] w-[50px] shrink-0 rounded-full transition-colors", checked ? "bg-accent" : "bg-ink-600")}
      >
        <span className={cx("absolute top-[3px] h-6 w-6 rounded-full bg-white shadow transition-all", checked ? "left-[23px]" : "left-[3px]")} />
      </button>
    </label>
  );
}

export function Slider({ value, onChange, min = 0, max = 100, step = 1, label, left, right, format }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; label?: ReactNode; left?: string; right?: string; format?: (v: number) => string }) {
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <div className="py-2">
      {label && (
        <div className="mb-1 flex items-baseline justify-between">
          <span className="text-[15px] text-ink-100">{label}</span>
          <span className="text-xs tabular-nums text-ink-300">{format ? format(value) : value}</span>
        </div>
      )}
      <input
        type="range"
        className="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ ["--fill" as string]: `${fill}%` }}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={typeof label === "string" ? label : undefined}
      />
      {(left || right) && (
        <div className="mt-0.5 flex justify-between text-[11px] text-ink-400">
          <span>{left}</span>
          <span>{right}</span>
        </div>
      )}
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, className }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; className?: string }) {
  return (
    <div className={cx("flex rounded-2xl bg-white/[0.05] p-1", className)} role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={value === o.value}
          onClick={() => {
            haptic("light");
            onChange(o.value);
          }}
          className={cx("min-h-9 flex-1 rounded-xl px-2 text-[13px] transition", value === o.value ? "bg-white/10 font-medium text-white shadow" : "text-ink-300")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Section({ title, children, className, footer, action }: { title?: ReactNode; children: ReactNode; className?: string; footer?: ReactNode; action?: ReactNode }) {
  return (
    <section className={cx("mb-5", className)}>
      {(title || action) && (
        <div className="mb-2 flex items-center justify-between px-1">
          {title && <h2 className="text-[13px] font-medium uppercase tracking-wider text-ink-300">{title}</h2>}
          {action}
        </div>
      )}
      <div className="card divide-y divide-white/[0.05] px-4">{children}</div>
      {footer && <p className="mt-2 px-1 text-xs leading-relaxed text-ink-400">{footer}</p>}
    </section>
  );
}

export function Field({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="block py-2">
      <span className="mb-1.5 block text-[13px] text-ink-300">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-400">{hint}</span>}
    </label>
  );
}

export const inputCls = "w-full rounded-xl border border-white/[0.08] bg-ink-900/80 px-3.5 py-2.5 text-[16px] text-white placeholder:text-ink-400 outline-none transition focus:border-accent/60 focus:ring-2 focus:ring-accent/20";

export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center" role="dialog" aria-modal="true">
          <motion.div className="absolute inset-0 bg-black/60 backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.div
            className="relative max-h-[88dvh] w-full max-w-xl overflow-y-auto rounded-t-[28px] border-t border-white/10 bg-ink-850 px-5 pb-[max(var(--sab),16px)] pt-3 shadow-2xl"
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", damping: 32, stiffness: 340 }}
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/15" />
            <div className="mb-3 flex items-center gap-2">
              <h3 className="flex-1 text-lg font-semibold text-white">{title}</h3>
              <IconButton label="Закрыть" onClick={onClose}>
                <X size={20} />
              </IconButton>
            </div>
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

export function Empty({ icon, title, text, action }: { icon?: ReactNode; title: ReactNode; text?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      {icon && <div className="mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-accent-soft text-accent">{icon}</div>}
      <div className="text-[16px] font-medium text-white">{title}</div>
      {text && <p className="mt-1 max-w-xs text-sm leading-relaxed text-ink-300">{text}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton h-16" />
      ))}
    </div>
  );
}

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "accent" | "warn" | "danger" | "info" }) {
  const t = {
    neutral: "bg-white/[0.06] text-ink-200",
    accent: "bg-accent-soft text-accent",
    warn: "bg-amber-400/12 text-amber-300",
    danger: "bg-red-500/12 text-red-300",
    info: "bg-sky-400/12 text-sky-300",
  }[tone];
  return <span className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium", t)}>{children}</span>;
}

export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="card my-3 p-4 text-sm text-red-200">
      <p>{(error as Error)?.message ?? "Ошибка"}</p>
      {onRetry && (
        <Button className="mt-3" onClick={onRetry}>
          Повторить
        </Button>
      )}
    </div>
  );
}
