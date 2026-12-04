import { Injectable } from '@nestjs/common';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { storageRoot } from '../config/env';

/**
 * Where evidence files live. Only this interface touches the disk, so a
 * cloud bucket can replace it later. Keys are made by
 * the server (never from a user's file name) and stay inside the root.
 */
export interface FileStorage {
  put(key: string, data: Buffer): Promise<void>;
  read(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

const KEY_RE = /^[a-z0-9][a-z0-9/_.-]{0,200}$/i;

export function assertSafeKey(key: string): void {
  if (!KEY_RE.test(key) || key.includes('..') || path.isAbsolute(key)) throw new Error('Unsafe storage key');
}

@Injectable()
export class LocalDiskStorage implements FileStorage {
  private resolve(key: string): string {
    assertSafeKey(key);
    const root = path.resolve(storageRoot());
    const full = path.resolve(root, key);
    if (!full.startsWith(root + path.sep)) throw new Error('Unsafe storage key');
    return full;
  }

  async put(key: string, data: Buffer): Promise<void> {
    const full = this.resolve(key);
    await mkdir(path.dirname(full), { recursive: true, mode: 0o700 });
    await writeFile(full, data, { mode: 0o600, flag: 'wx' });
  }

  read(key: string): Promise<Buffer> {
    return readFile(this.resolve(key));
  }

  async remove(key: string): Promise<void> {
    await rm(this.resolve(key), { force: true });
  }
}

export const FILE_STORAGE = Symbol('FILE_STORAGE');
