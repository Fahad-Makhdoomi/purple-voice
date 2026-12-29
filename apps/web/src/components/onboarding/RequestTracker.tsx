'use client';

import Link from 'next/link';
import { Check } from 'lucide-react';
import {
  NUMBER_TYPE_LABELS,
  type NumberRequestView,
  type NumberRequestsResponse,
} from '@pv/shared';
import { api } from '@/lib/api';
import { countryName } from '@/lib/countries';
import { formatDate, formatMoney } from '@/lib/format';
import { Section, useAction } from '@/components/ui';
import { NumberFee } from './NumberFee';

export const requestSummary = (r: Pick<NumberRequestView, 'country' | 'numberType'>) =>
  `${NUMBER_TYPE_LABELS[r.numberType]} number, ${countryName(r.country)}`;

/** Where the open number request stands, with the next thing to do. */
export function RequestTracker({
  request,
  info,
  onChange,
}: {
  request: NumberRequestView;
  info: NumberRequestsResponse;
  onChange: () => void | Promise<void>;
}) {
  const { busy, run } = useAction();
  const { stage } = request;
  const kyc = info.kycStatus;
  const paid = request.feeStatus === 'PAID';
  const steps = [
    {
      done: kyc === 'APPROVED',
      title: 'Verify your identity',
      body:
        kyc === 'APPROVED' ? (
          'Your documents are approved.'
        ) : kyc === 'SUBMITTED' ? (
          'Our team is reviewing your documents. We’ll email you when it’s done.'
        ) : (
          <>
            <p>
              {kyc === 'REJECTED'
                ? 'Our team needs a change to your documents.'
                : 'Carriers need to know who uses each number. Add your details and documents.'}
            </p>
            <Link href="/dashboard/verification" className="btn btn-primary btn-sm mt-3">
              {kyc === 'REJECTED' ? 'See what to fix' : 'Verify now'}
            </Link>
          </>
        ),
    },
    {
      done: paid,
      title: `Pay the one-time fee (${formatMoney(request.feeCents)})`,
      body: paid ? (
        `Paid on ${formatDate(request.feePaidAt)}.`
      ) : stage === 'NEEDS_PAYMENT' ? (
        <div className="mt-3">
          <NumberFee request={request} info={info} returnTo="numbers" onPaid={onChange} />
        </div>
      ) : (
        'You can pay once your documents are sent.'
      ),
    },
    {
      done: false,
      title: 'We assign your number',
      body:
        stage === 'READY'
          ? 'Everything is in. Our team is choosing your number now.'
          : 'Our team picks a number that fits your request and connects it to your account.',
    },
  ];

  return (
    <Section
      title="Your phone number request"
      description={`${requestSummary(request)}${request.areaPreference ? ` (${request.areaPreference})` : ''}, requested ${formatDate(request.createdAt)}`}
      actions={
        <div className="flex flex-wrap gap-2">
          {request.ticketId && (
            <Link
              href={`/dashboard/support/${request.ticketId}`}
              className="btn btn-secondary btn-sm"
            >
              Open ticket
            </Link>
          )}
          {!paid && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={busy}
              onClick={() => {
                if (!window.confirm('Cancel this phone number request?')) return;
                void run(async () => {
                  // Reload either way: a refusal means the fee turned out to be paid.
                  await api(`/app/number-requests/${request.id}/cancel`, {
                    method: 'POST',
                  }).finally(() => onChange());
                }, 'Request canceled');
              }}
            >
              Cancel request
            </button>
          )}
        </div>
      }
    >
      <ol className="space-y-5">
        {steps.map((s, i) => (
          <li key={s.title} className="flex gap-4">
            <span
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${s.done ? 'bg-success text-white' : 'bg-brand-100 text-brand-800'}`}
            >
              {s.done ? <Check size={14} aria-label="Done" /> : i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{s.title}</p>
              <div className="mt-0.5 text-sm text-muted">{s.body}</div>
            </div>
          </li>
        ))}
      </ol>
    </Section>
  );
}
