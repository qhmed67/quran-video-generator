import type {
  ExportCapability,
  ExportEngine,
  ExportEngineId,
  ExportJob,
  ExportProgress,
  ExportResult,
} from '../ports/ExportEngine';
import { ScreenWakeLock } from './keepAwake';

/**
 * The ExportEngine the shell uses: the encoding engine itself, wrapped in
 * the lifecycle a phone needs.
 *
 * `id` is the wrapped engine's id, never `'native'`. The native
 * `QvgExport` hardware encoder is Phase 5 of `docs/plan-mobile.md` and does
 * not exist yet, so claiming `'native'` here would misreport which encoder
 * produced the file, the UI shows that id to the user.
 *
 * What the wrapper adds today: the screen stays awake for the length of the
 * export, and the lock is released on success, failure and cancellation.
 */
export class NativeExportEngine implements ExportEngine {
  readonly id: ExportEngineId;

  constructor(
    private readonly inner: ExportEngine,
    private readonly wakeLock: ScreenWakeLock,
  ) {
    this.id = inner.id;
  }

  isSupported(): Promise<ExportCapability> {
    return this.inner.isSupported();
  }

  async export(
    job: ExportJob,
    onProgress: (p: ExportProgress) => void,
    signal: AbortSignal,
  ): Promise<ExportResult> {
    const release = await this.wakeLock.acquire();
    try {
      return await this.inner.export(job, onProgress, signal);
    } finally {
      await release();
    }
  }
}
