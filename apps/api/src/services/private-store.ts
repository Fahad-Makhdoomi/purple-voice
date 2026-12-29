import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { env } from '../config/env';

/**
 * Files only the API may read: call recordings and KYC documents. Never under
 * the public /uploads directory or behind a public URL. Local disk keeps them
 * in their own directory (not served by nginx); S3 keeps them under their own
 * prefix and reads them back with the API's credentials.
 *
 * Keys start with the workspace id, so one workspace's files can be erased.
 */
export interface PrivateStore {
  put(key: string, body: Buffer): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  remove(key: string): Promise<void>;
  removeWorkspace(workspaceId: string): Promise<void>;
}

export interface PrivateStoreOptions {
  localPath: string;
  /** e.g. "recordings/". */
  s3Prefix: string;
  contentType: string;
}

class LocalPrivateStore implements PrivateStore {
  private readonly root: string;
  constructor(localPath: string) {
    this.root = path.resolve(process.cwd(), localPath);
  }

  private resolve(key: string): string {
    const target = path.resolve(this.root, key);
    // Keys are generated server-side, but never let one escape the root.
    if (!target.startsWith(this.root + path.sep)) throw new Error('Invalid storage key');
    return target;
  }

  async put(key: string, body: Buffer) {
    const target = this.resolve(key);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, body, { mode: 0o600 });
  }

  async get(key: string) {
    return fs.readFile(this.resolve(key)).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null;
      throw err;
    });
  }

  async remove(key: string) {
    await fs.rm(this.resolve(key), { force: true });
  }

  async removeWorkspace(workspaceId: string) {
    await fs.rm(this.resolve(workspaceId), { recursive: true, force: true });
  }
}

class S3PrivateStore implements PrivateStore {
  private readonly client = new S3Client({
    region: env.S3_REGION,
    endpoint: env.S3_ENDPOINT,
    forcePathStyle: !!env.S3_ENDPOINT,
    credentials:
      env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY
        ? { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY }
        : undefined,
  });

  constructor(
    private readonly prefix: string,
    private readonly contentType: string,
  ) {}

  async put(key: string, body: Buffer) {
    await this.client.send(
      new PutObjectCommand({
        Bucket: env.S3_BUCKET,
        Key: this.prefix + key,
        Body: body,
        ContentType: this.contentType,
        CacheControl: 'private, no-store',
      }),
    );
  }

  async get(key: string) {
    try {
      const res = await this.client.send(
        new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: this.prefix + key }),
      );
      return res.Body ? Buffer.from(await res.Body.transformToByteArray()) : null;
    } catch (err) {
      if ((err as { name?: string }).name === 'NoSuchKey') return null;
      throw err;
    }
  }

  async remove(key: string) {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: this.prefix + key }),
    );
  }

  async removeWorkspace(workspaceId: string) {
    let token: string | undefined;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({
          Bucket: env.S3_BUCKET,
          Prefix: `${this.prefix}${workspaceId}/`,
          ContinuationToken: token,
        }),
      );
      const keys = (page.Contents ?? []).flatMap((o) => (o.Key ? [{ Key: o.Key }] : []));
      if (keys.length) {
        await this.client.send(
          new DeleteObjectsCommand({ Bucket: env.S3_BUCKET, Delete: { Objects: keys } }),
        );
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
  }
}

export function createPrivateStore(options: PrivateStoreOptions): PrivateStore {
  return env.STORAGE_DRIVER === 's3'
    ? new S3PrivateStore(options.s3Prefix, options.contentType)
    : new LocalPrivateStore(options.localPath);
}
