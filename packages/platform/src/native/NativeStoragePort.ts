import { Directory, Encoding } from '@capacitor/filesystem';
import type { StoragePort } from '../ports/StoragePort';
import type { NativeBridge } from './bridge';

/**
 * Native storage port: the app's document directory, one file per key.
 *
 * `window.localStorage` exists inside a WebView, but Android clears it when
 * the app's data is reclaimed and it is not part of the app's backup story;
 * project files belong in the app's own directory instead. Keys are
 * URI-encoded into filenames so any string the app uses is a legal name.
 *
 * Files are stored under `Directory.Data` (app-private, survives updates,
 * included in platform backups). Values are UTF-8 strings, as the port
 * requires.
 */
const STORAGE_DIR = 'qvg-storage';

export class NativeStoragePort implements StoragePort {
  private dirReady: Promise<void> | null = null;

  constructor(
    private readonly bridge: NativeBridge,
    private readonly dir: string = STORAGE_DIR,
  ) {}

  async setItem(key: string, value: string): Promise<void> {
    await this.ensureDir();
    await this.bridge.filesystem.writeFile({
      path: this.pathFor(key),
      data: value,
      directory: Directory.Data,
      encoding: Encoding.UTF8,
      recursive: true,
    });
  }

  async getItem(key: string): Promise<string | null> {
    try {
      const result = await this.bridge.filesystem.readFile({
        path: this.pathFor(key),
        directory: Directory.Data,
        encoding: Encoding.UTF8,
      });
      return typeof result.data === 'string' ? result.data : null;
    } catch {
      // A missing file is the normal "no value" answer; any other read
      // failure is equally unusable, so both read as absent.
      return null;
    }
  }

  async removeItem(key: string): Promise<void> {
    try {
      await this.bridge.filesystem.deleteFile({
        path: this.pathFor(key),
        directory: Directory.Data,
      });
    } catch {
      // Already absent.
    }
  }

  async hasItem(key: string): Promise<boolean> {
    try {
      await this.bridge.filesystem.stat({
        path: this.pathFor(key),
        directory: Directory.Data,
      });
      return true;
    } catch {
      return false;
    }
  }

  async keys(prefix?: string): Promise<string[]> {
    let names: string[];
    try {
      const listing = await this.bridge.filesystem.readdir({
        path: this.dir,
        directory: Directory.Data,
      });
      names = listing.files.map((file) => file.name);
    } catch {
      // No directory yet: nothing has ever been stored.
      return [];
    }
    const out: string[] = [];
    for (const name of names) {
      let key: string;
      try {
        key = decodeURIComponent(name);
      } catch {
        // Not one of ours (or a name we cannot decode); skip it.
        continue;
      }
      if (prefix === undefined || key.startsWith(prefix)) out.push(key);
    }
    return out;
  }

  private pathFor(key: string): string {
    return `${this.dir}/${encodeURIComponent(key)}`;
  }

  private ensureDir(): Promise<void> {
    this.dirReady ??= this.bridge.filesystem
      .mkdir({ path: this.dir, directory: Directory.Data, recursive: true })
      .then(
        () => undefined,
        () => undefined, // Already exists, or the first write will report it.
      );
    return this.dirReady;
  }
}
