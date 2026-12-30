#!/usr/bin/env python3
"""Phase 3.1 — slice a Luhaidan surah MP3 into per-ayah WAVs, TILED.

Slice boundaries come from mp3quran's `ayat_timing` (`read=107`,
`muhammad-luhaidan/r1`), not from the CC0 ground-truth windows: the
slicer must be independent of the reference, otherwise candidates
would be scored on windows they were given.

Tiled, not interval-cut: slice N runs from ayah N's start_time to ayah
N+1's start_time, so the inter-ayah silence and the tail stay inside
a slice (the CTC aligner needs room after the last word instead of a
clipped boundary). ayat_timing has 84 rows for surah 36: ayah 0 is the
basmala (0 -> 3702 ms) plus ayahs 1..83. The last slice (ayah 83)
runs to the end of the source file, so the 84 durations sum to the
full source duration.

Do NOT assert that the ayah intervals alone sum to the surah length:
for surah 36 they sum to 824.78 s; the missing 33.23 s is silence.
That assertion fails however correct the slicing is.

Usage:
    python3 tools/timing/slice-ayahs.py 36 [--out-dir DIR]
        [--mp3 PATH] [--read 107]

Outputs 16 kHz mono WAVs (the rate torchaudio / WhisperX expect)
named NNN-00.wav (basmala) .. NNN-83.wav, plus a manifest.json with
the ayat_timing rows and the tiled ranges used. Verification: 84
files (for surah 36), durations summing within 0.1 s of the source
file's ffprobe duration, no empty slice, basmala file present and
labelled.

Commit the script, not the audio. Default output is git-ignored
(tools/timing/out/). The source MP3 is downloaded from the recorded
URL in public/data/reciters/muhammad-al-luhaidan/chapter/NNN.json and
verified against its recorded sha256 before slicing.
"""

import argparse
import hashlib
import json
import subprocess
import sys
import urllib.request
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
READ_ID = 107
SUM_TOLERANCE_S = 0.1


def fetch(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "qvg-phase3/1.0"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        return resp.read()


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def ffprobe_duration_s(path: Path) -> float:
    out = subprocess.run(
        ["ffprobe", "-v", "quiet", "-show_entries", "format=duration",
         "-of", "csv=p=0", str(path)],
        check=True, capture_output=True, text=True,
    ).stdout.strip()
    return float(out)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("surah", type=int)
    ap.add_argument("--out-dir", default=str(REPO_ROOT / "tools" / "timing" / "out"))
    ap.add_argument("--mp3", default=None, help="local MP3 (skips download)")
    ap.add_argument("--read", type=int, default=READ_ID)
    args = ap.parse_args()

    chapter_path = REPO_ROOT / (
        f"public/data/reciters/muhammad-al-luhaidan/chapter/{args.surah:03d}.json"
    )
    chapter = json.loads(chapter_path.read_text())
    expected_sha = chapter["audio"]["sha256"]
    url = chapter["audio"]["url"]

    out = Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    mp3_path = Path(args.mp3) if args.mp3 else out / f"{args.surah:03d}.mp3"
    if not args.mp3:
        mp3_path.write_bytes(fetch(url))
    digest = sha256(mp3_path.read_bytes())
    if digest != expected_sha:
        print(f"ERROR: sha256 mismatch for {mp3_path}: {digest} != {expected_sha}",
              file=sys.stderr)
        return 1

    timing = json.loads(fetch(
        f"https://mp3quran.net/api/v3/ayat_timing?surah={args.surah}&read={args.read}"
    ))
    rows = sorted(timing, key=lambda r: r["start_time"])
    if not rows or rows[0]["ayah"] != 0 or rows[0]["start_time"] != 0:
        print("ERROR: ayat_timing must start with ayah 0 at 0 ms", file=sys.stderr)
        return 1
    ayah_rows = [r for r in rows if r["ayah"] >= 1]
    if len(ayah_rows) != len(chapter["timestamps"]):
        print(
            f"ERROR: ayat_timing has {len(ayah_rows)} ayah rows (plus basmala), "
            f"ground truth has {len(chapter['timestamps'])} ayahs",
            file=sys.stderr,
        )
        return 1

    duration_s = ffprobe_duration_s(mp3_path)
    # Tile: slice i runs [start_i, start_{i+1}); the last slice runs to
    # the end of the file. Ayah 0 (the basmala) is a slice, labelled as
    # such; it is not part of the ground truth and is excluded from
    # scoring.
    tiles = []
    for i, r in enumerate(rows):
        start_ms = r["start_time"]
        end_ms = (rows[i + 1]["start_time"] if i + 1 < len(rows)
                  else round(duration_s * 1000))
        tiles.append({"ayah": r["ayah"], "label": "basmala" if r["ayah"] == 0
                      else f"{args.surah}:{r['ayah']}",
                      "startMs": start_ms, "endMs": end_ms,
                      "ayatTimingEndMs": r["end_time"]})

    written = []
    for t in tiles:
        if t["endMs"] <= t["startMs"]:
            print(f"ERROR: empty slice for {t['label']}", file=sys.stderr)
            return 1
        dest = out / f"{args.surah:03d}-{t['ayah']:02d}.wav"
        subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-i", str(mp3_path),
             "-ss", str(t["startMs"] / 1000), "-to", str(t["endMs"] / 1000),
             "-ar", "16000", "-ac", "1", "-acodec", "pcm_s16le", str(dest)],
            check=True,
        )
        written.append({**t, "file": dest.name,
                        "durationS": ffprobe_duration_s(dest)})

    summed = sum(w["durationS"] for w in written)
    if abs(summed - duration_s) > SUM_TOLERANCE_S:
        print(
            f"ERROR: sliced durations sum to {summed:.3f} s but the source "
            f"file is {duration_s:.3f} s (allowed difference: {SUM_TOLERANCE_S} s)",
            file=sys.stderr,
        )
        return 1
    if any(w["durationS"] <= 0 for w in written):
        print("ERROR: empty slice written", file=sys.stderr)
        return 1
    if not any(w["label"] == "basmala" for w in written):
        print("ERROR: basmala slice missing", file=sys.stderr)
        return 1

    manifest = {
        "surah": args.surah, "read": args.read, "audioUrl": url,
        "audioSha256": digest, "sourceDurationS": duration_s,
        "slicedTotalS": round(summed, 3), "sliceCount": len(written),
        "ayahCount": len(ayah_rows), "tiles": written,
    }
    (out / f"{args.surah:03d}.manifest.json").write_text(
        json.dumps(manifest, indent=2) + "\n")
    print(f"sliced {len(written)} tiles of surah {args.surah} -> {out} "
          f"(sum {summed:.3f} s of {duration_s:.3f} s)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
