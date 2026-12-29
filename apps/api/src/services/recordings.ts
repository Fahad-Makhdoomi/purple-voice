import { randomBytes } from 'node:crypto';
import { env } from '../config/env';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import { getEntitlements } from './entitlements';
import { createPrivateStore } from './private-store';

/**
 * Call recordings. Unlike uploaded media they are private (private-store.ts):
 * only the API streams them, to people signed in to the call's workspace.
 *
 * `Call.recordingUrl` holds the storage key, e.g. `<workspaceId>/<callId>-<random>.wav`.
 */
const store = createPrivateStore({
  localPath: env.RECORDINGS_LOCAL_PATH,
  s3Prefix: 'recordings/',
  contentType: 'audio/wav',
});

/** Calls are recorded when the workspace's plan includes call recording (Pro and up). */
export async function recordsCalls(workspaceId: string): Promise<boolean> {
  return (await getEntitlements(workspaceId)).features.callRecording === true;
}

/** Stores a finished call's recording and links it to the call. Never throws. */
export async function saveRecording(callId: string, wav: Buffer | null): Promise<void> {
  if (!wav) return;
  try {
    const call = await prisma.call.findUnique({
      where: { id: callId },
      select: { workspaceId: true },
    });
    if (!call) return;
    const key = `${call.workspaceId}/${callId}-${randomBytes(8).toString('hex')}.wav`;
    await store.put(key, wav);
    await prisma.call.update({ where: { id: callId }, data: { recordingUrl: key } });
  } catch (err) {
    logger.error({ err, callId }, 'Could not save call recording');
  }
}

export async function readRecording(key: string): Promise<Buffer | null> {
  return store.get(key);
}

/** Deletes every recording of a workspace (account deletion). */
export async function deleteWorkspaceRecordings(workspaceId: string): Promise<void> {
  await store.removeWorkspace(workspaceId);
}
