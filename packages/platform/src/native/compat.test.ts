import { describe, expect, it } from 'vitest';
import * as web from '../adapters/web/index';
import * as compat from './compat';

/**
 * The mobile build aliases the whole `@qvg/platform/web` specifier to
 * `compat.ts`. That makes the module's export surface a contract: a name the
 * web module exports but this one does not would resolve to `undefined` in a
 * mobile build (or fail the bundle), with no fallback and no warning at the
 * call site. These tests fail the moment the two surfaces drift.
 */
describe('native adapter swap', () => {
  it('exports exactly the names the web module exports', () => {
    expect(Object.keys(compat).sort()).toEqual(Object.keys(web).sort());
  });

  it('swaps the two adapters the app constructs today', () => {
    expect(compat.LocalStoragePort).not.toBe(web.LocalStoragePort);
    expect(compat.BrowserFilePort).not.toBe(web.BrowserFilePort);
  });

  it('leaves the ports that have no native adapter on the web implementations', () => {
    expect(compat.BrowserHttpPort).toBe(web.BrowserHttpPort);
    expect(compat.BrowserAudioPort).toBe(web.BrowserAudioPort);
    expect(compat.BrowserFontLoader).toBe(web.BrowserFontLoader);
    expect(compat.WebHapticsPort).toBe(web.WebHapticsPort);
  });

  it('builds the swapped adapters without a bridge call', () => {
    // Constructing must not reach for a plugin: in a browser (or here) there
    // is no native bridge, and the app constructs both on mount.
    expect(() => new compat.LocalStoragePort()).not.toThrow();
    expect(() => new compat.BrowserFilePort()).not.toThrow();
  });
});
