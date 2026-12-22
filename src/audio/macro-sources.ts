import type { ParamBus } from '../state/params';
import { rampTo, RAMP_MEDIUM } from './param-utils';

/**
 * The macros as signals (mod-matrix.md REQ-a-macro-is-a-value-with-no-target): one
 * `ConstantSourceNode` per macro param, following its bus value on the standard
 * ramp. Built, and subscribed, when a route first reads it: a song that routes no
 * macro has no node for one (REQ-an-unselected-source-costs-nothing).
 */
export class MacroSources {
  private readonly nodes = new Map<string, ConstantSourceNode>();

  constructor(private readonly ctx: AudioContext, private readonly bus: ParamBus) {}

  node(paramId: string): AudioNode {
    const known = this.nodes.get(paramId);
    if (known) return known;
    const src = this.ctx.createConstantSource();
    // The route is silent while it is wired, so the first value needs no ramp.
    src.offset.value = this.bus.get(paramId);
    src.start();
    this.nodes.set(paramId, src);
    this.bus.subscribe(paramId, (v) => rampTo(src.offset, v, this.ctx, RAMP_MEDIUM));
    return src;
  }
}
