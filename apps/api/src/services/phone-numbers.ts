import type { TelephonyProvider } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { HttpError, conflict } from '../lib/http-error';
import { signedCallbackUrl } from '../lib/signed-url';
import { adapterForAccount, TelephonyError } from '../telephony';
import { inboundStreamUrl } from '../telephony/stream-urls';

/**
 * Connecting a carrier's number to a workspace: used when customers connect
 * their own (modules/workspace/telephony.ts) and when a super admin assigns
 * one from the platform's carrier accounts (number-requests.ts).
 */

/**
 * The carrier sends a number's calls to one webhook, so a number can only be
 * connected once across the whole platform: connecting it again elsewhere
 * would quietly take inbound calls away from the first workspace.
 */
export async function assertNotConnectedElsewhere(workspaceId: string, e164: string) {
  const elsewhere = await prisma.phoneNumber.findFirst({
    // Only a working connection counts: a number someone added but couldn't
    // route (not on their carrier account) mustn't lock out its real owner.
    where: { e164, NOT: { workspaceId }, routingConfigured: true },
    select: { id: true },
  });
  if (elsewhere) {
    throw conflict(
      `${e164} is already connected to another Purple Voice account. Disconnect it there first, or contact support.`,
    );
  }
}

export function asHttp(err: unknown): never {
  if (err instanceof TelephonyError) {
    throw new HttpError(err.status === 501 ? 501 : 400, err.message, 'telephony_error');
  }
  throw err;
}

export function numberInboundSetup(number: { id: string }, provider: TelephonyProvider) {
  if (provider !== 'EXOTEL') return null;
  return [{ label: 'Voicebot applet URL', url: inboundStreamUrl(provider, number.id) }];
}

export async function configureRouting(numberId: string) {
  const number = await prisma.phoneNumber.findUniqueOrThrow({
    where: { id: numberId },
    include: { telephonyAccount: true },
  });
  const adapter = adapterForAccount(number.telephonyAccount);
  try {
    const result = await adapter.configureInbound({
      e164: number.e164,
      providerNumberId: number.providerNumberId,
      numberId: number.id,
      inboundUrl: signedCallbackUrl(
        number.telephonyAccount.provider,
        'inbound',
        'numberId',
        number.id,
      ),
      statusUrl: signedCallbackUrl(
        number.telephonyAccount.provider,
        'status',
        'numberId',
        number.id,
      ),
      accountInboundUrl: signedCallbackUrl(
        number.telephonyAccount.provider,
        'inbound',
        'accountId',
        number.telephonyAccount.id,
      ),
      accountStatusUrl: signedCallbackUrl(
        number.telephonyAccount.provider,
        'status',
        'accountId',
        number.telephonyAccount.id,
      ),
      inboundStreamUrl: inboundStreamUrl(number.telephonyAccount.provider, number.id),
      existingAppId: number.providerAppId,
    });
    await prisma.phoneNumber.update({
      where: { id: number.id },
      data: {
        providerNumberId: result.providerNumberId ?? number.providerNumberId,
        providerAppId: 'appId' in result && result.appId ? result.appId : number.providerAppId,
        routingConfigured: adapter.mediaProtocol !== 'none',
        routingError:
          adapter.mediaProtocol === 'none' ? 'Provider call control not available yet' : null,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not configure routing';
    await prisma.phoneNumber.update({
      where: { id: number.id },
      data: { routingConfigured: false, routingError: message },
    });
  }
}
