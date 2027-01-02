// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import App from './App';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CaptionTimeline } from '@qvg/core';
import type { ClipPlayer } from './audio/engine';
import { startPlayback } from './audio/transport';
import type { ClipSpec, LoadedPlayer, PendingLoad, PlaybackHost } from './audio/transport';
import { buildFailed, buildSucceeded } from './data/buildOutcome';
import { noWordTimingNote } from './components/studioControls';
import { clearLocalTimingsCache } from './data/localTimings';
import { clearReciterCatalogCache, fetchReciterCatalog, resolveTiming } from './data/resolver';
import type { WordTimingEvidence } from './data/types';

const CLIP_A: ClipSpec = { url: 'https://example.test/a.mp3', startSeconds: 0, endSeconds: 10 };
const CLIP_B: ClipSpec = { url: 'https://example.test/b.mp3', startSeconds: 4, endSeconds: 20 };

type PlayMock = ReturnType<typeof vi.fn>;

function fakePlayer(): {
  player: ClipPlayer;
  play: PlayMock;
  pause: PlayMock;
  stop: PlayMock;
} {
  const play = vi.fn(async () => undefined);
  const pause = vi.fn();
  const stop = vi.fn();
  const seek = vi.fn();
  const player: ClipPlayer = {
    element: {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLAudioElement,
    play: play as unknown as ClipPlayer['play'],
    pause: pause as unknown as ClipPlayer['pause'],
    stop: stop as unknown as ClipPlayer['stop'],
    timeSeconds: () => 0,
    seek: seek as unknown as ClipPlayer['seek'],
  };
  return { player, play, pause, stop };
}

interface PlaybackState {
  clip: ClipSpec | null;
  loaded: LoadedPlayer | null;
  pending: PendingLoad | null;
  create: (clip: ClipSpec) => Promise<ClipPlayer>;
}

function playbackOptions(over: Partial<PlaybackState> = {}): {
  value: PlaybackHost;
  state: PlaybackState;
  onError: PlayMock;
  onPlayer: PlayMock;
} {
  const onError = vi.fn();
  const onPlayer = vi.fn();
  const state: PlaybackState = {
    clip: CLIP_A,
    loaded: null,
    pending: null,
    create: async () => {
      throw new Error('create should not have been called');
    },
    ...over,
  };
  return {
    onError,
    onPlayer,
    state,
    value: {
      clip: () => state.clip,
      loaded: () => state.loaded,
      pending: () => state.pending,
      create: (clip) => state.create(clip),
      onPlayer,
      onError,
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  clearLocalTimingsCache();
  clearReciterCatalogCache();
});

describe('the transport starts the clip the studio is showing', () => {
  it('reports a blocked play() instead of leaving it unhandled', async () => {
    const { player, play } = fakePlayer();
    play.mockRejectedValue(
      Object.assign(new Error('play() failed because the user didn’t interact'), {
        name: 'NotAllowedError',
      }),
    );
    const { value, onError } = playbackOptions({ loaded: { clip: CLIP_A, player } });

    await expect(startPlayback(value)).resolves.toBe(false);

    expect(play).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
    const [message, phase] = onError.mock.calls[0] as [string, string];
    expect(phase).toBe('play');
    expect(message).toMatch(/Press Play again/i);
  });

  it('never plays the previous clip’s player once the selection has changed', async () => {
    // The confirmed defect: after a reciter change the old player has had its
    // source removed, and play() on it never settles, so the studio sat there
    // looking dead with no message.
    const previous = fakePlayer();
    const next = fakePlayer();
    const pending: PendingLoad = { clip: CLIP_B, promise: Promise.resolve(next.player) };
    const { value, onPlayer } = playbackOptions({
      clip: CLIP_B,
      loaded: { clip: CLIP_A, player: previous.player },
      pending,
    });

    await expect(startPlayback(value)).resolves.toBe(true);

    expect(previous.play).not.toHaveBeenCalled();
    expect(next.play).toHaveBeenCalledTimes(1);
    expect(onPlayer).toHaveBeenCalledWith({ clip: CLIP_B, player: next.player });
  });

  it('does not play a load that resolved after the selection changed', async () => {
    // The reproduction: the click waited on the previous clip's load, the
    // reciter changed meanwhile, the effect stopped that player, and play()
    // ran on an element with no source — which never settles.
    const previous = fakePlayer();
    const fresh = fakePlayer();
    let release: (player: ClipPlayer) => void = () => undefined;
    const slow = new Promise<ClipPlayer>((resolve) => {
      release = resolve;
    });
    const { value, state, onPlayer } = playbackOptions({
      clip: CLIP_A,
      pending: { clip: CLIP_A, promise: slow },
    });

    const started = startPlayback(value);
    state.clip = CLIP_B;
    state.pending = { clip: CLIP_B, promise: Promise.resolve(fresh.player) };
    release(previous.player);

    await expect(started).resolves.toBe(true);

    expect(previous.play).not.toHaveBeenCalled();
    expect(fresh.play).toHaveBeenCalledTimes(1);
    expect(onPlayer).toHaveBeenCalledTimes(1);
    expect(onPlayer).toHaveBeenCalledWith({ clip: CLIP_B, player: fresh.player });
  });

  it('calls play() before the first await when the player is already loaded', async () => {
    // The click's user activation only reaches a play() call made in the same
    // task, so a ready player must not wait behind an await.
    const { player, play } = fakePlayer();
    const { value } = playbackOptions({ loaded: { clip: CLIP_A, player } });

    const started = startPlayback(value);

    expect(play).toHaveBeenCalledTimes(1);
    await expect(started).resolves.toBe(true);
  });

  it('reports a load failure as a load failure and never calls play()', async () => {
    let fail: (err: Error) => void = () => undefined;
    const promise = new Promise<ClipPlayer>((_resolve, reject) => {
      fail = reject;
    });
    const pending: PendingLoad = { clip: CLIP_A, promise };
    const { value, onError, onPlayer } = playbackOptions({ pending });

    const started = startPlayback(value);
    fail(new Error('audio failed to load'));

    await expect(started).resolves.toBe(false);
    expect(onPlayer).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
    const [message, phase] = onError.mock.calls[0] as [string, string];
    expect(phase).toBe('load');
    expect(message).toBe('audio failed to load');
  });

  it('does nothing, and reports nothing, when there is no clip to play', async () => {
    const { value, onError } = playbackOptions({ clip: null });
    await expect(startPlayback(value)).resolves.toBe(false);
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('a failed build does not leave the previous reciter on screen', () => {
  it('drops the previous timeline and its notice when the rebuild fails', () => {
    const previousTimeline = {
      meta: { granularity: 'word', wordTimingKind: 'measured' },
      verses: [],
    } as unknown as CaptionTimeline;
    const previous = buildSucceeded(previousTimeline, 'previous reciter notice');

    const outcome = buildFailed(previous, 'Failed to fetch', { sameSelection: false });

    // The badge and the duration are read off this timeline, so an empty one
    // is what removes the previous reciter's timing from the studio.
    expect(outcome.timeline).toBeNull();
    expect(outcome.notice).toBeNull();
    expect(outcome.error).toBe('Failed to fetch');
  });

  it('keeps the frame when the failure is for the selection already on screen', () => {
    const timeline = { meta: { granularity: 'word' }, verses: [] } as unknown as CaptionTimeline;
    const previous = buildSucceeded(timeline, 'notice');

    const outcome = buildFailed(previous, 'Failed to fetch', { sameSelection: true });

    // A transient failure must not blank a frame that is still this
    // selection's own timing.
    expect(outcome.timeline).toBe(timeline);
    expect(outcome.notice).toBe('notice');
    expect(outcome.error).toBe('Failed to fetch');
  });

  it('keeps the timeline and clears the error when the rebuild succeeds', () => {
    const timeline = { meta: { granularity: 'word' }, verses: [] } as unknown as CaptionTimeline;
    const outcome = buildSucceeded(timeline, 'notice');
    expect(outcome.timeline).toBe(timeline);
    expect(outcome.notice).toBe('notice');
    expect(outcome.error).toBeNull();
  });
});

describe('the no-word-timing note says why, for the surah it was proven on', () => {
  const RECORDED_REASON =
    'Surah 36 timing (745.28s) does not match served mp3quran audio (872.05s): delta +126.77s (+17.0%)';
  const evidence: WordTimingEvidence = {
    status: 'none',
    source: 'local',
    surah: 36,
    reason: 'no-segments',
    detail: RECORDED_REASON,
  };

  it('carries the reason the shipped file records', () => {
    const note = noWordTimingNote(evidence, 36);
    expect(note).not.toBeNull();
    expect(note).toContain('745.28s');
    expect(note).toContain('surah 36');
  });

  it('is not shown for a surah it was never proven on', () => {
    expect(noWordTimingNote(evidence, 1)).toBeNull();
  });

  it('is not shown without proof of absence', () => {
    expect(noWordTimingNote(undefined, 36)).toBeNull();
    expect(noWordTimingNote({ status: 'word' }, 36)).toBeNull();
    expect(noWordTimingNote({ status: 'unknown' }, 36)).toBeNull();
  });
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function stubFetch(routes: Record<string, () => Response>): void {
  clearLocalTimingsCache();
  clearReciterCatalogCache();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request): Promise<Response> => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const url = raw.startsWith('/api/proxy')
        ? decodeURIComponent(raw.split('url=')[1] ?? raw)
        : raw;
      for (const [key, make] of Object.entries(routes)) {
        if (url.includes(key)) return make();
      }
      return json({}, 404);
    }),
  );
}

describe('a bundled no-word-timing reciter keeps the reason its file records', () => {
  it('marks the catalog entry with the recorded reason, not a bare "no-segments"', async () => {
    stubFetch({
      '/data/reciters/index.json': () =>
        json({
          reciters: [
            {
              slug: 'abdul-basit-murattal',
              name: 'Abdul Basit Abdul Samad (Murattal)',
              license: { id: 'CC-BY-4.0', attribution: null },
            },
          ],
        }),
      '/data/reciters/abdul-basit-murattal/chapter/036.json': () =>
        json({
          schema: 'qvg.timing.v1',
          surah: 36,
          audio_url: 'https://example.test/036.mp3',
          granularity: 'no-word-timing',
          wordTimingReason:
            'Surah 36 timing (745.28s) does not match served mp3quran audio (872.05s): delta +126.77s (+17.0%); per-ayah scale 1.044–1.547 (med 1.188, diff recording).',
          timestamps: [
            {
              verse_key: '36:1',
              timestamp_from: 850,
              timestamp_to: 3480,
              segments: [[1, 850, 3480]],
            },
          ],
        }),
      '/resources/chapter_reciters': () => json({ reciters: [] }),
    });

    const catalog = await fetchReciterCatalog();
    const timing = await resolveTiming({
      reciterId: 'abdul-basit-murattal',
      surah: 36,
      verses: [1, 1],
    });
    expect(timing.granularity).toBe('no-word-timing');

    await vi.waitFor(() => {
      expect(catalog.options.find((o) => o.id === 'abdul-basit-murattal')?.wordTiming?.status).toBe(
        'none',
      );
    });
    const mark = catalog.options.find((o) => o.id === 'abdul-basit-murattal')?.wordTiming;
    expect(mark?.status).toBe('none');
    if (mark?.status !== 'none') throw new Error('unreachable');
    expect(mark.detail).toContain('745.28s');
    expect(mark.detail).toContain('126.77s');
  });
});

/* ── The studio itself: the selection the user made, not the load in flight ── */

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

interface StudioHarness {
  husaryChapter: ReturnType<typeof deferred<Response>>;
  husaryChapterBody: Record<string, unknown>;
}

function studioFetch(): StudioHarness {
  const husaryChapter = deferred<Response>();
  const wordChapter = {
    schema: 'qvg.timing.v1',
    surah: 36,
    audio_url: 'https://example.test/luhaidan-036.mp3',
    granularity: 'word',
    timestamps: [1, 2, 3, 4, 5].map((ayah) => ({
      verse_key: `36:${ayah}`,
      timestamp_from: (ayah - 1) * 4000,
      timestamp_to: ayah * 4000,
      segments: [[1, (ayah - 1) * 4000, ayah * 4000]],
    })),
  };
  const husaryChapterBody = {
    ...wordChapter,
    audio_url: 'https://example.test/husary-036.mp3',
  };
  const verses = {
    verses: [1, 2, 3, 4, 5].map((ayah) => ({
      verse_key: `36:${ayah}`,
      text_uthmani: `ayah ${ayah}`,
    })),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request): Promise<Response> => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      // Proxied requests carry the upstream URL percent-encoded.
      const url = raw.startsWith('/api/proxy')
        ? decodeURIComponent(raw.split('url=')[1] ?? raw)
        : raw;
      if (url.includes('/data/reciters/index.json')) {
        return json({
          reciters: [
            { slug: 'muhammad-al-luhaidan', name: 'Luhaidan', license: { id: 'CC0-1.0' } },
            { slug: 'husary', name: 'Husary', license: { id: 'CC-BY-4.0' } },
          ],
        });
      }
      if (url.includes('/data/reciters/muhammad-al-luhaidan/chapter/036.json')) {
        return json(wordChapter);
      }
      if (url.includes('/data/reciters/husary/chapter/036.json')) {
        // Held open: the reciter switch stays in flight for the whole test.
        return husaryChapter.promise;
      }
      if (url.includes('/resources/chapter_reciters')) return json({ reciters: [] });
      if (url.includes('/quran/verses/uthmani')) return json(verses);
      return json({}, 404);
    }),
  );
  return { husaryChapter, husaryChapterBody };
}

function audioHarness(): { played: string[] } {
  const played: string[] = [];
  const RealAudio = window.Audio;
  class RecordingAudio extends RealAudio {
    constructor() {
      super();
      // jsdom never loads media: announce metadata so playClip can resolve.
      window.setTimeout(() => this.dispatchEvent(new Event('loadedmetadata')), 0);
    }
  }
  vi.stubGlobal('Audio', RecordingAudio);
  vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    played.push(this.src);
    return Promise.resolve();
  });
  vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  vi.spyOn(window.HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  return { played };
}

describe('pressing Play inside a reciter switch', () => {
  it('never starts the previous reciter and says why the transport is waiting', async () => {
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }) as unknown as typeof window.matchMedia;
    const harness = studioFetch();
    // The catalog and chapter caches are module-level: drop what the earlier
    // tests stubbed in before mounting the real studio.
    clearLocalTimingsCache();
    clearReciterCatalogCache();
    const { played } = audioHarness();
    const { container } = render(<App />);

    const playButton = () =>
      container.querySelector('.transport__play') as HTMLButtonElement | null;
    const reciterSelect = () =>
      container.querySelector('.rail--source select') as HTMLSelectElement | null;

    // The first selection is fully built and playable.
    await waitFor(() => expect(reciterSelect()?.value).toBe('muhammad-al-luhaidan'), {
      timeout: 5000,
    });
    await waitFor(() => expect(playButton()?.disabled).toBe(false), { timeout: 5000 });
    expect(played).toEqual([]);

    // Switch reciter; its timing is still loading when the user presses Play.
    fireEvent.change(reciterSelect()!, { target: { value: 'husary' } });

    // Pressing Play here used to start the reciter the user just left.
    fireEvent.click(playButton()!);
    // Give any play() call the click could start a moment to land: on the
    // unfixed studio this is where the previous reciter's mp3 shows up.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(played).toEqual([]);
    // The transport is disabled instead, with the reason on screen.
    expect(playButton()?.disabled).toBe(true);
    expect(container.textContent).toMatch(/Loading Husary for surah 36/);

    // Once the selected reciter's timing lands, Play starts THAT reciter.
    harness.husaryChapter.resolve(json(harness.husaryChapterBody));
    await waitFor(() => expect(playButton()?.disabled).toBe(false), { timeout: 5000 });
    fireEvent.click(playButton()!);
    await waitFor(() => expect(played).toHaveLength(1), { timeout: 5000 });
    expect(played[0]).toContain('husary-036.mp3');
  }, 20000);
});

afterEach(() => {
  cleanup();
});
