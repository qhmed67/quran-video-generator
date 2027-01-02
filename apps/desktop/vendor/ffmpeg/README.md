# The bundled encoder

`fetch-ffmpeg.mjs` downloads an **LGPL** build of ffmpeg and keeps only
`bin/ffmpeg` and the licence text. Nothing here is committed.

## What is shipped, and its licence

- Build: BtbN/FFmpeg-Builds, `ffmpeg-n9.1-latest-linux64-lgpl-9.1.tar.xz`
  (measured 2027-01-02: `ffmpeg version n9.1-71-g6642cd76fc-20270102`).
- Licence: **LGPL-3.0-or-later** (`--enable-version3` in its configuration), no
  `--enable-gpl`, `--disable-libx264`, `--disable-libx265`. The tarball ships
  `LICENSE.txt`, which is copied next to the binary and into the package.
- Encoders used: `libopenh264` for H.264 video and ffmpeg's native `aac` for
  audio. OpenH264 is BSD-licensed **and** carries Cisco's royalty terms: Cisco's
  royalty-free coverage applies to the binaries Cisco distributes, not to a
  third-party rebuild. That distinction matters if this is ever sold; the
  fallback is a platform H.264 encoder (`h264_videotoolbox`, `h264_nvenc`,
  `h264_vaapi`) on machines that have one, or OpenH264 from Cisco's own release.

## Obligations that ship with it

LGPL-3.0 requires: the licence text (copied), a notice that the app uses the
library and which version, and a way to relink a modified library — for a static
build that means offering the corresponding source and the object files, or the
written offer. In practice the package carries `LICENSE.txt`, this README, and
`SOURCE-OFFER.txt`, which names the exact ffmpeg version, where its source is
available, and how to request the source and the relinkable object files. All
four files travel together in the package's `resources/ffmpeg` directory, which
is a copy of this one.
