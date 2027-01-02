#!/usr/bin/env python3
"""Regenerate the PWA and Android icon set from the repo logo.

Not part of the build: the PNGs are committed, so `npm run build:static`
needs nothing but Node. Run this only when the logo changes.

    python3 apps/pwa/generate-icons.py

Requires Pillow (`pip install pillow`). The logo is `public/download.png`
(transparent PNG); every icon is that mark centred on the studio's dark
surface colour, so the icon reads the same on a light or dark home screen.
"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
LOGO = ROOT / "public" / "download.png"
PWA_ICONS = Path(__file__).resolve().parent / "icons"
ANDROID_RES = ROOT / "apps" / "mobile" / "android" / "app" / "src" / "main" / "res"

# The studio's dark surface token (src/index.css, :root[data-theme='dark']).
BACKGROUND = (23, 28, 26, 255)


def mark() -> Image.Image:
    """The logo, cropped to its ink so it centres without its own padding."""
    logo = Image.open(LOGO).convert("RGBA")
    box = logo.getbbox()
    if box is None:
        raise SystemExit(f"{LOGO} is fully transparent")
    return logo.crop(box)


def square(mark_image: Image.Image, size: int, fill: float, radius: int = 0) -> Image.Image:
    """A `size` x `size` icon with the mark occupying `fill` of the width."""
    canvas = Image.new("RGBA", (size, size), BACKGROUND)
    target_w = max(1, int(size * fill))
    scale = target_w / mark_image.width
    target_h = max(1, int(mark_image.height * scale))
    scaled = mark_image.resize((target_w, target_h), Image.LANCZOS)
    canvas.alpha_composite(scaled, ((size - target_w) // 2, (size - target_h) // 2))
    if radius:
        mask = Image.new("L", (size, size), 0)
        from PIL import ImageDraw

        ImageDraw.Draw(mask).ellipse((0, 0, size - 1, size - 1), fill=255)
        canvas.putalpha(mask)
    return canvas


def splash(mark_image: Image.Image, width: int, height: int) -> Image.Image:
    """A splash screen: the mark centred on the brand surface."""
    canvas = Image.new("RGB", (width, height), BACKGROUND[:3])
    target = int(min(width, height) * 0.42)
    scale = target / mark_image.width
    target_h = int(mark_image.height * scale)
    scaled = mark_image.resize((target, target_h), Image.LANCZOS)
    canvas.paste(scaled, ((width - target) // 2, (height - target_h) // 2), scaled)
    return canvas


def write(image: Image.Image, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, "PNG", optimize=True)
    print(f"wrote {path.relative_to(ROOT)} ({image.width}x{image.height})")


def main() -> None:
    ink = mark()

    # PWA / browser
    write(square(ink, 192, 0.74), PWA_ICONS / "icon-192.png")
    write(square(ink, 512, 0.74), PWA_ICONS / "icon-512.png")
    # Maskable: keep the mark inside the safe circle (80% of the canvas).
    write(square(ink, 512, 0.56), PWA_ICONS / "icon-maskable-512.png")
    write(square(ink, 180, 0.70), PWA_ICONS / "apple-touch-icon.png")

    # Android launcher icons, one per density bucket.
    if not ANDROID_RES.is_dir():
        print("android project not present; skipped launcher icons")
        return
    densities = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}
    for bucket, factor in densities.items():
        legacy = int(48 * factor)
        write(square(ink, legacy, 0.72), ANDROID_RES / f"mipmap-{bucket}" / "ic_launcher.png")
        write(
            square(ink, legacy, 0.72, radius=1),
            ANDROID_RES / f"mipmap-{bucket}" / "ic_launcher_round.png",
        )
        # Adaptive foreground: 108dp canvas, art inside the 72dp safe zone.
        foreground = int(108 * factor)
        write(
            square(ink, foreground, 0.52),
            ANDROID_RES / f"mipmap-{bucket}" / "ic_launcher_foreground.png",
        )

    # Launch screens, matching the template's per-orientation sizes.
    splashes = {
        "drawable": (480, 320),
        "drawable-port-mdpi": (320, 480),
        "drawable-port-hdpi": (480, 800),
        "drawable-port-xhdpi": (720, 1280),
        "drawable-port-xxhdpi": (960, 1600),
        "drawable-port-xxxhdpi": (1280, 1920),
        "drawable-land-mdpi": (480, 320),
        "drawable-land-hdpi": (800, 480),
        "drawable-land-xhdpi": (1280, 720),
        "drawable-land-xxhdpi": (1600, 960),
        "drawable-land-xxxhdpi": (1920, 1280),
    }
    for folder, (w, h) in splashes.items():
        write(splash(ink, w, h), ANDROID_RES / folder / "splash.png")

    # Adaptive-icon background colour, so the launcher icon matches the app.
    background_xml = ANDROID_RES / "values" / "ic_launcher_background.xml"
    background_xml.write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<resources>\n"
        '    <color name="ic_launcher_background">#171C1A</color>\n'
        "</resources>\n"
    )
    print(f"wrote {background_xml.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
