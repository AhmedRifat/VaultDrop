const te = new TextEncoder();
const td = new TextDecoder();
const CHUNK_SIZE = 4 * 1024 * 1024;

const cryptoApi = () => globalThis.crypto;
const bytesToBase64 = bytes => btoa(String.fromCharCode(...bytes));
const base64ToBytes = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));

export function createUploadTransport({ createUploadSession, uploadPart, finalizeUpload }) {
  return { createUploadSession, uploadPart, finalizeUpload };
}

export function createApiUploadTransport({ baseUrl = '', fetchImpl = fetch, headers = {} } = {}) {
  const resolveUrl = url => /^(?:[a-z][a-z\d+.-]*:)?\/\//i.test(url) ? url : `${baseUrl}${url}`;
  const request = async (url, init) => {
    const response = await fetchImpl(resolveUrl(url), { ...init, headers: { ...headers, ...(init.headers || {}) } });
    if (!response.ok) {
      const error = new Error((await response.text().catch(() => '')) || `Upload request failed (${response.status})`);
      error.status = response.status;
      throw error;
    }
    return response.status === 204 ? null : response.json();
  };
  return createUploadTransport({
    createUploadSession: metadata => request('/api/upload-sessions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(metadata) }),
    uploadPart: async (session, index, ciphertext, metadata) => {
      const upload = session.upload;
      const url = upload?.url || `/api/upload-sessions/${encodeURIComponent(session.uploadId || session.id)}/parts/${index}`;
      return request(url, { method: upload?.method || 'PUT', body: ciphertext, headers: { 'content-type': 'application/octet-stream', 'x-upload-part': String(index), 'x-upload-nonce': metadata.nonce, 'x-upload-aad': metadata.aad } });
    },
    finalizeUpload: (session, manifest) => request(`/api/upload-sessions/${encodeURIComponent(session.uploadId || session.id)}/finalize`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ manifest }) })
  });
}

export function createApiShareTransport({ baseUrl = '', fetchImpl = fetch, headers = {} } = {}) {
  const request = async (url, init = {}) => {
    const response = await fetchImpl(`${baseUrl}${url}`, { ...init, headers: { ...headers, ...(init.headers || {}) } });
    if (!response.ok) { const error = new Error(response.status === 404 ? 'This share is unavailable or invalid.' : response.status === 410 ? 'This share has expired.' : `Share request failed (${response.status})`); error.status = response.status; throw error; }
    return response.json();
  };
  return {
    getShare: slug => request(`/api/shares/${encodeURIComponent(slug)}`),
    downloadCiphertext: async share => {
      if (share.ciphertext) return share.ciphertext instanceof Uint8Array ? share.ciphertext : new Uint8Array(share.ciphertext);
      const response = await fetchImpl(share.downloadUrl, { headers });
      if (!response.ok) throw new Error(response.status === 410 ? 'This share has expired.' : 'The encrypted file could not be downloaded.');
      return new Uint8Array(await response.arrayBuffer());
    }
  };
}

export function createLocalPreviewTransport() {
  const sessions = new Map();
  return createUploadTransport({
    createUploadSession: async metadata => { const id = `preview-${Date.now()}-${Math.random().toString(36).slice(2)}`; sessions.set(id, { metadata, parts: [] }); return { uploadId: id, upload: { method: 'PUT', url: `local-preview://${id}` } }; },
    uploadPart: async (session, index, ciphertext, metadata) => { const record = sessions.get(session.uploadId); if (!record) throw new Error('UPLOAD_NOT_FOUND'); record.parts[index] = { ciphertext, metadata }; },
    finalizeUpload: async session => { if (!sessions.has(session.uploadId)) throw new Error('UPLOAD_NOT_FOUND'); return { slug: session.uploadId.slice(8), expiresAt: new Date(Date.now() + 7 * 86400000).toISOString() }; }
  });
}

export function encodeFragmentKey(keyBytes) {
  return `v1.${bytesToBase64(keyBytes)}`;
}

export function decodeFragmentKey(fragment) {
  const value = typeof fragment === 'string' ? fragment.replace(/^#/, '') : '';
  const encoded = value.startsWith('v1.') ? value.slice(3) : value;
  if (!encoded) throw new Error('Invalid share key');
  let key;
  try { key = base64ToBytes(encoded); } catch { throw new Error('Invalid share key'); }
  if (key.length !== 32) throw new Error('Invalid share key');
  return key;
}

export async function wrapFileKeyWithPassword(keyBytes, password) {
  if (!password) return null;
  const salt = cryptoApi().getRandomValues(new Uint8Array(16));
  const nonce = cryptoApi().getRandomValues(new Uint8Array(12));
  const material = await cryptoApi().subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveKey']);
  const wrappingKey = await cryptoApi().subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const wrapped = await cryptoApi().subtle.encrypt({ name: 'AES-GCM', iv: nonce }, wrappingKey, keyBytes);
  return { v: 1, alg: 'PBKDF2-SHA256/AES-256-GCM', salt: bytesToBase64(salt), nonce: bytesToBase64(nonce), wrapped: bytesToBase64(new Uint8Array(wrapped)) };
}

export async function unwrapFileKeyWithPassword(wrapper, password) {
  const material = await cryptoApi().subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveKey']);
  const wrappingKey = await cryptoApi().subtle.deriveKey({ name: 'PBKDF2', salt: base64ToBytes(wrapper.salt), iterations: 250000, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  return new Uint8Array(await cryptoApi().subtle.decrypt({ name: 'AES-GCM', iv: base64ToBytes(wrapper.nonce) }, wrappingKey, base64ToBytes(wrapper.wrapped)));
}

export async function encryptFile(file, { signal, onProgress, chunkSize = CHUNK_SIZE } = {}) {
  const keyBytes = cryptoApi().getRandomValues(new Uint8Array(32));
  const key = await cryptoApi().subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['encrypt']);
  const parts = [];
  for (let offset = 0, index = 0; offset < file.size; offset += chunkSize, index++) {
    if (signal?.aborted) throw new DOMException('Upload cancelled', 'AbortError');
    const nonce = cryptoApi().getRandomValues(new Uint8Array(12));
    const aad = te.encode(`vaultdrop:v1:${file.size}:${index}`);
    const plaintext = await file.slice(offset, Math.min(offset + chunkSize, file.size)).arrayBuffer();
    const ciphertext = new Uint8Array(await cryptoApi().subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: aad }, key, plaintext));
    parts.push({ index, nonce: bytesToBase64(nonce), aad: bytesToBase64(aad), ciphertext });
    onProgress?.(Math.min(100, Math.round((Math.min(offset + chunkSize, file.size) / file.size) * 100)));
  }
  return { keyBytes, manifest: { v: 1, alg: 'AES-256-GCM', size: file.size, chunkSize, parts: parts.map(({ index, nonce, aad, ciphertext }) => ({ index, nonce, aad, size: ciphertext.byteLength })) }, parts };
}

export async function uploadEncryptedFile(file, transport, options = {}) {
  const encrypted = await encryptFile(file, options);
  const session = await transport.createUploadSession({ name: file.name, size: file.size, contentType: file.type || 'application/octet-stream', manifest: encrypted.manifest });
  for (const part of encrypted.parts) {
    if (options.signal?.aborted) throw new DOMException('Upload cancelled', 'AbortError');
    await transport.uploadPart(session, part.index, part.ciphertext, { nonce: part.nonce, aad: part.aad });
  }
  const result = await transport.finalizeUpload(session, encrypted.manifest);
  return { ...result, fragment: encodeFragmentKey(encrypted.keyBytes), manifest: encrypted.manifest };
}

export async function decryptEncryptedParts(parts, manifest, keyBytes) {
  const key = await cryptoApi().subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['decrypt']);
  const output = [];
  for (const part of parts) output.push(new Uint8Array(await cryptoApi().subtle.decrypt({ name: 'AES-GCM', iv: base64ToBytes(part.nonce), additionalData: base64ToBytes(part.aad) }, key, part.ciphertext)));
  return new Blob(output);
}

export async function openEncryptedShare(slug, fragment, transport, { signal, onProgress } = {}) {
  if (signal?.aborted) throw new DOMException('Download cancelled', 'AbortError');
  const keyBytes = decodeFragmentKey(fragment);
  const share = await transport.getShare(slug);
  if (!share?.manifest || !Array.isArray(share.manifest.parts)) throw new Error('The share metadata is incomplete.');
  const encryptedParts = [];
  const sourceParts = share.parts || share.manifest.parts;
  for (let index = 0; index < sourceParts.length; index++) {
    if (signal?.aborted) throw new DOMException('Download cancelled', 'AbortError');
    const descriptor = sourceParts[index];
    const ciphertext = descriptor.ciphertext ? (descriptor.ciphertext instanceof Uint8Array ? descriptor.ciphertext : new Uint8Array(descriptor.ciphertext)) : await transport.downloadCiphertext({ ...share, downloadUrl: descriptor.downloadUrl || share.downloadUrl });
    const manifestPart = share.manifest.parts.find(part => part.index === descriptor.index) || share.manifest.parts[index];
    encryptedParts.push({ ...descriptor, ...(manifestPart || {}), ciphertext });
    onProgress?.(Math.round(((index + 1) / sourceParts.length) * 80));
  }
  let blob;
  try { blob = await decryptEncryptedParts(encryptedParts, share.manifest, keyBytes); } catch (cause) { const error = new Error('Share authentication failed.', { cause }); error.code = 'TAMPER_OR_WRONG_KEY'; throw error; }
  onProgress?.(100);
  return { blob, name: share.name || share.fileName || 'download', type: share.contentType || share.type || 'application/octet-stream', expiresAt: share.expiresAt };
}

export { CHUNK_SIZE, bytesToBase64, base64ToBytes };
