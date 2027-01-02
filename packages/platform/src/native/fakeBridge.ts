import type { Directory } from '@capacitor/filesystem';
import type {
  FilesystemLike,
  NativeBridge,
  ReaddirResult,
  ShareLike,
  ShareOptions,
  ShareResult,
  StatResult,
  StatusBarLike,
  StyleOptions,
  WakeLockApiLike,
  WakeLockSentinelLike,
  WriteFileResult,
} from './bridge';

/**
 * In-memory `NativeBridge` for unit tests.
 *
 * Not part of the app bundle: only `*.test.ts` files import it. It models the
 * parts of the Capacitor plugins the adapters use, a flat directory of files
 * keyed by `<dir>/<path>`, a share sheet that records what it was handed, and
 * a wake-lock API whose behaviour each test can choose.
 */

export interface FakeBridgeOptions {
  isNative?: boolean;
  platform?: 'android' | 'ios' | 'web';
  wakeLock?: WakeLockApiLike | null;
  /** Throw this from every `writeFile`, to exercise error paths. */
  writeError?: Error;
}

export class FakeFilesystem implements FilesystemLike {
  readonly files = new Map<string, string>();
  readonly dirs = new Set<string>();
  writeError: Error | null;

  constructor(writeError: Error | null = null) {
    this.writeError = writeError;
  }

  private key(path: string, directory?: Directory): string {
    return `${directory ?? 'DOCUMENTS'}/${path}`;
  }

  async writeFile(options: {
    path: string;
    data: string | Blob;
    directory?: Directory;
  }): Promise<WriteFileResult> {
    if (this.writeError) throw this.writeError;
    const key = this.key(options.path, options.directory);
    this.files.set(key, typeof options.data === 'string' ? options.data : '[blob]');
    return { uri: `file:///fake/${key}` };
  }

  async readFile(options: {
    path: string;
    directory?: Directory;
  }): Promise<{ data: string | Blob }> {
    const key = this.key(options.path, options.directory);
    const value = this.files.get(key);
    if (value === undefined) throw new Error(`file does not exist: ${key}`);
    return { data: value };
  }

  async deleteFile(options: { path: string; directory?: Directory }): Promise<void> {
    const key = this.key(options.path, options.directory);
    if (!this.files.delete(key)) throw new Error(`file does not exist: ${key}`);
  }

  async mkdir(options: { path: string; directory?: Directory }): Promise<void> {
    this.dirs.add(this.key(options.path, options.directory));
  }

  async readdir(options: { path: string; directory?: Directory }): Promise<ReaddirResult> {
    const prefix = `${this.key(options.path, options.directory)}/`;
    const names: ReaddirResult['files'] = [];
    for (const key of this.files.keys()) {
      if (!key.startsWith(prefix)) continue;
      const name = key.slice(prefix.length);
      if (!name.includes('/')) names.push({ name, type: 'file' } as ReaddirResult['files'][number]);
    }
    if (names.length === 0 && !this.dirs.has(this.key(options.path, options.directory))) {
      throw new Error(`directory does not exist: ${options.path}`);
    }
    return { files: names };
  }

  async stat(options: { path: string; directory?: Directory }): Promise<StatResult> {
    const key = this.key(options.path, options.directory);
    if (!this.files.has(key)) throw new Error(`file does not exist: ${key}`);
    return { type: 'file', size: 0, ctime: 0, mtime: 0, uri: `file:///fake/${key}` } as StatResult;
  }
}

export class FakeShare implements ShareLike {
  readonly calls: ShareOptions[] = [];

  async share(options: ShareOptions): Promise<ShareResult> {
    this.calls.push(options);
    return { activityType: 'test' };
  }
}

export class FakeStatusBar implements StatusBarLike {
  readonly styles: StyleOptions[] = [];
  readonly overlays: boolean[] = [];

  async setStyle(options: StyleOptions): Promise<void> {
    this.styles.push(options);
  }

  async setOverlaysWebView(options: { overlay: boolean }): Promise<void> {
    this.overlays.push(options.overlay);
  }
}

/** A wake-lock API whose `request` resolves with a recording sentinel. */
export class FakeWakeLock implements WakeLockApiLike {
  requests = 0;
  releases = 0;
  constructor(private readonly failWith: Error | null = null) {}

  async request(_type: 'screen'): Promise<WakeLockSentinelLike> {
    this.requests += 1;
    if (this.failWith) throw this.failWith;
    const self = this;
    return {
      async release(): Promise<void> {
        self.releases += 1;
      },
    };
  }
}

export class FakeBridge implements NativeBridge {
  readonly filesystem: FakeFilesystem;
  readonly share = new FakeShare();
  readonly statusBar = new FakeStatusBar();
  readonly isNative: boolean;
  readonly platform: 'android' | 'ios' | 'web';
  readonly wakeLock: WakeLockApiLike | null;

  constructor(options: FakeBridgeOptions = {}) {
    this.filesystem = new FakeFilesystem(options.writeError ?? null);
    this.isNative = options.isNative ?? true;
    this.platform = options.platform ?? 'android';
    this.wakeLock = options.wakeLock === undefined ? new FakeWakeLock() : options.wakeLock;
  }
}
