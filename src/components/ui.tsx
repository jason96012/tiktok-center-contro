import React, { useEffect, useId, useRef, useState } from 'react';
import type { ServiceHealth } from '@shared/types.js';

/**
 * 共用設計系統元件
 * 原則：清楚的資訊層級、大型操作按鈕、重要狀態不只用顏色辨識（都有文字標示）。
 */

export function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

/* ------------------------------- 按鈕 ------------------------------- */

type ButtonVariant = 'primary' | 'ghost' | 'danger' | 'soft';

export function Button({
  children,
  variant = 'ghost',
  size = 'md',
  icon,
  className,
  loading,
  disabled,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: 'sm' | 'md' | 'lg';
  icon?: React.ReactNode;
  loading?: boolean;
}): JSX.Element {
  return (
    <button
      disabled={disabled || loading}
      aria-busy={loading ? true : undefined}
      className={cx(
        'btn',
        variant === 'primary' && 'btn-primary',
        variant === 'ghost' && 'btn-ghost',
        variant === 'danger' && 'btn-danger',
        variant === 'soft' && 'bg-white/[0.06] text-slate-200 hover:bg-white/[0.1]',
        size === 'sm' && 'px-3 py-1.5 text-[13px]',
        size === 'lg' && 'px-6 py-3.5 text-base',
        className
      )}
      type="button"
      {...rest}
    >
      {loading ? <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" /> : icon}
      {children}
    </button>
  );
}

/* ------------------------------- 卡片 ------------------------------- */

export function Card({
  title,
  description,
  actions,
  children,
  className,
  dense
}: {
  title?: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  dense?: boolean;
}): JSX.Element {
  return (
    <section className={cx('panel', dense ? 'p-4' : 'p-5', className)}>
      {(title || actions) && (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            {title && <h2 className="text-[15px] font-semibold text-slate-100">{title}</h2>}
            {description && <p className="mt-1 text-[13px] leading-relaxed text-slate-400">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function PageHeader({
  title,
  description,
  actions
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}): JSX.Element {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-[22px] font-bold tracking-tight text-slate-50">{title}</h1>
        {description && <p className="mt-1.5 max-w-3xl text-[13.5px] leading-relaxed text-slate-400">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/* ------------------------------ 狀態顯示 ------------------------------ */

export function StatusDot({ health }: { health: ServiceHealth }): JSX.Element {
  const map: Record<ServiceHealth, string> = {
    ok: 'bg-mint',
    warn: 'bg-amber',
    error: 'bg-coral',
    starting: 'bg-brand-400 animate-pulse',
    off: 'bg-slate-500'
  };
  return <span className={cx('inline-block h-2 w-2 shrink-0 rounded-full', map[health])} aria-hidden />;
}

/** 八態（由後端依真實連線／回報推導；沒有資料時退回舊的 health 顯示） */
export const STATE8_STYLE: Record<string, { label: string; cls: string; dot: string }> = {
  running: { label: '正常運作', cls: 'border-mint/30 bg-mint/10 text-mint', dot: 'bg-mint' },
  simulated: { label: '模擬模式', cls: 'border-brand-400/30 bg-brand-400/10 text-brand-300', dot: 'bg-brand-400' },
  waiting_live: { label: '等待開播', cls: 'border-sky-400/30 bg-sky-400/10 text-sky-300', dot: 'bg-sky-400' },
  not_configured: { label: '尚未設定', cls: 'border-white/10 bg-white/[0.03] text-slate-400', dot: 'bg-slate-500' },
  unverified: { label: '尚未驗證', cls: 'border-amber/30 bg-amber/10 text-amber', dot: 'bg-amber' },
  disconnected: { label: '連線中斷', cls: 'border-coral/30 bg-coral/10 text-coral', dot: 'bg-coral' },
  repairing: { label: '自動修復中', cls: 'border-indigo-400/30 bg-indigo-400/10 text-indigo-300', dot: 'bg-indigo-400' },
  error: { label: '功能異常', cls: 'border-coral/40 bg-coral/15 text-coral', dot: 'bg-coral' }
};

export function StateChip({
  state8,
  fallbackHealth,
  label,
  evidence
}: {
  state8?: string;
  fallbackHealth?: ServiceHealth;
  label: string;
  evidence?: string;
}): JSX.Element {
  if (!state8 || !STATE8_STYLE[state8]) {
    return <StatusChip health={fallbackHealth ?? 'off'} label={label} detail={evidence} />;
  }
  const style = STATE8_STYLE[state8]!;
  return (
    <span className={cx('chip', style.cls)} title={evidence}>
      <span className={cx('inline-block h-2 w-2 shrink-0 rounded-full', style.dot)} aria-hidden />
      {label}
      <span className="font-normal opacity-80">{style.label}</span>
    </span>
  );
}

export function StatusChip({
  health,
  label,
  detail
}: {
  health: ServiceHealth;
  label: string;
  detail?: string;
}): JSX.Element {
  const text: Record<ServiceHealth, string> = {
    ok: '正常',
    warn: '注意',
    error: '異常',
    starting: '啟動中',
    off: '未啟用'
  };
  const style: Record<ServiceHealth, string> = {
    ok: 'border-mint/30 bg-mint/10 text-mint',
    warn: 'border-amber/30 bg-amber/10 text-amber',
    error: 'border-coral/30 bg-coral/10 text-coral',
    starting: 'border-brand-400/30 bg-brand-400/10 text-brand-300',
    off: 'border-white/10 bg-white/[0.03] text-slate-400'
  };
  return (
    <span className={cx('chip', style[health])} title={detail}>
      <StatusDot health={health} />
      {label}
      <span className="font-normal opacity-70">{text[health]}</span>
    </span>
  );
}

export function Stat({
  label,
  value,
  hint,
  tone = 'default'
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  tone?: 'default' | 'ok' | 'warn' | 'error';
}): JSX.Element {
  return (
    <div className="panel-tight px-4 py-3">
      <div className="label">{label}</div>
      <div
        className={cx(
          'mt-1 text-xl font-semibold tabular-nums',
          tone === 'ok' && 'text-mint',
          tone === 'warn' && 'text-amber',
          tone === 'error' && 'text-coral',
          tone === 'default' && 'text-slate-100'
        )}
      >
        {value}
      </div>
      {hint && <div className="mt-0.5 text-[11.5px] text-slate-500">{hint}</div>}
    </div>
  );
}

export function ProgressBar({ value, max = 100, tone = 'brand' }: { value: number; max?: number; tone?: 'brand' | 'warn' | 'error' }): JSX.Element {
  const pct = Math.max(0, Math.min(100, (value / Math.max(1, max)) * 100));
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.07]" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <div
        className={cx(
          'h-full rounded-full transition-[width] duration-500',
          tone === 'brand' && 'bg-brand-400',
          tone === 'warn' && 'bg-amber',
          tone === 'error' && 'bg-coral'
        )}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

/* ------------------------------- 表單 ------------------------------- */

export function Field({
  label,
  hint,
  children,
  className
}: {
  label: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}): JSX.Element {
  return (
    <label className={cx('block', className)}>
      <span className="label mb-1.5 block">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-[12px] leading-relaxed text-slate-500">{hint}</span>}
    </label>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}): JSX.Element {
  const id = useId();
  const switchEl = (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label || '開啟或關閉'}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        'relative h-6 w-11 shrink-0 rounded-full border transition',
        checked ? 'border-brand-400/60 bg-brand-500' : 'border-white/15 bg-white/[0.08]',
        disabled && 'opacity-40'
      )}
    >
      <span
        className={cx(
          'absolute left-0 top-0.5 rounded-full bg-white transition-transform',
          checked ? 'translate-x-[22px]' : 'translate-x-[3px]'
        )}
        style={{ height: 18, width: 18 }}
      />
      <span className="sr-only">{checked ? '已開啟' : '已關閉'}</span>
    </button>
  );

  // 沒有標題時（例如放在清單列中）只呈現開關本身，避免佔滿整列造成文字被遮住
  if (!label && !description) return switchEl;

  return (
    <div className="flex items-start justify-between gap-4 py-2.5">
      <div>
        <label htmlFor={id} className="cursor-pointer text-[13.5px] font-medium text-slate-200">
          {label}
        </label>
        {description && <p className="mt-0.5 text-[12px] leading-relaxed text-slate-500">{description}</p>}
      </div>
      <div className="mt-0.5">{switchEl}</div>
    </div>
  );
}

export function Slider({
  label,
  value,
  min = 0,
  max = 100,
  step = 1,
  suffix,
  onChange,
  hint
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  onChange: (next: number) => void;
  hint?: string;
}): JSX.Element {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <span className="label">{label}</span>
        <span className="text-[13px] font-semibold tabular-nums text-slate-200">
          {value}
          {suffix}
        </span>
      </div>
      <input
        type="range"
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/10 accent-brand-400"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      {hint && <p className="mt-1 text-[11.5px] text-slate-500">{hint}</p>}
    </div>
  );
}

export function Select<T extends string>({
  label,
  value,
  options,
  onChange,
  hint
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string; disabled?: boolean }>;
  onChange: (next: T) => void;
  hint?: string;
}): JSX.Element {
  return (
    <Field label={label} hint={hint}>
      <select className="input" value={value} onChange={(e) => onChange(e.target.value as T)} aria-label={label}>
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function TextInput({
  label,
  value,
  onChange,
  placeholder,
  hint,
  type = 'text',
  monospace
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  hint?: React.ReactNode;
  type?: string;
  monospace?: boolean;
}): JSX.Element {
  return (
    <Field label={label} hint={hint}>
      <input
        className={cx('input', monospace && 'font-mono text-[12.5px]')}
        type={type}
        value={value}
        placeholder={placeholder}
        aria-label={label}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

/* ------------------------------- 其他 ------------------------------- */

export function EmptyState({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }): JSX.Element {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-white/10 px-6 py-10 text-center">
      <p className="text-sm font-medium text-slate-300">{title}</p>
      {description && <p className="max-w-md text-[12.5px] leading-relaxed text-slate-500">{description}</p>}
      {action}
    </div>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  wide
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  wide?: boolean;
}): JSX.Element | null {
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={title}>
      <div className={cx('panel w-full animate-fadeUp overflow-hidden', wide ? 'max-w-3xl' : 'max-w-xl')}>
        <header className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4">
          <h3 className="text-[15px] font-semibold">{title}</h3>
          <button type="button" className="rounded-lg px-2 py-1 text-slate-400 hover:bg-white/10 hover:text-slate-100" onClick={onClose} aria-label="關閉">
            ✕
          </button>
        </header>
        <div className="max-h-[65vh] overflow-y-auto px-5 py-4 text-[13.5px] leading-relaxed text-slate-300">{children}</div>
        {footer && <footer className="flex justify-end gap-2 border-t border-white/[0.07] px-5 py-3">{footer}</footer>}
      </div>
    </div>
  );
}

export function Steps({ steps }: { steps: string[] }): JSX.Element {
  return (
    <ol className="mt-2 space-y-1.5">
      {steps.map((step, index) => (
        <li key={index} className="flex gap-2 text-[13px] text-slate-300">
          <span className="mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-brand-500/20 text-[11px] font-semibold text-brand-200">
            {index + 1}
          </span>
          {step}
        </li>
      ))}
    </ol>
  );
}

export function CopyButton({ value, label = '複製' }: { value: string; label?: string }): JSX.Element {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  return (
    <Button
      size="sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
        } catch {
          /* 舊環境退回手動選取 */
        }
        setCopied(true);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 1800);
      }}
    >
      {copied ? '已複製 ✓' : label}
    </Button>
  );
}

export function Tag({
  children,
  tone = 'default'
}: {
  children: React.ReactNode;
  tone?: 'default' | 'vip' | 'admin' | 'muted' | 'warn' | 'ok' | 'danger';
}): JSX.Element {
  const styles: Record<string, string> = {
    default: 'border-white/10 bg-white/[0.05] text-slate-300',
    vip: 'border-amber/30 bg-amber/10 text-amber',
    admin: 'border-brand-400/30 bg-brand-400/10 text-brand-200',
    muted: 'border-white/[0.07] bg-transparent text-slate-500',
    warn: 'border-coral/30 bg-coral/10 text-coral',
    ok: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
    danger: 'border-rose-500/40 bg-rose-500/10 text-rose-300'
  };
  return <span className={cx('chip', styles[tone])}>{children}</span>;
}

export function formatTime(ts: number): string {
  const date = new Date(ts);
  return date.toLocaleTimeString('zh-TW', { hour12: false });
}

export function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '--:--';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function eventLabel(type: string): { label: string; tone: string } {
  switch (type) {
    case 'member':
      return { label: '進場', tone: 'text-brand-300' };
    case 'comment':
      return { label: '留言', tone: 'text-slate-200' };
    case 'gift':
      return { label: '送禮', tone: 'text-amber' };
    case 'follow':
      return { label: '追蹤', tone: 'text-mint' };
    case 'share':
      return { label: '分享', tone: 'text-mint' };
    case 'subscribe':
      return { label: '訂閱', tone: 'text-amber' };
    case 'like':
      return { label: '按讚', tone: 'text-coral' };
    case 'live_start':
      return { label: '開播', tone: 'text-mint' };
    case 'live_end':
      return { label: '收播', tone: 'text-coral' };
    case 'viewer_count':
      return { label: '人數', tone: 'text-slate-300' };
    default:
      return { label: type, tone: 'text-slate-300' };
  }
}
