import { Router, type Response } from 'express';
import multer from 'multer';
import {
  KYC_MAX_FILE_MB,
  kycDetailsSchema,
  kycDocumentKindSchema,
  kycEditable,
  kycSubmitSchema,
  missingKycDocuments,
  KYC_DOCUMENT_INFO,
} from '@pv/shared';
import type { KycDocument } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { audit } from '../../lib/audit';
import { badRequest, conflict, forbidden, notFound } from '../../lib/http-error';
import { wsId } from '../../middleware/workspace';
import { kycUploadLimiter } from '../../middleware/rate-limit';
import {
  addKycDocument,
  documentView,
  getKyc,
  readKycDocument,
  removeKycDocument,
} from '../../services/kyc';
import { noteOnOpenRequest, notifySuperAdmins } from '../../services/number-requests';

/** The customer's side of the identity check; super admins review it in modules/admin/numbers.ts. */
export const kycRouter = Router();

// Identity documents: staff helping a customer need to be super admins to see them.
kycRouter.use((req, _res, next) => {
  if (req.actingAsStaff && req.user!.role !== 'SUPER_ADMIN')
    throw forbidden('Only a super admin can open a customer’s verification documents');
  next();
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: KYC_MAX_FILE_MB * 1024 * 1024, files: 1, fields: 5, fieldSize: 2000 },
  // Browsers send the name as UTF-8; multer reads it as latin1 unless told.
  defParamCharset: 'utf8',
});

kycRouter.get('/', async (req, res) => {
  res.json({ kyc: await getKyc(wsId(req)) });
});

kycRouter.put('/', async (req, res) => {
  const input = kycDetailsSchema.parse(req.body);
  const workspaceId = wsId(req);
  const data = {
    entityType: input.entityType,
    legalName: input.legalName,
    registrationNumber: input.registrationNumber || null,
    contactName: input.contactName,
    country: input.country,
    addressLine: input.addressLine,
    city: input.city,
    region: input.region || null,
    postalCode: input.postalCode || null,
  };
  const updated = await prisma.kycProfile.updateMany({
    where: { workspaceId, status: { in: ['DRAFT', 'REJECTED'] } },
    data,
  });
  if (!updated.count) {
    if (await prisma.kycProfile.findUnique({ where: { workspaceId }, select: { id: true } }))
      throw conflict('Your verification has been submitted, so it can’t be changed right now.');
    await prisma.kycProfile.create({ data: { workspaceId, ...data } });
  }
  await audit(req, 'kyc.details_saved', { entity: 'KycProfile' });
  res.json({ kyc: await getKyc(workspaceId) });
});

kycRouter.post('/documents', kycUploadLimiter, upload.single('file'), async (req, res) => {
  if (!req.file?.buffer.length) throw badRequest('Choose a file');
  const kind = kycDocumentKindSchema.parse(req.body.kind);
  const doc = await addKycDocument({
    workspaceId: wsId(req),
    kind,
    fileName: req.file.originalname,
    body: req.file.buffer,
  });
  await audit(req, 'kyc.document_added', {
    entity: 'KycDocument',
    entityId: doc.id,
    meta: { kind },
  });
  res.status(201).json({ document: documentView(doc) });
});

kycRouter.delete('/documents/:id', async (req, res) => {
  if (!(await removeKycDocument(wsId(req), req.params.id))) throw notFound('Document');
  await audit(req, 'kyc.document_removed', { entity: 'KycDocument', entityId: req.params.id });
  res.json({ ok: true });
});

/** Shared with the review screen. */
export async function sendKycDocument(res: Response, doc: KycDocument | null) {
  const body = doc && (await readKycDocument(doc));
  if (!doc || !body) throw notFound('Document');
  res
    .type(doc.mimeType)
    .setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(doc.fileName)}`,
    )
    .setHeader('Cache-Control', 'private, no-store')
    .setHeader('X-Content-Type-Options', 'nosniff')
    .send(body);
}

kycRouter.get('/documents/:id', async (req, res) => {
  await sendKycDocument(
    res,
    await prisma.kycDocument.findFirst({
      where: { id: req.params.id, profile: { workspaceId: wsId(req) } },
    }),
  );
});

kycRouter.post('/submit', async (req, res) => {
  kycSubmitSchema.parse(req.body);
  const workspaceId = wsId(req);
  const kyc = await getKyc(workspaceId);
  if (!kyc.details) throw badRequest('Fill in your details first');
  if (!kycEditable(kyc.status)) throw conflict('Your verification has already been submitted');
  const missing = missingKycDocuments(kyc.details.entityType, kyc.documents);
  if (missing.length)
    throw badRequest(`Still needed: ${missing.map((k) => KYC_DOCUMENT_INFO[k].label).join(', ')}`);

  const submitted = await prisma.kycProfile.updateMany({
    where: { workspaceId, status: { in: ['DRAFT', 'REJECTED'] } },
    data: { status: 'SUBMITTED', submittedAt: new Date(), rejectionReason: null },
  });
  if (!submitted.count) throw conflict('Your verification has already been submitted');
  await audit(req, 'kyc.submitted', { entity: 'KycProfile' });
  await noteOnOpenRequest(workspaceId, 'Verification documents were submitted for review.');
  const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
  void notifySuperAdmins(
    `Verification to review: ${ws.name}`,
    `${ws.name} submitted their verification (KYC) documents.`,
    `/admin/kyc/${workspaceId}`,
  );
  res.json({ kyc: await getKyc(workspaceId) });
});
