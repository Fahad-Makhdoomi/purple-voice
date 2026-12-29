import type { KycStatus, NumberRequest } from '@prisma/client';
import {
  NUMBER_TYPE_LABELS,
  numberRequestStage,
  type NumberRequestView,
  type TicketStatus,
} from '@pv/shared';
import { env } from '../config/env';
import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';
import { sendMail } from '../lib/mailer';
import { renderEmail, type EmailContent } from './email-templates';
import { supportNotifyEmails } from './email-settings';

/**
 * "Request a phone number". A request opens a support ticket, which then
 * carries its whole story: each step (paid, documents sent, assigned…) adds a
 * message there, so staff and the customer read the same history. The fee is
 * in number-fee.ts, the identity check in kyc.ts and the assignment in
 * modules/admin/numbers.ts.
 */

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });

export function countryName(code: string): string {
  return regionNames.of(code) ?? code;
}

/** e.g. "Local number, Germany". */
export function requestTitle(r: Pick<NumberRequest, 'country' | 'numberType'>): string {
  return `${NUMBER_TYPE_LABELS[r.numberType]} number, ${countryName(r.country)}`;
}

/** Phone numbers a workspace has, plus the ones it has asked us for: both count on its plan. */
export async function numberSlotsUsed(workspaceId: string): Promise<number> {
  const [numbers, open] = await Promise.all([
    prisma.phoneNumber.count({ where: { workspaceId } }),
    prisma.numberRequest.count({ where: { workspaceId, status: 'OPEN' } }),
  ]);
  return numbers + open;
}

export function numberRequestView(r: NumberRequest, kyc: KycStatus | null): NumberRequestView {
  return {
    id: r.id,
    ticketId: r.ticketId,
    status: r.status,
    stage: numberRequestStage(r, kyc),
    country: r.country,
    numberType: r.numberType,
    areaPreference: r.areaPreference,
    purpose: r.purpose,
    feeCents: r.feeCents,
    feeStatus: r.feeStatus,
    feePaidAt: r.feePaidAt?.toISOString() ?? null,
    declineReason: r.declineReason,
    e164: r.assignedE164,
    createdAt: r.createdAt.toISOString(),
    closedAt: r.closedAt?.toISOString() ?? null,
  };
}

/** Adds a message from Purple Voice itself to a request's ticket, and moves the ticket on. */
export async function noteOnTicket(
  ticketId: string | null,
  body: string,
  status?: TicketStatus,
): Promise<void> {
  if (!ticketId) return;
  await prisma.ticket.update({
    where: { id: ticketId },
    data: { ...(status ? { status } : {}), messages: { create: { fromStaff: true, body } } },
  });
}

/** The open request's ticket hears about the workspace's identity check too. */
export async function noteOnOpenRequest(workspaceId: string, body: string): Promise<void> {
  const open = await prisma.numberRequest.findUnique({
    where: { openKey: workspaceId },
    select: { ticketId: true },
  });
  // Anything new here is something for staff to look at.
  if (open) await noteOnTicket(open.ticketId, body, 'OPEN');
}

/** Emails super admins (only they can assign numbers and review documents) and the support address. */
export async function notifySuperAdmins(subject: string, text: string, path: string) {
  try {
    const [admins, support] = await Promise.all([
      prisma.user.findMany({
        where: { role: 'SUPER_ADMIN', suspended: false },
        select: { email: true },
      }),
      supportNotifyEmails(),
    ]);
    const to = [...new Set([...admins.map((a) => a.email), ...support])];
    if (to.length) await sendMail({ to, subject, text: `${text}\n\n${env.appUrl}${path}` });
  } catch (err) {
    logger.error({ err, subject }, 'Could not notify super admins');
  }
}

export async function emailCustomer(workspaceId: string, subject: string, content: EmailContent) {
  try {
    const users = await prisma.user.findMany({
      where: { workspaceId, role: 'SUBSCRIBER', suspended: false },
      select: { email: true },
    });
    if (users.length)
      await sendMail({ to: users.map((u) => u.email), subject, ...renderEmail(content) });
  } catch (err) {
    logger.error({ err, workspaceId, subject }, 'Could not email the customer');
  }
}
