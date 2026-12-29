import { Router } from 'express';
import {
  connectNumberSchema,
  TELEPHONY_PROVIDER_LABELS,
  telephonyAccountSchema,
  updateNumberSchema,
} from '@pv/shared';
import { prisma } from '../../lib/prisma';
import { encryptJson } from '../../lib/crypto';
import { audit } from '../../lib/audit';
import { badRequest, conflict, notFound } from '../../lib/http-error';
import { signedCallbackUrl } from '../../lib/signed-url';
import { wsId } from '../../middleware/workspace';
import { entitlementsFor, requireActiveSubscription } from '../../middleware/entitlements';
import { assertWithinLimit } from '../../services/entitlements';
import {
  asHttp,
  assertNotConnectedElsewhere,
  configureRouting,
  numberInboundSetup,
} from '../../services/phone-numbers';
import { numberSlotsUsed } from '../../services/number-requests';
import { adapterForAccount, createAdapter } from '../../telephony';
import type { TelephonyAccountInput } from '@pv/shared';
import type { TelephonyProvider } from '@prisma/client';

/**
 * Telephony accounts (the subscriber's own carrier credentials: Twilio,
 * Plivo, SignalWire, Telnyx, Exotel, Vonage, Bandwidth, SuperPhone) and the phone numbers connected through them. Number rental
 * stays on the subscriber's carrier bill; we only point the number's voice
 * webhook at Purple Voice.
 */
export const telephonyRouter = Router();

/**
 * A number answers inbound calls through exactly one agent. Handing it to
 * another agent while an active one answers there would silently take that
 * line away, so it has to be released first.
 */
async function assertNumberFree(
  workspaceId: string,
  agentId: string,
  number?: { inboundAgentId: string | null; e164: string },
) {
  const agent = await prisma.agent.findFirst({ where: { id: agentId, workspaceId } });
  if (!agent) throw badRequest('That agent does not exist');
  if (!number?.inboundAgentId || number.inboundAgentId === agentId) return;
  const current = await prisma.agent.findUnique({
    where: { id: number.inboundAgentId },
    select: { name: true, status: true },
  });
  if (current?.status === 'ACTIVE') {
    throw conflict(
      `${number.e164} already answers calls for ${current.name}, which is active. Set this number to "Nobody" first, or pause ${current.name}.`,
    );
  }
}

/** The non-secret id shown for an account, so the subscriber can tell accounts apart. */
function publicIdFor(input: TelephonyAccountInput): string {
  switch (input.provider) {
    case 'TWILIO':
      return input.accountSid;
    case 'PLIVO':
      return input.authId;
    case 'SIGNALWIRE':
      return input.spaceUrl;
    case 'TELNYX':
      return `TeXML app ${input.applicationId}`;
    case 'EXOTEL':
      return input.accountSid;
    case 'VONAGE':
      return input.apiKey;
    case 'BANDWIDTH':
      return input.accountId;
    case 'SUPERPHONE':
      return `••••${input.apiKey.slice(-4)}`;
  }
}

/**
 * URLs the subscriber pastes into the carrier console themselves, where the
 * carrier's API can't set them: per account (Bandwidth's Voice Application)
 * or per number (an Exotel flow's Voicebot applet).
 */
function accountInboundSetup(account: { id: string; provider: TelephonyProvider }) {
  if (account.provider !== 'BANDWIDTH') return null;
  return [
    {
      label: 'Call initiated callback URL (POST)',
      url: signedCallbackUrl(account.provider, 'inbound', 'accountId', account.id),
    },
    {
      label: 'Call status callback URL (POST)',
      url: signedCallbackUrl(account.provider, 'status', 'accountId', account.id),
    },
  ];
}

// ── Accounts ────────────────────────────────────────────────────────────────

telephonyRouter.get('/accounts', async (req, res) => {
  const accounts = await prisma.telephonyAccount.findMany({
    where: { workspaceId: wsId(req) },
    orderBy: { createdAt: 'asc' },
    include: { _count: { select: { phoneNumbers: true } } },
  });
  res.json({
    accounts: accounts.map((a) => ({
      id: a.id,
      provider: a.provider,
      label: a.label,
      publicId: a.publicId,
      verifiedAt: a.verifiedAt,
      numberCount: a._count.phoneNumbers,
      createdAt: a.createdAt,
      inboundSetup: accountInboundSetup(a),
    })),
  });
});

telephonyRouter.post('/accounts', requireActiveSubscription, async (req, res) => {
  const input = telephonyAccountSchema.parse(req.body);
  const { provider, label, ...secret } = input;
  const adapter = createAdapter(provider, secret);
  const verified = await adapter.verify().catch(asHttp);
  const publicId = publicIdFor(input);

  const account = await prisma.telephonyAccount.create({
    data: {
      workspaceId: wsId(req),
      provider,
      label: label || verified.label,
      credentialsEnc: encryptJson(secret),
      publicId,
      verifiedAt: new Date(),
    },
  });
  await audit(req, 'telephony.account_added', {
    entity: 'TelephonyAccount',
    entityId: account.id,
    meta: { provider },
  });
  res.status(201).json({ account: { id: account.id, provider, label: account.label, publicId } });
});

telephonyRouter.delete('/accounts/:id', async (req, res) => {
  // The platform's own account carries numbers issued to customers: removing it
  // would take their lines away.
  const issued = await prisma.phoneNumber.count({
    where: { telephonyAccountId: req.params.id, NOT: { workspaceId: wsId(req) } },
  });
  if (issued)
    throw conflict(
      `${issued} number${issued === 1 ? '' : 's'} issued to customers use${issued === 1 ? 's' : ''} this carrier account, so it can't be removed.`,
    );
  const result = await prisma.telephonyAccount.deleteMany({
    where: { id: req.params.id, workspaceId: wsId(req) },
  });
  if (!result.count) throw notFound('Telephony account');
  await audit(req, 'telephony.account_removed', {
    entity: 'TelephonyAccount',
    entityId: req.params.id,
  });
  res.json({ ok: true });
});

/** Numbers on the carrier account, so the subscriber can pick instead of typing. */
telephonyRouter.get('/accounts/:id/available-numbers', async (req, res) => {
  const account = await prisma.telephonyAccount.findFirst({
    where: { id: req.params.id, workspaceId: wsId(req) },
  });
  if (!account) throw notFound('Telephony account');
  const numbers = await adapterForAccount(account).listNumbers().catch(asHttp);
  const connected = await prisma.phoneNumber.findMany({
    where: { workspaceId: account.workspaceId },
    select: { e164: true },
  });
  const taken = new Set(connected.map((n) => n.e164));
  res.json({ numbers: numbers.map((n) => ({ ...n, connected: taken.has(n.e164) })) });
});

// ── Numbers ─────────────────────────────────────────────────────────────────

telephonyRouter.get('/numbers', async (req, res) => {
  const numbers = await prisma.phoneNumber.findMany({
    where: { workspaceId: wsId(req) },
    orderBy: { createdAt: 'asc' },
    include: {
      telephonyAccount: { select: { provider: true, label: true } },
      inboundAgent: { select: { id: true, name: true } },
    },
  });
  res.json({
    numbers: numbers.map((n) => {
      // The carrier behind a number we issued is ours: its account name, setup
      // URLs and error details are for staff.
      const hide = n.managed && !req.actingAsStaff;
      return {
        ...n,
        telephonyAccount: hide
          ? { provider: n.telephonyAccount.provider, label: null }
          : n.telephonyAccount,
        routingError:
          hide && n.routingError
            ? 'Our team is finishing the setup of this number.'
            : n.routingError,
        inboundSetup: hide ? null : numberInboundSetup(n, n.telephonyAccount.provider),
      };
    }),
  });
});

telephonyRouter.post('/numbers', requireActiveSubscription, async (req, res) => {
  const input = connectNumberSchema.parse(req.body);
  const workspaceId = wsId(req);
  // A number we're about to issue them holds its place on the plan.
  await assertWithinLimit(workspaceId, await entitlementsFor(req), 'phoneNumbers', {
    current: await numberSlotsUsed(workspaceId),
  });

  const account = await prisma.telephonyAccount.findFirst({
    where: { id: input.telephonyAccountId, workspaceId },
  });
  if (!account) throw notFound('Telephony account');
  // The number must belong to this carrier account. Otherwise anyone could
  // "connect" someone else's number and block its real owner from adding it.
  const owned = await adapterForAccount(account).listNumbers().catch(asHttp);
  if (owned.length && !owned.some((n) => n.e164 === input.e164))
    throw badRequest(
      `${input.e164} isn't a number on this ${TELEPHONY_PROVIDER_LABELS[account.provider]} account`,
    );
  await assertNotConnectedElsewhere(workspaceId, input.e164);
  if (await prisma.phoneNumber.findFirst({ where: { workspaceId, e164: input.e164 } }))
    throw conflict(`${input.e164} is already connected in this workspace`);
  if (input.inboundAgentId) await assertNumberFree(workspaceId, input.inboundAgentId);

  const number = await prisma.phoneNumber.create({
    data: {
      workspaceId,
      telephonyAccountId: account.id,
      e164: input.e164,
      friendlyName: input.friendlyName,
      providerNumberId: input.providerNumberId,
      inboundAgentId: input.inboundAgentId ?? null,
    },
  });
  await configureRouting(number.id);
  await audit(req, 'number.connected', {
    entity: 'PhoneNumber',
    entityId: number.id,
    meta: { e164: input.e164 },
  });
  res
    .status(201)
    .json({ number: await prisma.phoneNumber.findUnique({ where: { id: number.id } }) });
});

telephonyRouter.patch('/numbers/:id', async (req, res) => {
  const input = updateNumberSchema.parse(req.body);
  const workspaceId = wsId(req);
  const number = await prisma.phoneNumber.findFirst({ where: { id: req.params.id, workspaceId } });
  if (!number) throw notFound('Phone number');
  if (input.inboundAgentId) await assertNumberFree(workspaceId, input.inboundAgentId, number);
  const updated = await prisma.phoneNumber.update({
    where: { id: number.id },
    data: { friendlyName: input.friendlyName, inboundAgentId: input.inboundAgentId },
  });
  if (input.inboundAgentId !== undefined && input.inboundAgentId !== number.inboundAgentId) {
    await audit(req, 'number.inbound_agent_changed', {
      entity: 'PhoneNumber',
      entityId: number.id,
      meta: { from: number.inboundAgentId, to: input.inboundAgentId },
    });
  }
  res.json({ number: updated });
});

/** Re-applies our webhook URLs on the carrier (e.g. after the domain changes). */
telephonyRouter.post('/numbers/:id/resync', requireActiveSubscription, async (req, res) => {
  const number = await prisma.phoneNumber.findFirst({
    where: { id: String(req.params.id), workspaceId: wsId(req) },
  });
  if (!number) throw notFound('Phone number');
  await configureRouting(number.id);
  res.json({ number: await prisma.phoneNumber.findUnique({ where: { id: number.id } }) });
});

telephonyRouter.delete('/numbers/:id', async (req, res) => {
  const workspaceId = wsId(req);
  const number = await prisma.phoneNumber.findFirst({ where: { id: req.params.id, workspaceId } });
  if (!number) throw notFound('Phone number');
  if (number.managed && req.user!.role !== 'SUPER_ADMIN')
    throw badRequest(
      'This number was issued by Purple Voice. Open a support ticket if you want to give it up.',
    );
  const inUse = await prisma.campaign.count({
    where: {
      phoneNumberId: req.params.id,
      workspaceId,
      status: { in: ['RUNNING', 'PAUSED', 'DRAFT'] },
    },
  });
  if (inUse)
    throw badRequest('This number is used by a campaign. Change or cancel the campaign first.');
  const result = await prisma.phoneNumber.deleteMany({ where: { id: req.params.id, workspaceId } });
  if (!result.count) throw notFound('Phone number');
  await audit(req, 'number.disconnected', { entity: 'PhoneNumber', entityId: req.params.id });
  res.json({ ok: true });
});
