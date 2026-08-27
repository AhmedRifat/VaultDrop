/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { App, ShareViewer } from './main.jsx';
import { encodeFragmentKey, encryptFile } from './uploadPipeline';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('upload UI vertical slice', () => {
  it('selects a file, uploads locally, copies the fragment link, and starts another upload', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<App/>));
    const input = host.querySelector('input[type="file"]');
    const file = new File(['browser-only plaintext'], 'demo.txt', { type: 'text/plain' });
    Object.defineProperty(input, 'files', { value: [file] });
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
    expect(host.textContent).toContain('Ready to encrypt');
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent.includes('Encrypt & create link')).click());
    await act(async () => new Promise(resolve => setTimeout(resolve, 40)));
    expect(host.textContent).toContain('Link ready');
    expect(host.querySelector('#share-link').value).toMatch(/#v1\./);
    await act(async () => host.querySelector('#share-link + button').click());
    expect(host.textContent).toContain('Link copied');
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Upload another').click());
    expect(host.textContent).toContain('Drop a file here');
    root.unmount();
  });

  it('opens the file chooser from keyboard activation', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<App/>));
    const input = host.querySelector('input[type="file"]');
    const chooser = vi.spyOn(input, 'click');
    const dropzone = host.querySelector('.dropzone');
    await act(async () => dropzone.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(chooser).toHaveBeenCalled();
    chooser.mockClear();
    await act(async () => dropzone.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })));
    expect(chooser).toHaveBeenCalled();
    root.unmount();
  });

  it('shows an upload error and retries successfully', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    let attempts = 0;
    const uploadTransport = {
      createUploadSession: vi.fn(async () => { attempts += 1; if (attempts === 1) throw new Error('temporary network failure'); return { id: 'retry-session' }; }),
      uploadPart: vi.fn(async () => {}),
      finalizeUpload: vi.fn(async () => ({ slug: 'retry-slug' }))
    };
    await act(async () => root.render(<App uploadTransport={uploadTransport}/>));
    const input = host.querySelector('input[type="file"]');
    Object.defineProperty(input, 'files', { value: [new File(['retry'], 'retry.txt')] });
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent.includes('Encrypt & create link')).click());
    await act(async () => new Promise(resolve => setTimeout(resolve, 20)));
    expect(host.textContent).toContain('temporary network failure');
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Retry').click());
    await act(async () => new Promise(resolve => setTimeout(resolve, 40)));
    expect(host.textContent).toContain('Link ready');
    root.unmount();
  });

  it('navigates informational pages with refreshable hash routes', async () => {
    window.location.hash = '#security';
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<App/>));
    expect(host.textContent).toContain('The server stores a locked box.');
    expect(host.querySelector('svg')).toBeTruthy();
    await act(async () => { window.location.hash = '#pricing'; window.dispatchEvent(new HashChangeEvent('hashchange')); });
    expect(host.textContent).toContain('More room when you need it.');
    await act(async () => { window.location.hash = '#help'; window.dispatchEvent(new HashChangeEvent('hashchange')); });
    expect(host.textContent).toContain('A little clarity goes a long way.');
    root.unmount();
    window.location.hash = '';
  });

  it('covers every informational route and accessible navigation targets', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<App/>));
    const routes = ['how', 'security', 'pricing', 'help', 'privacy', 'terms'];
    for (const route of routes) {
      await act(async () => { window.location.hash = `#${route}`; window.dispatchEvent(new HashChangeEvent('hashchange')); });
      expect(host.querySelector('#page-title')).toBeTruthy();
      expect(host.querySelectorAll('svg').length).toBeGreaterThan(0);
    }
    window.location.hash = '';
    await act(async () => window.dispatchEvent(new HashChangeEvent('hashchange')));
    const links = [...host.querySelectorAll('header a, footer a')];
    expect(links.map(link => link.getAttribute('href'))).toEqual(expect.arrayContaining(['#how', '#security', '#pricing', '#help', '#privacy', '#terms']));
    expect([...host.querySelectorAll('button, a')].every(control => control.tabIndex >= 0)).toBe(true);
    root.unmount();
  });

  it('opens a share, decrypts locally, preserves filename/type, and offers download', async () => {
    const encrypted = await encryptFile(new File(['hello share'], 'greeting.txt', { type: 'text/plain' }), { chunkSize: 4 });
    window.location.hash = `#${encodeFragmentKey(encrypted.keyBytes)}`;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const shareTransport = { getShare: vi.fn(async () => ({ name: 'greeting.txt', contentType: 'text/plain', manifest: encrypted.manifest, parts: encrypted.parts })), downloadCiphertext: vi.fn() };
    await act(async () => root.render(<ShareViewer slug="share-1" shareTransport={shareTransport}/>));
    await act(async () => new Promise(resolve => setTimeout(resolve, 30)));
    expect(window.location.hash).toMatch(/^#v1\./);
    expect(host.textContent).toContain('greeting.txt');
    expect(host.textContent).toContain('Authenticated locally');
    expect(host.querySelector('a[download]').getAttribute('download')).toBe('greeting.txt');
    expect(shareTransport.getShare).toHaveBeenCalledWith('share-1');
    root.unmount();
    window.location.hash = '';
  });
});
