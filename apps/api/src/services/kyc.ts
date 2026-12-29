import { randomBytes } from 'node:crypto';
import type { KycDocument, KycProfile } from '@prisma/client';
import {
  KYC_MAX_DOCUMENTS,
  kycEditable,
  type KycDocumentKind,
  type KycDocumentView,
  type KycView,
} from '@pv/shared';
import { env } from '../config/env';
import { decryptBuffer, encryptBuffer } from '../lib/crypto';
import { badRequest, conflict } from '../lib/http-error';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import { createPrivateStore } from './private-store';

/**
 * KYC documents: identity papers, so the bytes are encrypted before they are
 * stored, storage is private (private-store.ts), and only the workspace itself
 * and super admins can read them back through the API.
 */
const store = createPrivateStore({
  localPath: env.KYC_LOCAL_PATH,
  s3Prefix: 'kyc/',
  contentType: 'application/octet-stream',
});

/** What a file really is, from its first bytes; null if it isn't a type we accept. */
export function sniffDocument(buf: Buffer): string | null {
  const ascii = (from: number, to: number) => buf.subarray(from, to).toString('latin1');
  if (ascii(0, 5) === '%PDF-') return 'application/pdf';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** The name shown in lists and used for downloads: no paths or control characters. */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const safe = base.replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '').trim();
  return safe.slice(-120) || 'document';
}

export function documentView(d: KycDocument): KycDocumentView {
  return {
    id: d.id,
    kind: d.kind,
    fileName: d.fileName,
    mimeType: d.mimeType,
    sizeBytes: d.sizeBytes,
    createdAt: d.createdAt.toISOString(),
  };
}

export function kycView(profile: (KycProfile & { documents: KycDocument[] }) | null): KycView {
  return {
    status: profile?.status ?? 'DRAFT',
    details: profile && {
      entityType: profile.entityType,
      legalName: profile.legalName,
      registrationNumber: profile.registrationNumber,
      contactName: profile.contactName,
      country: profile.country,
      addressLine: profile.addressLine,
      city: profile.city,
      region: profile.region,
      postalCode: profile.postalCode,
    },
    documents: profile?.documents.map(documentView) ?? [],
    rejectionReason: profile?.rejectionReason ?? null,
    submittedAt: profile?.submittedAt?.toISOString() ?? null,
    reviewedAt: profile?.reviewedAt?.toISOString() ?? null,
  };
}

export async function getKyc(workspaceId: string): Promise<KycView> {
  return kycView(
    await prisma.kycProfile.findUnique({
      where: { workspaceId },
      include: { documents: { orderBy: { createdAt: 'asc' } } },
    }),
  );
}

export async function kycStatusOf(workspaceId: string) {
  const row = await prisma.kycProfile.findUnique({
    where: { workspaceId },
    select: { status: true },
  });
  return row?.status ?? null;
}

const LOCKED = 'Your verification has been submitted, so it can’t be changed right now.';

export async function addKycDocument(input: {
  workspaceId: string;
  kind: KycDocumentKind;
  fileName: string;
  body: Buffer;
}): Promise<KycDocument> {
  const mimeType = sniffDocument(input.body);
  if (!mimeType) throw badRequest('Upload a PDF, JPG, PNG or WebP file');

  const key = `${input.workspaceId}/${randomBytes(16).toString('hex')}`;
  await store.put(key, encryptBuffer(input.body));
  try {
    return await prisma.$transaction(async (tx) => {
      // Locked, so a document can't slip in after the check was submitted.
      const [profile] = await tx.$queryRaw<Array<Pick<KycProfile, 'id' | 'status'>>>`
        SELECT id, status FROM "KycProfile" WHERE "workspaceId" = ${input.workspaceId} FOR UPDATE`;
      if (!profile) throw badRequest('Save your details first, then add documents');
      if (!kycEditable(profile.status)) throw conflict(LOCKED);
      if ((await tx.kycDocument.count({ where: { profileId: profile.id } })) >= KYC_MAX_DOCUMENTS)
        throw badRequest(`You can add up to ${KYC_MAX_DOCUMENTS} documents`);
      return tx.kycDocument.create({
        data: {
          profileId: profile.id,
          kind: input.kind,
          fileName: cleanFileName(input.fileName),
          mimeType,
          sizeBytes: input.body.length,
          storageKey: key,
        },
      });
    });
  } catch (err) {
    await store.remove(key).catch(() => undefined);
    throw err;
  }
}

/** False when there is no such document. */
export async function removeKycDocument(workspaceId: string, id: string): Promise<boolean> {
  const doc = await prisma.$transaction(async (tx) => {
    const [profile] = await tx.$queryRaw<Array<Pick<KycProfile, 'id' | 'status'>>>`
      SELECT id, status FROM "KycProfile" WHERE "workspaceId" = ${workspaceId} FOR UPDATE`;
    const found =
      profile && (await tx.kycDocument.findFirst({ where: { id, profileId: profile.id } }));
    if (!found) return null;
    if (!kycEditable(profile.status)) throw conflict(LOCKED);
    return tx.kycDocument.delete({ where: { id } });
  });
  if (!doc) return false;
  await store
    .remove(doc.storageKey)
    .catch((err) => logger.error({ err, key: doc.storageKey }, 'Could not delete KYC file'));
  return true;
}

export async function readKycDocument(doc: Pick<KycDocument, 'storageKey'>) {
  const sealed = await store.get(doc.storageKey);
  return sealed && decryptBuffer(sealed);
}

/** Deletes every KYC file of a workspace (account deletion). */
export async function deleteWorkspaceKycFiles(workspaceId: string): Promise<void> {
  await store.removeWorkspace(workspaceId);
}
