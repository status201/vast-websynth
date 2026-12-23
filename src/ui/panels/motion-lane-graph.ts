import type { motionGraphPoints } from '../components/motion-graph';
import styles from '../styles/motion.module.css';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** A lane's curve overlay: stretched over its cells, and taking no pointer events. */
export function createLaneGraph(testId: string): SVGSVGElement {
  const graph = document.createElementNS(SVG_NS, 'svg');
  graph.setAttribute('class', styles.graph!);
  graph.setAttribute('viewBox', '0 0 100 100');
  graph.setAttribute('preserveAspectRatio', 'none');
  graph.dataset.testid = testId;
  return graph;
}

function strokePolyline(svg: SVGElement, pts: Array<[number, number]>, cls?: string): SVGPolylineElement {
  const poly = document.createElementNS(SVG_NS, 'polyline');
  poly.setAttribute('points', pts.map(([px, py]) => `${px},${py}`).join(' '));
  if (cls) poly.setAttribute('class', cls);
  svg.appendChild(poly);
  return poly;
}

/**
 * One mark per anchor, for both graphs: a short level segment centred on the
 * cell, about a third of it wide, styled apart from the line it sits on
 * (REQ-each-motion-step-is-a-mini-xy-pad). A segment, not a circle: the overlay
 * stretches its viewBox to the lane, which flattened a circle into a dash.
 */
function markAnchors(svg: SVGElement, dots: ReadonlyArray<[number, number]>, cells: number): void {
  const half = (0.175 * 100) / cells;
  for (const [px, py] of dots) {
    strokePolyline(svg, [[px - half, py], [px + half, py]], styles.anchor!).dataset.anchor = '';
  }
}

/** Redraw a lane's curve: the carry over the bar lines, the line, and a mark per anchor. */
export function drawLaneGraph(
  graph: SVGElement, { line, dots, carry }: ReturnType<typeof motionGraphPoints>, cells: number,
): void {
  graph.innerHTML = '';
  // Dashed first, so the solid in-bar line wins where they meet.
  for (const seg of carry) strokePolyline(graph, seg, styles.carry!);
  if (line.length > 1) strokePolyline(graph, line);
  markAnchors(graph, dots, cells);
}
