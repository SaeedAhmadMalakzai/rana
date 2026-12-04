import { extensionOf, sniffMime } from './sniff';

describe('sniffMime', () => {
  it('recognises the accepted evidence types by their magic bytes', () => {
    expect(sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png');
    expect(sniffMime(Buffer.from('%PDF-1.7\n'))).toBe('application/pdf');
    expect(sniffMime(Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic')]))).toBe('image/heic');
  });

  it('refuses anything else, whatever the file name says', () => {
    expect(sniffMime(Buffer.from('<svg onload="alert(1)"/>'))).toBeNull();
    expect(sniffMime(Buffer.from('GIF89a'))).toBeNull();
    expect(sniffMime(Buffer.from([0x4d, 0x5a]))).toBeNull(); // Windows executable
    expect(sniffMime(Buffer.alloc(0))).toBeNull();
  });

  it('names stored files by type', () => {
    expect(extensionOf('image/heic')).toBe('heic');
    expect(extensionOf('application/pdf')).toBe('pdf');
  });
});
