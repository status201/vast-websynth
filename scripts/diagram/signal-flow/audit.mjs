// The poster's layout check (specs/features/signal-flow-map.md
// REQ-the-poster-text-fits-and-labels-sit-clear): measured in a real browser,
// since the generator has no font metrics to ask.
//
// `auditPoster` runs *inside the page* (page.evaluate), on the inlined poster, so
// it must stay self-contained: no imports, no closure over this module. It
// returns one line per problem; an empty list is a pass. Both callers render the
// poster twice, as shipped and in Arial: Linux and most viewers without Segoe UI
// land on Arial's metrics (Liberation Sans), and a text can fit one and not the
// other.
//
// What it refuses:
//   - a block's text past its right edge (less than PAD from it) or its bottom;
//   - a wire label's text past its own plate;
//   - a wire label over a block, a Σ / × node (or its caption), another label or
//     a note, across a dashed frame or band, or over a wire of another colour;
//   - a note half over a block (one wholly inside is that block's own
//     annotation, like the MIXER's Σ);
//   - a wire of any kind through a note's text;
//   - a free-standing pill (lettered tag) on a wire of another colour.
// A pill is not a wire label: it may sit on the wire it names.

export const ARIAL = 'Arial, sans-serif';

/** Run in the page: `page.evaluate(auditPoster, { font })`. */
export function auditPoster({ font } = {}) {
  const svg = document.querySelector('svg');
  if (font) svg.setAttribute('font-family', font);
  const PAD = 6; // a block's text keeps this clear of its right edge
  const out = [];
  // Page boxes: right for anything rotated, and the poster is drawn 1:1.
  const box = (el) => {
    const b = el.getBoundingClientRect();
    return { x: b.x + scrollX, y: b.y + scrollY, w: b.width, h: b.height };
  };
  const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
    * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
  const r = Math.round;

  // Blocks (a <g> led by its outline rect) and Σ / × nodes (led by a circle).
  const blocks = [];
  const nodes = [];
  for (const g of svg.querySelectorAll('#sf-blocks > g')) {
    const first = g.firstElementChild;
    if (first?.tagName === 'rect') {
      const b = box(first);
      const name = g.querySelector('text')?.textContent ?? '?';
      blocks.push({ b, name });
      for (const t of g.querySelectorAll('text')) {
        const tb = box(t);
        const right = tb.x + tb.w - (b.x + b.w - PAD);
        const below = tb.y + tb.h - (b.y + b.h);
        if (right > 0.5 || below > 0.5) out.push(`text spills out of ${name}: "${t.textContent}" (${r(Math.max(right, below))} px)`);
      }
    } else if (first?.tagName === 'circle') {
      const texts = [...g.querySelectorAll('text')];
      const name = texts.map((t) => t.textContent).filter((t) => t.length > 1).join(' / ') || 'a Σ / × node';
      nodes.push({ b: box(first), name });
      for (const t of texts) nodes.push({ b: box(t), name: `${name} caption` });
    }
  }

  // Wire labels: a plate and its text, nothing else. Notes: bare text.
  const labels = [];
  const notes = [];
  const pills = [];
  for (const el of svg.querySelectorAll('#sf-labels > *')) {
    const kids = [...el.children].map((k) => k.tagName).join();
    const lead = el.firstElementChild;
    if (el.tagName === 'g' && lead?.tagName === 'rect' && lead.getAttribute('rx') === '11') {
      // A pill: its round-ended plate, outlined in its wire's colour.
      pills.push({ b: box(lead), name: el.lastElementChild.textContent, colour: lead.getAttribute('stroke') });
    } else if (el.tagName === 'g' && kids === 'rect,text') {
      const plate = el.children[0];
      const text = el.children[1];
      // In the label's own frame, so a vertical label compares like a level one.
      const pb = plate.getBBox();
      const tb = text.getBBox();
      if (tb.x < pb.x + 2 || tb.x + tb.width > pb.x + pb.width - 2) out.push(`label text runs off its plate: "${text.textContent}"`);
      labels.push({ b: box(plate), name: text.textContent, colour: text.getAttribute('fill') });
    } else if (el.tagName === 'text') {
      notes.push({ b: box(el), name: el.textContent });
    }
  }

  const dashed = [...svg.querySelectorAll('#sf-regions rect[stroke-dasharray]')].map(box);
  const crosses = (a, o) => {
    const vEdge = (x) => x > a.x && x < a.x + a.w && a.y < o.y + o.h && a.y + a.h > o.y;
    const hEdge = (y) => y > a.y && y < a.y + a.h && a.x < o.x + o.w && a.x + a.w > o.x;
    return vEdge(o.x) || vEdge(o.x + o.w) || hEdge(o.y) || hEdge(o.y + o.h);
  };

  // Coloured wire strokes, sampled; the paper-coloured halos are skipped.
  const bg = svg.querySelector(':scope > rect').getAttribute('fill');
  const wires = [...svg.querySelectorAll('#sf-wires path')]
    .filter((p) => p.getAttribute('stroke') !== bg)
    .map((p) => {
      const len = p.getTotalLength();
      const pts = [];
      for (let s = 0; s <= len; s += 3) { const q = p.getPointAtLength(s); pts.push([q.x, q.y]); }
      return { pts, colour: p.getAttribute('stroke') };
    });

  labels.forEach((l, i) => {
    const what = `label "${l.name}"`;
    for (const b of blocks) if (overlap(l.b, b.b) > 0) out.push(`${what} sits on block ${b.name}`);
    for (const nd of nodes) if (overlap(l.b, nd.b) > 0) out.push(`${what} sits on ${nd.name}`);
    for (const m of labels.slice(i + 1)) if (overlap(l.b, m.b) > 0) out.push(`${what} overlaps label "${m.name}"`);
    for (const nt of notes) if (overlap(l.b, nt.b) > 0) out.push(`${what} overlaps note "${nt.name}"`);
    if (dashed.some((o) => crosses(l.b, o))) out.push(`${what} straddles a dashed frame`);
    const { x, y, w, h } = l.b;
    const hit = wires.some((wi) => wi.colour !== l.colour && wi.pts.some(([px, py]) => px > x && px < x + w && py > y && py < y + h));
    if (hit) out.push(`${what} covers a wire of another kind`);
  });
  const pierces = (b, pts) => pts.some(([px, py]) => px > b.x && px < b.x + b.w && py > b.y && py < b.y + b.h);
  for (const nt of notes) {
    for (const b of blocks) if (overlap(nt.b, b.b) > 0 && !inside(nt.b, b.b)) out.push(`note "${nt.name}" half over block ${b.name}`);
    // Inset a pixel: a wire may pass right beside a note, not through it.
    const ib = { x: nt.b.x + 1, y: nt.b.y + 1, w: nt.b.w - 2, h: nt.b.h - 2 };
    if (wires.some((wi) => pierces(ib, wi.pts))) out.push(`a wire crosses note "${nt.name}"`);
  }
  for (const pl of pills) {
    if (wires.some((wi) => wi.colour !== pl.colour && pierces(pl.b, wi.pts))) out.push(`pill "${pl.name}" sits on a wire of another kind`);
  }
  if (!blocks.length || !labels.length) out.push(`found ${blocks.length} blocks and ${labels.length} labels: the poster's structure changed under the check`);
  return out;
}
