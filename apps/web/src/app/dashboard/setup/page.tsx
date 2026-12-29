'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, PartyPopper } from 'lucide-react';
import type { KycView, NumberRequestsResponse } from '@pv/shared';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatMoney } from '@/lib/format';
import { useApi } from '@/lib/use-api';
import { useSession } from '@/lib/session';
import { useWorkspace } from '@/lib/workspace';
import { ErrorNote, Loading, useAction } from '@/components/ui';
import { KycForm } from '@/components/onboarding/KycForm';
import { NumberFee } from '@/components/onboarding/NumberFee';
import { NumberRequestForm } from '@/components/onboarding/NumberRequestForm';
import { ProfileForm, type OnboardingState } from '@/components/onboarding/ProfileForm';
import { requestSummary } from '@/components/onboarding/RequestTracker';

const STEPS = [
  { key: 'profile', label: 'Your profile' },
  { key: 'number', label: 'Phone number' },
  { key: 'verify', label: 'Verification' },
  { key: 'pay', label: 'Setup fee' },
  { key: 'done', label: 'Finish' },
] as const;
type StepKey = (typeof STEPS)[number]['key'];

/**
 * The first thing a new customer sees. Which step to show comes from what is
 * already saved, so leaving halfway and coming back carries on where they were.
 */
export default function SetupPage() {
  const router = useRouter();
  const { reload: reloadMe } = useSession();
  const { workspace, entitlements, usage, reload: reloadWs } = useWorkspace();
  const onboarding = useApi<OnboardingState>('/app/onboarding');
  const requests = useApi<NumberRequestsResponse>('/app/number-requests');
  const kyc = useApi<{ kyc: KycView }>('/app/kyc');
  const { busy, run } = useAction();
  /** A step opened by hand; null follows the saved progress. */
  const [open, setOpen] = useState<StepKey | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const { reload: reloadRequests } = requests;
  const { reload: reloadKyc } = kyc;
  const refresh = useCallback(async () => {
    await Promise.all([reloadRequests(), reloadKyc()]);
  }, [reloadRequests, reloadKyc]);

  const request = requests.data?.requests.find((r) => r.status === 'OPEN') ?? null;
  const hasNumber = usage.phoneNumbers > 0;
  const profileDone = !!onboarding.data?.profileComplete;
  const current: StepKey = !profileDone
    ? 'profile'
    : hasNumber
      ? 'done'
      : !request
        ? 'number'
        : request.stage === 'NEEDS_KYC'
          ? 'verify'
          : request.stage === 'NEEDS_PAYMENT'
            ? 'pay'
            : 'done';
  const step = open ?? current;
  const stepIndex = STEPS.findIndex((s) => s.key === step);
  const currentIndex = STEPS.findIndex((s) => s.key === current);

  // Move focus with the step, so keyboard and screen reader users follow along.
  const shown = useRef<StepKey | null>(null);
  const ready = !!(onboarding.data && requests.data && kyc.data);
  useEffect(() => {
    if (!ready) return;
    if (shown.current && shown.current !== step) {
      heading.current?.focus();
      window.scrollTo({ top: 0 });
    }
    shown.current = step;
  }, [step, ready]);

  // Reaching the last step finishes setup, even if they close the tab there.
  const finished = ready && step === 'done' && !workspace.onboardedAt;
  useEffect(() => {
    if (!finished) return;
    // If this fails, the buttons below try again and show why.
    api('/app/onboarding/complete', { method: 'POST' })
      .then(reloadWs)
      .catch(() => undefined);
  }, [finished, reloadWs]);

  const error = onboarding.error ?? requests.error ?? kyc.error;
  if (error && !ready) return <ErrorNote message={error.message} />;
  if (!onboarding.data || !requests.data || !kyc.data) return <Loading />;

  const { profile } = onboarding.data;
  const finish = (to: string) =>
    run(async () => {
      await api('/app/onboarding/complete', { method: 'POST' });
      await reloadWs();
      router.push(to);
    });

  const intro: Record<StepKey, { title: string; body: string }> = {
    profile: {
      title: 'Tell us about you',
      body: 'This sets up your workspace. You can change it later in Settings.',
    },
    number: {
      title: 'Request a phone number',
      body: 'Your agents need a number to call from and answer on. Tell us what you need and our team will assign one to your account.',
    },
    verify: {
      title: 'Verify your identity',
      body: 'Carriers must know who uses each number, so we check this before we issue one.',
    },
    pay: {
      title: 'Pay the setup fee',
      body: `Issuing your number costs ${formatMoney(request?.feeCents ?? requests.data.feeCents)}, once.`,
    },
    done: hasNumber
      ? { title: 'You’re all set', body: 'Your workspace has a phone number and is ready to use.' }
      : request
        ? {
            title: 'Your number is on its way',
            body: 'We have everything we need. Our team checks your documents, assigns your number and emails you when it’s ready.',
          }
        : {
            title: 'Your workspace is ready',
            body: 'You can request a phone number at any time from the Phone numbers page.',
          },
  };

  return (
    <div className="mx-auto w-full max-w-3xl">
      <nav aria-label="Setup steps">
        <p className="mb-3 text-sm font-medium text-muted sm:hidden">
          Step {stepIndex + 1} of {STEPS.length}: {STEPS[stepIndex]!.label}
        </p>
        <ol className="mb-6 flex gap-2 sm:mb-8 sm:gap-3">
          {STEPS.map((s, i) => {
            const done = i < currentIndex;
            const active = s.key === step;
            // Finished steps can be reopened, except asking for the number itself:
            // an open request is changed through its ticket.
            const reopenable =
              s.key === 'profile' || s.key === current || (!!request && s.key !== 'number');
            const canOpen = !active && i <= currentIndex && reopenable;
            return (
              <li key={s.key} className="min-w-0 flex-1">
                <button
                  type="button"
                  disabled={!canOpen}
                  onClick={() => setOpen(s.key === current ? null : s.key)}
                  aria-current={active ? 'step' : undefined}
                  aria-label={`${s.label}${done ? ', done' : ''}`}
                  className={cn('block w-full text-left', canOpen && 'group')}
                >
                  <span
                    className={cn(
                      'block h-1.5 rounded-pill',
                      active ? 'bg-brand-600' : done ? 'bg-success' : 'bg-brand-100',
                    )}
                  />
                  <span
                    className={cn(
                      'mt-2 hidden items-center gap-1 truncate text-sm font-medium sm:flex',
                      active ? 'text-ink' : 'text-muted group-hover:text-ink',
                    )}
                  >
                    {done && <Check size={14} className="text-success" aria-hidden="true" />}
                    {s.label}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <section className="card p-5 sm:p-8">
        {step === 'done' && (
          <PartyPopper size={28} className="mb-4 text-brand-600" aria-hidden="true" />
        )}
        <h1
          ref={heading}
          tabIndex={-1}
          className="text-2xl font-semibold tracking-tight outline-none"
        >
          {intro[step].title}
        </h1>
        <p className="mb-6 mt-1.5 text-[15px] text-muted">{intro[step].body}</p>

        {step === 'profile' && (
          <ProfileForm
            state={onboarding.data}
            submitLabel="Save and continue"
            onSaved={async (next) => {
              onboarding.setData(next);
              setOpen(null);
              await Promise.all([reloadMe(), reloadWs()]);
            }}
          />
        )}

        {step === 'number' &&
          (entitlements.active ? (
            <NumberRequestForm
              feeCents={requests.data.feeCents}
              defaultCountry={profile.country}
              onRequested={async () => {
                setOpen(null);
                await refresh();
              }}
            />
          ) : (
            <Link href="/dashboard/billing" className="btn btn-primary">
              Choose a plan to request a number
            </Link>
          ))}

        {step === 'verify' && (
          <KycForm
            kyc={kyc.data.kyc}
            defaults={{ company: profile.company, name: profile.name, country: profile.country }}
            onChange={refresh}
          />
        )}

        {step === 'pay' && request && (
          <>
            <dl className="mb-6 divide-y divide-line rounded-lg border border-line text-sm">
              <div className="flex justify-between gap-4 px-4 py-3">
                <dt className="text-muted">{requestSummary(request)}</dt>
                <dd className="num font-semibold">{formatMoney(request.feeCents)}</dd>
              </div>
              <div className="flex justify-between gap-4 px-4 py-3">
                <dt className="text-muted">Billed</dt>
                <dd className="font-medium">Once</dd>
              </div>
            </dl>
            {request.feeStatus === 'UNPAID' ? (
              <NumberFee
                request={request}
                info={requests.data}
                returnTo="setup"
                onPaid={reloadRequests}
              />
            ) : (
              <p className="text-sm font-medium text-success">Paid, thank you.</p>
            )}
          </>
        )}

        {step === 'done' && (
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => finish('/dashboard/agents/new')}
            >
              Build your first agent <ArrowRight size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => finish('/dashboard')}
            >
              Go to dashboard
            </button>
          </div>
        )}
      </section>

      {step === 'number' && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 px-1 text-sm">
          <button
            type="button"
            className="font-semibold text-brand-700 hover:text-brand-900"
            disabled={busy}
            onClick={() => finish('/dashboard/numbers?connect=1')}
          >
            I already have a carrier account
          </button>
          <button
            type="button"
            className="font-semibold text-muted hover:text-ink"
            onClick={() => setOpen('done')}
          >
            Skip for now
          </button>
        </div>
      )}
      {(step === 'verify' || step === 'pay') && (
        <div className="mt-5 px-1 text-right text-sm">
          <button
            type="button"
            className="font-semibold text-muted hover:text-ink"
            disabled={busy}
            onClick={() => finish('/dashboard')}
          >
            Finish this later
          </button>
        </div>
      )}
    </div>
  );
}
