'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import {
  BadgeCheck,
  Bot,
  CalendarCheck,
  CalendarDays,
  Code2,
  CreditCard,
  LayoutDashboard,
  LifeBuoy,
  LineChart,
  Megaphone,
  Phone,
  PhoneCall,
  PhoneOutgoing,
  Plug,
  Settings,
  ShieldAlert,
  SquareKanban,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { TermsPrompt } from '@/components/account/PrivacySection';
import { WorkspaceContext, type WorkspaceContextValue } from '@/lib/workspace';
import { AppShell, type NavGroup } from './AppShell';
import { SetupShell } from './SetupShell';
import { Loading } from '@/components/ui';
import { formatNumber } from '@/lib/format';
import { FREE_TRIAL_DAYS, isSuperAdmin } from '@pv/shared';

const SETUP = '/dashboard/setup';
/** Open before the setup wizard is finished: paying for a plan, and asking for help. */
const BEFORE_SETUP = [SETUP, '/dashboard/billing', '/dashboard/support'];

export function DashboardFrame({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { me, acting } = useSession();
  const [ctx, setCtx] = useState<Omit<WorkspaceContextValue, 'reload'> | null>(null);

  const load = useCallback(async () => {
    setCtx(await api<Omit<WorkspaceContextValue, 'reload'>>('/app/context'));
  }, []);

  useEffect(() => {
    if (!me) return;
    if (me.staff && !acting) {
      router.replace('/admin/subscribers');
      return;
    }
    void load().catch(() => undefined);
  }, [me, acting, load, router]);

  const needsSetup =
    !!ctx &&
    !ctx.actingAsStaff &&
    !ctx.workspace.onboardedAt &&
    !BEFORE_SETUP.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  useEffect(() => {
    if (needsSetup) router.replace(SETUP);
  }, [needsSetup, router]);

  if (!me || !ctx || needsSetup) {
    return (
      <div className="min-h-screen bg-app-bg">
        <Loading />
      </div>
    );
  }

  if (pathname === SETUP) {
    return (
      <WorkspaceContext.Provider value={{ ...ctx, reload: load }}>
        <SetupShell>
          {children}
          {!acting && <TermsPrompt />}
        </SetupShell>
      </WorkspaceContext.Provider>
    );
  }

  const pro = ctx.entitlements.features;
  // Identity documents: staff helping a customer need to be super admins to see them.
  const seesKyc = !ctx.actingAsStaff || isSuperAdmin(me.user.role);
  const groups: NavGroup[] = [
    {
      items: [
        { href: '/dashboard', label: 'Overview', icon: LayoutDashboard, exact: true },
        { href: '/dashboard/agents', label: 'Agents', icon: Bot },
        { href: '/dashboard/campaigns', label: 'Campaigns', icon: Megaphone },
        { href: '/dashboard/calls', label: 'Calls', icon: PhoneCall },
        { href: '/dashboard/dialer', label: 'Dialer', icon: PhoneOutgoing },
        {
          href: '/dashboard/crm',
          label: 'CRM',
          icon: SquareKanban,
          badge: pro.crm ? undefined : 'Pro',
        },
        { href: '/dashboard/calendar', label: 'Calendar', icon: CalendarDays },
        { href: '/dashboard/appointments', label: 'Appointments', icon: CalendarCheck },
      ],
    },
    {
      label: 'Setup',
      items: [
        { href: '/dashboard/numbers', label: 'Phone numbers', icon: Phone },
        ...(seesKyc && !acting?.internal
          ? [{ href: '/dashboard/verification', label: 'Verification', icon: BadgeCheck }]
          : []),
        { href: '/dashboard/integrations', label: 'Integrations', icon: Plug },
        {
          href: '/dashboard/insights',
          label: 'Insights',
          icon: LineChart,
          badge: pro.detailedInsights ? undefined : 'Pro',
        },
        {
          href: '/dashboard/developers',
          label: 'Developers',
          icon: Code2,
          badge: pro.webhooks ? undefined : 'Pro',
        },
      ],
    },
    {
      label: 'Account',
      items: [
        { href: '/dashboard/support', label: 'Support', icon: LifeBuoy },
        { href: '/dashboard/billing', label: 'Billing', icon: CreditCard },
        { href: '/dashboard/settings', label: 'Settings', icon: Settings },
      ],
    },
  ];

  const { entitlements, usage } = ctx;
  // The Free plan is a FREE_TRIAL_DAYS trial (entitlements.free); after it ends
  // the workspace has no plan until it subscribes.
  const trialEnd = entitlements.trialEndsAt ? new Date(entitlements.trialEndsAt).getTime() : null;
  const trialDaysLeft =
    entitlements.active && entitlements.free && trialEnd
      ? Math.max(0, Math.ceil((trialEnd - Date.now()) / 86_400_000))
      : null;
  const trialEnded = !entitlements.active && !!trialEnd && trialEnd <= Date.now();
  const topbar = (
    <>
      {entitlements.active ? (
        <>
          <span className="hidden rounded-pill bg-white px-3 py-1.5 text-xs font-semibold text-ink-soft shadow-sm sm:inline-flex">
            <span className="num">
              {formatNumber(usage.minutesUsed)} /{' '}
              {entitlements.includedMinutes === null
                ? '∞'
                : formatNumber(entitlements.includedMinutes)}{' '}
              min
            </span>
          </span>
          <span className="badge badge-brand">{entitlements.planName}</span>
        </>
      ) : (
        <Link href="/dashboard/billing" className="btn btn-brand btn-sm">
          Choose a plan
        </Link>
      )}
    </>
  );

  const banner =
    ctx.actingAsStaff && acting?.internal ? (
      <div className="flex flex-wrap items-center justify-between gap-3 bg-brand-100 px-4 py-2.5 text-sm sm:px-8 lg:rounded-t-xl">
        <span className="flex items-center gap-2 font-medium text-ink">
          <ShieldAlert size={16} className="text-brand-700" aria-hidden="true" />
          You&apos;re in <b>{ctx.workspace.name}</b>, the platform&apos;s own workspace: agents,
          campaigns and calls here are ours, on the Enterprise plan with no bill.
        </span>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => router.push('/admin')}
        >
          Back to admin
        </button>
      </div>
    ) : ctx.actingAsStaff ? (
      <div className="flex flex-wrap items-center justify-between gap-3 bg-warning/15 px-4 py-2.5 text-sm sm:px-8 lg:rounded-t-xl">
        <span className="flex items-center gap-2 font-medium text-ink">
          <ShieldAlert size={16} className="text-warning" aria-hidden="true" />
          You&apos;re managing <b>{ctx.workspace.name}</b> as staff. Changes are recorded in the
          audit log.
        </span>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => router.push(`/admin/subscribers/${ctx.workspace.id}`)}
        >
          Back to admin
        </button>
      </div>
    ) : !entitlements.active && pathname !== '/dashboard/billing' ? (
      <div className="flex flex-wrap items-center justify-between gap-3 bg-brand-100 px-4 py-2.5 text-sm sm:px-8 lg:rounded-t-xl">
        <span className="font-medium text-brand-900">
          {trialEnded
            ? `Your ${FREE_TRIAL_DAYS}-day free trial has ended. Choose a plan to keep your agents taking calls.`
            : 'Choose a plan to connect a phone number and create your first agent.'}
        </span>
        <Link href="/dashboard/billing" className="btn btn-primary btn-sm">
          See plans
        </Link>
      </div>
    ) : !ctx.actingAsStaff && !ctx.workspace.onboardedAt ? (
      <div className="flex flex-wrap items-center justify-between gap-3 bg-brand-100 px-4 py-2.5 text-sm sm:px-8 lg:rounded-t-xl">
        <span className="font-medium text-brand-900">Your workspace isn&apos;t set up yet.</span>
        <Link href={SETUP} className="btn btn-primary btn-sm">
          Continue setup
        </Link>
      </div>
    ) : trialDaysLeft !== null && pathname !== '/dashboard/billing' ? (
      <div className="flex flex-wrap items-center justify-between gap-3 bg-brand-100 px-4 py-2.5 text-sm sm:px-8 lg:rounded-t-xl">
        <span className="font-medium text-brand-900">
          {trialDaysLeft <= 1
            ? 'Your free trial ends today.'
            : `${trialDaysLeft} days left in your free trial.`}{' '}
          Choose a plan so your agents keep taking calls after it ends.
        </span>
        <Link href="/dashboard/billing" className="btn btn-primary btn-sm">
          See plans
        </Link>
      </div>
    ) : null;

  return (
    <WorkspaceContext.Provider value={{ ...ctx, reload: load }}>
      <AppShell groups={groups} topbar={topbar} banner={banner}>
        {children}
        {!acting && <TermsPrompt />}
      </AppShell>
    </WorkspaceContext.Provider>
  );
}
