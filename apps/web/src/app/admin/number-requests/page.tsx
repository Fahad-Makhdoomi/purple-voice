'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { NumberRequestStatus, NumberRequestView } from '@pv/shared';
import { useApi } from '@/lib/use-api';
import { ErrorNote, Loading, PageHeader, Tabs } from '@/components/ui';
import { StageBadge, refundDue } from '@/components/admin/RequestBadges';
import { requestSummary } from '@/components/onboarding/RequestTracker';
import { formatMoney, formatRelative, humanize } from '@/lib/format';

type Row = NumberRequestView & { workspace: { id: string; name: string } };
type Filter = NumberRequestStatus | 'ALL';

export default function NumberRequestsPage() {
  const [filter, setFilter] = useState<Filter>('OPEN');
  const { data, error } = useApi<{ requests: Row[] }>(
    `/admin/super/number-requests${filter === 'ALL' ? '' : `?status=${filter}`}`,
  );
  return (
    <>
      <PageHeader
        title="Number requests"
        description="Customers asking for a phone number. Once the fee is paid and their KYC is approved, assign one from our carrier accounts."
      />
      <div className="mb-4">
        <Tabs<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'OPEN', label: 'Open' },
            { value: 'ASSIGNED', label: 'Assigned' },
            { value: 'DECLINED', label: 'Declined' },
            { value: 'CANCELED', label: 'Canceled' },
            { value: 'ALL', label: 'All' },
          ]}
        />
      </div>
      {error ? (
        <ErrorNote message={error.message} />
      ) : !data ? (
        <Loading />
      ) : data.requests.length === 0 ? (
        <p className="card card-pad text-center text-muted">No requests here.</p>
      ) : (
        <div className="card overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Customer</th>
                <th scope="col">Request</th>
                <th scope="col">Fee</th>
                <th scope="col">Status</th>
                <th scope="col">Requested</th>
              </tr>
            </thead>
            <tbody>
              {data.requests.map((r) => (
                <tr key={r.id}>
                  <td>
                    <Link
                      href={`/admin/number-requests/${r.id}`}
                      className="font-semibold hover:text-brand-700"
                    >
                      {r.workspace.name}
                    </Link>
                  </td>
                  <td className="text-ink-soft">
                    {requestSummary(r)}
                    {r.e164 && <p className="num text-xs text-muted">{r.e164}</p>}
                  </td>
                  <td>
                    <span className="num">{formatMoney(r.feeCents)}</span>
                    <p className="text-xs text-muted">
                      {refundDue(r) ? 'Refund due' : humanize(r.feeStatus)}
                    </p>
                  </td>
                  <td>
                    <StageBadge stage={r.stage} />
                  </td>
                  <td className="text-muted">{formatRelative(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
