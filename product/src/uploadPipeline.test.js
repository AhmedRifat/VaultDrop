import { describe, expect, it, vi } from 'vitest';
import { base64ToBytes, bytesToBase64, createApiUploadTransport, createUploadTransport, decodeFragmentKey, decryptEncryptedParts, encryptFile, openEncryptedShare, uploadEncryptedFile, unwrapFileKeyWithPassword, wrapFileKeyWithPassword } from './uploadPipeline.js';

describe('encrypted browser upload pipeline', () => {
  it('decodes canonical and legacy raw 32-byte fragments', () => {
    const key = Uint8Array.from({ length: 32 }, (_, index) => index);
    const encoded = bytesToBase64(key);
    expect(decodeFragmentKey(`v1.${encoded}`)).toEqual(key);
    expect(decodeFragmentKey(`#v1.${encoded}`)).toEqual(key);
    expect(decodeFragmentKey(encoded)).toEqual(key);
    expect(decodeFragmentKey(`#${encoded}`)).toEqual(key);
    expect(() => decodeFragmentKey(`v1.${bytesToBase64(key.slice(0, 31))}`)).toThrow('Invalid share key');
    expect(() => decodeFragmentKey(bytesToBase64(Uint8Array.from({ length: 33 }, (_, index) => index)))).toThrow('Invalid share key');
    expect(() => decodeFragmentKey(null)).toThrow('Invalid share key');
    expect(base64ToBytes(encoded)).toEqual(key);
  });

  it('round-trips plaintext and rejects tampering', async () => {
    const file = new File(['private content'], 'note.txt', { type: 'text/plain' });
    const encrypted = await encryptFile(file, { chunkSize: 4 });
    const restored = await decryptEncryptedParts(encrypted.parts, encrypted.manifest, encrypted.keyBytes);
    expect(await restored.text()).toBe('private content');
    encrypted.parts[0].ciphertext[0] ^= 1;
    await expect(decryptEncryptedParts(encrypted.parts, encrypted.manifest, encrypted.keyBytes)).rejects.toThrow();
  });

  it('wraps read-only crypto failures without mutating the platform error', async () => {
    const encrypted = await encryptFile(new File(['private content'], 'note.txt', { type: 'text/plain' }));
    encrypted.parts[0].ciphertext[0] ^= 1;
    const shareTransport = { getShare: async () => ({ name: 'note.txt', contentType: 'text/plain', manifest: encrypted.manifest, parts: encrypted.parts }), downloadCiphertext: vi.fn() };
    let failure;
    try { await openEncryptedShare('legacy-share', `#${bytesToBase64(encrypted.keyBytes)}`, shareTransport); } catch (error) { failure = error; }
    expect(failure).toMatchObject({ code: 'TAMPER_OR_WRONG_KEY' });
    expect(failure.message).toBe('Share authentication failed.');
    expect(failure.cause).toBeTruthy();
    expect(failure.message).not.toContain('read-only');
  });

  it('hydrates API part descriptors with nonce and aad from the manifest', async () => {
    const encrypted = await encryptFile(new File(['metadata merge'], 'merge.txt', { type: 'text/plain' }), { chunkSize: 4 });
    const apiParts = encrypted.manifest.parts.map(({ index, size }) => ({ index, size, downloadUrl: `/download/${index}` }));
    const shareTransport = {
      getShare: async () => ({ name: 'merge.txt', contentType: 'text/plain', manifest: encrypted.manifest, parts: apiParts }),
      downloadCiphertext: async ({ downloadUrl }) => encrypted.parts[Number(downloadUrl.split('/').pop())].ciphertext
    };
    const result = await openEncryptedShare('metadata-merge', `#v1.${bytesToBase64(encrypted.keyBytes)}`, shareTransport);
    expect(await result.blob.text()).toBe('metadata merge');
  });

  it('sends ciphertext and never raw key or plaintext at the transport boundary', async () => {
    const calls = [];
    const transport = createUploadTransport({
      createUploadSession: async metadata => { calls.push(metadata); return { id: 'session' }; },
      uploadPart: async (...args) => calls.push(args),
      finalizeUpload: async () => ({ slug: 'opaque-slug' })
    });
    const result = await uploadEncryptedFile(new File(['secret'], 'payload.txt'), transport, { chunkSize: 2 });
    const serialized = JSON.stringify(calls);
    expect(serialized).not.toContain('secret');
    expect(serialized).not.toContain(result.fragment);
    expect(calls[0]).not.toHaveProperty('key');
  });

  it('wraps and unwraps a key locally', async () => {
    const encrypted = await encryptFile(new File(['x'], 'x.txt'));
    const wrapper = await wrapFileKeyWithPassword(encrypted.keyBytes, 'correct horse');
    expect(await unwrapFileKeyWithPassword(wrapper, 'correct horse')).toEqual(encrypted.keyBytes);
    await expect(unwrapFileKeyWithPassword(wrapper, 'wrong password')).rejects.toThrow();
  });

  it('honors cancellation before transport upload', async () => {
    const controller = new AbortController();
    controller.abort();
    const create = vi.fn();
    await expect(uploadEncryptedFile(new File(['secret'], 'x.txt'), { createUploadSession: create, uploadPart: vi.fn(), finalizeUpload: vi.fn() }, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    ['absolute', 'https://uploads.example.test/part-1', 'https://uploads.example.test/part-1'],
    ['relative', '/api/upload-sessions/session-1/parts/0', 'https://api.example.test/api/upload-sessions/session-1/parts/0']
  ])('uses %s upload URLs without corrupting the request', async (_kind, uploadUrl, expectedUrl) => {
    const calls = [];
    const fetchImpl = vi.fn(async (url, init) => {
      calls.push([url, init]);
      return { ok: true, status: 200, json: async () => ({ uploadId: 'session-1', upload: { method: 'PUT', url: uploadUrl } }), text: async () => '' };
    });
    const transport = createApiUploadTransport({ baseUrl: 'https://api.example.test', fetchImpl });
    const session = await transport.createUploadSession({ name: 'x.txt', size: 1, contentType: 'text/plain', manifest: {} });
    await transport.uploadPart(session, 0, new Uint8Array([1]), { nonce: 'nonce', aad: 'aad' });

    expect(calls[0][0]).toBe('https://api.example.test/api/upload-sessions');
    expect(calls[1][0]).toBe(expectedUrl);
    expect(calls[1][1].method).toBe('PUT');
  });
});
