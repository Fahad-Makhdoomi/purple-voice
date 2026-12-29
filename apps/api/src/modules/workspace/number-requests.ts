import { Router, type Request } from 'express';
import {
  NUMBER_FEE_CENTS,
  NUMBER_TYPE_LABELS,
  numberFeeCheckoutSchema,
  numberRequestSchema,
  kycEditable,
  type NumberRequestsResponse,
} from '@pv/shared';
import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { audit } from '../../lib/audit';
import { badRequest, conflict, notFound } from '../../lib/http-error';
import { wsId } from '../../middleware/workspace';
import { entitlementsFor, requireActiveSubscription } from '../../middleware/entitlements';
import { assertWithinLimit } from '../../services/entitlements';
import { kycStatusOf } from '../../services/kyc';
import { devBillingBypass } from '../../services/payment-gateways';
import {
  closeCheckout,
  confirmNumberFee,
  numberFeeOptions,
  startNumberFeeCheckout,
} from '../../services/number-fee';
import {
  countryName,
  noteOnTicket,
  notifySuperAdmins,
  numberRequestView,
  numberSlotsUsed,
  requestTitle,
} from '../../services/number-requests';

/** Asking Purple Voice for a phone number, and paying its one-time fee. */
export const numberRequestsRouter = Router();

async function ownRequest(req: Request<{ id: string }>) {
  const request = await prisma.numberRequest.findFirst({
    where: { id: req.params.id, workspaceId: wsId(req) },
  });
  if (!request) throw notFound('Number request');
  return request;
}

numberRequestsRouter.get('/', async (req, res) => {
  const workspaceId = wsId(req);
  const [requests, kycStatus, feeOptions, bypass] = await Promise.all([
    prisma.numberRequest.findMany({ where: { workspaceId }, orderBy: { createdAt: 'desc' } }),
    kycStatusOf(workspaceId),
    numberFeeOptions(NUMBER_FEE_CENTS),
    devBillingBypass(),
  ]);
  const body: NumberRequestsResponse = {
    requests: requests.map((r) => numberRequestView(r, kycStatus)),
    kycStatus,
    feeCents: NUMBER_FEE_CENTS,
    feeOptions,
    billingMode: feeOptions.length ? 'live' : bypass ? 'dev' : 'unavailable',
  };
  res.json(body);
});

numberRequestsRouter.post('/', requireActiveSubscription, async (req, res) => {
  const input = numberRequestSchema.parse(req.body);
  const workspaceId = wsId(req);
  const OPEN_ALREADY = 'You already have a phone number request in progress';
  if (await prisma.numberRequest.findUnique({ where: { openKey: workspaceId } }))
    throw conflict(OPEN_ALREADY);
  const ent = await entitlementsFor(req);
  await assertWithinLimit(workspaceId, ent, 'phoneNumbers', {
    current: await numberSlotsUsed(workspaceId),
  });

  const title = requestTitle(input);
  const details = [
    `Phone number request`,
    ``,
    `Country: ${countryName(input.country)}`,
    `Type: ${NUMBER_TYPE_LABELS[input.numberType]}`,
    `City or area code: ${input.areaPreference || 'No preference'}`,
    `Used for: ${input.purpose}`,
  ].join('\n');

  let request;
  try {
    request = await prisma.numberRequest.create({
      data: {
        workspace: { connect: { id: workspaceId } },
        openKey: workspaceId,
        country: input.country,
        numberType: input.numberType,
        areaPreference: input.areaPreference || null,
        purpose: input.purpose,
        feeCents: NUMBER_FEE_CENTS,
        ticket: {
          create: {
            workspaceId,
            subject: `Phone number request: ${title}`,
            priority: ent.features.prioritySupport ? 'HIGH' : 'NORMAL',
            messages: {
              create: { authorId: req.user!.id, fromStaff: !!req.actingAsStaff, body: details },
            },
          },
        },
      },
    });
  } catch (err) {
    // Two clicks at once: the unique openKey lets one through.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
      throw conflict(OPEN_ALREADY);
    throw err;
  }
  await audit(req, 'number_request.created', {
    entity: 'NumberRequest',
    entityId: request.id,
    meta: { country: input.country, numberType: input.numberType },
  });
  const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
  void notifySuperAdmins(
    `Phone number request: ${ws.name}`,
    `${ws.name} asked for a phone number.\n\n${details}`,
    `/admin/number-requests/${request.id}`,
  );
  res.status(201).json({ request: numberRequestView(request, await kycStatusOf(workspaceId)) });
});

numberRequestsRouter.post('/:id/checkout', async (req, res) => {
  const { gateway, returnTo } = numberFeeCheckoutSchema.parse(req.body);
  const request = await ownRequest(req);
  if (request.status !== 'OPEN') throw badRequest('This request is closed');
  if (request.feeStatus !== 'UNPAID') return res.json({ paid: true });
  const kyc = await kycStatusOf(request.workspaceId);
  // Not before the documents are in: we couldn't issue what they paid for.
  if (!kyc || kycEditable(kyc))
    throw badRequest('Submit your verification documents first, then pay the setup fee');
  const checkout = await startNumberFeeCheckout({
    request,
    gateway,
    returnTo,
    user: { email: req.user!.email },
    devBypass: await devBillingBypass(),
  });
  await audit(req, 'number_request.checkout_started', {
    entity: 'NumberRequest',
    entityId: request.id,
    meta: { gateway: gateway ?? null },
  });
  res.json(checkout);
});

/** Called when the customer comes back from the gateway, so they needn't wait for its webhook. */
numberRequestsRouter.post('/:id/confirm', async (req, res) => {
  const paid = await confirmNumberFee(await ownRequest(req));
  res.json({ paid });
});

numberRequestsRouter.post('/:id/cancel', async (req, res) => {
  const request = await ownRequest(req);
  if (request.status !== 'OPEN') throw badRequest('This request is already closed');
  const PAID = 'The setup fee is paid, so please reply on the support ticket if you want to cancel';
  await closeCheckout(request);
  if (await confirmNumberFee(request)) throw badRequest(PAID);
  const canceled = await prisma.numberRequest.updateMany({
    where: { id: request.id, status: 'OPEN', feeStatus: 'UNPAID' },
    data: { status: 'CANCELED', openKey: null, closedAt: new Date(), closedById: req.user!.id },
  });
  if (!canceled.count) throw badRequest(PAID);
  await noteOnTicket(request.ticketId, 'This phone number request was canceled.', 'CLOSED');
  await audit(req, 'number_request.canceled', { entity: 'NumberRequest', entityId: request.id });
  res.json({ ok: true });
});
