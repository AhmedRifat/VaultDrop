import { describe, expect, it, vi } from 'vitest';
import { createUploadTransport, decryptEncryptedParts, encryptFile, uploadEncryptedFile, unwrapFileKeyWithPassword, wrapFileKeyWithPassword } from './uploadPipeline.js';

describe('encrypted browser upload pipeline', () => {
  it('round-trips plaintext and rejects tampering', async () => {
    const file = new File(['private content'], 'note.txt', { type: 'text/plain' });
    const encrypted = await encryptFile(file, { chunkSize: 4 });
    const restored = await decryptEncryptedParts(encrypted.parts, encrypted.manifest, encrypted.keyBytes);
    expect(await restored.text()).toBe('private content');
    encrypted.parts[0].ciphertext[0] ^= 1;
    await expect(decryptEncryptedParts(encrypted.parts, encrypted.manifest, encrypted.keyBytes)).rejects.toThrow();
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
});
