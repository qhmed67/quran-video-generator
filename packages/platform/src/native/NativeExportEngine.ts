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
 * Export lifecycle wrapper: keeps the screen awake for the length of an
 * export and releases the lock on success, failure and cancellation.
 *
 * NOT WIRED INTO THE SHIPPED APP YET. `src/App.tsx` calls
 * `src/export/webcodecs.ts` directly and constructs no `ExportEngine`, so
 * this class does not run on device. It is the seam Phase 5's native
 * `QvgExport` encoder plugs into, and it is tested here so that wiring it
 * later is a two-line change rather than a new implementation.
 *
 * `id` is the wrapped engine's id, never `'native'`: the hardware encoder
 * does not exist yet, and the UI shows that id to the user, so claiming
 * `'native'` would misreport which encoder produced the file.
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
