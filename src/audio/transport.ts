import type { ClipPlayer } from './engine';

/** The exact clip a player was created for: the key a player is valid under. */
export interface ClipSpec {
  url: string;
  startSeconds: number;
  endSeconds?: number;
}

export interface LoadedPlayer {
  clip: ClipSpec;
  player: ClipPlayer;
}

export interface PendingLoad {
  clip: ClipSpec;
  promise: Promise<ClipPlayer>;
}

export function sameClip(a: ClipSpec | null, b: ClipSpec | null): boolean {
  if (!a || !b) return false;
  return a.url === b.url && a.startSeconds === b.startSeconds && a.endSeconds === b.endSeconds;
}

/**
 * A rejected play() used to escape as an unhandled rejection: nothing was
 * reported and the transport never flipped to playing, so the button looked
 * dead. Every rejection now becomes a message the user can act on.
 */
export function playFailureMessage(err: unknown): string {
  const name = typeof err === 'object' && err !== null ? (err as { name?: unknown }).name : null;
  if (name === 'NotAllowedError') {
    return 'The browser blocked playback before it started. Press Play again.';
  }
  const message = err instanceof Error ? err.message : '';
  return message.trim() ? `Playback could not start: ${message}` : 'Playback could not start.';
}

export function loadFailureMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : '';
  return message.trim() ? message : 'The recitation audio could not be loaded.';
}

/**
 * Everything the transport needs, read at play time rather than captured when
 * the click happened: a load that resolves after the selection changed is a
 * player the studio has already stopped.
 */
export interface PlaybackHost {
  clip: () => ClipSpec | null;
  loaded: () => LoadedPlayer | null;
  pending: () => PendingLoad | null;
  create: (clip: ClipSpec) => Promise<ClipPlayer>;
  onPlayer: (loaded: LoadedPlayer) => void;
  onError: (message: string, phase: 'load' | 'play') => void;
}

/** One retry: the selection can move once while a click waits on a load. */
const MAX_ATTEMPTS = 2;

/**
 * Start playback for the clip the studio is showing. Returns true only when a
 * player actually started.
 *
 * A player is reused only for the clip it was created for, and the clip is
 * re-read after every await: after a reciter or range change the old player
 * has had its source removed, and play() on it never settles. When a player is
 * ready, play() is called before the first await so the click still carries
 * its user activation into the browser's play() call.
 */
export async function startPlayback(host: PlaybackHost): Promise<boolean> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const clip = host.clip();
    if (!clip || !clip.url) return false;

    const loaded = host.loaded();
    const pending = host.pending();
    let player: ClipPlayer | null = null;

    if (loaded && sameClip(loaded.clip, clip)) {
      player = loaded.player;
    } else if (pending && sameClip(pending.clip, clip)) {
      try {
        player = await pending.promise;
      } catch (err) {
        host.onError(loadFailureMessage(err), 'load');
        return false;
      }
      if (!sameClip(host.clip(), clip)) continue;
      host.onPlayer({ clip, player });
    } else {
      try {
        player = await host.create(clip);
      } catch (err) {
        host.onError(loadFailureMessage(err), 'load');
        return false;
      }
      if (!sameClip(host.clip(), clip)) {
        // The selection moved while this player was being built: it belongs
        // to a clip nobody is looking at any more.
        player.stop();
        continue;
      }
      host.onPlayer({ clip, player });
    }

    if (!player) return false;
    try {
      await player.play();
    } catch (err) {
      host.onError(playFailureMessage(err), 'play');
      return false;
    }
    return true;
  }
  return false;
}
