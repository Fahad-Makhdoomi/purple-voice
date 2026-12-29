import { Router } from 'express';
import {
  KYC_STATUSES,
  NUMBER_REQUEST_STATUSES,
  TELEPHONY_PROVIDER_LABELS,
  assignNumberSchema,
  declineNumberRequestSchema,
  kycReviewSchema,
  type PlatformCarrierView,
} from '@pv/shared';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { env } from '../../config/env';
import { prisma } from '../../lib/prisma';
import { audit } from '../../lib/audit';
import { badRequest, conflict, notFound } from '../../lib/http-error';
import { adapterForAccount } from '../../telephony';
import { ensureInternalWorkspace } from '../../services/internal-workspace';
import { asHttp, configureRouting, numberInboundSetup } from '../../services/phone-numbers';
import { kycView } from '../../services/kyc';
import { confirmNumberFee } from '../../services/number-fee';
import {
  emailCustomer,
  noteOnOpenRequest,
  noteOnTicket,
  numberRequestView,
  requestTitle,
} from '../../services/number-requests';
import { sendKycDocument } from '../workspace/kyc';

/**
 * Super admin: reviewing customers' identity checks and assigning numbers to
 * the ones who asked. Numbers come from the platform's own carrier accounts,
 * connected in "Our workspace".
 */
export const superNumbersRouter = Router();

const workspaceSummary = {
  select: { id: true, name: true, kyc: { select: { status: true } } },
} satisfies Prisma.WorkspaceDefaultArgs;

// ── Number requests ─────────────────────────────────────────────────────────

superNumbersRouter.get('/number-requests', async (req, res) => {
  const status = z
    .enum(NUMBER_REQUEST_STATUSES)
    .optional()
    .parse(req.query.status || undefined);
  const requests = await prisma.numberRequest.findMany({
    where: status ? { status } : {},
    orderBy: { createdAt: status === 'OPEN' ? 'asc' : 'desc' },
    take: 200,
    include: { workspace: workspaceSummary },
  });
  res.json({
    requests: requests.map((r) => ({
      ...numberRequestView(r, r.workspace.kyc?.status ?? null),
      workspace: { id: r.workspace.id, name: r.workspace.name },
    })),
  });
});

superNumbersRouter.get('/number-requests/:id', async (req, res) => {
  const found = await prisma.numberRequest.findUnique({ where: { id: req.params.id } });
  if (!found) throw notFound('Number request');
  // A payment whose webhook never came still shows as paid here.
  if (found.status === 'OPEN' && found.feeStatus === 'UNPAID') await confirmNumberFee(found);
  const r = await prisma.numberRequest.findUniqueOrThrow({
    where: { id: found.id },
    include: {
      workspace: workspaceSummary,
      closedBy: { select: { name: true } },
      phoneNumber: { include: { telephonyAccount: { select: { provider: true, label: true } } } },
    },
  });
  res.json({
    request: {
      ...numberRequestView(r, r.workspace.kyc?.status ?? null),
      workspace: { id: r.workspace.id, name: r.workspace.name },
      kycStatus: r.workspace.kyc?.status ?? null,
      feeGateway: r.feeGateway,
      paymentReference: r.feeStatus === 'UNPAID' ? null : r.feeReference,
      closedBy: r.closedBy?.name ?? null,
      number: r.phoneNumber && {
        id: r.phoneNumber.id,
        carrier:
          r.phoneNumber.telephonyAccount.label ||
          TELEPHONY_PROVIDER_LABELS[r.phoneNumber.telephonyAccount.provider],
        routingConfigured: r.phoneNumber.routingConfigured,
        routingError: r.phoneNumber.routingError,
        inboundSetup: numberInboundSetup(r.phoneNumber, r.phoneNumber.telephonyAccount.provider),
      },
    },
  });
});

/** The platform's own carrier accounts to assign from. */
superNumbersRouter.get('/carriers', async (_req, res) => {
  const { id: workspaceId } = await ensureInternalWorkspace();
  const accounts = await prisma.telephonyAccount.findMany({
    where: { workspaceId },
    orderBy: { createdAt: 'asc' },
    select: { id: true, provider: true, label: true, publicId: true },
  });
  const carriers: PlatformCarrierView[] = accounts;
  res.json({ carriers });
});

async function platformAccount(id: string) {
  const { id: workspaceId } = await ensureInternalWorkspace();
  const account = await prisma.telephonyAccount.findFirst({ where: { id, workspaceId } });
  if (!account) throw notFound('Carrier account');
  return account;
}

/**
 * Which workspace holds a number already. A number a customer added but never
 * got working doesn't count (see assertNotConnectedElsewhere), except on the
 * platform's own accounts, where it was assigned by us.
 */
const inUse = (e164: string | { in: string[] }, accountId: string) =>
  ({
    e164,
    OR: [{ routingConfigured: true }, { telephonyAccountId: accountId }],
  }) satisfies Prisma.PhoneNumberWhereInput;

superNumbersRouter.get('/carriers/:id/numbers', async (req, res) => {
  const account = await platformAccount(req.params.id);
  const numbers = await adapterForAccount(account).listNumbers().catch(asHttp);
  const taken = await prisma.phoneNumber.findMany({
    where: inUse({ in: numbers.map((n) => n.e164) }, account.id),
    select: { e164: true, workspace: { select: { name: true } } },
  });
  res.json({
    numbers: numbers.map((n) => ({
      ...n,
      usedBy: taken.find((t) => t.e164 === n.e164)?.workspace.name ?? null,
    })),
  });
});

superNumbersRouter.post('/number-requests/:id/assign', async (req, res) => {
  const input = assignNumberSchema.parse(req.body);
  const request = await prisma.numberRequest.findUnique({
    where: { id: req.params.id },
    include: { workspace: workspaceSummary },
  });
  if (!request) throw notFound('Number request');
  if (request.status !== 'OPEN') throw badRequest('This request is already closed');
  if (request.feeStatus !== 'PAID') throw badRequest('The setup fee hasn’t been paid yet');
  if (request.workspace.kyc?.status !== 'APPROVED')
    throw badRequest('Approve the customer’s verification first');

  const account = await platformAccount(input.telephonyAccountId);
  const label = TELEPHONY_PROVIDER_LABELS[account.provider];
  const adapter = adapterForAccount(account);
  if (adapter.mediaProtocol === 'none')
    throw badRequest(`${label} can't place AI calls yet. Choose another carrier account.`);
  const owned = await adapter.listNumbers().catch(asHttp);
  const match = owned.find((n) => n.e164 === input.e164);
  // Some carriers return an empty list for accounts they can't enumerate.
  if (owned.length && !match)
    throw badRequest(`${input.e164} isn't a number on this ${label} account`);

  const workspaceId = request.workspaceId;
  const number = await prisma.$transaction(async (tx) => {
    // One assignment at a time per carrier account, so a number can't go to two customers.
    await tx.$queryRaw`SELECT id FROM "TelephonyAccount" WHERE id = ${account.id} FOR UPDATE`;
    const taken = await tx.phoneNumber.findFirst({
      where: { OR: [inUse(input.e164, account.id), { workspaceId, e164: input.e164 }] },
      select: { workspace: { select: { name: true } } },
    });
    if (taken) throw conflict(`${input.e164} is already in use by ${taken.workspace.name}`);
    const created = await tx.phoneNumber.create({
      data: {
        workspaceId,
        telephonyAccountId: account.id,
        e164: input.e164,
        friendlyName: input.friendlyName || null,
        providerNumberId: match?.id ?? input.providerNumberId,
        managed: true,
      },
    });
    const closed = await tx.numberRequest.updateMany({
      where: { id: request.id, status: 'OPEN', feeStatus: 'PAID' },
      data: {
        status: 'ASSIGNED',
        openKey: null,
        phoneNumberId: created.id,
        assignedE164: created.e164,
        closedAt: new Date(),
        closedById: req.user!.id,
      },
    });
    if (!closed.count) throw conflict('This request was closed in the meantime');
    return created;
  });

  await configureRouting(number.id);
  await audit(req, 'number_request.assigned', {
    workspaceId,
    entity: 'NumberRequest',
    entityId: request.id,
    meta: { e164: number.e164 },
  });
  await noteOnTicket(
    request.ticketId,
    `Your phone number is ready: ${number.e164}. You'll find it under Phone numbers, where you can choose which agent answers it.`,
    'RESOLVED',
  );
  void emailCustomer(workspaceId, `Your phone number is ready: ${number.e164}`, {
    preheader: `${number.e164} is on your account.`,
    eyebrow: 'Phone number',
    heading: 'Your phone number is ready',
    paragraphs: [
      `${number.e164} has been added to your account. Choose which agent answers it, or use it for your next campaign.`,
    ],
    cta: { label: 'Open phone numbers', url: `${env.appUrl}/dashboard/numbers` },
  });
  const routed = await prisma.phoneNumber.findUniqueOrThrow({ where: { id: number.id } });
  res.json({ ok: true, routingError: routed.routingError });
});

superNumbersRouter.post('/number-requests/:id/decline', async (req, res) => {
  const { reason } = declineNumberRequestSchema.parse(req.body);
  const request = await prisma.numberRequest.findUnique({ where: { id: req.params.id } });
  if (!request) throw notFound('Number request');
  const declined = await prisma.numberRequest.updateMany({
    where: { id: request.id, status: 'OPEN' },
    data: {
      status: 'DECLINED',
      openKey: null,
      declineReason: reason,
      closedAt: new Date(),
      closedById: req.user!.id,
    },
  });
  if (!declined.count) throw badRequest('This request is already closed');
  const paid = request.feeStatus === 'PAID';
  const refund = paid ? ' We will refund your setup fee.' : '';
  await audit(req, 'number_request.declined', {
    workspaceId: request.workspaceId,
    entity: 'NumberRequest',
    entityId: request.id,
    meta: { reason, refundDue: paid },
  });
  await noteOnTicket(
    request.ticketId,
    `We couldn't issue this phone number: ${reason}${refund}`,
    'CLOSED',
  );
  void emailCustomer(request.workspaceId, 'About your phone number request', {
    preheader: 'We could not issue the number you asked for.',
    eyebrow: 'Phone number',
    heading: 'We couldn’t issue this number',
    paragraphs: [
      `Your request (${requestTitle(request)}) was declined.${refund}`,
      'You can send a new request at any time.',
    ],
    callout: { title: 'Reason', text: reason },
    cta: { label: 'Open phone numbers', url: `${env.appUrl}/dashboard/numbers` },
  });
  res.json({ ok: true });
});

/** The refund itself is made at the payment gateway; this keeps our records right. */
superNumbersRouter.post('/number-requests/:id/refunded', async (req, res) => {
  const request = await prisma.numberRequest.findUnique({ where: { id: req.params.id } });
  if (!request) throw notFound('Number request');
  const updated = await prisma.numberRequest.updateMany({
    where: { id: request.id, feeStatus: 'PAID', status: { in: ['DECLINED', 'CANCELED'] } },
    data: { feeStatus: 'REFUNDED' },
  });
  if (!updated.count) throw badRequest('There is no fee to refund on this request');
  if (request.feeReference)
    await prisma.payment.updateMany({
      where: { providerInvoiceId: request.feeReference },
      data: { status: 'refunded' },
    });
  await audit(req, 'number_request.refunded', {
    workspaceId: request.workspaceId,
    entity: 'NumberRequest',
    entityId: request.id,
  });
  await noteOnTicket(request.ticketId, 'Your setup fee has been refunded.', 'CLOSED');
  res.json({ ok: true });
});

// ── KYC review ──────────────────────────────────────────────────────────────

superNumbersRouter.get('/kyc', async (req, res) => {
  const status = z
    .enum(KYC_STATUSES)
    .optional()
    .parse(req.query.status || undefined);
  const profiles = await prisma.kycProfile.findMany({
    // Drafts are the customer's business until they submit.
    where: { status: status ?? { not: 'DRAFT' } },
    orderBy: { submittedAt: status === 'SUBMITTED' ? 'asc' : 'desc' },
    take: 200,
    include: {
      workspace: { select: { id: true, name: true } },
      _count: { select: { documents: true } },
    },
  });
  res.json({
    profiles: profiles.map((p) => ({
      workspace: p.workspace,
      status: p.status,
      entityType: p.entityType,
      legalName: p.legalName,
      country: p.country,
      documentCount: p._count.documents,
      submittedAt: p.submittedAt?.toISOString() ?? null,
    })),
  });
});

superNumbersRouter.get('/kyc/:workspaceId', async (req, res) => {
  const profile = await prisma.kycProfile.findUnique({
    where: { workspaceId: req.params.workspaceId },
    include: {
      documents: { orderBy: { createdAt: 'asc' } },
      reviewedBy: { select: { name: true } },
      workspace: {
        select: {
          id: true,
          name: true,
          phone: true,
          website: true,
          industry: true,
          numberRequests: { where: { status: 'OPEN' }, select: { id: true } },
        },
      },
    },
  });
  if (!profile) throw notFound('Verification');
  const { numberRequests, ...workspace } = profile.workspace;
  res.json({
    kyc: kycView(profile),
    workspace,
    openRequestId: numberRequests[0]?.id ?? null,
    reviewedBy: profile.reviewedBy?.name ?? null,
  });
});

superNumbersRouter.get('/kyc/:workspaceId/documents/:id', async (req, res) => {
  const doc = await prisma.kycDocument.findFirst({
    where: { id: req.params.id, profile: { workspaceId: req.params.workspaceId } },
  });
  // Every look at someone's identity papers is on record.
  if (doc)
    await audit(req, 'kyc.document_viewed', {
      workspaceId: req.params.workspaceId,
      entity: 'KycDocument',
      entityId: doc.id,
    });
  await sendKycDocument(res, doc);
});

superNumbersRouter.post('/kyc/:workspaceId/review', async (req, res) => {
  const input = kycReviewSchema.parse(req.body);
  const { workspaceId } = req.params;
  const approve = input.decision === 'APPROVE';
  const updated = await prisma.kycProfile.updateMany({
    // An approval can be taken back later (an ID expired, say), which asks for new documents.
    where: { workspaceId, status: { in: approve ? ['SUBMITTED'] : ['SUBMITTED', 'APPROVED'] } },
    data: {
      status: approve ? 'APPROVED' : 'REJECTED',
      rejectionReason: input.decision === 'REJECT' ? input.reason : null,
      reviewedAt: new Date(),
      reviewedById: req.user!.id,
    },
  });
  if (!updated.count) throw badRequest('There is nothing to review here right now');
  await audit(req, approve ? 'kyc.approved' : 'kyc.rejected', {
    workspaceId,
    entity: 'KycProfile',
    meta: input.decision === 'REJECT' ? { reason: input.reason } : undefined,
  });

  const open = await prisma.numberRequest.findUnique({ where: { openKey: workspaceId } });
  if (input.decision === 'APPROVE') {
    await noteOnOpenRequest(workspaceId, 'Your verification is approved.');
    const next =
      open?.feeStatus === 'PAID'
        ? 'We are choosing your phone number now and will email you when it is ready.'
        : open
          ? 'Pay the one-time setup fee and we will assign your phone number.'
          : 'You can now request a phone number at any time.';
    void emailCustomer(workspaceId, 'You’re verified', {
      preheader: 'Your documents were approved.',
      eyebrow: 'Verification',
      heading: 'You’re verified',
      paragraphs: ['Thank you, your documents were approved.', next],
      cta: { label: 'Open phone numbers', url: `${env.appUrl}/dashboard/numbers` },
    });
  } else {
    await noteOnOpenRequest(
      workspaceId,
      `Your verification needs changes: ${input.reason}\n\nOpen Verification in your dashboard to fix it and submit again.`,
    );
    void emailCustomer(workspaceId, 'Your verification needs a change', {
      preheader: 'We need something else from you before we can issue your number.',
      eyebrow: 'Verification',
      heading: 'We need one more thing',
      paragraphs: ['We reviewed your documents and something needs to change.'],
      callout: { title: 'What to fix', text: input.reason },
      cta: { label: 'Open verification', url: `${env.appUrl}/dashboard/verification` },
    });
  }
  res.json({ ok: true });
});
