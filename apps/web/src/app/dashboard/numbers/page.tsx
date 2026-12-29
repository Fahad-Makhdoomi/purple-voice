'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Phone, Plus, RefreshCw, Trash2 } from 'lucide-react';
import {
  TELEPHONY_PROVIDER_LABELS,
  type NumberRequestsResponse,
  type TelephonyProvider,
} from '@pv/shared';
import { api } from '@/lib/api';
import { useApi } from '@/lib/use-api';
import { useWorkspace } from '@/lib/workspace';
import { EmptyState, Loading, Modal, PageHeader, Section, useAction } from '@/components/ui';
import { Field } from '@/components/forms/Field';
import { NumberRequestForm } from '@/components/onboarding/NumberRequestForm';
import type { OnboardingState } from '@/components/onboarding/ProfileForm';
import { RequestTracker, requestSummary } from '@/components/onboarding/RequestTracker';
import { useSession } from '@/lib/session';
import { CARRIERS, CarrierBadge, carrierInfo, InboundSetup } from '@/components/dashboard/carriers';

interface Account {
  id: string;
  provider: TelephonyProvider;
  label: string | null;
  publicId: string;
  numberCount: number;
  inboundSetup: Array<{ label: string; url: string }> | null;
}
interface NumberRow {
  id: string;
  e164: string;
  friendlyName: string | null;
  routingConfigured: boolean;
  routingError: string | null;
  inboundAgentId: string | null;
  /** Issued by Purple Voice from a number request. */
  managed: boolean;
  telephonyAccount: { provider: TelephonyProvider; label: string | null };
  inboundSetup: Array<{ label: string; url: string }> | null;
}

export default function NumbersPage() {
  const { entitlements, usage, actingAsStaff, reload: reloadWs } = useWorkspace();
  const { me, acting } = useSession();
  const accounts = useApi<{ accounts: Account[] }>('/app/telephony/accounts');
  const numbers = useApi<{ numbers: NumberRow[] }>('/app/telephony/numbers');
  const requests = useApi<NumberRequestsResponse>('/app/number-requests');
  const agents = useApi<{ agents: Array<{ id: string; name: string }> }>('/app/agents');
  const [accountOpen, setAccountOpen] = useState(false);
  const [numberOpen, setNumberOpen] = useState(false);
  const [requestOpen, setRequestOpen] = useState(false);
  const profile = useApi<OnboardingState>(requestOpen ? '/app/onboarding' : null);
  const { busy, run } = useAction();

  const refresh = async () => {
    await Promise.all([accounts.reload(), numbers.reload(), requests.reload(), reloadWs()]);
  };

  // From the setup wizard's "I already have a carrier account".
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has('connect')) return;
    window.history.replaceState(null, '', window.location.pathname);
    setAccountOpen(true);
  }, []);

  const limit = entitlements.limits.phoneNumbers;
  const open = requests.data?.requests.find((r) => r.status === 'OPEN') ?? null;
  // A number we're about to issue holds its place on the plan.
  const atLimit = limit !== null && usage.phoneNumbers + (open ? 1 : 0) >= limit;

  if (!accounts.data || !numbers.data || !requests.data) return <Loading />;
  // Declined and nothing newer: say why, once, above the numbers.
  const latest = requests.data.requests[0];
  const declined = latest?.status === 'DECLINED' ? latest : null;
  // Our own workspace holds the numbers we issue; it doesn't request them.
  const internal = !!acting?.internal;
  const canRequest = !open && !atLimit && !internal;

  return (
    <>
      <PageHeader
        title="Phone numbers"
        description="The numbers your agents answer and call from. Request one from us, or connect numbers from your own carrier account."
        actions={
          entitlements.active ? (
            <>
              <button className="btn btn-secondary" onClick={() => setAccountOpen(true)}>
                Connect carrier
              </button>
              {!atLimit && accounts.data.accounts.length > 0 && (
                <button
                  className={internal ? 'btn btn-primary' : 'btn btn-secondary'}
                  onClick={() => setNumberOpen(true)}
                >
                  <Plus size={16} aria-hidden="true" /> Add from carrier
                </button>
              )}
              {canRequest ? (
                <button className="btn btn-primary" onClick={() => setRequestOpen(true)}>
                  Request a phone number
                </button>
              ) : (
                atLimit &&
                !open && (
                  <Link href="/dashboard/billing?plan=PRO" className="btn btn-brand">
                    Upgrade for more numbers
                  </Link>
                )
              )}
            </>
          ) : (
            <Link href="/dashboard/billing" className="btn btn-primary">
              Choose a plan to connect numbers
            </Link>
          )
        }
      />

      <div className="space-y-6">
        {open && <RequestTracker request={open} info={requests.data} onChange={refresh} />}
        {declined && (
          <div className="card card-pad" role="status">
            <p className="font-semibold">We couldn&apos;t issue your number</p>
            <p className="mt-1 text-sm text-muted">{requestSummary(declined)}</p>
            <p className="mt-3 whitespace-pre-wrap text-sm">{declined.declineReason}</p>
            {declined.feeStatus !== 'UNPAID' && (
              <p className="mt-3 text-sm font-medium">
                {declined.feeStatus === 'REFUNDED'
                  ? 'Your setup fee has been refunded.'
                  : 'We are refunding your setup fee.'}
              </p>
            )}
          </div>
        )}
        <Section
          title="Numbers"
          description={
            limit === null ? undefined : `${usage.phoneNumbers} of ${limit} numbers on your plan`
          }
        >
          {numbers.data.numbers.length === 0 ? (
            <EmptyState
              icon={Phone}
              title="No numbers yet"
              body={
                open
                  ? 'Your new number will show here as soon as it is assigned.'
                  : 'Request a number and our team will assign one to your account.'
              }
              action={
                entitlements.active &&
                canRequest && (
                  <button className="btn btn-primary" onClick={() => setRequestOpen(true)}>
                    Request a phone number
                  </button>
                )
              }
            />
          ) : (
            <div className="-mx-5 overflow-x-auto sm:-mx-6">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Number</th>
                    <th scope="col">Carrier</th>
                    <th scope="col">Answers with</th>
                    <th scope="col">Routing</th>
                    <th scope="col">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {numbers.data.numbers.map((n) => (
                    <tr key={n.id}>
                      <td>
                        <p className="num font-semibold">{n.e164}</p>
                        {n.friendlyName && <p className="text-xs text-muted">{n.friendlyName}</p>}
                      </td>
                      <td className="text-ink-soft">
                        {n.managed
                          ? `Purple Voice${actingAsStaff ? ` (${TELEPHONY_PROVIDER_LABELS[n.telephonyAccount.provider]})` : ''}`
                          : TELEPHONY_PROVIDER_LABELS[n.telephonyAccount.provider]}
                      </td>
                      <td>
                        <label className="sr-only" htmlFor={`agent-${n.id}`}>
                          Inbound agent for {n.e164}
                        </label>
                        <select
                          id={`agent-${n.id}`}
                          className="select h-9 min-w-[180px]"
                          value={n.inboundAgentId ?? ''}
                          onChange={(e) =>
                            run(async () => {
                              await api(`/app/telephony/numbers/${n.id}`, {
                                method: 'PATCH',
                                body: { inboundAgentId: e.target.value || null },
                              });
                              await numbers.reload();
                            }, 'Inbound agent updated')
                          }
                        >
                          <option value="">Nobody (outbound only)</option>
                          {agents.data?.agents.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        {n.routingConfigured ? (
                          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-success">
                            <CheckCircle2 size={16} aria-hidden="true" /> Connected
                          </span>
                        ) : (
                          <span
                            className="inline-flex items-center gap-1.5 text-sm font-medium text-warning"
                            title={n.routingError ?? undefined}
                          >
                            <AlertTriangle size={16} aria-hidden="true" />{' '}
                            {n.routingError ? 'Needs attention' : 'Not routed'}
                          </span>
                        )}
                        {n.routingError && (
                          <p className="mt-1 max-w-xs text-xs text-muted">{n.routingError}</p>
                        )}
                        {n.inboundSetup && (
                          <div className="max-w-xs">
                            <InboundSetup
                              items={n.inboundSetup}
                              intro="For incoming calls, add a Voicebot applet to this number's flow in Exotel App Bazaar with this URL."
                            />
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap text-right">
                        <button
                          className="btn btn-ghost btn-icon"
                          aria-label={`Re-sync ${n.e164}`}
                          title="Re-apply routing on the carrier"
                          disabled={busy}
                          onClick={() =>
                            run(async () => {
                              await api(`/app/telephony/numbers/${n.id}/resync`, {
                                method: 'POST',
                              });
                              await numbers.reload();
                            }, 'Routing re-applied')
                          }
                        >
                          <RefreshCw size={16} />
                        </button>
                        {(!n.managed || me?.user.role === 'SUPER_ADMIN') && (
                          <button
                            className="btn btn-ghost btn-icon text-danger"
                            aria-label={`Remove ${n.e164}`}
                            disabled={busy}
                            onClick={() =>
                              run(async () => {
                                if (
                                  !window.confirm(
                                    n.managed
                                      ? `Take ${n.e164} back from this customer? Calls to it will stop.`
                                      : `Disconnect ${n.e164} from Purple Voice? It stays on your carrier account.`,
                                  )
                                )
                                  return;
                                await api(`/app/telephony/numbers/${n.id}`, { method: 'DELETE' });
                                await refresh();
                              }, 'Number disconnected')
                            }
                          >
                            <Trash2 size={16} />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <Section
          title="Your own carrier accounts"
          description="Optional. Use numbers you already rent from Twilio, Plivo, Exotel, SignalWire, Telnyx, Vonage or Bandwidth, with no setup fee. Credentials are encrypted and only used to route and place your calls."
        >
          {accounts.data.accounts.length === 0 ? (
            <p className="text-sm text-muted">No carrier connected yet.</p>
          ) : (
            <ul className="grid gap-3 md:grid-cols-2">
              {accounts.data.accounts.map((a) => (
                <li
                  key={a.id}
                  className="flex items-start justify-between gap-3 rounded-lg border border-line p-4"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">
                      {TELEPHONY_PROVIDER_LABELS[a.provider]}
                      {a.label ? ` · ${a.label}` : ''}
                    </p>
                    <p className="num text-xs text-muted">
                      {a.publicId} · {a.numberCount} number{a.numberCount === 1 ? '' : 's'}
                    </p>
                    {a.provider === 'SUPERPHONE' && (
                      <p className="mt-1 text-xs text-warning">
                        AI calling on SuperPhone is coming soon — forward to a number on another
                        connected carrier meanwhile.
                      </p>
                    )}
                    {a.inboundSetup && (
                      <InboundSetup items={a.inboundSetup} intro={carrierInfo(a.provider).setup} />
                    )}
                  </div>
                  <button
                    className="btn btn-ghost btn-icon text-danger"
                    aria-label="Remove carrier account"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        if (
                          !window.confirm('Remove this carrier account and disconnect its numbers?')
                        )
                          return;
                        await api(`/app/telephony/accounts/${a.id}`, { method: 'DELETE' });
                        await refresh();
                      }, 'Carrier removed')
                    }
                  >
                    <Trash2 size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <Modal
        open={requestOpen}
        onClose={() => setRequestOpen(false)}
        title="Request a phone number"
        size="lg"
      >
        {profile.data || profile.error ? (
          <NumberRequestForm
            feeCents={requests.data.feeCents}
            defaultCountry={profile.data?.profile.country}
            onRequested={async () => {
              setRequestOpen(false);
              await refresh();
            }}
          />
        ) : (
          <Loading />
        )}
      </Modal>
      <ConnectCarrierModal
        open={accountOpen}
        onClose={() => setAccountOpen(false)}
        onDone={refresh}
      />
      <AddNumberModal
        open={numberOpen}
        onClose={() => setNumberOpen(false)}
        onDone={refresh}
        accounts={accounts.data.accounts}
        agents={agents.data?.agents ?? []}
      />
    </>
  );
}

function ConnectCarrierModal({
  open,
  onClose,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [provider, setProvider] = useState<TelephonyProvider>('TWILIO');
  const { busy, run } = useAction();
  const carrier = carrierInfo(provider);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body: Record<string, unknown> = { provider, label: f.get('label') || undefined };
    for (const field of carrier.fields) {
      const value = String(f.get(field.name) ?? '').trim();
      if (value || !field.optional) body[field.name] = value;
    }
    const ok = await run(async () => {
      await api('/app/telephony/accounts', { body });
      return true;
    }, 'Carrier connected');
    if (ok) {
      await onDone();
      onClose();
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Connect a carrier" size="lg">
      <form onSubmit={submit} className="space-y-5">
        <fieldset>
          <legend className="label">Carrier</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {CARRIERS.map((c) => {
              const selected = provider === c.provider;
              return (
                <button
                  key={c.provider}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setProvider(c.provider)}
                  className={`flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors ${
                    selected
                      ? 'border-brand-400 bg-brand-50 shadow-glow'
                      : 'border-line bg-surface hover:bg-canvas'
                  }`}
                >
                  <span className="flex w-full items-center justify-between gap-2">
                    <span className="font-semibold">{TELEPHONY_PROVIDER_LABELS[c.provider]}</span>
                    <CarrierBadge status={c.status} />
                  </span>
                  <span className="text-xs text-muted">{c.blurb}</span>
                </button>
              );
            })}
          </div>
        </fieldset>

        <div key={provider} className="space-y-4">
          <p className="rounded-sm bg-brand-50 px-3 py-2 text-xs text-ink-soft">{carrier.help}</p>
          {carrier.fields.map((field) => (
            <Field
              key={field.name}
              id={`carrier-${field.name}`}
              label={field.label}
              optional={field.optional}
            >
              {field.type === 'select' ? (
                <select id={`carrier-${field.name}`} name={field.name} className="select">
                  {field.options?.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : field.type === 'textarea' ? (
                <textarea
                  id={`carrier-${field.name}`}
                  name={field.name}
                  className="input min-h-[120px] font-mono text-xs"
                  placeholder={field.placeholder}
                  required={!field.optional}
                  spellCheck={false}
                  autoComplete="off"
                />
              ) : (
                <input
                  id={`carrier-${field.name}`}
                  name={field.name}
                  type={field.type === 'password' ? 'password' : 'text'}
                  className="input font-mono"
                  placeholder={field.placeholder}
                  required={!field.optional}
                  autoComplete="off"
                />
              )}
            </Field>
          ))}
          {carrier.setup && (
            <p className="flex gap-2 text-xs text-warning">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              {carrier.setup}
            </p>
          )}
        </div>
        <Field id="label" label="Label" optional>
          <input id="label" name="label" className="input" placeholder="Main sales line" />
        </Field>
        <button className="btn btn-primary w-full" disabled={busy}>
          {busy ? 'Checking credentials…' : `Connect ${TELEPHONY_PROVIDER_LABELS[provider]}`}
        </button>
      </form>
    </Modal>
  );
}

function AddNumberModal({
  open,
  onClose,
  onDone,
  accounts,
  agents,
}: {
  open: boolean;
  onClose: () => void;
  onDone: () => Promise<void>;
  accounts: Account[];
  agents: Array<{ id: string; name: string }>;
}) {
  const [accountId, setAccountId] = useState('');
  const [available, setAvailable] = useState<Array<{
    id: string;
    e164: string;
    friendlyName?: string;
    connected: boolean;
  }> | null>(null);
  const [e164, setE164] = useState('');
  const [providerNumberId, setProviderNumberId] = useState<string | undefined>();
  const [agentId, setAgentId] = useState('');
  const { busy, run } = useAction();

  useEffect(() => {
    if (open && !accountId && accounts[0]) setAccountId(accounts[0].id);
  }, [open, accountId, accounts]);

  useEffect(() => {
    if (!open || !accountId) return;
    setAvailable(null);
    api<{
      numbers: Array<{ id: string; e164: string; friendlyName?: string; connected: boolean }>;
    }>(`/app/telephony/accounts/${accountId}/available-numbers`)
      .then((r) => setAvailable(r.numbers))
      .catch(() => setAvailable([]));
  }, [open, accountId]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const ok = await run(async () => {
      await api('/app/telephony/numbers', {
        body: {
          telephonyAccountId: accountId,
          e164,
          providerNumberId,
          inboundAgentId: agentId || null,
        },
      });
      return true;
    }, 'Number connected');
    if (ok) {
      await onDone();
      onClose();
      setE164('');
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Add a phone number">
      <form onSubmit={submit} className="space-y-5">
        <Field id="account" label="Carrier account">
          <select
            id="account"
            className="select"
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {TELEPHONY_PROVIDER_LABELS[a.provider]} · {a.label ?? a.publicId}
              </option>
            ))}
          </select>
        </Field>
        {available && available.length > 0 && (
          <fieldset>
            <legend className="label">Numbers on this account</legend>
            <ul className="max-h-48 space-y-1.5 overflow-y-auto">
              {available.map((n) => (
                <li key={n.id}>
                  <label
                    className={`flex items-center gap-3 rounded-sm border px-3 py-2 text-sm ${e164 === n.e164 ? 'border-ink' : 'border-line'} ${n.connected ? 'opacity-50' : ''}`}
                  >
                    <input
                      type="radio"
                      name="pick"
                      disabled={n.connected}
                      checked={e164 === n.e164}
                      onChange={() => {
                        setE164(n.e164);
                        setProviderNumberId(n.id);
                      }}
                    />
                    <span className="num font-semibold">{n.e164}</span>
                    <span className="text-muted">
                      {n.connected ? 'already connected' : n.friendlyName}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        <Field id="e164" label="Phone number" help="International format, e.g. +14155550123">
          <input
            id="e164"
            className="input num"
            required
            value={e164}
            onChange={(e) => {
              setE164(e.target.value.trim());
              setProviderNumberId(undefined);
            }}
          />
        </Field>
        <Field id="agent" label="Answer incoming calls with" optional>
          <select
            id="agent"
            className="select"
            value={agentId}
            onChange={(e) => setAgentId(e.target.value)}
          >
            <option value="">Nobody (outbound only)</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </Field>
        <button className="btn btn-primary w-full" disabled={busy || !e164}>
          {busy ? 'Connecting…' : 'Connect number'}
        </button>
      </form>
    </Modal>
  );
}
