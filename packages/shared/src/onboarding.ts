import { z } from 'zod';
import { TELEPHONY_PROVIDERS } from './enums';

/**
 * Setting up a new workspace: the profile wizard, requesting a phone number
 * from Purple Voice, and the identity check (KYC) carriers require first.
 *
 * A number request opens a support ticket. Once its one-time fee is paid and
 * the workspace's KYC is approved, a super admin assigns a number to it from
 * the platform's own carrier accounts (Super admin → Number requests).
 */

/** ISO 3166-1 alpha-2. Names come from Intl.DisplayNames in the browser. */
export const COUNTRY_CODES =
  'AD AE AF AG AI AL AM AO AR AS AT AU AW AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CK CL CM CN CO CR CU CV CW CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NG NI NL NO NP NR NZ OM PA PE PF PG PH PK PL PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WS XK YE YT ZA ZM ZW'.split(
    ' ',
  );

const country = z
  .string()
  .trim()
  .toUpperCase()
  .refine((c) => COUNTRY_CODES.includes(c), 'Choose a country');

const phone = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{6,14}$/, 'Use international format, e.g. +14155550123');

// ── Profile ─────────────────────────────────────────────────────────────────

export const INDUSTRIES = [
  'Real estate',
  'Healthcare',
  'Financial services',
  'Insurance',
  'Education',
  'E-commerce and retail',
  'Software and technology',
  'Home services',
  'Travel and hospitality',
  'Recruitment',
  'Marketing agency',
  'Other',
] as const;

export const USE_CASES = ['OUTBOUND_SALES', 'INBOUND_SUPPORT', 'APPOINTMENTS', 'OTHER'] as const;
export type UseCase = (typeof USE_CASES)[number];
export const USE_CASE_LABELS: Record<UseCase, string> = {
  OUTBOUND_SALES: 'Calling leads and customers',
  INBOUND_SUPPORT: 'Answering incoming calls',
  APPOINTMENTS: 'Booking appointments',
  OTHER: 'Something else',
};

export const workspaceProfileSchema = z.object({
  name: z.string().trim().min(2, 'Enter your name').max(120),
  company: z.string().trim().min(2, 'Enter your company name').max(160),
  phone,
  country,
  timezone: z.string().trim().min(1, 'Choose a time zone').max(64),
  industry: z.enum(INDUSTRIES, { error: 'Choose an industry' }),
  useCase: z.enum(USE_CASES, { error: 'Choose what your agents will do' }),
  website: z
    .string()
    .trim()
    .max(300)
    .transform((v) => (v && !/^https?:\/\//i.test(v) ? `https://${v}` : v))
    .refine((v) => !v || /^https?:\/\/[^\s/]+\.[^\s/]+/i.test(v), 'Enter a valid website address')
    .optional(),
});
export type WorkspaceProfileInput = z.infer<typeof workspaceProfileSchema>;

export interface WorkspaceProfileView {
  name: string;
  company: string;
  phone: string | null;
  country: string | null;
  timezone: string;
  industry: string | null;
  useCase: UseCase | null;
  website: string | null;
}

// ── KYC ─────────────────────────────────────────────────────────────────────

/**
 * DRAFT: being filled in. SUBMITTED: waiting for a super admin.
 * REJECTED: sent back with a reason; the customer fixes it and submits again.
 */
export const KYC_STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED'] as const;
export type KycStatus = (typeof KYC_STATUSES)[number];
export const KYC_STATUS_LABELS: Record<KycStatus, string> = {
  DRAFT: 'Not submitted',
  SUBMITTED: 'In review',
  APPROVED: 'Verified',
  REJECTED: 'Changes needed',
};

export const KYC_ENTITY_TYPES = ['BUSINESS', 'INDIVIDUAL'] as const;
export type KycEntityType = (typeof KYC_ENTITY_TYPES)[number];

export const KYC_DOCUMENT_KINDS = [
  'GOVERNMENT_ID',
  'PROOF_OF_ADDRESS',
  'BUSINESS_REGISTRATION',
  'OTHER',
] as const;
export type KycDocumentKind = (typeof KYC_DOCUMENT_KINDS)[number];
export const KYC_DOCUMENT_INFO: Record<KycDocumentKind, { label: string; help: string }> = {
  GOVERNMENT_ID: {
    label: 'Government photo ID',
    help: 'Passport, national ID card or driving licence of the account holder or an authorised signatory.',
  },
  PROOF_OF_ADDRESS: {
    label: 'Proof of address',
    help: 'Utility bill, bank statement or lease from the last 3 months showing the address above.',
  },
  BUSINESS_REGISTRATION: {
    label: 'Business registration',
    help: 'Certificate of incorporation, trade licence, or tax registration (GST, VAT or EIN letter).',
  },
  OTHER: {
    label: 'Anything else',
    help: 'Only if our team asked for it, e.g. a letter of authorisation.',
  },
};

/** Documents that must be uploaded before the check can be submitted. */
export function requiredKycDocuments(entityType: KycEntityType): KycDocumentKind[] {
  return entityType === 'BUSINESS'
    ? ['GOVERNMENT_ID', 'PROOF_OF_ADDRESS', 'BUSINESS_REGISTRATION']
    : ['GOVERNMENT_ID', 'PROOF_OF_ADDRESS'];
}

export function missingKycDocuments(
  entityType: KycEntityType,
  uploaded: ReadonlyArray<{ kind: KycDocumentKind }>,
): KycDocumentKind[] {
  return requiredKycDocuments(entityType).filter((k) => !uploaded.some((d) => d.kind === k));
}

export const KYC_MAX_FILE_MB = 8;
export const KYC_MAX_DOCUMENTS = 10;
export const KYC_ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp';

/** Customers may edit their details and documents only while it is theirs to act on. */
export function kycEditable(status: KycStatus): boolean {
  return status === 'DRAFT' || status === 'REJECTED';
}

export const kycDetailsSchema = z
  .object({
    entityType: z.enum(KYC_ENTITY_TYPES),
    /** The company's registered name, or the person's full name as on their ID. */
    legalName: z.string().trim().min(2, 'Enter the legal name').max(200),
    registrationNumber: z.string().trim().max(80).optional(),
    /** The person our team can ask about the documents. */
    contactName: z.string().trim().min(2, 'Enter a contact name').max(120),
    country,
    addressLine: z.string().trim().min(4, 'Enter the street address').max(300),
    city: z.string().trim().min(1, 'Enter the city').max(120),
    region: z.string().trim().max(120).optional(),
    postalCode: z.string().trim().max(20).optional(),
  })
  .refine((v) => v.entityType !== 'BUSINESS' || !!v.registrationNumber, {
    path: ['registrationNumber'],
    message: 'Enter the company registration or tax number',
  });
export type KycDetailsInput = z.infer<typeof kycDetailsSchema>;

export const kycSubmitSchema = z.object({
  /** "These details are true and may be shared with the carrier." */
  declaration: z.literal(true, { error: 'Confirm the declaration to submit' }),
});

export const kycDocumentKindSchema = z.enum(KYC_DOCUMENT_KINDS, {
  error: 'Choose what this document is',
});

export const kycReviewSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('APPROVE') }),
  z.object({
    decision: z.literal('REJECT'),
    /** Shown to the customer. */
    reason: z.string().trim().min(5, 'Tell the customer what to fix').max(1000),
  }),
]);

export interface KycDocumentView {
  id: string;
  kind: KycDocumentKind;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface KycView {
  status: KycStatus;
  details: {
    entityType: KycEntityType;
    legalName: string;
    registrationNumber: string | null;
    contactName: string;
    country: string;
    addressLine: string;
    city: string;
    region: string | null;
    postalCode: string | null;
  } | null;
  documents: KycDocumentView[];
  rejectionReason: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
}

// ── Number requests ─────────────────────────────────────────────────────────

/** One-time fee for issuing a phone number, in US cents. */
export const NUMBER_FEE_CENTS = 5000;

export const NUMBER_TYPES = ['LOCAL', 'MOBILE', 'TOLL_FREE'] as const;
export type NumberType = (typeof NUMBER_TYPES)[number];
export const NUMBER_TYPE_LABELS: Record<NumberType, string> = {
  LOCAL: 'Local',
  MOBILE: 'Mobile',
  TOLL_FREE: 'Toll-free',
};

export const NUMBER_REQUEST_STATUSES = ['OPEN', 'ASSIGNED', 'DECLINED', 'CANCELED'] as const;
export type NumberRequestStatus = (typeof NUMBER_REQUEST_STATUSES)[number];

export const NUMBER_FEE_STATUSES = ['UNPAID', 'PAID', 'REFUNDED'] as const;
export type NumberFeeStatus = (typeof NUMBER_FEE_STATUSES)[number];

/** Where a request stands, worked out from its status, the fee and the KYC. */
export type NumberRequestStage =
  'NEEDS_KYC' | 'NEEDS_PAYMENT' | 'KYC_REVIEW' | 'READY' | 'ASSIGNED' | 'DECLINED' | 'CANCELED';

export const NUMBER_REQUEST_STAGE_LABELS: Record<NumberRequestStage, string> = {
  NEEDS_KYC: 'Verification needed',
  NEEDS_PAYMENT: 'Payment needed',
  KYC_REVIEW: 'Verification in review',
  READY: 'Ready to assign',
  ASSIGNED: 'Number assigned',
  DECLINED: 'Declined',
  CANCELED: 'Canceled',
};

export function numberRequestStage(
  request: { status: NumberRequestStatus; feeStatus: NumberFeeStatus },
  kyc: KycStatus | null,
): NumberRequestStage {
  if (request.status !== 'OPEN') return request.status;
  if (!kyc || kycEditable(kyc)) return 'NEEDS_KYC';
  if (request.feeStatus !== 'PAID') return 'NEEDS_PAYMENT';
  return kyc === 'APPROVED' ? 'READY' : 'KYC_REVIEW';
}

export const numberRequestSchema = z.object({
  country,
  numberType: z.enum(NUMBER_TYPES).default('LOCAL'),
  /** City or area code, if they care. */
  areaPreference: z.string().trim().max(120).optional(),
  /** What the number is for; carriers ask. */
  purpose: z.string().trim().min(10, 'Tell us in a sentence what the number is for').max(1000),
});
export type NumberRequestInput = z.infer<typeof numberRequestSchema>;

export const numberFeeCheckoutSchema = z.object({
  gateway: z.enum(['STRIPE', 'RAZORPAY', 'PAYPAL']).optional(),
  /** The page the payment gateway sends the customer back to. */
  returnTo: z.enum(['setup', 'numbers']).default('numbers'),
});

export const assignNumberSchema = z.object({
  telephonyAccountId: z.string().min(1, 'Choose a carrier account'),
  e164: phone,
  providerNumberId: z.string().trim().max(120).optional(),
  friendlyName: z.string().trim().max(80).optional(),
});

export const declineNumberRequestSchema = z.object({
  /** Shown to the customer. */
  reason: z.string().trim().min(5, 'Tell the customer why').max(1000),
});

export interface NumberRequestView {
  id: string;
  ticketId: string | null;
  status: NumberRequestStatus;
  stage: NumberRequestStage;
  country: string;
  numberType: NumberType;
  areaPreference: string | null;
  purpose: string;
  feeCents: number;
  feeStatus: NumberFeeStatus;
  feePaidAt: string | null;
  declineReason: string | null;
  /** The number that was assigned. */
  e164: string | null;
  createdAt: string;
  closedAt: string | null;
}

/** A way to pay the one-time fee, with the rupee amount when Razorpay charges it. */
export interface NumberFeeOption {
  gateway: 'STRIPE' | 'RAZORPAY' | 'PAYPAL';
  label: string;
  methods: string;
  amountInrPaise: number | null;
}

/** GET /api/app/number-requests */
export interface NumberRequestsResponse {
  requests: NumberRequestView[];
  kycStatus: KycStatus | null;
  feeCents: number;
  feeOptions: NumberFeeOption[];
  billingMode: 'live' | 'dev' | 'unavailable';
}

/** One of the platform's carrier accounts, to assign a number from. */
export interface PlatformCarrierView {
  id: string;
  provider: (typeof TELEPHONY_PROVIDERS)[number];
  label: string | null;
  publicId: string;
}
