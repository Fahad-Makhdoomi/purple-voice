import {
  KYC_STATUS_LABELS,
  NUMBER_REQUEST_STAGE_LABELS,
  type KycStatus,
  type NumberRequestStage,
} from '@pv/shared';

const KYC_TONE: Record<KycStatus, string> = {
  DRAFT: 'badge-neutral',
  SUBMITTED: 'badge-brand',
  APPROVED: 'badge-success',
  REJECTED: 'badge-warning',
};
const STAGE_TONE: Record<NumberRequestStage, string> = {
  NEEDS_KYC: 'badge-neutral',
  NEEDS_PAYMENT: 'badge-neutral',
  KYC_REVIEW: 'badge-brand',
  READY: 'badge-brand',
  ASSIGNED: 'badge-success',
  DECLINED: 'badge-danger',
  CANCELED: 'badge-neutral',
};

export function KycBadge({ status }: { status: KycStatus | null }) {
  const s = status ?? 'DRAFT';
  return <span className={`badge ${KYC_TONE[s]}`}>{KYC_STATUS_LABELS[s]}</span>;
}

export function StageBadge({ stage }: { stage: NumberRequestStage }) {
  return <span className={`badge ${STAGE_TONE[stage]}`}>{NUMBER_REQUEST_STAGE_LABELS[stage]}</span>;
}

/** A fee that was paid for a number we never issued. */
export const refundDue = (r: { stage: NumberRequestStage; feeStatus: string }) =>
  r.feeStatus === 'PAID' && (r.stage === 'DECLINED' || r.stage === 'CANCELED');
