import { useEffect, type ButtonHTMLAttributes, type ReactNode } from "react";

export type ButtonVariant = "primary" | "ghost" | "cyan" | "danger" | "solid-danger";
export type ButtonSize = "md" | "lg";

const VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-neon-pink text-app font-extrabold shadow-glow-pink hover:brightness-110",
  ghost:
    "border border-line-strong bg-transparent text-soft font-semibold hover:border-neon-cyan/70 hover:text-white",
  cyan: "border border-neon-cyan/65 bg-neon-cyan/10 text-neon-cyan font-bold shadow-glow-cyan hover:bg-neon-cyan/20",
  danger:
    "border border-neon-pink/50 bg-transparent text-pink-light font-bold hover:bg-neon-pink/10 hover:border-neon-pink",
  "solid-danger": "bg-danger text-white font-extrabold shadow-glow-pink hover:brightness-110",
};
const SIZE: Record<ButtonSize, string> = {
  md: "min-h-11 px-[18px] text-sm rounded-[10px]",
  lg: "min-h-12 px-6 text-[15px] rounded-xl",
};

/** Class string so <Link>/<a> can look like a button too. */
export const btnClass = (variant: ButtonVariant = "ghost", size: ButtonSize = "md", extra = "") =>
  `inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap transition disabled:cursor-not-allowed disabled:opacity-50 ${VARIANT[variant]} ${SIZE[size]} ${extra}`;

export function Button({
  variant = "ghost",
  size = "md",
  className = "",
  type = "button",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return <button type={type} className={btnClass(variant, size, className)} {...rest} />;
}

export function Panel({
  children,
  className = "",
  tone = "purple",
}: {
  children: ReactNode;
  className?: string;
  tone?: "purple" | "cyan" | "pink";
}) {
  const border =
    tone === "cyan"
      ? "border-neon-cyan/35 bg-[linear-gradient(160deg,rgba(34,228,255,0.07),rgba(16,13,34,0.9)_45%)]"
      : tone === "pink"
        ? "border-neon-pink/45 bg-[linear-gradient(135deg,rgba(255,46,154,0.10),rgba(16,13,34,0.9)_40%)] shadow-[0_0_34px_rgba(255,46,154,0.16)]"
        : "border-line bg-panel";
  return <section className={`rounded-2xl border p-6 ${border} ${className}`}>{children}</section>;
}

export function PageTitle({ children }: { children: ReactNode }) {
  return <h1 className="title-grad text-[44px]">{children}</h1>;
}

export function SectionTitle({
  children,
  count,
  icon,
  size = "lg",
  className = "",
}: {
  children: ReactNode;
  count?: ReactNode;
  icon?: ReactNode;
  size?: "md" | "lg";
  className?: string;
}) {
  return (
    <h2
      className={`font-exo m-0 flex items-baseline gap-2.5 font-extrabold text-ink ${
        size === "lg" ? "text-[26px]" : "text-xl"
      } ${icon ? "items-center" : ""} ${className}`}
    >
      {icon}
      {children}
      {count != null && (
        <span className="font-sans text-sm font-semibold normal-case not-italic text-muted">{count}</span>
      )}
    </h2>
  );
}

export function StatTile({
  label,
  value,
  tone = "purple",
  small = false,
}: {
  label: string;
  value: ReactNode;
  tone?: "cyan" | "purple" | "gold" | "pink" | "violet";
  small?: boolean;
}) {
  const border = {
    cyan: "border-neon-cyan/35",
    purple: "border-line-strong",
    gold: "border-gold/30",
    pink: "border-neon-pink/35",
    violet: "border-neon-purple/35",
  }[tone];
  const color = {
    cyan: "text-neon-cyan",
    purple: "text-ink",
    gold: "text-gold",
    pink: "text-pink-light",
    violet: "text-[#c99bff]",
  }[tone];
  if (small)
    return (
      <div className={`rounded-[10px] border bg-field p-3 ${border}`}>
        <div className={`font-display text-[22px] font-extrabold ${color}`}>{value}</div>
        <div className="text-xs text-muted">{label}</div>
      </div>
    );
  return (
    <div
      className={`min-w-[120px] rounded-xl border bg-panel px-4 py-3 ${border} ${
        tone === "cyan" ? "shadow-glow-cyan" : ""
      }`}
    >
      <div className="text-[11px] font-bold uppercase tracking-[1.5px] text-muted">{label}</div>
      <div className={`font-display mt-1 text-[22px] font-extrabold ${color}`}>{value}</div>
    </div>
  );
}

export function ProgressBar({
  pct,
  height = 6,
  tone = "gradient",
  stripes,
  className = "",
}: {
  pct?: number;
  height?: number;
  tone?: "gradient" | "muted" | "mint" | "danger" | "gold";
  /** Stacked segments (percentages) instead of a single fill. */
  stripes?: { pct: number; color: string }[];
  className?: string;
}) {
  const fill = {
    gradient: "bg-[linear-gradient(90deg,#22e4ff,#a855f7_60%,#ff2e9a)] shadow-[0_0_12px_rgba(255,46,154,0.7)]",
    muted: "bg-faint",
    mint: "bg-mint",
    danger: "bg-neon-pink",
    gold: "bg-gold",
  }[tone];
  return (
    <div
      className={`flex overflow-hidden rounded-full bg-white/10 ${className}`}
      style={{ height }}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct != null ? Math.round(pct) : undefined}
    >
      {stripes ? (
        stripes.map((s, i) => (
          <div key={i} style={{ width: `${s.pct}%`, background: s.color }} />
        ))
      ) : (
        <div
          className={`h-full rounded-full transition-[width] ${fill}`}
          style={{ width: `${Math.max(0, Math.min(100, pct ?? 0))}%` }}
        />
      )}
    </div>
  );
}

export function Pill({
  children,
  tone = "purple",
  className = "",
}: {
  children: ReactNode;
  tone?: "purple" | "cyan" | "gold" | "mint" | "pink" | "muted" | "violet" | "danger";
  className?: string;
}) {
  const t = {
    purple: "bg-neon-purple/15 text-[#d9c2ff]",
    violet: "bg-neon-purple/20 text-[#d9c2ff]",
    cyan: "bg-neon-cyan/10 text-neon-cyan",
    gold: "bg-gold/10 text-gold",
    mint: "bg-mint/10 text-mint",
    pink: "bg-neon-pink/15 text-pink-light",
    danger: "bg-neon-pink/15 text-pink-light",
    muted: "bg-white/10 text-muted",
  }[tone];
  return (
    <span className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-semibold ${t} ${className}`}>
      {children}
    </span>
  );
}

/** Uppercase status pill with glowing dot (ACTIVE / PAUSED / RUNNING …). */
export function StatusPill({ tone, children }: { tone: "cyan" | "gold" | "mint" | "pink" | "muted"; children: ReactNode }) {
  const t = {
    cyan: "text-neon-cyan bg-neon-cyan/10 border-neon-cyan/60 shadow-[0_0_14px_rgba(34,228,255,0.3)]",
    gold: "text-gold bg-gold/10 border-gold/50",
    mint: "text-mint bg-mint/10 border-mint/50",
    pink: "text-pink-light bg-neon-pink/10 border-neon-pink/50",
    muted: "text-muted bg-white/5 border-white/20",
  }[tone];
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-[7px] rounded-full border px-2.5 py-[5px] text-xs font-extrabold uppercase tracking-[1.2px] ${t}`}
    >
      <span className="h-[7px] w-[7px] rounded-full bg-current shadow-[0_0_8px_currentColor]" />
      {children}
    </span>
  );
}

export function Field({
  label,
  children,
  help,
  htmlFor,
}: {
  label: string;
  children: ReactNode;
  help?: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={htmlFor} className="text-[13px] font-semibold text-muted">
        {label}
      </label>
      {children}
      {help && <span className="text-xs text-faint">{help}</span>}
    </div>
  );
}

export const inputCls =
  "h-[46px] w-full min-w-0 rounded-[10px] border border-line-strong/75 bg-field px-3.5 text-sm text-ink outline-none transition focus:border-neon-cyan";
export const monoInputCls = `${inputCls} font-mono`;
export const selectCls = `${inputCls} cursor-pointer appearance-none pr-10`;

export function ChevronDown({ className = "" }: { className?: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`pointer-events-none absolute text-muted ${className}`}
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

export function Icon({
  d,
  size = 16,
  stroke = 2,
  className = "",
}: {
  d: string[];
  size?: number;
  stroke?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      {d.map((p, i) => (
        <path key={i} d={p} />
      ))}
    </svg>
  );
}

export const ICONS = {
  download: ["M12 3v12", "M7 10l5 5 5-5", "M4 20h16"],
  refresh: ["M20 11a8 8 0 1 0-2.3 5.7", "M20 4v7h-7"],
  back: ["M15 18l-6-6 6-6"],
  close: ["M6 6l12 12M18 6L6 18"],
  folder: ["M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"],
  play: ["M7 4l13 8-13 8z"],
  pause: ["M8 4v16M16 4v16"],
  info: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 11v5M12 8h.01"],
  warn: ["M12 3l10 18H2z", "M12 10v5M12 18h.01"],
  search: ["M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z", "M20 20l-3.5-3.5"],
  server: ["M5 4h14a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z", "M5 13h14a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2z", "M7 7.5h.01M7 16.5h.01"],
};

/** Dark gradient modal shell with gradient title and close button. */
export function Modal({
  title,
  onClose,
  children,
  footer,
  width = "max-w-[540px]",
  tone = "purple",
  icon,
  subtitle,
  labelId = "modal-title",
  alert = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
  tone?: "purple" | "pink";
  icon?: ReactNode;
  subtitle?: ReactNode;
  labelId?: string;
  alert?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const frame =
    tone === "pink"
      ? "border-neon-pink/50 bg-[linear-gradient(180deg,#1a1030_0%,#0d0a1f_100%)] shadow-[0_0_60px_rgba(255,46,154,0.3),0_30px_80px_rgba(0,0,0,0.6)]"
      : "border-neon-purple/45 bg-[linear-gradient(180deg,#161230_0%,#0d0a1f_100%)] shadow-[0_0_0_1px_rgba(255,46,154,0.15),0_0_60px_rgba(168,85,247,0.35),0_30px_80px_rgba(0,0,0,0.6)]";
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(4,3,10,0.88)] p-6 backdrop-blur-sm"
      role={alert ? "alertdialog" : "dialog"}
      aria-modal="true"
      aria-labelledby={labelId}
      onClick={onClose}
    >
      <div
        className={`flex max-h-full w-full flex-col gap-5 overflow-y-auto rounded-[20px] border p-7 ${width} ${frame}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3.5">
          {icon}
          <div className="min-w-0 flex-1">
            <h2
              id={labelId}
              className={`font-exo m-0 pr-1 font-black ${
                tone === "pink"
                  ? "text-2xl text-ink"
                  : "title-grad text-[26px] !leading-tight"
              }`}
            >
              {title}
            </h2>
            {subtitle && <p className="mt-1 truncate text-sm text-muted">{subtitle}</p>}
          </div>
          {tone !== "pink" && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] text-muted transition hover:bg-white/5 hover:text-white"
            >
              <Icon d={ICONS.close} size={18} />
            </button>
          )}
        </div>
        {children}
        {footer && <div className="mt-0.5 flex flex-wrap justify-end gap-3">{footer}</div>}
      </div>
    </div>
  );
}

export function InfoNote({ children, tone = "cyan" }: { children: ReactNode; tone?: "cyan" | "danger" }) {
  return (
    <div
      className={`flex items-center gap-2.5 rounded-[10px] border px-3.5 py-3 text-[13px] ${
        tone === "cyan"
          ? "border-neon-cyan/25 bg-neon-cyan/[0.07] text-[#cfefff]"
          : "border-neon-pink/40 bg-neon-pink/10 text-pink-light"
      }`}
    >
      <Icon d={tone === "cyan" ? ICONS.info : ICONS.warn} size={18} className={tone === "cyan" ? "text-neon-cyan" : ""} />
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}
