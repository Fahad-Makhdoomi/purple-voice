'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Download, Eye, FileText } from 'lucide-react';
import { KYC_DOCUMENT_INFO, type KycDocumentView, type KycView } from '@pv/shared';
import { api, apiBlob } from '@/lib/api';
import { useApi } from '@/lib/use-api';
import { formatDate } from '@/lib/format';
import { ErrorNote, Loading, Modal, PageHeader, Section, useAction } from '@/components/ui';
import { Field } from '@/components/forms/Field';
import { KycBadge } from '@/components/admin/RequestBadges';
import { Details } from '@/components/onboarding/KycForm';

interface Review {
  kyc: KycView;
  workspace: {
    id: string;
    name: string;
    phone: string | null;
    website: string | null;
    industry: string | null;
  };
  openRequestId: string | null;
  reviewedBy: string | null;
}

export default function KycReviewPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const base = `/admin/super/kyc/${workspaceId}`;
  const { data, error, reload } = useApi<Review>(base);
  const [rejecting, setRejecting] = useState(false);
  const [preview, setPreview] = useState<{ url: string; name: string } | null>(null);
  const { busy, run } = useAction();

  // The picture lives in memory only while it's on screen.
  useEffect(() => {
    if (!preview) return;
    return () => URL.revokeObjectURL(preview.url);
  }, [preview]);

  if (error && !data) return <ErrorNote message={error.message} />;
  if (!data) return <Loading />;
  const { kyc, workspace } = data;

  const openDocument = (d: KycDocumentView) =>
    run(async () => {
      const url = URL.createObjectURL(await apiBlob(`${base}/documents/${d.id}`));
      if (d.mimeType.startsWith('image/')) return setPreview({ url, name: d.fileName });
      const a = document.createElement('a');
      a.href = url;
      a.download = d.fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    });
  const review = (body: { decision: 'APPROVE' } | { decision: 'REJECT'; reason: string }) =>
    run(
      async () => {
        await api(`${base}/review`, { body });
        setRejecting(false);
        await reload();
      },
      body.decision === 'APPROVE' ? 'Approved, and the customer was emailed' : 'Sent back',
    );

  return (
    <>
      <PageHeader
        title={workspace.name}
        back={{ href: '/admin/kyc', label: 'KYC review' }}
        description={<KycBadge status={kyc.status} />}
        actions={
          <>
            {data.openRequestId && (
              <Link
                href={`/admin/number-requests/${data.openRequestId}`}
                className="btn btn-secondary"
              >
                Number request
              </Link>
            )}
            {(kyc.status === 'SUBMITTED' || kyc.status === 'APPROVED') && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => setRejecting(true)}
              >
                {kyc.status === 'APPROVED' ? 'Ask for new documents' : 'Send back'}
              </button>
            )}
            {kyc.status === 'SUBMITTED' && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => review({ decision: 'APPROVE' })}
              >
                Approve
              </button>
            )}
          </>
        }
      />
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Section title="Details" description={`Sent ${formatDate(kyc.submittedAt)}`}>
          <Details kyc={kyc} />
          <dl className="mt-5 grid gap-x-6 gap-y-4 border-t border-line pt-5 text-sm sm:grid-cols-2">
            {(
              [
                ['Contact phone', workspace.phone],
                ['Website', workspace.website],
                ['Industry', workspace.industry],
              ] as const
            )
              .filter(([, v]) => v)
              .map(([label, value]) => (
                <div key={label}>
                  <dt className="text-muted">{label}</dt>
                  <dd className="mt-0.5 break-words font-medium">{value}</dd>
                </div>
              ))}
          </dl>
          {kyc.reviewedAt && kyc.status !== 'SUBMITTED' && (
            <p className="mt-5 border-t border-line pt-4 text-sm text-muted">
              {kyc.status === 'APPROVED' ? 'Approved' : 'Sent back'} on {formatDate(kyc.reviewedAt)}
              {data.reviewedBy ? ` by ${data.reviewedBy}` : ''}
              {kyc.rejectionReason ? `: ${kyc.rejectionReason}` : ''}
            </p>
          )}
        </Section>
        <Section title="Documents">
          {kyc.documents.length === 0 ? (
            <p className="text-sm text-muted">No documents.</p>
          ) : (
            <ul className="space-y-3">
              {kyc.documents.map((d) => {
                const image = d.mimeType.startsWith('image/');
                return (
                  <li
                    key={d.id}
                    className="flex items-center gap-3 rounded-lg border border-line p-3"
                  >
                    <FileText size={18} className="shrink-0 text-brand-700" aria-hidden="true" />
                    <div className="min-w-0 flex-1 text-sm">
                      <p className="font-semibold">{KYC_DOCUMENT_INFO[d.kind].label}</p>
                      <p className="truncate text-muted">{d.fileName}</p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={busy}
                      onClick={() => openDocument(d)}
                    >
                      {image ? (
                        <Eye size={14} aria-hidden="true" />
                      ) : (
                        <Download size={14} aria-hidden="true" />
                      )}
                      {image ? 'View' : 'Download'}
                      <span className="sr-only"> {d.fileName}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
      </div>

      <Modal
        open={!!preview}
        onClose={() => setPreview(null)}
        title={preview?.name ?? 'Document'}
        size="lg"
      >
        {preview && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview.url} alt={preview.name} className="mx-auto max-h-[70vh] w-auto" />
        )}
      </Modal>
      <Modal open={rejecting} onClose={() => setRejecting(false)} title="Send back to the customer">
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            const reason = String(new FormData(e.currentTarget).get('reason') ?? '');
            void review({ decision: 'REJECT', reason });
          }}
        >
          <Field
            id="reason"
            label="What needs to change?"
            help="The customer sees this, fixes it and submits again."
          >
            <textarea
              id="reason"
              name="reason"
              className="textarea"
              required
              minLength={5}
              maxLength={1000}
              placeholder="e.g. The ID has expired. Please upload a valid one."
            />
          </Field>
          <button className="btn btn-primary" disabled={busy}>
            Send back
          </button>
        </form>
      </Modal>
    </>
  );
}
