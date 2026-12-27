import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";

interface FieldWrapperProps {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}

export function Field({ label, htmlFor, hint, error, children }: FieldWrapperProps) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-xs font-semibold uppercase tracking-wide text-ink-soft">
        {label}
      </label>
      {children}
      {hint && !error && <p className="text-xs text-ink-muted">{hint}</p>}
      {error && <p className="text-xs text-terracotta">{error}</p>}
    </div>
  );
}

const controlBase =
  "w-full rounded-control border border-border-strong bg-ivory-raised px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-jade focus:outline-none focus:ring-2 focus:ring-jade/25 disabled:bg-ivory-sunken disabled:opacity-60";

export function Input({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`${controlBase} ${className}`} {...props} />;
}

export function Textarea({ className = "", ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={`${controlBase} min-h-[88px] resize-y ${className}`} {...props} />;
}

export interface SelectOption {
  value: string;
  label: string;
}

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  options: SelectOption[];
}

export function Select({ options, className = "", ...props }: SelectProps) {
  return (
    <select className={`${controlBase} ${className}`} {...props}>
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  );
}

interface DatePickerProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  disallowSundays?: boolean;
}

export function DatePicker({ disallowSundays = false, onChange, className = "", ...props }: DatePickerProps) {
  return (
    <input
      type="date"
      className={`${controlBase} ${className}`}
      onChange={(event) => {
        if (disallowSundays && event.target.value) {
          const picked = new Date(`${event.target.value}T00:00:00`);
          if (picked.getDay() === 0) {
            return;
          }
        }
        onChange?.(event);
      }}
      {...props}
    />
  );
}
