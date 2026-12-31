import type { ParamBus } from '../../state/params';
import type { PatternStore } from '../../state/patterns';
import { scaleLabel } from '../../state/user-scale';
import { fromNorm } from '../../utils/taper';
import type { MotionGesture } from '../components/motion-step-pad';
import { hideValueBubble, showValueBubble } from '../components/value-bubble';
import { formatParam } from '../format-param';
import styles from '../styles/motion.module.css';

export const EMPTY_READOUT = '—';

/** 1-based, zero-padded: musicians count steps from one. */
export const stepLabel = (s: number): string => String(s + 1).padStart(2, '0');

/** The lanes' value readouts, one set per panel: a gesture on any lane quiets hover on all. */
export type MotionReadouts = ReturnType<typeof createMotionReadouts>;

export function createMotionReadouts(bus: ParamBus, patterns: PatternStore) {
  // ---- Per-lane value readout (REQ-a-motion-steps-value-is-readable-without-hovering) ----
  // The pads are ~40px wide and there are 48 of them, so a step's value cannot
  // live on the cell. Each lane gets one readout in its own header instead —
  // permanent chrome, the Knob's `.num` pattern, which is what ADR-014 law 6
  // asks for in place of a hover-only tooltip. The same string also feeds the
  // drag bubble, so the two can never disagree.
  /** True while any pad on any lane owns a gesture — hover must not fight it. */
  let gesturing = false;

  const makeReadout = (testId: string): HTMLElement => {
    const el = document.createElement('span');
    el.className = styles.readout!;
    el.dataset.testid = testId;
    el.textContent = EMPTY_READOUT;
    return el;
  };

  /** A normalized 0..1 as the parameter actually reads, or '' when the lane
   *  drives nothing (an unassigned track, or an id the bus does not know). A user
   *  scale's name is the song's, not the param's (user-scales.md REQ-a-user-scale-can-be-named). */
  const paramText = (id: string | undefined, n: number): string => {
    const def = id ? bus.def(id) : undefined;
    if (!def) return '';
    const v = fromNorm(def, n);
    return id === 'scale.type' ? scaleLabel(Math.round(v), patterns.scaleNames) : formatParam(def, v);
  };

  /**
   * Render one gesture into a lane's header readout and the floating bubble.
   * `null` ends the gesture: the bubble goes away, the readout **stays** on the
   * step it was showing, which is what lets you read A's value and then compare
   * it while setting B's.
   */
  const applyGesture = (
    readout: HTMLElement,
    anchor: HTMLElement,
    g: MotionGesture | null,
    text: (x: number, y: number) => string,
  ): void => {
    if (!g) {
      gesturing = false;
      readout.classList.remove(styles.readoutLive!);
      hideValueBubble();
      return;
    }
    gesturing = true;
    const s = text(g.x, g.y);
    readout.textContent = s;
    readout.classList.add(styles.readoutLive!);
    showValueBubble(anchor, s, { peek: g.mode === 'peek', testId: 'motion-value-bubble' });
  };

  /** Mouse hover updates the header readout only — never the bubble, which
   *  belongs to a live gesture. Touch has no hover and does not need one: a
   *  hold peeks (REQ-the-pad-write-is-deferred). */
  const wireHover = (el: HTMLElement, readout: HTMLElement, text: () => string): void => {
    el.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'mouse' || gesturing) return;
      readout.textContent = text();
    });
  };

  return { make: makeReadout, applyGesture, wireHover, paramText };
}
