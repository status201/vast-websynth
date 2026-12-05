/**
 * A tap acts on its own finger's release (touch-press.md
 * REQ-a-tap-lands-while-other-fingers-hold) — so a MUTE, a bank letter or a tab
 * still answers while the other hand holds a chord.
 *
 * Browsers turn a touch tap into a `click` only when it is the only touch, so a
 * click-wired button was dead under a held chord. Here a touch or pen press fires
 * on that pointer's own `pointerup`, tracked per `pointerId`, and mouse, keyboard
 * and assistive technology keep arriving as `click`.
 *
 * The click a lone tap still produces is swallowed at the control rather than
 * cancelled (REQ-a-press-fires-exactly-once): it keeps bubbling, so an open menu's
 * outside-click dismissal sees the tap as it always did. It is cancelled only when
 * the press changed what is under the finger, where it would land as a ghost
 * click on whatever took the control's place.
 */

/** Movement that turns a press into a drag — the app's one slop (grid-gestures.ts, chip-reorder.ts). */
export const PRESS_SLOP_PX = 6;

/** How long after a touch press a browser click is taken as that press's own. */
export const PRESS_CLICK_GUARD_MS = 600;

type PressHandler = (e: MouseEvent) => void;

const isTouchLike = (e: PointerEvent): boolean => e.pointerType === 'touch' || e.pointerType === 'pen';

/**
 * Could this click be the echo of a touch press? A mouse click never is. Nor is
 * a click with no pointer gesture behind it — the keyboard's Enter / Space and a
 * script's `el.click()` both arrive with `detail` 0 — so those are never
 * swallowed (REQ-a-press-fires-exactly-once).
 */
const mayEchoTouch = (e: MouseEvent): boolean => {
  const type = (e as Partial<PointerEvent>).pointerType;
  return type !== 'mouse' && e.detail > 0;
};

/**
 * A disabled control presses nothing. A browser stops only the `click` of a
 * disabled `<button>`; its pointer events still arrive, so a press that listens to
 * them must ask (REQ-a-disabled-control-never-presses).
 */
export const isInert = (el: Element): boolean =>
  (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true';

/**
 * Stop this gesture's click if it lands outside `el`: a dialog that loaded first
 * may have mounted under the finger by now (REQ-a-press-fires-exactly-once). Every
 * gesture starts with a pointerdown, so the next one ends the watch.
 */
function catchGhostClick(el: HTMLElement): void {
  const off = (): void => {
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('pointerdown', off, true);
  };
  const onClick = (e: MouseEvent): void => {
    if (!mayEchoTouch(e)) return;
    off();
    if (el.contains(e.target as Node)) return;
    e.stopPropagation();
    e.preventDefault();
  };
  window.addEventListener('click', onClick, true);
  window.addEventListener('pointerdown', off, true);
}

/**
 * Wire `handler` as `el`'s press. Returns a disposer. The handler gets the
 * `PointerEvent` of a touch press or the `click` of any other, so `e.shiftKey`
 * reads the same either way.
 */
export function onPress(el: HTMLElement, handler: PressHandler): () => void {
  const down = new Map<number, { x: number; y: number }>();
  let firedAt = -Infinity;
  let firedStopped = false;
  let cancelTouchEnd = false;

  const onDown = (e: PointerEvent): void => {
    if (!isTouchLike(e)) return;
    cancelTouchEnd = false; // a new gesture starts clean
    // A nested control that stops its pointerup (a collapse toggle inside its
    // header trigger) leaves this map an entry no pointerup will clear. Pointer
    // ids are never reused, so a full hand's worth is the most worth keeping.
    if (down.size >= 10) down.clear();
    down.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  const onMove = (e: PointerEvent): void => {
    const start = down.get(e.pointerId);
    if (!start) return;
    // REQ-a-drag-or-scroll-is-not-a-press: past the slop it is a drag, for good.
    if (Math.abs(e.clientX - start.x) >= PRESS_SLOP_PX || Math.abs(e.clientY - start.y) >= PRESS_SLOP_PX) {
      down.delete(e.pointerId);
    }
  };
  const onCancel = (e: PointerEvent): void => { down.delete(e.pointerId); };
  const onUp = (e: PointerEvent): void => {
    if (!down.delete(e.pointerId)) return;
    // Released outside the control: no press. Touch captures to the control, so
    // the target cannot tell — the point can.
    const under = document.elementFromPoint(e.clientX, e.clientY);
    if (!under || !el.contains(under) || isInert(el)) return;
    handler(e);
    firedAt = performance.now();
    firedStopped = e.cancelBubble;
    // Did the press change what is under the finger? Then the browser's click
    // would land on that instead — cancel it at the touchend that follows.
    const after = document.elementFromPoint(e.clientX, e.clientY);
    cancelTouchEnd = e.pointerType === 'touch' && (!el.isConnected || !after || !el.contains(after));
    if (!cancelTouchEnd) catchGhostClick(el);
  };
  const onTouchEnd = (e: TouchEvent): void => {
    if (!cancelTouchEnd) return;
    cancelTouchEnd = false;
    if (e.cancelable) e.preventDefault();
    firedAt = -Infinity; // no click will follow now: nothing left to swallow
  };
  const onClick = (e: MouseEvent): void => {
    if (mayEchoTouch(e) && performance.now() - firedAt < PRESS_CLICK_GUARD_MS) {
      // The tap's own click: swallowed here, still bubbling — unless the press
      // kept its pointer event to itself, in which case the click stays here too.
      firedAt = -Infinity;
      if (firedStopped) e.stopPropagation();
      return;
    }
    handler(e);
  };

  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onCancel);
  el.addEventListener('touchend', onTouchEnd, { passive: false });
  el.addEventListener('click', onClick);
  return () => {
    el.removeEventListener('pointerdown', onDown);
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerup', onUp);
    el.removeEventListener('pointercancel', onCancel);
    el.removeEventListener('touchend', onTouchEnd);
    el.removeEventListener('click', onClick);
  };
}
