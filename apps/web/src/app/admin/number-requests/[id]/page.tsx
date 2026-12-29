'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import {
  PAYMENT_GATEWAY_LABELS,
  TELEPHONY_PROVIDER_LABELS,
  type KycStatus,
  type NumberRequestView,
  type PaymentGateway,
  type PlatformCarrierView,
} from '@pv/shared';
import { api } from '@/lib/api';
import { useApi } from '@/lib/use-api';
import { formatDate, formatMoney } from '@/lib/format';
import { ErrorNote, Loading, Modal, PageHeader, Section, toast, useAction } from '@/components/ui';
import { Field } from '@/components/forms/Field';
import { InboundSetup } from '@/components/dashboard/carriers';
import { KycBadge, StageBadge, refundDue } from '@/components/admin/RequestBadges';
import { requestSummary } from '@/components/onboarding/RequestTracker';

type Detail = NumberRequestView & {
  workspace: { id: string; name: string };
  kycStatus: KycStatus | null;
  feeGateway: PaymentGateway | null;
  paymentReference: string | null;
  closedBy: string | null;
  number: {
    id: string;
    carrier: string;
    routingConfigured: boolean;
    routingError: string | null;
    inboundSetup: Array<{ label: string; url: string }> | null;
  } | null;
};

export default function NumberRequestPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, reload } = useApi<{ request: Detail }>(`/admin/super/number-requests/${id}`);
  const [declining, setDeclining] = useState(false);
  const { busy, run } = useAction();
  if (error && !data) return <ErrorNote message={error.message} />;
  if (!data) return <Loading />;
  const r = data.request;

  const facts: Array<[string, React.ReactNode]> = [
    ['Number wanted', requestSummary(r)],
    ['City or area code', r.areaPreference ?? 'No preference'],
    ['Requested', formatDate(r.createdAt)],
    ...(r.closedAt
      ? ([['Closed', `${formatDate(r.closedAt)}${r.closedBy ? ` by ${r.closedBy}` : ''}`]] as Array<
          [string, React.ReactNode]
        >)
      : []),
  ];

  return (
    <>
      <PageHeader
        title={r.workspace.name}
        back={{ href: '/admin/number-requests', label: 'Number requests' }}
        description={<StageBadge stage={r.stage} />}
        actions={
          <>
            {r.ticketId && (
              <Link href={`/admin/support/${r.ticketId}`} className="btn btn-secondary">
                Open ticket
              </Link>
            )}
            {r.status === 'OPEN' && (
              <button
                type="button"
                className="btn btn-secondary text-danger"
                onClick={() => setDeclining(true)}
              >
                Decline
              </button>
            )}
          </>
        }
      />
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-6">
          <Section title="Request">
            <dl className="grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
              {facts.map(([label, value]) => (
                <div key={label}>
                  <dt className="text-muted">{label}</dt>
                  <dd className="mt-0.5 font-medium">{value}</dd>
                </div>
              ))}
              <div className="sm:col-span-2">
                <dt className="text-muted">Used for</dt>
                <dd className="mt-0.5 whitespace-pre-wrap font-medium">{r.purpose}</dd>
              </div>
            </dl>
          </Section>

          {r.status === 'OPEN' && <Assign request={r} onDone={reload} />}
          {r.status === 'ASSIGNED' && (
            <Section title="Assigned number">
              <p className="num text-xl font-semibold">{r.e164}</p>
              {r.number ? (
                <>
                  <p className="mt-1 text-sm text-muted">
                    From {r.number.carrier}.{' '}
                    {r.number.routingConfigured
                      ? 'Calls are routed to Purple Voice.'
                      : 'Calls are not routed yet.'}
                  </p>
                  {r.number.routingError && (
                    <div className="mt-3">
                      <ErrorNote message={r.number.routingError} />
                      <p className="mt-2 text-sm text-muted">
                        Fix it at the carrier, then re-sync the number from the customer&apos;s
                        Phone numbers page.
                      </p>
                    </div>
                  )}
                  {r.number.inboundSetup && (
                    <InboundSetup
                      items={r.number.inboundSetup}
                      intro="For incoming calls, add a Voicebot applet to this number's flow in Exotel App Bazaar with this URL."
                    />
                  )}
                </>
              ) : (
                <p className="mt-1 text-sm text-muted">The customer no longer has this number.</p>
              )}
            </Section>
          )}
          {r.declineReason && (
            <Section title="Reason for declining">
              <p className="whitespace-pre-wrap text-sm">{r.declineReason}</p>
            </Section>
          )}
        </div>

        <aside className="space-y-6">
          <Section title="Verification (KYC)">
            <KycBadge status={r.kycStatus} />
            {r.kycStatus && r.kycStatus !== 'DRAFT' ? (
              <Link
                href={`/admin/kyc/${r.workspace.id}`}
                className={`btn btn-sm mt-4 flex ${r.kycStatus === 'SUBMITTED' ? 'btn-primary' : 'btn-secondary'}`}
              >
                {r.kycStatus === 'SUBMITTED' ? 'Review documents' : 'See documents'}
              </Link>
            ) : (
              <p className="mt-3 text-sm text-muted">The customer hasn&apos;t sent it yet.</p>
            )}
          </Section>
          <Section title="Setup fee">
            <p className="num text-2xl font-light">{formatMoney(r.feeCents)}</p>
            <p className="mt-1 text-sm text-muted">
              {r.feeStatus === 'UNPAID'
                ? 'Not paid yet'
                : `Paid ${formatDate(r.feePaidAt)}${r.feeGateway ? ` through ${PAYMENT_GATEWAY_LABELS[r.feeGateway]}` : ''}`}
            </p>
            {r.paymentReference && (
              <p className="num mt-1 break-all text-xs text-muted">{r.paymentReference}</p>
            )}
            {r.feeStatus === 'REFUNDED' && <p className="mt-2 text-sm font-medium">Refunded</p>}
            {refundDue(r) && (
              <div className="mt-4 rounded-lg bg-warning/10 p-3 text-sm">
                <p className="font-semibold">Refund due</p>
                <p className="mt-1 text-ink-soft">
                  Refund it at {r.feeGateway ? PAYMENT_GATEWAY_LABELS[r.feeGateway] : 'the gateway'}
                  , then mark it here.
                </p>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm mt-3"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await api(`/admin/super/number-requests/${r.id}/refunded`, {
                        method: 'POST',
                      });
                      await reload();
                    }, 'Marked as refunded')
                  }
                >
                  Mark as refunded
                </button>
              </div>
            )}
          </Section>
        </aside>
      </div>

      <Modal open={declining} onClose={() => setDeclining(false)} title="Decline this request">
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            const reason = String(new FormData(e.currentTarget).get('reason') ?? '');
            void run(async () => {
              await api(`/admin/super/number-requests/${r.id}/decline`, { body: { reason } });
              setDeclining(false);
              await reload();
            }, 'Request declined');
          }}
        >
          <Field
            id="reason"
            label="Reason"
            help="The customer sees this, by email and on the ticket."
          >
            <textarea id="reason" name="reason" className="textarea" required minLength={5} />
          </Field>
          {r.feeStatus === 'PAID' && (
            <p className="rounded-lg bg-warning/10 px-4 py-3 text-sm">
              They have paid the fee and will be told it&apos;s being refunded. You make the refund
              at the payment gateway.
            </p>
          )}
          <button className="btn btn-primary" disabled={busy}>
            Decline request
          </button>
        </form>
      </Modal>
    </>
  );
}

function Assign({ request, onDone }: { request: Detail; onDone: () => Promise<void> }) {
  const carriers = useApi<{ carriers: PlatformCarrierView[] }>('/admin/super/carriers');
  const [picked, setPicked] = useState<string | null>(null);
  const accountId = picked ?? carriers.data?.carriers[0]?.id ?? null;
  const numbers = useApi<{
    numbers: Array<{ id: string; e164: string; friendlyName?: string; usedBy: string | null }>;
  }>(accountId ? `/admin/super/carriers/${accountId}/numbers` : null);
  const { busy, run } = useAction();
  const waitingFor = [
    request.kycStatus !== 'APPROVED' && 'the KYC to be approved',
    request.feeStatus !== 'PAID' && 'the fee to be paid',
  ].filter(Boolean);
  const free = numbers.data?.numbers.filter((n) => !n.usedBy) ?? [];
  const label = (c: PlatformCarrierView) =>
    `${TELEPHONY_PROVIDER_LABELS[c.provider]}${c.label ? ` · ${c.label}` : ''} (${c.publicId})`;

  return (
    <Section
      title="Assign a number"
      description="Numbers come from the carrier accounts connected in Our workspace. Buy one there first if none fits."
    >
      {carriers.error ? (
        <ErrorNote message={carriers.error.message} />
      ) : !carriers.data ? (
        <Loading />
      ) : carriers.data.carriers.length === 0 ? (
        <p className="text-sm text-muted">
          No carrier account yet.{' '}
          <Link href="/admin/workspace" className="font-semibold text-brand-700">
            Open our workspace
          </Link>{' '}
          and connect one under Phone numbers.
        </p>
      ) : (
        <form
          className="grid gap-5 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void run(async () => {
              const res = await api<{ routingError: string | null }>(
                `/admin/super/number-requests/${request.id}/assign`,
                {
                  body: {
                    telephonyAccountId: accountId,
                    e164: String(f.get('e164') ?? '').trim(),
                    friendlyName: String(f.get('friendlyName') ?? '').trim() || undefined,
                  },
                },
              );
              if (res.routingError)
                toast('Assigned, but the carrier needs attention: see below', 'error');
              else toast('Number assigned, and the customer was emailed');
              await onDone();
            });
          }}
        >
          <Field id="account" label="Carrier account">
            <select
              id="account"
              className="select"
              value={accountId ?? ''}
              onChange={(e) => setPicked(e.target.value)}
            >
              {carriers.data.carriers.map((c) => (
                <option key={c.id} value={c.id}>
                  {label(c)}
                </option>
              ))}
            </select>
          </Field>
          <Field
            id="e164"
            label="Phone number"
            error={numbers.error?.message}
            help={
              numbers.data && numbers.data.numbers.length > 0
                ? `${free.length} of ${numbers.data.numbers.length} numbers free`
                : numbers.data
                  ? 'This carrier lists no numbers. Type one you own there.'
                  : undefined
            }
          >
            {numbers.data?.numbers.length === 0 || numbers.error ? (
              <input
                id="e164"
                name="e164"
                className="input"
                placeholder="+14155550123"
                pattern="\+[1-9]\d{6,14}"
                required
              />
            ) : (
              <select
                key={accountId}
                id="e164"
                name="e164"
                className="select"
                defaultValue=""
                required
                disabled={numbers.loading}
              >
                <option value="" disabled>
                  {numbers.loading ? 'Loading numbers…' : 'Choose a number'}
                </option>
                {numbers.data?.numbers.map((n) => (
                  <option key={n.e164} value={n.e164} disabled={!!n.usedBy}>
                    {n.e164}
                    {n.usedBy ? ` (${n.usedBy})` : ''}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field id="friendlyName" label="Name for the customer" optional className="sm:col-span-2">
            <input
              id="friendlyName"
              name="friendlyName"
              className="input"
              maxLength={80}
              placeholder="e.g. Main line"
            />
          </Field>
          <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
            <button className="btn btn-primary" disabled={busy || waitingFor.length > 0}>
              Assign number
            </button>
            {waitingFor.length > 0 && (
              <span className="text-sm text-muted">Waiting for {waitingFor.join(' and ')}.</span>
            )}
          </div>
        </form>
      )}
    </Section>
  );
}
