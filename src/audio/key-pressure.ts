/** One port's presses: per channel (0xD0), and per key (0xA0) as `channel * 128 + note`. */
interface PortPressure {
  channels: Map<number, number>;
  keys: Map<number, number>;
}

/**
 * Who is pressing into the keys, and how hard — midi-input.md
 * REQ-pressure-belongs-to-its-keys.
 *
 * Pure, like `SustainPedal`: `midi.ts` feeds it the two aftertouch messages and
 * asks what a key's pressure is. Only a non-zero press is stored, so "is this
 * channel still pressed?" is "is it in the map?".
 */
export class KeyPressure {
  private readonly ports = new Map<string, PortPressure>();

  private at(port: string): PortPressure {
    let p = this.ports.get(port);
    if (!p) this.ports.set(port, (p = { channels: new Map(), keys: new Map() }));
    return p;
  }

  setChannel(port: string, channel: number, v: number): void {
    put(this.at(port).channels, channel, v);
  }

  /** `key` is `channel * 128 + note`, and must be down: the caller checks. */
  setKey(port: string, key: number, v: number): void {
    put(this.at(port).keys, key, v);
  }

  channelPressed(port: string, channel: number): boolean {
    return this.ports.get(port)?.channels.has(channel) ?? false;
  }

  /** A held key's pressure: the larger of its own and its channel's. */
  of(port: string, key: number): number {
    const p = this.ports.get(port);
    if (!p) return 0;
    return Math.max(p.keys.get(key) ?? 0, p.channels.get(Math.floor(key / 128)) ?? 0);
  }

  /** The hardest press anywhere. */
  strongest(): number {
    let max = 0;
    for (const { channels, keys } of this.ports.values()) {
      for (const v of channels.values()) max = Math.max(max, v);
      for (const v of keys.values()) max = Math.max(max, v);
    }
    return max;
  }

  /** A key came up. True when it had a pressure of its own to forget. */
  releaseKey(port: string, key: number): boolean {
    return this.ports.get(port)?.keys.delete(key) ?? false;
  }

  /** One (port, channel) lets go of everything. True when it was pressing. */
  clearChannel(port: string, channel: number): boolean {
    const p = this.ports.get(port);
    if (!p) return false;
    let had = p.channels.delete(channel);
    for (const key of p.keys.keys()) {
      if (Math.floor(key / 128) === channel) had = p.keys.delete(key) || had;
    }
    return had;
  }

  /** A port left. True when it was pressing. */
  clearPort(port: string): boolean {
    const p = this.ports.get(port);
    this.ports.delete(port);
    return p !== undefined && p.channels.size + p.keys.size > 0;
  }
}

function put(map: Map<number, number>, key: number, v: number): void {
  if (v > 0) map.set(key, v);
  else map.delete(key);
}
