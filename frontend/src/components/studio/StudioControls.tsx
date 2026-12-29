'use client';

import { useState, type ComponentType, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

// Small controls of the chart studio; colors come from the studio palette (bg-s-*, text-s-*),
// so they follow its light and dark theme.

type Icon = ComponentType<{ className?: string }>;

export function IconButton({
  icon: Icon,
  label,
  shortcut,
  active,
  disabled,
  onClick,
}: {
  icon: Icon;
  label: string;
  shortcut?: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={shortcut ? `${label} (${shortcut})` : label}
      aria-label={label}
      aria-pressed={active}
      className={`flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        active ? 'bg-blue-500/15 text-blue-500 ring-1 ring-inset ring-blue-500/35' : 'text-s-muted hover:bg-s-hover hover:text-s-strong'
      }`}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}

export function Divider({ vertical = false }: { vertical?: boolean }) {
  return <span aria-hidden="true" className={vertical ? 'mx-1 h-5 w-px shrink-0 bg-s-line' : 'my-1 h-px w-6 shrink-0 bg-s-line'} />;
}

/** A side panel section with a title that folds it. */
export function Section({
  title,
  right,
  children,
  defaultOpen = true,
}: {
  title: string;
  right?: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-s-line">
      <div className="flex items-center justify-between gap-2 px-3 py-2.5">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
        >
          <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-s-faint transition-transform ${open ? '' : '-rotate-90'}`} />
          <h2 className="truncate font-data text-[13px] font-semibold text-s-strong">{title}</h2>
        </button>
        {right}
      </div>
      {open && <div className="px-3 pb-3">{children}</div>}
    </section>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-[18px] w-8 shrink-0 cursor-pointer rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        checked ? 'bg-blue-500' : 'bg-s-active'
      }`}
    >
      <span
        className={`absolute left-0 top-[3px] h-3 w-3 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-[17px]' : 'translate-x-[3px]'}`}
      />
    </button>
  );
}

/** One setting: optional color dot, label, optional hint and a switch. */
export function ToggleRow({
  label,
  hint,
  color,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  color?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className={`flex items-center gap-2.5 rounded-md px-1.5 py-1.5 ${disabled ? 'opacity-50' : 'hover:bg-s-hover'}`}>
      {color && <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: checked ? color : 'var(--s-faint)' }} />}
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-xs ${checked ? 'text-s-strong' : 'text-s-muted'}`}>{label}</span>
        {hint && <span className="block text-[10px] leading-snug text-s-faint">{hint}</span>}
      </span>
      <Switch checked={checked} onChange={onChange} label={label} disabled={disabled} />
    </div>
  );
}

/** Segmented choice (candle size, history length, chart type). */
export function Seg({
  label,
  options,
  value,
  onChange,
  stretch = false,
}: {
  label: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
  stretch?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={`flex shrink-0 rounded-md bg-s-raised p-0.5 ${stretch ? 'w-full' : ''}`}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.value)}
            className={`cursor-pointer rounded px-2 py-1 font-data text-[11px] transition-colors ${stretch ? 'flex-1' : ''} ${
              active ? 'bg-s-surface text-s-strong shadow-sm ring-1 ring-s-line' : 'text-s-faint hover:text-s-strong'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
