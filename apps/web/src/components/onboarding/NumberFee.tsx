'use client';

import { useCallback, useEffect, useState } from 'react';
import type { NumberRequestView, NumberRequestsResponse, PaymentGateway } from '@pv/shared';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { loadRazorpay, openRazorpay } from '@/lib/razorpay';
import { ErrorNote, Spinner, toast, useAction } from '@/components/ui';

const POLL_MS = 5000;
const POLL_FOR_MS = 15 * 60 * 1000;

type Checkout = {
  paid?: boolean;
  url?: string;
  razorpay?: { keyId: string; orderId: string; name: string; email: string };
};

const inr = (paise: number) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(paise / 100);

/** Paying the one-time number fee, through whichever gateways are switched on. */
export function NumberFee({
  request,
  info,
  returnTo,
  onPaid,
}: {
  request: NumberRequestView;
  info: Pick<NumberRequestsResponse, 'feeOptions' | 'billingMode'>;
  returnTo: 'setup' | 'numbers';
  onPaid: () => void | Promise<void>;
}) {
  const { feeOptions, billingMode } = info;
  const [gateway, setGateway] = useState<PaymentGateway | undefined>(feeOptions[0]?.gateway);
  const [waiting, setWaiting] = useState(false);
  const { busy, run } = useAction();
  const chosen = feeOptions.find((o) => o.gateway === gateway) ?? feeOptions[0];

  const check = useCallback(async () => {
    const { paid } = await api<{ paid: boolean }>(`/app/number-requests/${request.id}/confirm`, {
      method: 'POST',
    });
    if (paid) {
      setWaiting(false);
      toast('Payment received, thank you');
      await onPaid();
    }
    return paid;
  }, [request.id, onPaid]);

  // Back from Stripe or PayPal: ?fee=paid|canceled&request=<id>.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const state = params.get('fee');
    if (!state || params.get('request') !== request.id) return;
    window.history.replaceState(null, '', window.location.pathname);
    if (state === 'paid') setWaiting(true);
    else toast('Payment canceled', 'error');
  }, [request.id]);

  // While a payment is open, ask for it every few seconds.
  useEffect(() => {
    if (!waiting) return;
    let stopped = false;
    const started = Date.now();
    const tick = async () => {
      const paid = await check().catch(() => false);
      if (stopped || paid) return;
      if (Date.now() - started < POLL_FOR_MS) timer = window.setTimeout(tick, POLL_MS);
      else setWaiting(false);
    };
    let timer = window.setTimeout(tick, 0);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [waiting, check]);

  const pay = () => {
    if (chosen?.gateway === 'RAZORPAY') void loadRazorpay().catch(() => undefined);
    return run(async () => {
      const r = await api<Checkout>(`/app/number-requests/${request.id}/checkout`, {
        body: { gateway: chosen?.gateway, returnTo },
      });
      if (r.razorpay) {
        await openRazorpay(
          { ...r.razorpay, description: 'Phone number, one-time setup fee' },
          {
            onPaid: () => setWaiting(true),
            onClosed: () => undefined,
            onFailed: (message) => toast(message, 'error'),
          },
        );
      } else if (r.url) {
        window.location.href = r.url;
      } else {
        toast('Payment received, thank you');
        await onPaid();
      }
    });
  };

  if (billingMode === 'unavailable')
    return (
      <ErrorNote message="Payments aren't available right now. Our team has your request and will be in touch." />
    );

  const amount =
    chosen?.amountInrPaise != null ? inr(chosen.amountInrPaise) : formatMoney(request.feeCents);

  return (
    <div>
      {feeOptions.length > 1 && (
        <fieldset className="mb-5">
          <legend className="label">Pay with</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {feeOptions.map((o) => (
              <label
                key={o.gateway}
                className={`flex cursor-pointer items-start gap-3 rounded-lg border p-4 ${chosen?.gateway === o.gateway ? 'border-brand-600 bg-brand-50' : 'border-line'}`}
              >
                <input
                  type="radio"
                  name="gateway"
                  className="mt-1"
                  checked={chosen?.gateway === o.gateway}
                  onChange={() => setGateway(o.gateway)}
                />
                <span className="min-w-0 text-sm">
                  <span className="block font-semibold">{o.label}</span>
                  <span className="block text-muted">{o.methods}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <div className="flex flex-wrap items-center gap-4">
        <button type="button" className="btn btn-primary" onClick={pay} disabled={busy || waiting}>
          Pay {amount}
        </button>
        {waiting ? (
          <span className="flex items-center gap-2 text-sm text-muted" role="status">
            <Spinner /> Confirming your payment…
          </span>
        ) : (
          <span className="text-sm text-muted">
            {billingMode === 'dev'
              ? 'Development mode: nothing is charged.'
              : 'Charged once. This is not a subscription.'}
          </span>
        )}
      </div>
    </div>
  );
}
