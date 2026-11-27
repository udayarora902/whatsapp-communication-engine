import { forwardRef, type InputHTMLAttributes, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

const control =
  'w-full rounded-control border border-rule-strong bg-sheet px-2.5 text-ink placeholder:text-ink-muted transition-colors duration-150 hover:border-ink-muted focus-visible:border-spot focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-spot/25 disabled:cursor-not-allowed disabled:bg-paper-sunk disabled:text-ink-muted aria-[invalid=true]:border-critical aria-[invalid=true]:ring-critical/20';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => <input ref={ref} className={cn(control, 'h-8 text-sm', className)} {...props} />,
);
Input.displayName = 'Input';

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => (
    <textarea ref={ref} className={cn(control, 'min-h-20 py-2 text-sm leading-relaxed', className)} {...props} />
  ),
);
Textarea.displayName = 'Textarea';

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, children, ...props }, ref) => (
    <select ref={ref} className={cn(control, 'h-8 pr-7 text-sm', className)} {...props}>
      {children}
    </select>
  ),
);
Select.displayName = 'Select';
