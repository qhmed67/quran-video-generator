#!/usr/bin/env python3
"""Check one word boundary against its audio file (P2 evidence tool).

Decodes the MP3 with ffmpeg to 16 kHz mono WAV, scans 10 ms RMS frames,
and reports the first loud frame inside a ±2 s window around the expected
word start (i.e. the speech onset after the preceding pause). Connected
mid-ayah boundaries have no silence to detect — use an ayah-initial word.

Usage:
  python3 tools/timing/check-boundary.py <audio.mp3> <expectedStartMs>
"""
import subprocess
import sys
import tempfile
import wave

FRAME_MS = 10


def main() -> None:
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(2)
    audio_path = sys.argv[1]
    expected_ms = int(sys.argv[2])

    with tempfile.NamedTemporaryFile(suffix=".wav") as tmp:
        subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-i", audio_path,
             "-ac", "1", "-ar", "16000", "-f", "wav", tmp.name],
            check=True,
        )
        with wave.open(tmp.name, "rb") as wav:
            rate = wav.getframerate()
            frames = wav.getnframes()
            raw = wav.readframes(frames)

    import struct

    samples = struct.unpack(f"<{len(raw) // 2}h", raw)
    hop = rate * FRAME_MS // 1000
    rms = []
    for start in range(0, len(samples) - hop, hop):
        chunk = samples[start : start + hop]
        level = (sum(s * s for s in chunk) / hop) ** 0.5 / 32768.0
        rms.append(level)

    center = expected_ms // FRAME_MS
    lo = max(0, center - 200)
    hi = min(len(rms), center + 200)
    window = sorted(rms[lo:hi])
    baseline = window[int(len(window) * 0.10)]
    peak = window[int(len(window) * 0.95)]
    threshold = baseline + 0.3 * (peak - baseline)
    # Speech onset = quiet(200ms) -> loud transition; pick the one nearest
    # the expected start (earlier speech in the window is a different word).
    candidates = []
    for i in range(max(lo, 20), hi - 2):
        quiet_before = sum(rms[i - 20 : i]) / 20 < threshold
        loud = rms[i] > threshold and rms[i + 1] > threshold and rms[i + 2] > threshold
        if quiet_before and loud:
            candidates.append(i)
    onset = min(candidates, key=lambda i: abs(i - center), default=None)
    if onset is None:
        print(f"no onset in window: expected={expected_ms}ms threshold={threshold:.4f} "
              f"(baseline={baseline:.4f} peak={peak:.4f})")
        sys.exit(1)
    detected_ms = onset * FRAME_MS
    print(
        f"expectedStartMs={expected_ms} detectedOnsetMs={detected_ms} "
        f"offsetMs={detected_ms - expected_ms} threshold={threshold:.4f} "
        f"(baseline={baseline:.4f} peak={peak:.4f})"
    )


if __name__ == "__main__":
    main()
