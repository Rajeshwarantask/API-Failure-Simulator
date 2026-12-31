import { useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  Copy,
  RefreshCw,
} from "lucide-react";
import { Link } from "wouter";

type BreadcrumbItem = { label: string; href?: string };
export function PageHeading({
  breadcrumbs,
  title,
  description,
  actions,
}: {
  breadcrumbs: BreadcrumbItem[];
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-7 flex flex-col justify-between gap-5 border-b border-border/80 pb-7 lg:flex-row lg:items-end">
      <div>
        <nav
          aria-label="Breadcrumb"
          className="mb-3 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground"
        >
          {breadcrumbs.map((crumb, index) => (
            <span
              key={`${crumb.label}-${index}`}
              className="flex items-center gap-1.5"
            >
              {index > 0 && (
                <ChevronRight size={13} className="text-muted-foreground/40" />
              )}
              {crumb.href ? (
                <Link
                  href={crumb.href}
                  className="transition-colors hover:text-primary"
                >
                  {crumb.label}
                </Link>
              ) : (
                <span
                  className={
                    index === breadcrumbs.length - 1
                      ? "font-medium text-foreground/75"
                      : ""
                  }
                >
                  {crumb.label}
                </span>
              )}
            </span>
          ))}
        </nav>
        <h1 className="page-title text-[32px] font-bold tracking-[-.045em] text-foreground md:text-[40px]">
          {title}
        </h1>
        {description && (
          <p className="mt-2 max-w-2xl text-[13px] leading-6 text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      )}
    </div>
  );
}

export function Button({
  children,
  variant = "primary",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
}) {
  const variants = {
    primary:
      "border border-primary bg-primary text-primary-foreground hover:bg-primary/85",
    secondary:
      "border border-border bg-card text-foreground hover:bg-secondary",
    ghost:
      "border border-transparent text-muted-foreground hover:border-border hover:bg-secondary hover:text-foreground",
    danger:
      "border border-destructive/40 text-destructive hover:bg-destructive/10",
  };
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-2 rounded-md px-3.5 py-2 text-xs font-semibold tracking-wide shadow-sm disabled:cursor-not-allowed disabled:opacity-45 ${variants[variant]} ${className}`}
    >
      {children}
    </button>
  );
}
export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "good" | "warn" | "bad";
}) {
  const tones = {
    neutral: "border-border bg-secondary text-muted-foreground",
    good: "border-primary/25 bg-primary/10 text-primary",
    warn: "border-accent/35 bg-accent/15 text-accent-foreground",
    bad: "border-destructive/25 bg-destructive/10 text-destructive",
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10px] uppercase tracking-[.1em] ${tones[tone]}`}
    >
      <span
        className={`size-1.5 rounded-full ${tone === "good" ? "bg-primary" : tone === "bad" ? "bg-destructive" : tone === "warn" ? "bg-accent" : "bg-muted-foreground/50"}`}
      />
      {children}
    </span>
  );
}
export function Panel({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`surface-panel rounded-xl border border-border bg-card shadow-sm ${className}`}
    >
      {children}
    </section>
  );
}
export function PanelTitle({
  icon: Icon,
  title,
  meta,
}: {
  icon?: any;
  title: string;
  meta?: ReactNode;
}) {
  return (
    <div className="panel-title flex items-center justify-between px-5 py-3.5">
      <div className="flex items-center gap-2.5">
        {Icon && <Icon size={14} className="text-primary" />}
        <h2>{title}</h2>
      </div>
      {meta && <div className="eyebrow text-muted-foreground">{meta}</div>}
    </div>
  );
}
export function LoadingBlocks() {
  return (
    <div className="space-y-4" aria-label="Loading">
      <div className="surface-panel p-5">
        <div className="loading-line w-24" />
        <div className="mt-5 loading-line w-2/3" />
        <div className="mt-3 loading-line w-1/2" />
      </div>
      {[1, 2].map((i) => (
        <div key={i} className="surface-panel h-20 p-5">
          <div className="loading-line w-1/3" />
          <div className="mt-3 loading-line w-4/5" />
        </div>
      ))}
    </div>
  );
}
export function QueryError({
  message,
  retry,
}: {
  message?: string;
  retry: () => void;
}) {
  return (
    <div className="hazard-strip p-7">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 text-destructive" size={20} />
        <div>
          <p className="text-sm font-semibold">Control plane unavailable</p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {message || "Could not load this surface."}
          </p>
          <Button
            variant="danger"
            onClick={retry}
            data-testid="button-retry"
            className="mt-4"
          >
            <RefreshCw size={13} /> Retry request
          </Button>
        </div>
      </div>
    </div>
  );
}
export function Stat({
  label,
  value,
  detail,
  tone = "default",
  icon: Icon,
}: {
  label: string;
  value: ReactNode;
  detail?: string;
  tone?: "default" | "teal" | "amber" | "red";
  icon?: any;
}) {
  const toneMap = {
    default: "text-foreground",
    teal: "text-primary",
    amber: "text-accent-foreground",
    red: "text-destructive",
  };
  return (
    <div
      className={`metric-tile rounded-xl border border-border bg-card px-5 py-5 shadow-sm ${tone === "red" ? "border-t-2 border-t-destructive" : tone === "teal" ? "border-t-2 border-t-primary" : ""}`}
    >
      <div className="flex items-start justify-between">
        <span className="eyebrow font-semibold text-muted-foreground">
          {label}
        </span>
        {Icon && <Icon size={15} className="text-muted-foreground/50" />}
      </div>
      <div
        className={`mono-data mt-3 text-3xl font-semibold tracking-[-.05em] ${toneMap[tone]}`}
      >
        {value}
      </div>
      {detail && (
        <div className="mt-2 text-[11px] text-muted-foreground">{detail}</div>
      )}
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: any;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="px-6 py-14 text-center">
      <Icon size={22} className="mx-auto text-muted-foreground/50" />
      <h3 className="mt-3 text-sm font-semibold">{title}</h3>
      <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-muted-foreground">
        {description}
      </p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
  className = "",
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-2 flex items-center justify-between text-xs font-semibold">
        <span>{label}</span>
        {hint && (
          <span className="font-mono text-[10px] font-normal text-muted-foreground">
            {hint}
          </span>
        )}
      </span>
      {children}
    </label>
  );
}
export function Input({
  className = "",
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm outline-none placeholder:text-muted-foreground/55 focus:border-primary focus:ring-2 focus:ring-primary/10 ${className}`}
    />
  );
}
export function Textarea({
  className = "",
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={`w-full resize-y rounded-md border border-input bg-background px-3 py-2.5 font-mono text-xs leading-5 outline-none placeholder:text-muted-foreground/55 focus:border-primary focus:ring-2 focus:ring-primary/10 ${className}`}
    />
  );
}
export function Toggle({
  checked,
  onChange,
  label,
  testId,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  testId: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-testid={testId}
      onClick={() => onChange(!checked)}
      className="flex items-center gap-3 text-left"
    >
      <span
        className={`relative h-5 w-9 rounded-full border ${checked ? "border-primary bg-primary" : "border-input bg-secondary"}`}
      >
        <span
          className={`absolute top-0.5 size-3.5 rounded-full bg-card shadow-sm transition-transform ${checked ? "translate-x-[17px]" : "translate-x-0.5"}`}
        />
      </span>
      <span className="text-xs">{label}</span>
    </button>
  );
}

export function ConfigValue({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: ReactNode;
  mono?: boolean;
}) {
  return (
    <div>
      <div className="eyebrow text-muted-foreground">{label}</div>
      <div
        className={`mt-1 truncate text-sm ${mono ? "font-mono text-xs" : ""}`}
      >
        {value}
      </div>
    </div>
  );
}

export function CodeBlock({
  title,
  data,
  empty = "—",
}: {
  title: string;
  data: unknown;
  empty?: string;
}) {
  const [copyStatus, setCopyStatus] = useState("");
  const text =
    data == null
      ? ""
      : typeof data === "string"
        ? data
        : JSON.stringify(data, null, 2);
  const copy = async () => {
    try {
      if (!text) throw new Error("Nothing to copy");
      if (navigator.clipboard?.writeText)
        await navigator.clipboard.writeText(text);
      else {
        const field = document.createElement("textarea");
        field.value = text;
        field.setAttribute("readonly", "");
        field.style.position = "fixed";
        field.style.opacity = "0";
        document.body.append(field);
        field.select();
        const copied = document.execCommand("copy");
        field.remove();
        if (!copied) throw new Error("Clipboard unavailable");
      }
      setCopyStatus(`${title} copied.`);
    } catch {
      setCopyStatus(
        `Could not copy ${title.toLowerCase()}. Check clipboard permissions.`,
      );
    }
    window.setTimeout(() => setCopyStatus(""), 1800);
  };
  return (
    <div className="code-surface min-w-0 overflow-hidden rounded-lg border">
      <div className="flex min-w-0 items-center justify-between gap-3 border-b border-slate-700 px-4 py-2.5">
        <span className="eyebrow text-slate-400">{title}</span>
        <button
          type="button"
          onClick={() => void copy()}
          className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-slate-400 hover:text-white"
        >
          {copyStatus.endsWith("copied.") ? (
            <Check size={13} />
          ) : (
            <Copy size={13} />
          )}
          {copyStatus.endsWith("copied.") ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="max-h-64 max-w-full overflow-x-auto overflow-y-auto whitespace-pre p-4 font-mono text-[11px] leading-5">
        {text || empty}
      </pre>
      {copyStatus && (
        <p
          role={copyStatus.startsWith("Could not") ? "alert" : "status"}
          className={`border-t border-slate-700 px-4 py-2 text-[11px] ${copyStatus.startsWith("Could not") ? "text-destructive" : "text-primary"}`}
        >
          {copyStatus}
        </p>
      )}
    </div>
  );
}
