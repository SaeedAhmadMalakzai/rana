import { del, get, put } from '@vercel/blob';
import { VercelBlobStorage } from './blob-storage';

jest.mock('@vercel/blob', () => ({ put: jest.fn(), get: jest.fn(), del: jest.fn() }));

const streamOf = (text: string): ReadableStream<Uint8Array> => new Response(text).body!;

describe('VercelBlobStorage', () => {
  const storage = new VercelBlobStorage();
  beforeEach(() => jest.clearAllMocks());

  it('writes a file once, privately, under the key the server made', async () => {
    await storage.put('org/2026/11/a1b2.jpg', Buffer.from('photo'));
    expect(put).toHaveBeenCalledWith('org/2026/11/a1b2.jpg', Buffer.from('photo'), {
      access: 'private',
      addRandomSuffix: false,
      allowOverwrite: false,
      contentType: 'application/octet-stream',
    });
  });

  it('reads a file back from the private store without the cache', async () => {
    (get as jest.Mock).mockResolvedValue({ statusCode: 200, stream: streamOf('signed list') });
    expect((await storage.read('org/list.pdf')).toString()).toBe('signed list');
    expect(get).toHaveBeenCalledWith('org/list.pdf', { access: 'private', useCache: false });
  });

  it('fails when the file is not in the store', async () => {
    (get as jest.Mock).mockResolvedValue(null);
    await expect(storage.read('org/gone.jpg')).rejects.toThrow('File not found in storage');
  });

  it('removes a file by its key', async () => {
    await storage.remove('org/old.jpg');
    expect(del).toHaveBeenCalledWith('org/old.jpg');
  });

  it('refuses a key that could leave the store folder, before any call', async () => {
    await expect(storage.put('../outside.jpg', Buffer.from('x'))).rejects.toThrow('Unsafe storage key');
    await expect(storage.read('/etc/passwd')).rejects.toThrow('Unsafe storage key');
    await expect(storage.remove('a/../../b')).rejects.toThrow('Unsafe storage key');
    expect(put).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
    expect(del).not.toHaveBeenCalled();
  });
});
