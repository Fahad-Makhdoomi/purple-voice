-- CreateEnum
CREATE TYPE "KycStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "KycEntityType" AS ENUM ('BUSINESS', 'INDIVIDUAL');

-- CreateEnum
CREATE TYPE "KycDocumentKind" AS ENUM ('GOVERNMENT_ID', 'PROOF_OF_ADDRESS', 'BUSINESS_REGISTRATION', 'OTHER');

-- CreateEnum
CREATE TYPE "NumberType" AS ENUM ('LOCAL', 'MOBILE', 'TOLL_FREE');

-- CreateEnum
CREATE TYPE "NumberRequestStatus" AS ENUM ('OPEN', 'ASSIGNED', 'DECLINED', 'CANCELED');

-- CreateEnum
CREATE TYPE "NumberFeeStatus" AS ENUM ('UNPAID', 'PAID', 'REFUNDED');

-- AlterTable
ALTER TABLE "PhoneNumber" ADD COLUMN     "managed" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "country" TEXT,
ADD COLUMN     "industry" TEXT,
ADD COLUMN     "onboardedAt" TIMESTAMP(3),
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "useCase" TEXT,
ADD COLUMN     "website" TEXT;

-- CreateTable
CREATE TABLE "KycProfile" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "status" "KycStatus" NOT NULL DEFAULT 'DRAFT',
    "entityType" "KycEntityType" NOT NULL,
    "legalName" TEXT NOT NULL,
    "registrationNumber" TEXT,
    "contactName" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "addressLine" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "region" TEXT,
    "postalCode" TEXT,
    "rejectionReason" TEXT,
    "submittedAt" TIMESTAMP(3),
    "reviewedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KycProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KycDocument" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "kind" "KycDocumentKind" NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KycDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NumberRequest" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "openKey" TEXT,
    "ticketId" TEXT,
    "status" "NumberRequestStatus" NOT NULL DEFAULT 'OPEN',
    "country" TEXT NOT NULL,
    "numberType" "NumberType" NOT NULL DEFAULT 'LOCAL',
    "areaPreference" TEXT,
    "purpose" TEXT NOT NULL,
    "feeCents" INTEGER NOT NULL,
    "feeStatus" "NumberFeeStatus" NOT NULL DEFAULT 'UNPAID',
    "feePaidAt" TIMESTAMP(3),
    "feeGateway" "PaymentGateway",
    "feeReference" TEXT,
    "phoneNumberId" TEXT,
    "assignedE164" TEXT,
    "declineReason" TEXT,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NumberRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "KycProfile_workspaceId_key" ON "KycProfile"("workspaceId");

-- CreateIndex
CREATE INDEX "KycProfile_status_submittedAt_idx" ON "KycProfile"("status", "submittedAt");

-- CreateIndex
CREATE UNIQUE INDEX "KycDocument_storageKey_key" ON "KycDocument"("storageKey");

-- CreateIndex
CREATE INDEX "KycDocument_profileId_idx" ON "KycDocument"("profileId");

-- CreateIndex
CREATE UNIQUE INDEX "NumberRequest_openKey_key" ON "NumberRequest"("openKey");

-- CreateIndex
CREATE UNIQUE INDEX "NumberRequest_ticketId_key" ON "NumberRequest"("ticketId");

-- CreateIndex
CREATE UNIQUE INDEX "NumberRequest_phoneNumberId_key" ON "NumberRequest"("phoneNumberId");

-- CreateIndex
CREATE INDEX "NumberRequest_status_createdAt_idx" ON "NumberRequest"("status", "createdAt");

-- CreateIndex
CREATE INDEX "NumberRequest_workspaceId_idx" ON "NumberRequest"("workspaceId");

-- AddForeignKey
ALTER TABLE "KycProfile" ADD CONSTRAINT "KycProfile_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KycProfile" ADD CONSTRAINT "KycProfile_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KycDocument" ADD CONSTRAINT "KycDocument_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "KycProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NumberRequest" ADD CONSTRAINT "NumberRequest_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NumberRequest" ADD CONSTRAINT "NumberRequest_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NumberRequest" ADD CONSTRAINT "NumberRequest_phoneNumberId_fkey" FOREIGN KEY ("phoneNumberId") REFERENCES "PhoneNumber"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NumberRequest" ADD CONSTRAINT "NumberRequest_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Workspaces from before the setup wizard are already set up.
UPDATE "Workspace" SET "onboardedAt" = CURRENT_TIMESTAMP;
