/**
 * Contact sheet (plan §A.8): renders the first ayah of all 114 surahs at
 * 9:16 and 1:1, plus the 10 longest verses, through the real `renderFrame`
 * into one PNG grid. A human can spot a broken layout in one glance; the
 * sheet is the reviewer artifact for layout changes.
 *
 * Regenerate with: npm run layout:contact-sheet
 */
import { renderFrame, defaultBounds } from '../src/render/renderFrame';
import { drawBackground, GRADIENT_PRESETS } from '../src/render/background';
import { countArabicLetters, stripAyahOrnaments, stripQuranicMarks } from '@qvg/core';
import type { CaptionTimeline, VerseTimelineEntry } from '@qvg/core';
import type { FontSet } from '../src/render/fonts';

const FONT: FontSet = {
  uthmani: "'KFGQPC HAFS Uthmanic Script', 'Noto Naskh Arabic', serif",
  translation: 'system-ui, -apple-system, sans-serif',
  uthmaniLoaded: true,
};

function appWordCount(text: string): number {
  return stripAyahOrnaments(stripQuranicMarks(text))
    .split(' ')
    .map((w) => w.trim())
    .filter((w) => w.length > 0 && countArabicLetters(w) > 0).length;
}

interface VerseText {
  verseKey: string;
  text: string;
  words: number;
}

function timelineFor(v: VerseText): CaptionTimeline {
  const surah = Number(v.verseKey.split(':')[0]);
  const ayahNumber = Number(v.verseKey.split(':')[1]);
  const parts = v.text.split(/\s+/).filter(Boolean);
  let t = 0;
  const words = parts.map((text, i) => {
    const seg = { index: i, text, startSeconds: t, endSeconds: t + 0.5 };
    t += 0.5;
    return seg;
  });
  const entry: VerseTimelineEntry = {
    verseKey: v.verseKey,
    ayahNumber,
    startSeconds: 0,
    endSeconds: t + 0.5,
    uthmani: v.text,
    translation: '',
    words,
  };
  return {
    version: 1,
    units: { time: 'seconds' },
    meta: {
      granularity: 'word',
      sourceChain: ['contact-sheet'],
      reciterId: 'sheet',
      surah,
      versesFrom: ayahNumber,
      versesTo: ayahNumber,
      audioUrl: '',
      clipStartOffsetSeconds: 0,
      captions: {
        uthmani: true,
        translation: { enabled: false, translationId: 131, language: 'en' },
      },
    },
    verses: [entry],
    fade: { inSeconds: 0.25, outSeconds: 0.25 },
  };
}

const CELL_W = 216;
const COLS = 10;

function renderCell(v: VerseText, frameW: number, frameH: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = frameW;
  canvas.height = frameH;
  const timeline = timelineFor(v);
  const mid = (timeline.verses[0].startSeconds + timeline.verses[0].endSeconds) / 2;
  renderFrame(canvas, {
    tSeconds: mid,
    timeline,
    captionsOn: { uthmani: true, translation: false },
    fonts: FONT,
    frameWidth: frameW,
    frameHeight: frameH,
    bounds: defaultBounds(frameW, frameH),
    wordHighlightEnabled: false,
    drawBackground: (c) => drawBackground(c, GRADIENT_PRESETS[0], null, frameW, frameH),
  });
  return canvas;
}

async function main(): Promise<void> {
  const status = document.getElementById('status');
  if ('fonts' in document) {
    await document.fonts.load(`400 100px 'KFGQPC HAFS Uthmanic Script'`);
    await document.fonts.ready;
  }

  const all: VerseText[] = [];
  const firsts: VerseText[] = [];
  for (let surah = 1; surah <= 114; surah += 1) {
    const res = await fetch(
      `https://api.quran.com/api/v4/quran/verses/uthmani?chapter_number=${surah}&per_page=300`,
    );
    const data = (await res.json()) as {
      verses: { verse_key: string; text_uthmani: string }[];
    };
    if (status) status.textContent = `fetching surah ${surah}/114`;
    for (const row of data.verses) {
      all.push({
        verseKey: row.verse_key,
        text: row.text_uthmani,
        words: appWordCount(row.text_uthmani),
      });
    }
    const first = data.verses[0];
    if (first) {
      firsts.push({
        verseKey: first.verse_key,
        text: first.text_uthmani,
        words: appWordCount(first.text_uthmani),
      });
    }
  }
  const longest = [...all].sort((a, b) => b.words - a.words).slice(0, 10);

  const sections: { title: string; verses: VerseText[]; w: number; h: number; cellH: number }[] = [
    { title: 'First ayah of all 114 surahs — 9:16', verses: firsts, w: 1080, h: 1920, cellH: 384 },
    { title: 'First ayah of all 114 surahs — 1:1', verses: firsts, w: 1080, h: 1080, cellH: 216 },
    { title: '10 longest verses — 9:16', verses: longest, w: 1080, h: 1920, cellH: 384 },
  ];

  const headerH = 48;
  const sheetW = COLS * CELL_W;
  const sheetH = sections.reduce(
    (sum, s) => sum + headerH + Math.ceil(s.verses.length / COLS) * s.cellH,
    0,
  );
  const sheet = document.createElement('canvas');
  sheet.width = sheetW;
  sheet.height = sheetH;
  const sctx = sheet.getContext('2d');
  if (!sctx) throw new Error('no sheet context');
  sctx.fillStyle = '#101010';
  sctx.fillRect(0, 0, sheetW, sheetH);

  let y = 0;
  for (const section of sections) {
    sctx.fillStyle = '#ddd';
    sctx.font = '600 24px system-ui, sans-serif';
    sctx.textAlign = 'left';
    sctx.fillText(section.title, 12, y + 32);
    y += headerH;
    for (let i = 0; i < section.verses.length; i += 1) {
      const v = section.verses[i];
      const rendered = renderCell(v, section.w, section.h);
      const col = i % COLS;
      const row = Math.floor(i / COLS);
      const cx = col * CELL_W;
      const cy = y + row * section.cellH;
      sctx.drawImage(rendered, cx, cy, CELL_W, section.cellH);
      sctx.fillStyle = 'rgba(0,0,0,0.65)';
      sctx.fillRect(cx, cy, 64, 22);
      sctx.fillStyle = '#fff';
      sctx.font = '600 14px system-ui, sans-serif';
      sctx.fillText(v.verseKey, cx + 4, cy + 16);
      if (status) status.textContent = `${section.title}: ${i + 1}/${section.verses.length}`;
    }
    y += Math.ceil(section.verses.length / COLS) * section.cellH;
  }

  (window as unknown as { __sheet?: string }).__sheet = sheet.toDataURL('image/png');
  if (status) status.textContent = 'done';
}

void main();
