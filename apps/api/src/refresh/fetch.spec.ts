import { assertRedirectUrl, fetchSource, SourceFetchError } from './fetch';

const HDX = 'https://data.humdata.org/dataset/d/resource/r/download/incidents-2026.csv';
const STORE = 'https://s3.us-east-1.amazonaws.com/hdx-production-filestore/resources/r/incidents-2026.csv?X-Amz-Signature=abc';

const reply = (status: number, body = '', headers: Record<string, string> = {}): Response => new Response(status === 204 || status >= 300 ? null : body, { status, headers });

describe('assertRedirectUrl', () => {
  const from = new URL(HDX);

  it('accepts the publishers hosts and the HDX file store, in either S3 address style and any region', () => {
    expect(assertRedirectUrl(STORE, from).hostname).toBe('s3.us-east-1.amazonaws.com');
    expect(assertRedirectUrl('https://s3.amazonaws.com/hdx-production-filestore/resources/x.csv', from).pathname).toBe('/hdx-production-filestore/resources/x.csv');
    expect(assertRedirectUrl('https://hdx-production-filestore.s3.eu-central-1.amazonaws.com/resources/x.csv', from).hostname).toBe('hdx-production-filestore.s3.eu-central-1.amazonaws.com');
    expect(assertRedirectUrl('/dataset/other/download/x.csv', from).hostname).toBe('data.humdata.org');
  });

  it('refuses any other host or bucket, plain http, credentials and private addresses', () => {
    for (const bad of [
      'https://s3.us-east-1.amazonaws.com/another-bucket/x.csv',
      'https://another-bucket.s3.amazonaws.com/hdx-production-filestore/x.csv',
      'https://hdx-production-filestore.s3.amazonaws.com.evil.example/x.csv',
      'http://s3.us-east-1.amazonaws.com/hdx-production-filestore/x.csv',
      'https://user:pw@data.humdata.org/x.csv',
      'https://169.254.169.254/latest/meta-data/',
      'https://localhost/x',
      'https://example.org/x.csv',
      'file:///etc/passwd',
    ]) {
      expect(() => assertRedirectUrl(bad, from)).toThrow(SourceFetchError);
    }
  });
});

describe('fetchSource', () => {
  let calls: string[];
  const stub = (answers: (url: string) => Response | Promise<Response>): void => {
    calls = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      calls.push(url);
      return answers(url);
    });
  };
  afterEach(() => jest.restoreAllMocks());

  it('follows a publisher redirect to the file store and returns the body', async () => {
    stub((url) => (url === HDX ? reply(302, '', { location: STORE }) : reply(200, 'a,b\n1,2\n')));
    expect((await fetchSource(HDX, { maxBytes: 1000 })).toString()).toBe('a,b\n1,2\n');
    expect(calls).toEqual([HDX, STORE]);
  });

  it('stops at a redirect to a host that is not allowed, without calling it and without retrying', async () => {
    stub(() => reply(302, '', { location: 'https://169.254.169.254/latest/meta-data/' }));
    await expect(fetchSource(HDX, { maxBytes: 1000 })).rejects.toThrow('redirected to a host that is not allowed');
    expect(calls).toEqual([HDX]);
  });

  it('gives up after too many redirects', async () => {
    stub(() => reply(302, '', { location: HDX }));
    await expect(fetchSource(HDX, { maxBytes: 1000 })).rejects.toThrow('too many redirects');
    expect(calls).toHaveLength(5);
  });

  it('refuses a body larger than the limit', async () => {
    stub(() => reply(200, 'x'.repeat(50)));
    await expect(fetchSource(HDX, { maxBytes: 10 })).rejects.toThrow('larger than 10 bytes');
  });

  it('takes a reply other than 200 as a failed check: a firewall challenge is reported and not retried', async () => {
    stub(() => reply(202, '', { 'x-amzn-waf-action': 'challenge' }));
    await expect(fetchSource(HDX, { maxBytes: 1000 })).rejects.toThrow('HTTP 202 (the publisher asked for a browser check)');
    expect(calls).toHaveLength(1);

    stub(() => reply(204));
    await expect(fetchSource(HDX, { maxBytes: 1000 })).rejects.toThrow('HTTP 204');
  });

  it('starts no request once the deadline has passed', async () => {
    stub(() => reply(200, 'late'));
    await expect(fetchSource(HDX, { maxBytes: 1000, deadline: Date.now() - 1 })).rejects.toThrow('no time left in this run');
    expect(calls).toEqual([]);
  });

  it('does not wait and retry past the deadline: the failure is reported at once', async () => {
    stub(() => reply(503));
    const started = Date.now();
    await expect(fetchSource(HDX, { maxBytes: 1000, deadline: Date.now() + 2_300 })).rejects.toThrow('HTTP 503');
    expect(calls).toHaveLength(1);
    expect(Date.now() - started).toBeLessThan(500);
  });
});
