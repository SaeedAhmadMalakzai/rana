import { Injectable } from '@nestjs/common';
import { del, get, put } from '@vercel/blob';
import { assertSafeKey, FileStorage } from './storage';

/**
 * Evidence files in a private Vercel Blob store (STORAGE_DRIVER=vercel-blob). Serverless
 * hosting has no disk that lasts between requests, so files go to the store connected to the
 * project. The SDK reads the store's token from BLOB_READ_WRITE_TOKEN, which Vercel sets on the
 * project when the store is connected; it is never written in this repository.
 * Files in a private store have no public address: they are read only through this API,
 * which checks who is asking first (uploads.service read).
 */
@Injectable()
export class VercelBlobStorage implements FileStorage {
  async put(key: string, data: Buffer): Promise<void> {
    assertSafeKey(key);
    // Like the disk driver's 'wx': a key is written once and never replaced.
    await put(key, data, { access: 'private', addRandomSuffix: false, allowOverwrite: false, contentType: 'application/octet-stream' });
  }

  async read(key: string): Promise<Buffer> {
    assertSafeKey(key);
    const found = await get(key, { access: 'private', useCache: false });
    if (!found || found.statusCode !== 200) throw new Error('File not found in storage');
    return Buffer.from(await new Response(found.stream).arrayBuffer());
  }

  async remove(key: string): Promise<void> {
    assertSafeKey(key);
    // Removing a file that is already gone is not an error, as with the disk driver.
    await del(key);
  }
}
