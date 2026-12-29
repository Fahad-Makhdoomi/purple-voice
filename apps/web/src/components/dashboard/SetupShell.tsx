'use client';

import Link from 'next/link';
import { LogOut } from 'lucide-react';
import { Logo } from '@/components/brand/Logo';
import { Toaster } from '@/components/ui';
import { useSession } from '@/lib/session';

/** The setup wizard's frame: no sidebar, so there's one thing to do. */
export function SetupShell({ children }: { children: React.ReactNode }) {
  const { me, logout } = useSession();
  return (
    <div className="min-h-screen bg-app-bg">
      <header className="flex items-center justify-between gap-4 px-4 py-5 sm:px-8">
        <Link href="/" aria-label="Purple Voice website">
          <Logo />
        </Link>
        <div className="flex items-center gap-2">
          <span className="hidden max-w-[240px] truncate text-sm text-muted sm:block">
            {me?.user.email}
          </span>
          <Link href="/dashboard/support" className="btn btn-ghost btn-sm">
            Get help
          </Link>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void logout()}>
            <LogOut size={14} aria-hidden="true" /> Sign out
          </button>
        </div>
      </header>
      <main id="main" className="px-4 pb-16 pt-4 sm:px-8 sm:pt-8">
        {children}
      </main>
      <Toaster />
    </div>
  );
}
