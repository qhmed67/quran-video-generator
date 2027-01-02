import { describe, expect, it } from 'vitest';
import { Directory } from '@capacitor/filesystem';
import { FakeBridge } from './fakeBridge';
import { NativeFilePort, safeFileName, toBase64 } from './NativeFilePort';

/**
 * The file port is the export flow's last step on a phone: the encoded video
 * is written to the app cache and handed to the share sheet. These tests use
 * the in-memory bridge to check the path, the bytes and the share call.
 */
describe('NativeFilePort', () => {
  it('writes the file to the cache directory and hands the uri to the share sheet', async () => {
    const bridge = new FakeBridge();
    const port = new NativeFilePort(bridge);
    const file = new File([new Uint8Array([1, 2, 3, 4])], 'surah-36.mp4', {
      type: 'video/mp4',
    });

    await port.saveFile(file, 'surah-36.mp4');

    const stored = bridge.filesystem.files.get(`${Directory.Cache}/share/surah-36.mp4`);
    expect(stored).toBe(toBase64(new Uint8Array([1, 2, 3, 4])));
    expect(bridge.share.calls).toHaveLength(1);
    expect(bridge.share.calls[0]?.files).toEqual([
      `file:///fake/${Directory.Cache}/share/surah-36.mp4`,
    ]);
    expect(bridge.share.calls[0]?.title).toBe('surah-36.mp4');
  });

  it('shares the same way as it saves', async () => {
    const bridge = new FakeBridge();
    const port = new NativeFilePort(bridge);
    const file = new File(['x'], 'a.mp4');

    await port.shareFile(file, 'a.mp4');

    expect(bridge.share.calls).toHaveLength(1);
  });

  it('surfaces a write failure instead of pretending the file was shared', async () => {
    const bridge = new FakeBridge({ writeError: new Error('DISK_FULL') });
    const port = new NativeFilePort(bridge);
    const file = new File(['x'], 'a.mp4');

    await expect(port.saveFile(file, 'a.mp4')).rejects.toThrow('DISK_FULL');
    expect(bridge.share.calls).toHaveLength(0);
  });

  it('delegates picking to the injected picker', async () => {
    const bridge = new FakeBridge();
    const picked = new File(['x'], 'project.qvg.json');
    const port = new NativeFilePort(bridge, {
      pickFile: async () => picked,
      saveFile: async () => {},
    });

    await expect(port.pickFile({ accept: '.json' })).resolves.toBe(picked);
  });
});

describe('safeFileName', () => {
  it('keeps a normal export name unchanged', () => {
    expect(safeFileName('surah-036-ayah-1-5.mp4')).toBe('surah-036-ayah-1-5.mp4');
  });

  it('strips path separators and characters that break a file name', () => {
    expect(safeFileName('../../etc/passwd')).toBe('etc-passwd');
    expect(safeFileName('سورة يس.mp4')).toBe('export.mp4');
    expect(safeFileName('---a.mp4')).toBe('a.mp4');
  });

  it('falls back to a usable name when nothing survives', () => {
    expect(safeFileName('///')).toBe('export');
  });
});

describe('toBase64', () => {
  it('encodes bytes that cross a chunk boundary', () => {
    const bytes = new Uint8Array(0x8000 + 3).fill(65);
    const encoded = toBase64(bytes);
    expect(encoded.length).toBe(Math.ceil(bytes.length / 3) * 4);
    expect(Buffer.from(encoded, 'base64').equals(Buffer.from(bytes))).toBe(true);
  });
});
