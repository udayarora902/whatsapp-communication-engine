'use client';

import { DropdownMenu as M } from 'radix-ui';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/utils';

export const Menu = M.Root;
export const MenuTrigger = M.Trigger;

export function MenuContent({ className, children, ...props }: ComponentProps<typeof M.Content> & { children: ReactNode }) {
  return (
    <M.Portal>
      <M.Content
        sideOffset={6}
        className={cn('z-50 min-w-48 rounded-panel border border-rule bg-sheet p-1 shadow-pop', className)}
        {...props}
      >
        {children}
      </M.Content>
    </M.Portal>
  );
}

export function MenuItem({ className, ...props }: ComponentProps<typeof M.Item>) {
  return (
    <M.Item
      className={cn(
        'flex cursor-default select-none items-center gap-2 rounded-control px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-paper-sunk data-[disabled]:opacity-50 [&_svg]:size-4',
        className,
      )}
      {...props}
    />
  );
}

export function MenuLabel({ className, ...props }: ComponentProps<typeof M.Label>) {
  return <M.Label className={cn('label-caps px-2 py-1', className)} {...props} />;
}

export const MenuSeparator = () => <M.Separator className="my-1 h-px bg-rule" />;
