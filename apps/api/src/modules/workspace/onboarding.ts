import { Router, type Request } from 'express';
import {
  USE_CASES,
  workspaceProfileSchema,
  type UseCase,
  type WorkspaceProfileView,
} from '@pv/shared';
import { prisma } from '../../lib/prisma';
import { audit } from '../../lib/audit';
import { badRequest } from '../../lib/http-error';
import { wsId } from '../../middleware/workspace';

/** The setup wizard new customers go through, and the profile it fills in. */
export const onboardingRouter = Router();

async function profileFor(req: Request) {
  const ws = await prisma.workspace.findUniqueOrThrow({
    where: { id: wsId(req) },
    include: {
      users: { where: { role: 'SUBSCRIBER' }, orderBy: { createdAt: 'asc' }, take: 1 },
    },
  });
  // Staff acting for a customer see the customer's name, not their own.
  const name = req.actingAsStaff ? (ws.users[0]?.name ?? '') : req.user!.name;
  const profile: WorkspaceProfileView = {
    name,
    company: ws.name,
    phone: ws.phone,
    country: ws.country,
    timezone: ws.timezone,
    industry: ws.industry,
    useCase: USE_CASES.includes(ws.useCase as UseCase) ? (ws.useCase as UseCase) : null,
    website: ws.website,
  };
  return {
    profile,
    profileComplete: !!(ws.phone && ws.country && ws.industry && ws.useCase),
    onboardedAt: ws.onboardedAt?.toISOString() ?? null,
  };
}

onboardingRouter.get('/', async (req, res) => {
  res.json(await profileFor(req));
});

onboardingRouter.put('/profile', async (req, res) => {
  const input = workspaceProfileSchema.parse(req.body);
  const workspaceId = wsId(req);
  await prisma.workspace.update({
    where: { id: workspaceId },
    data: {
      name: input.company,
      phone: input.phone,
      country: input.country,
      timezone: input.timezone,
      industry: input.industry,
      useCase: input.useCase,
      website: input.website || null,
    },
  });
  if (!req.actingAsStaff) {
    await prisma.user.update({
      where: { id: req.user!.id },
      data: { name: input.name, timezone: input.timezone },
    });
    req.user!.name = input.name;
  }
  await audit(req, 'workspace.profile_updated', { entity: 'Workspace', entityId: workspaceId });
  res.json(await profileFor(req));
});

/** Leaves the wizard. The number steps can wait; the profile can't. */
onboardingRouter.post('/complete', async (req, res) => {
  const current = await profileFor(req);
  if (!current.profileComplete) throw badRequest('Fill in your profile first');
  if (!current.onboardedAt) {
    await prisma.workspace.update({
      where: { id: wsId(req) },
      data: { onboardedAt: new Date() },
    });
    await audit(req, 'workspace.onboarded', { entity: 'Workspace', entityId: wsId(req) });
  }
  res.json({ ok: true });
});
