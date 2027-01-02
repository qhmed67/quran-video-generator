import { describe, expect, it } from 'vitest';
import { Directory } from '@capacitor/filesystem';
import { FakeBridge } from './fakeBridge';
import { NativeStoragePort } from './NativeStoragePort';

/**
 * The native storage port is the only place project documents are written on
 * a phone. These tests run against the in-memory bridge, so they exercise the
 * real call sequence (mkdir, write, read, delete, list) without a device.
 */
describe('NativeStoragePort', () => {
  it('round-trips a value through the app data directory', async () => {
    const bridge = new FakeBridge();
    const port = new NativeStoragePort(bridge);

    await port.setItem('qvg.autosave.1', '{"schemaVersion":2}');

    expect(bridge.filesystem.files.get(`DATA/qvg-storage/qvg.autosave.1`)).toBe(
      '{"schemaVersion":2}',
    );
    await expect(port.getItem('qvg.autosave.1')).resolves.toBe('{"schemaVersion":2}');
  });

  it('reports a missing key as null and as absent, without throwing', async () => {
    const port = new NativeStoragePort(new FakeBridge());

    await expect(port.getItem('never-written')).resolves.toBeNull();
    await expect(port.hasItem('never-written')).resolves.toBe(false);
  });

  it('removes a key and tolerates removing it twice', async () => {
    const bridge = new FakeBridge();
    const port = new NativeStoragePort(bridge);
    await port.setItem('theme', 'dark');

    await port.removeItem('theme');
    await port.removeItem('theme');

    await expect(port.getItem('theme')).resolves.toBeNull();
  });

  it('lists keys, filtered by prefix, and decodes the names it wrote', async () => {
    const bridge = new FakeBridge();
    const port = new NativeStoragePort(bridge);
    await port.setItem('qvg.autosave.a', '1');
    await port.setItem('qvg.autosave.b', '2');
    await port.setItem('theme', 'dark');
    // A key that needs URI encoding must come back unchanged.
    await port.setItem('qvg settings/name', 'x');

    const autosaves = await port.keys('qvg.autosave.');
    expect(autosaves.sort()).toEqual(['qvg.autosave.a', 'qvg.autosave.b']);
    await expect(port.keys()).resolves.toContain('qvg settings/name');
  });

  it('returns no keys before anything has been stored', async () => {
    const port = new NativeStoragePort(new FakeBridge());
    await expect(port.keys()).resolves.toEqual([]);
  });

  it('writes into Directory.Data, not Documents or Cache', async () => {
    const bridge = new FakeBridge();
    const port = new NativeStoragePort(bridge);
    await port.setItem('k', 'v');
    const written = [...bridge.filesystem.files.keys()];
    expect(written).toHaveLength(1);
    expect(written[0]?.startsWith(`${Directory.Data}/`)).toBe(true);
  });
});
