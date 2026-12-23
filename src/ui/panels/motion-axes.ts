import { MOTION_XY_LANE } from '../../state/motion-lanes';
import type { ParamBus } from '../../state/params';
import { motionAxesFor } from '../../state/xy-effective';
import type { XyAssign, XyPadStore } from '../../state/xy-pad';
import { Dropdown } from '../components/dropdown';
import { iconLabel } from '../components/ui-icons';
import { onPress } from '../press'; // touch-press.md
import type { StudioApi } from '../studio-api';
import styles from '../styles/motion.module.css';
import switchStyles from '../styles/switch.module.css';
import { laneTargets } from './motion-lane';

/** The edit bank's effective axes — `motionAxesFor` is the one override/inherit
 *  rule (REQ-motion-drives-the-xy-assignment), shared with the machine and the graph so all three agree on
 *  which parameter a bank's anchors mean. */
export const effectiveAxes = ({ patterns }: StudioApi, xy: XyPadStore): XyAssign =>
  motionAxesFor(patterns, patterns.motionEditBank, xy.get());

/**
 * The XY lane's axis pickers: the edit bank's effective assignment, its own or the XY
 * Pad's. Returns the repaint, which needs the axis the graph is showing for the hint.
 */
export function appendMotionAxes(
  xyHeader: HTMLElement, bus: ParamBus, engine: StudioApi, xy: XyPadStore,
): (view: 'x' | 'y') => void {
  // Appended into the XY lane header above, so the dropdowns and the "graph:"
  // hint sit beside the view toggle that drives them (REQ-each-motion-step-is-a-mini-xy-pad).
  const { patterns } = engine;
  const targets = laneTargets(bus, MOTION_XY_LANE);

  const mkAxis = (axis: 'x' | 'y'): Dropdown => {
    const label = document.createElement('span');
    label.className = styles.axisLabel!;
    label.textContent = axis.toUpperCase();
    xyHeader.appendChild(label);
    const sel = new Dropdown(targets, xy.get()[axis]);
    sel.el.dataset.testid = `motion-assign-${axis}`;
    sel.onChange((id) => {
      const ov = patterns.motionAssign(patterns.motionEditBank) ?? {};
      patterns.setMotionAssign({ ...ov, [axis]: id });
    });
    xyHeader.appendChild(sel.el);
    return sel;
  };
  const xSel = mkAxis('x');
  const ySel = mkAxis('y');

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = switchStyles.root!;
  resetBtn.dataset.testid = 'motion-assign-reset';
  resetBtn.innerHTML = iconLabel('reset', 'inherit');
  resetBtn.title = "Clear this bank's override and follow the XY Pad assignment";
  onPress(resetBtn, () => patterns.setMotionAssign(null));
  xyHeader.appendChild(resetBtn);

  const hint = document.createElement('span');
  hint.className = styles.hint!;
  xyHeader.appendChild(hint);

  const refresh = (view: 'x' | 'y'): void => {
    const ov = patterns.motionAssign(patterns.motionEditBank);
    const ax = effectiveAxes(engine, xy);
    xSel.setValue(ax.x);
    ySel.setValue(ax.y);
    // Dim, not disable: an inherited axis is exactly the one you need to click.
    // `setDimmed` marks the toggle — dimming the root faded the open option list
    // and buried it under the pads (dropdown.md REQ-a-dropdown-can-be-dimmed).
    xSel.setDimmed(!ov?.x);
    ySel.setDimmed(!ov?.y);
    resetBtn.style.visibility = ov ? '' : 'hidden';
    const effective = view === 'x' ? ax.x : ax.y;
    hint.textContent = ov
      ? `bank override — graph: ${effective}`
      : `inherited from XY Pad — graph: ${effective}`;
  };

  return refresh;
}
