'use client';

import { Check, ChevronsUpDown, LogOut, Menu as MenuIcon, UserRound } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '@/components/ui/menu';
import { useAuth } from '@/lib/auth/auth-context';

export function TopBar({ onOpenNav }: { onOpenNav: () => void }) {
  const { me, organization, switchOrganization, signOut } = useAuth();
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-rule bg-sheet px-3 lg:px-4">
      <Button variant="ghost" size="icon" className="lg:hidden" onClick={onOpenNav} aria-label="Open navigation">
        <MenuIcon />
      </Button>
      <Menu>
        <MenuTrigger asChild>
          <Button variant="ghost" className="max-w-64 justify-between gap-2 px-2" aria-label="Switch workspace">
            <span className="truncate font-semibold text-ink">{organization?.name ?? 'Choose workspace'}</span>
            <ChevronsUpDown className="text-ink-muted" />
          </Button>
        </MenuTrigger>
        <MenuContent align="start" className="w-72">
          <MenuLabel>Workspaces</MenuLabel>
          {me?.organizations.map((org) => (
            <MenuItem key={org.id} onSelect={() => switchOrganization(org.id)}>
              <span className="flex-1 truncate">{org.name}</span>
              <span className="text-2xs text-ink-muted">{org.roleName}</span>
              {org.id === organization?.id ? <Check className="text-spot" /> : null}
            </MenuItem>
          ))}
          <MenuSeparator />
          <MenuItem asChild>
            <Link href="/onboarding">Create workspace</Link>
          </MenuItem>
        </MenuContent>
      </Menu>
      <div className="ml-auto" />
      <Menu>
        <MenuTrigger asChild>
          <Button variant="ghost" className="gap-2 px-2" aria-label="Account">
            <UserRound className="text-ink-muted" />
            <span className="hidden max-w-40 truncate sm:inline">{me?.fullName}</span>
          </Button>
        </MenuTrigger>
        <MenuContent align="end">
          <MenuLabel className="normal-case tracking-normal">{me?.email}</MenuLabel>
          <MenuItem asChild>
            <Link href="/settings/account">Account and security</Link>
          </MenuItem>
          <MenuSeparator />
          <MenuItem onSelect={() => void signOut()}>
            <LogOut /> Sign out
          </MenuItem>
        </MenuContent>
      </Menu>
    </header>
  );
}
