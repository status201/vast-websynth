import type { ParamBus } from '../../state/params';
import { DRAW_WAVE, SHAPE_POINTS, drawPointId, type DrawOsc } from '../../state/osc-waves';
import { onPress } from '../press';
import { loadSurface } from './lazy-load-toast';
import styles from '../styles/segmented.module.css';

/**
 * The DRAW family's lone segment as the door to its editor (wave-editor.md
 * REQ-the-draw-button-opens-the-editor): it shows the drawing, and a press opens it.
 */
export function drawWaveButton(bus: ParamBus, osc: DrawOsc, wave: HTMLElement): HTMLElement {
  const btn = wave.children[DRAW_WAVE] as HTMLButtonElement;
  btn.classList.add(styles.draw!);
  btn.title = 'Edit this wave';
  const open = async (): Promise<void> => {
    const m = await loadSurface('the wave editor', () => import('./wave-editor'), () => void open());
    m?.openWaveEditor(bus, osc);
  };
  onPress(btn, () => void open());

  let queued = false;
  const paint = (): void => {
    queued = false;
    let d = '';
    let drawn = false;
    for (let i = 0; i < SHAPE_POINTS; i++) {
      const v = bus.get(drawPointId(osc, i));
      drawn ||= v !== 0;
      d += `${i ? 'L' : 'M'}${i * 3 + 1} ${8 - 7 * v}`;
    }
    if (drawn) btn.innerHTML = `<svg class="${styles.drawn!}" viewBox="0 0 96 16" aria-label="draw"><path d="${d}"/></svg>`;
    else btn.textContent = 'Tap to draw';
  };
  for (let i = 0; i < SHAPE_POINTS; i++) {
    bus.subscribe(drawPointId(osc, i), () => {
      if (!queued) queueMicrotask(paint);
      queued = true;
    });
  }
  return wave;
}
