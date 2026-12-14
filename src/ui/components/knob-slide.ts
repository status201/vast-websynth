/**
 * The page-turn slide of an FX panel's knob pager (knob-pager.md REQ-a-page-turn-slides),
 * loaded on demand by `knob-pager.ts` so the boot bundle does not carry it.
 */

/** How long a page turn slides: long enough to watch the knobs travel. */
export const SLIDE_MS = 500;
/** Ease-in-out, so the travel is spread over the slide rather than spent at its start. */
const SLIDE_EASING = 'cubic-bezier(0.45, 0, 0.25, 1)';

/** Whether a page turn may slide: the browser animates, and the player has not asked it not to. */
export function canSlide(el: HTMLElement): boolean {
  if (typeof el.animate !== 'function') return false;
  return !(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
}

/**
 * Turn the page as a strip (knob-pager.md REQ-a-page-turn-slides): FLIP the knobs on
 * both pages to their new places, slide the leaving ones out and the arriving ones
 * in, `dir` = 1 when the row moves left. Layout pixels throughout (`offsetLeft`), so
 * the UI scale's zoom cannot skew them. `offPage` is the pager's class that hides
 * a knob, passed in so this chunk carries no stylesheet of its own. Returns the
 * finish-now, which a page turn mid-slide calls first.
 */
export function slide(
  knobs: readonly HTMLElement[], onPage: (i: number) => boolean, dir: 1 | -1, offPage: string,
): () => void {
  const row = knobs[0]!.parentElement!;
  const was = knobs.map((k) => !k.classList.contains(offPage));
  // Positioned so the leaving knobs can be laid over their old places, and clipped
  // so nothing slides across a neighbouring panel. Restored when the slide ends.
  const rowStyle = { position: row.style.position, overflow: row.style.overflow };
  if (getComputedStyle(row).position === 'static') row.style.position = 'relative';
  row.style.overflow = 'hidden';
  const before = knobs.map((k) => ({ x: k.offsetLeft, y: k.offsetTop, w: k.offsetWidth }));

  // The leaving knobs leave the flow at their old place; the arriving ones join it.
  const leaving: HTMLElement[] = [];
  knobs.forEach((k, i) => {
    if (was[i] && !onPage(i)) {
      const b = before[i]!;
      leaving.push(k);
      k.style.position = 'absolute';
      k.style.left = `${b.x}px`;
      k.style.top = `${b.y}px`;
      k.style.width = `${b.w}px`;
      k.style.pointerEvents = 'none';
    }
    if (onPage(i)) k.classList.remove(offPage);
  });

  // How far one place is: what a knob on both pages travelled, else a knob's width.
  let pitch = 0;
  knobs.forEach((k, i) => {
    if (!pitch && was[i] && onPage(i) && k.offsetTop === before[i]!.y) {
      pitch = Math.abs(before[i]!.x - k.offsetLeft);
    }
  });
  if (!pitch) pitch = before.find((_, i) => was[i])?.w ?? 0;
  const shift = dir * pitch;

  const opts: KeyframeAnimationOptions = { duration: SLIDE_MS, easing: SLIDE_EASING };
  const running: Animation[] = [];
  knobs.forEach((k, i) => {
    if (!onPage(i)) return;
    if (was[i]) {
      const dx = before[i]!.x - k.offsetLeft;
      const dy = before[i]!.y - k.offsetTop;
      if (dx || dy) running.push(k.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], opts));
    } else {
      // Opaque for most of its way in; the clip at the row's edge does the rest.
      running.push(k.animate([
        { transform: `translateX(${shift}px)`, opacity: 0 },
        { opacity: 1, offset: 0.4 },
        { transform: 'none', opacity: 1 },
      ], opts));
    }
  });
  for (const k of leaving) {
    running.push(k.animate([
      { transform: 'none', opacity: 1 },
      { opacity: 1, offset: 0.6 },
      { transform: `translateX(${-shift}px)`, opacity: 0 },
      // Held at its end until it is hidden, so it can never flash back in place.
    ], { ...opts, fill: 'forwards' }));
  }

  let done = false;
  const finish = (): void => {
    if (done) return;
    done = true;
    for (const a of running) a.cancel();
    for (const k of leaving) {
      k.classList.add(offPage);
      k.style.removeProperty('position');
      k.style.removeProperty('left');
      k.style.removeProperty('top');
      k.style.removeProperty('width');
      k.style.removeProperty('pointer-events');
    }
    row.style.position = rowStyle.position;
    row.style.overflow = rowStyle.overflow;
  };
  if (running.length) void Promise.all(running.map((a) => a.finished)).then(finish, () => {});
  else finish();
  return finish;
}
