import { Directory } from '@capacitor/filesystem';
import type { FilePort } from '../ports/FilePort';
import { BrowserFilePort } from '../adapters/web/File';
import type { NativeBridge } from './bridge';

/**
 * Native file port.
 *
 * Picking reuses the DOM file input: Capacitor's `BridgeActivity` implements
 * `onShowFileChooser`, so `<input type="file">` opens the Android document
 * picker inside the WebView. Saving and sharing go through the OS share
 * sheet, because an app has no download folder to write to directly, the
 * bytes are written to the app cache first and the share sheet's "Files" /
 * "Photos" / messaging targets take it from there.
 *
 * Writing to the Gallery through MediaStore needs a native plugin that this
 * branch does not add (see `docs/adr/ADR-003-mobile-shell.md`); the share
 * sheet is the supported path until Phase 5 lands.
 */
export class NativeFilePort implements FilePort {
  constructor(
    private readonly bridge: NativeBridge,
    private readonly picker: FilePort = new BrowserFilePort(),
  ) {}

  pickFile(options?: { accept?: string }): Promise<File | null> {
    return this.picker.pickFile(options);
  }

  async saveFile(file: File, suggestedName: string): Promise<void> {
    await this.handToShareSheet(file, suggestedName);
  }

  async shareFile(file: File, suggestedName: string): Promise<void> {
    await this.handToShareSheet(file, suggestedName);
  }

  private async handToShareSheet(file: File, suggestedName: string): Promise<void> {
    const data = toBase64(new Uint8Array(await file.arrayBuffer()));
    const written = await this.bridge.filesystem.writeFile({
      path: `share/${safeFileName(suggestedName)}`,
      data,
      directory: Directory.Cache,
      recursive: true,
    });
    await this.bridge.share.share({
      title: suggestedName,
      files: [written.uri],
      dialogTitle: 'Save or share',
    });
  }
}

/**
 * Keep the user's name but drop anything that is a path, illegal on ext4/FAT,
 * or invisible: an Arabic-titled export keeps its extension and gets a usable
 * stem instead of a name made only of dashes.
 */
export function safeFileName(name: string): string {
  const dot = name.lastIndexOf('.');
  const hasExtension = dot > 0 && name.length - dot <= 8;
  const stem = hasExtension ? name.slice(0, dot) : name;
  const extension = hasExtension ? name.slice(dot + 1).replace(/[^A-Za-z0-9]/g, '') : '';
  const cleaned = stem
    .replace(/[^A-Za-z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  const safeStem = cleaned.length > 0 ? cleaned : 'export';
  return extension.length > 0 ? `${safeStem}.${extension}` : safeStem;
}

/**
 * `Filesystem.writeFile` takes base64 on native (Blob is web-only), so bytes
 * cross the bridge as a string. Chunked to stay under the argument limit of
 * `String.fromCharCode`.
 */
export function toBase64(bytes: Uint8Array): string {
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
