/**
 * Keyboard harness for the three controls ADR-004 fixes: the inspector group
 * tabs, the crop modal's aspect segmented control, and the crop modal itself.
 *
 * Mounts the real components with the real stylesheet so tests/gate/a11y-keyboard.mjs
 * can drive them with the keyboard only. Not part of the app bundle.
 */
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import CropModal from '../src/components/CropModal';
import type { CropAspect } from '../src/components/CropModal';
import { Inspector } from '../src/render/Inspector';
import { createDefaultStyle } from '../src/render/wordStyleProps';
import type { SelectionState } from '../src/render/previewSelection';

const style = createDefaultStyle();
const selection: SelectionState = {
  type: 'word',
  start: { surah: 36, ayah: 1, word: 0 },
  end: { surah: 36, ayah: 1, word: 0 },
  current: { surah: 36, ayah: 1, word: 0 },
};

function makeImage(): Promise<HTMLImageElement> {
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 320;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#123';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const img = new Image();
  img.src = canvas.toDataURL('image/png');
  return img.decode().then(() => img);
}

function Harness() {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [cropOpen, setCropOpen] = useState(false);
  const [aspect, setAspect] = useState<CropAspect>('9:16');

  useEffect(() => {
    makeImage().then((img) => {
      setImage(img);
      document.body.dataset.harnessReady = 'true';
    });
  }, []);

  return (
    <div className="app">
      <button
        id="open-crop"
        type="button"
        className="btn btn--secondary"
        onClick={() => setCropOpen(true)}
      >
        Crop background
      </button>
      <p id="aspect-readout">{aspect}</p>
      <Inspector
        selection={selection}
        scopeLabel="word"
        currentStyle={style}
        inheritedStyle={style}
        hasOwnRule={false}
        onPropertyChange={() => {}}
        onReset={() => {}}
        isOpen
        onToggle={() => {}}
      />
      {cropOpen && image ? (
        <CropModal
          image={image}
          defaultAspect={aspect}
          onAspectChange={(next) => setAspect(next)}
          onConfirm={() => setCropOpen(false)}
          onCancel={() => setCropOpen(false)}
        />
      ) : null}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);
