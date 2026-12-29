import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  kycDetailsSchema,
  missingKycDocuments,
  NUMBER_FEE_CENTS,
  numberRequestStage,
} from '@pv/shared';
// vi.mock calls below are hoisted above these imports.
import { decryptBuffer, encryptBuffer } from '../src/lib/crypto';
import { cleanFileName, sniffDocument } from '../src/services/kyc';
import {
  closeCheckout,
  settleNumberFee,
  settlePaypalNumberFee,
  settleRazorpayNumberFee,
  settleStripeNumberFee,
} from '../src/services/number-fee';

const db = vi.hoisted(() => ({
  request: null as null | Record<string, unknown>,
  payments: new Map<string, Record<string, unknown>>(),
}));
const { noteOnTicket, notifySuperAdmins, expireCheckoutSession } = vi.hoisted(() => ({
  noteOnTicket: vi.fn(async (_ticketId: string | null, _body: string, _status?: string) => {}),
  notifySuperAdmins: vi.fn(async (_subject: string, _text: string, _path: string) => {}),
  expireCheckoutSession: vi.fn(async () => {}),
}));

vi.mock('../src/lib/prisma', () => {
  const tx = {
    payment: {
      createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
        const id = String(data[0]!.providerInvoiceId);
        if (db.payments.has(id)) return { count: 0 };
        db.payments.set(id, data[0]!);
        return { count: 1 };
      },
    },
    numberRequest: {
      findUnique: async () => db.request,
      findUniqueOrThrow: async () => db.request,
      updateMany: async ({ data }: { data: Record<string, unknown> }) => {
        if (db.request?.feeStatus !== 'UNPAID') return { count: 0 };
        db.request = { ...db.request, ...data };
        return { count: 1 };
      },
    },
  };
  return { prisma: { ...tx, $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) } };
});
vi.mock('../src/services/number-requests', () => ({
  noteOnTicket,
  notifySuperAdmins,
  requestTitle: () => 'Local number, Germany',
}));
vi.mock('../src/services/stripe', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  expireCheckoutSession,
}));

describe('number request stages', () => {
  const open = { status: 'OPEN', feeStatus: 'UNPAID' } as const;
  it('goes KYC, payment, review, ready', () => {
    expect(numberRequestStage(open, null)).toBe('NEEDS_KYC');
    expect(numberRequestStage(open, 'DRAFT')).toBe('NEEDS_KYC');
    expect(numberRequestStage(open, 'SUBMITTED')).toBe('NEEDS_PAYMENT');
    expect(numberRequestStage(open, 'APPROVED')).toBe('NEEDS_PAYMENT');
    const paid = { status: 'OPEN', feeStatus: 'PAID' } as const;
    expect(numberRequestStage(paid, 'SUBMITTED')).toBe('KYC_REVIEW');
    expect(numberRequestStage(paid, 'REJECTED')).toBe('NEEDS_KYC');
    expect(numberRequestStage(paid, 'APPROVED')).toBe('READY');
  });
  it('reports a closed request as it was closed', () => {
    expect(numberRequestStage({ status: 'DECLINED', feeStatus: 'PAID' }, 'APPROVED')).toBe(
      'DECLINED',
    );
  });
  it('charges $50', () => expect(NUMBER_FEE_CENTS).toBe(5000));
});

describe('KYC documents', () => {
  it('asks businesses for their registration too', () => {
    expect(missingKycDocuments('INDIVIDUAL', [{ kind: 'GOVERNMENT_ID' }])).toEqual([
      'PROOF_OF_ADDRESS',
    ]);
    expect(missingKycDocuments('BUSINESS', [])).toContain('BUSINESS_REGISTRATION');
    expect(
      missingKycDocuments('INDIVIDUAL', [{ kind: 'GOVERNMENT_ID' }, { kind: 'PROOF_OF_ADDRESS' }]),
    ).toEqual([]);
  });

  it('needs a registration number from businesses only', () => {
    const details = {
      entityType: 'INDIVIDUAL',
      legalName: 'Pat Doe',
      contactName: 'Pat Doe',
      country: 'DE',
      addressLine: 'Hauptstr. 1',
      city: 'Berlin',
    };
    expect(kycDetailsSchema.safeParse(details).success).toBe(true);
    expect(kycDetailsSchema.safeParse({ ...details, entityType: 'BUSINESS' }).success).toBe(false);
  });

  it('goes by the bytes, not the name', () => {
    expect(sniffDocument(Buffer.from('%PDF-1.7\n'))).toBe('application/pdf');
    expect(sniffDocument(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffDocument(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'))).toBe('image/png');
    expect(sniffDocument(Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1'))).toBe('image/webp');
    expect(sniffDocument(Buffer.from('<svg onload=alert(1)>'))).toBeNull();
    expect(sniffDocument(Buffer.from('RIFF\0\0\0\0WAVE', 'latin1'))).toBeNull();
    expect(sniffDocument(Buffer.alloc(0))).toBeNull();
  });

  it('strips paths and control characters from names', () => {
    expect(cleanFileName('../../etc/passwd')).toBe('passwd');
    expect(cleanFileName('C:\\scans\\Ausweis Müller.pdf')).toBe('Ausweis Müller.pdf');
    expect(cleanFileName('a"\r\nb.pdf')).toBe('ab.pdf');
    expect(cleanFileName('/')).toBe('document');
    expect(cleanFileName('x'.repeat(300) + '.pdf')).toHaveLength(120);
  });

  it('encrypts files and notices tampering', () => {
    const plain = Buffer.from('passport scan');
    const sealed = encryptBuffer(plain);
    expect(sealed.includes(plain)).toBe(false);
    expect(decryptBuffer(sealed).equals(plain)).toBe(true);
    sealed[sealed.length - 1]! ^= 1;
    expect(() => decryptBuffer(sealed)).toThrow();
  });
});

describe('number fee payments', () => {
  const pay = (paymentId: string) =>
    settleNumberFee('req_1', {
      gateway: 'STRIPE',
      paymentId,
      amountMinor: 5000,
      currency: 'usd',
      paidAt: new Date(),
    });

  beforeEach(() => {
    vi.clearAllMocks();
    db.payments.clear();
    db.request = {
      id: 'req_1',
      workspaceId: 'ws_1',
      ticketId: 't_1',
      status: 'OPEN',
      feeStatus: 'UNPAID',
      workspace: { name: 'Acme', kyc: { status: 'SUBMITTED' } },
    };
  });

  it('counts a payment once, however often it is reported', async () => {
    expect(await pay('pi_1')).toBe('paid');
    expect(await pay('pi_1')).toBe('already_paid');
    expect(db.payments.size).toBe(1);
    expect(db.request).toMatchObject({ feeStatus: 'PAID', feeReference: 'pi_1' });
    expect(noteOnTicket).toHaveBeenCalledTimes(1);
  });

  it('flags a second, different payment for a refund', async () => {
    await pay('pi_1');
    expect(await pay('pi_2')).toBe('duplicate');
    expect(db.request).toMatchObject({ feeReference: 'pi_1' });
    expect(notifySuperAdmins.mock.lastCall![0]).toContain('Refund needed');
  });

  it('flags a payment that arrives after the request was closed', async () => {
    db.request!.status = 'CANCELED';
    expect(await pay('pi_1')).toBe('paid');
    expect(notifySuperAdmins.mock.lastCall![0]).toContain('Refund needed');
  });

  it('ignores a request that no longer exists', async () => {
    db.request = null;
    expect(await pay('pi_1')).toBe('unknown');
    expect(db.payments.size).toBe(0);
  });

  it('reads Stripe sessions, and leaves unpaid and plan checkouts alone', async () => {
    const session = {
      id: 'cs_1',
      payment_status: 'paid',
      payment_intent: 'pi_9',
      amount_total: 5000,
      currency: 'usd',
      metadata: { numberRequestId: 'req_1' },
    } as unknown as Parameters<typeof settleStripeNumberFee>[0];
    expect(await settleStripeNumberFee({ ...session, payment_status: 'unpaid' })).toBe(false);
    expect(await settleStripeNumberFee({ ...session, metadata: {} } as typeof session)).toBe(false);
    expect(db.payments.size).toBe(0);
    expect(await settleStripeNumberFee(session)).toBe(true);
    expect(db.payments.get('pi_9')).toMatchObject({ amountCents: 5000, currency: 'usd' });
  });

  it('records Razorpay payments in rupees', async () => {
    const [order, payment] = [
      { id: 'order_1', status: 'paid', notes: { numberRequestId: 'req_1' } },
      { id: 'pay_1', amount: 425000, currency: 'INR', status: 'captured', created_at: 1767000000 },
    ] as unknown as Parameters<typeof settleRazorpayNumberFee>;
    // Razorpay sends [] for "no notes".
    expect(await settleRazorpayNumberFee({ ...order, notes: [] } as typeof order, payment)).toBe(
      false,
    );
    expect(await settleRazorpayNumberFee(order, payment)).toBe(true);
    expect(db.payments.get('pay_1')).toMatchObject({ amountCents: 425000, currency: 'inr' });
  });

  it('records completed PayPal captures only', async () => {
    const capture = {
      id: 'CAP1',
      status: 'PENDING',
      custom_id: 'req_1',
      amount: { value: '50.00', currency_code: 'USD' },
    } as unknown as Parameters<typeof settlePaypalNumberFee>[0];
    expect(await settlePaypalNumberFee(capture)).toBe(false);
    expect(await settlePaypalNumberFee({ ...capture, status: 'COMPLETED' })).toBe(true);
    expect(db.payments.get('CAP1')).toMatchObject({ amountCents: 5000, currency: 'usd' });
  });

  it('only closes a checkout that could still be paid', async () => {
    const request = {
      id: 'req_1',
      feeGateway: 'STRIPE',
      feeStatus: 'UNPAID',
      feeReference: 'cs_1',
    };
    type Req = Parameters<typeof closeCheckout>[0];
    await closeCheckout({ ...request, feeStatus: 'PAID', feeReference: 'pi_1' } as Req);
    expect(expireCheckoutSession).not.toHaveBeenCalled();
    await closeCheckout(request as Req);
    expect(expireCheckoutSession).toHaveBeenCalledWith('cs_1');
  });
});
