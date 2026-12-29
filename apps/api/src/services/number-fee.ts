import type { NumberRequest } from '@prisma/client';
import {
  PAYMENT_GATEWAY_LABELS,
  PAYMENT_GATEWAY_METHODS,
  type NumberFeeOption,
  type PaymentGateway,
} from '@pv/shared';
import { env } from '../config/env';
import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';
import { HttpError, badRequest } from '../lib/http-error';
import { enabledGateways, gatewayConfig } from './payment-gateways';
import { inrPaiseFor, usdToInrRate } from './razorpay-plans';
import {
  createPaymentSession,
  expireCheckoutSession,
  retrieveCheckoutSession,
  type StripeCheckoutSession,
} from './stripe';
import {
  capturedRazorpayPayment,
  createRazorpayOrder,
  fetchRazorpayOrder,
  type RazorpayOrder,
  type RazorpayPayment,
} from './razorpay';
import {
  capturePaypalOrder,
  completedPaypalCapture,
  createPaypalOrder,
  fetchPaypalOrder,
  type PaypalCapture,
} from './paypal';
import { noteOnTicket, notifySuperAdmins, requestTitle } from './number-requests';

/**
 * The one-time fee for issuing a phone number, through whichever gateways are
 * switched on. Both the page the customer returns to (confirmNumberFee) and
 * the gateways' webhooks (settle…) report a payment; settleNumberFee counts it
 * once.
 */

const PRODUCT = 'Purple Voice phone number (one-time setup fee)';

/** Rupees for Razorpay: today's rate, rounded to ₹10, like the plans. */
async function feeInPaise(feeCents: number): Promise<number> {
  return inrPaiseFor(
    { priceMonthlyCents: feeCents, priceMonthlyInrPaise: null },
    await usdToInrRate(),
  )!;
}

export async function numberFeeOptions(feeCents: number): Promise<NumberFeeOption[]> {
  const gateways = await enabledGateways();
  const paise = gateways.includes('RAZORPAY') ? await feeInPaise(feeCents) : null;
  return gateways.map((gateway) => ({
    gateway,
    label: PAYMENT_GATEWAY_LABELS[gateway],
    methods: PAYMENT_GATEWAY_METHODS[gateway],
    amountInrPaise: gateway === 'RAZORPAY' ? paise : null,
  }));
}

// ── Counting a payment ──────────────────────────────────────────────────────

interface FeePayment {
  gateway: PaymentGateway;
  /** The gateway's id for the payment itself. */
  paymentId: string;
  amountMinor: number;
  currency: string;
  paidAt: Date;
}

export type SettleResult = 'paid' | 'already_paid' | 'duplicate' | 'unknown';

/**
 * Records the payment and marks the request paid, once. Recording and marking
 * share a transaction, and the payment row's unique id makes a second report
 * of the same payment wait for the first, so a webhook and the returning
 * customer can't both count it. A different payment for a fee that was already
 * settled is a double charge: staff are told to refund it.
 */
export async function settleNumberFee(
  requestId: string,
  payment: FeePayment,
): Promise<SettleResult> {
  const request = await prisma.numberRequest.findUnique({
    where: { id: requestId },
    include: { workspace: { select: { name: true } } },
  });
  if (!request) {
    logger.warn({ requestId, payment: payment.paymentId }, 'Fee paid for unknown number request');
    return 'unknown';
  }

  const { recorded, marked } = await prisma.$transaction(async (tx) => {
    const created = await tx.payment.createMany({
      data: [
        {
          workspaceId: request.workspaceId,
          amountCents: payment.amountMinor,
          currency: payment.currency.toLowerCase(),
          status: 'paid',
          provider: payment.gateway,
          providerInvoiceId: payment.paymentId,
          description: `Phone number setup fee (${requestTitle(request)})`,
          paidAt: payment.paidAt,
        },
      ],
      skipDuplicates: true,
    });
    const updated = await tx.numberRequest.updateMany({
      where: { id: requestId, feeStatus: 'UNPAID' },
      data: {
        feeStatus: 'PAID',
        feePaidAt: payment.paidAt,
        feeGateway: payment.gateway,
        feeReference: payment.paymentId,
      },
    });
    return { recorded: created.count > 0, marked: updated.count > 0 };
  });

  const via = PAYMENT_GATEWAY_LABELS[payment.gateway];
  const adminPath = `/admin/number-requests/${requestId}`;
  if (marked) {
    await afterPaid(requestId, `The one-time setup fee has been paid through ${via}. Thank you!`);
    return 'paid';
  }
  if (!recorded) return 'already_paid';

  logger.error({ requestId, payment: payment.paymentId }, 'Number fee paid twice; refund needed');
  await noteOnTicket(
    request.ticketId,
    `We received a second payment for this setup fee through ${via}. Our team will refund it.`,
    'OPEN',
  );
  void notifySuperAdmins(
    `Refund needed: ${request.workspace.name} paid the number fee twice`,
    `${via} payment ${payment.paymentId} is a second payment for the same phone number request. Refund it at ${via}.`,
    adminPath,
  );
  return 'duplicate';
}

async function afterPaid(requestId: string, note: string) {
  const request = await prisma.numberRequest.findUniqueOrThrow({
    where: { id: requestId },
    include: { workspace: { select: { name: true, kyc: { select: { status: true } } } } },
  });
  const name = request.workspace.name;
  const path = `/admin/number-requests/${requestId}`;
  if (request.status !== 'OPEN') {
    await noteOnTicket(
      request.ticketId,
      'A payment arrived for this request after it was closed. Our team will refund it.',
      'OPEN',
    );
    void notifySuperAdmins(
      `Refund needed: ${name} paid for a closed number request`,
      'The setup fee was paid after the request was closed. Refund it at the payment gateway, then mark it refunded.',
      path,
    );
    return;
  }
  await noteOnTicket(request.ticketId, note, 'OPEN');
  void notifySuperAdmins(
    `Number fee paid: ${name}`,
    `${name} paid the setup fee for: ${requestTitle(request)}.\n${
      request.workspace.kyc?.status === 'APPROVED'
        ? 'Their verification is approved, so a number can be assigned now.'
        : 'Their verification documents still need a review.'
    }`,
    path,
  );
}

// ── Starting a checkout ─────────────────────────────────────────────────────

export type FeeCheckout =
  | { paid: true }
  | { url: string }
  | {
      razorpay: { keyId: string; orderId: string; name: string; email: string };
    };

export async function startNumberFeeCheckout(input: {
  request: NumberRequest;
  gateway?: PaymentGateway;
  returnTo: 'setup' | 'numbers';
  user: { email: string };
  devBypass: boolean;
}): Promise<FeeCheckout> {
  const { request } = input;
  const available = await enabledGateways();
  if (!available.length) {
    if (!input.devBypass)
      throw new HttpError(503, 'Payments are not configured yet', 'billing_unavailable');
    const marked = await prisma.numberRequest.updateMany({
      where: { id: request.id, feeStatus: 'UNPAID' },
      data: { feeStatus: 'PAID', feePaidAt: new Date() },
    });
    if (marked.count) await afterPaid(request.id, 'Setup fee marked as paid (development).');
    return { paid: true };
  }
  const gateway = input.gateway ?? available[0]!;
  if (!available.includes(gateway))
    throw badRequest(`${PAYMENT_GATEWAY_LABELS[gateway]} isn't available`);

  // They may have paid the last checkout without coming back to us, and an
  // old one left open could be paid as well as this one.
  if (await confirmNumberFee(request)) return { paid: true };
  await closeCheckout(request);

  const page = `${env.appUrl}/dashboard/${input.returnTo}`;
  const back = (state: string) => `${page}?fee=${state}&request=${request.id}`;
  const remember = (feeReference: string) =>
    prisma.numberRequest.updateMany({
      where: { id: request.id, feeStatus: 'UNPAID' },
      data: { feeGateway: gateway, feeReference },
    });

  const workspace = await prisma.workspace.findUniqueOrThrow({
    where: { id: request.workspaceId },
    include: { subscription: { select: { stripeCustomerId: true } } },
  });

  if (gateway === 'STRIPE') {
    const session = await createPaymentSession({
      workspaceId: request.workspaceId,
      amountCents: request.feeCents,
      productName: PRODUCT,
      customerId: workspace.subscription?.stripeCustomerId,
      email: input.user.email,
      metadata: { numberRequestId: request.id },
      successUrl: back('paid'),
      cancelUrl: back('canceled'),
    });
    await remember(session.id);
    return { url: session.url };
  }

  if (gateway === 'RAZORPAY') {
    const config = await gatewayConfig('RAZORPAY');
    if (!config) throw new HttpError(503, 'Razorpay is not configured', 'billing_unavailable');
    const order = await reusableOrder(request);
    const { id: orderId } =
      order ??
      (await createRazorpayOrder({
        amountPaise: await feeInPaise(request.feeCents),
        receipt: request.id,
        notes: { workspaceId: request.workspaceId, numberRequestId: request.id },
      }));
    await remember(orderId);
    return {
      razorpay: {
        keyId: config.keyId,
        orderId,
        name: workspace.billingName || workspace.name,
        email: input.user.email,
      },
    };
  }

  const { order, approveUrl } = await createPaypalOrder({
    amountCents: request.feeCents,
    description: PRODUCT,
    customId: request.id,
    returnUrl: back('paid'),
    cancelUrl: back('canceled'),
  });
  await remember(order.id);
  return { url: approveUrl };
}

/** An unpaid Razorpay order takes any number of attempts, so one order can't be paid twice. */
async function reusableOrder(request: NumberRequest): Promise<RazorpayOrder | null> {
  if (request.feeGateway !== 'RAZORPAY' || !request.feeReference) return null;
  // Made under another Razorpay account (keys were changed): start again.
  return fetchRazorpayOrder(request.feeReference).catch(() => null);
}

/**
 * Closes a Stripe checkout page that is still open. Razorpay orders are reused
 * and PayPal orders are only captured while the fee is due, so they need no closing.
 */
export async function closeCheckout(request: NumberRequest): Promise<void> {
  // Once paid, feeReference is the payment, not a checkout.
  if (request.feeStatus !== 'UNPAID') return;
  if (request.feeGateway !== 'STRIPE' || !request.feeReference) return;
  await expireCheckoutSession(request.feeReference).catch((err) =>
    logger.info({ err, requestId: request.id }, 'Stripe checkout was not open any more'),
  );
}

// ── Finding out whether it was paid ─────────────────────────────────────────

/** Asks the gateway about the latest checkout. True once the fee is paid. */
export async function confirmNumberFee(request: NumberRequest): Promise<boolean> {
  if (request.feeStatus !== 'UNPAID') return true;
  const { feeGateway: gateway, feeReference: ref } = request;
  if (!gateway || !ref) return false;
  try {
    if (gateway === 'STRIPE')
      return await settleStripeNumberFee(await retrieveCheckoutSession(ref));
    if (gateway === 'RAZORPAY') {
      const order = await fetchRazorpayOrder(ref);
      if (order.status !== 'paid') return false;
      const payment = await capturedRazorpayPayment(ref);
      return !!payment && (await settleRazorpayNumberFee(order, payment));
    }
    return await capturePaypalNumberFee(ref);
  } catch (err) {
    // The gateway is down or was switched off: the webhook still settles it.
    logger.warn({ err, requestId: request.id, gateway }, 'Could not check the number fee');
    return false;
  }
}

/** True when the session was a number fee and it is paid. */
export async function settleStripeNumberFee(session: StripeCheckoutSession): Promise<boolean> {
  const requestId = session.metadata?.numberRequestId;
  if (!requestId || session.payment_status !== 'paid') return false;
  const result = await settleNumberFee(requestId, {
    gateway: 'STRIPE',
    paymentId: session.payment_intent ?? session.id,
    amountMinor: session.amount_total ?? 0,
    currency: session.currency ?? 'usd',
    paidAt: new Date(),
  });
  return result !== 'unknown';
}

export async function settleRazorpayNumberFee(
  order: RazorpayOrder,
  payment: RazorpayPayment,
): Promise<boolean> {
  const requestId = Array.isArray(order.notes) ? undefined : order.notes?.numberRequestId;
  if (!requestId) return false;
  const result = await settleNumberFee(requestId, {
    gateway: 'RAZORPAY',
    paymentId: payment.id,
    amountMinor: payment.amount,
    currency: payment.currency,
    paidAt: new Date(payment.created_at * 1000),
  });
  return result !== 'unknown';
}

export async function settlePaypalNumberFee(capture: PaypalCapture): Promise<boolean> {
  if (!capture.custom_id || capture.status !== 'COMPLETED') return false;
  const result = await settleNumberFee(capture.custom_id, {
    gateway: 'PAYPAL',
    paymentId: capture.id,
    amountMinor: Math.round(Number(capture.amount.value) * 100),
    currency: capture.amount.currency_code,
    paidAt: capture.create_time ? new Date(capture.create_time) : new Date(),
  });
  return result !== 'unknown';
}

/**
 * PayPal holds an approved order until we capture it, so an order for a fee
 * that is already paid, or a request that was closed, is simply left alone.
 */
export async function capturePaypalNumberFee(orderId: string): Promise<boolean> {
  let order = await fetchPaypalOrder(orderId);
  const requestId = order.purchase_units?.[0]?.custom_id;
  if (!requestId) return false;
  if (order.status === 'APPROVED') {
    const wanted = await prisma.numberRequest.count({
      where: { id: requestId, status: 'OPEN', feeStatus: 'UNPAID' },
    });
    if (!wanted) return false;
    // The returning customer and the webhook may both try; only one capture succeeds.
    order = await capturePaypalOrder(orderId).catch(() => fetchPaypalOrder(orderId));
  }
  const capture = completedPaypalCapture(order);
  return !!capture && settlePaypalNumberFee({ ...capture, custom_id: requestId });
}
