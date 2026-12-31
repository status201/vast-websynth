/**
 * Channel strips (channel-strip.md): each audio lane is a LEVEL before its
 * effects and a MASTER fader after them. This module is pure: the constants the
 * param table and the engine share, and the upgrade that keeps a pre-v11 song
 * sounding exactly as it was mixed (channel-strip.md REQ-an-older-song-keeps-its-sound,
 * ADR-033).
 */
import type { SongFile } from './song';
import { delayTypeOf } from './delay';

/** The song version that moved each lane's volume after its effects. */
export const CHANNEL_STRIP_VERSION = 11;

/** `mixer.level`, the synth sound's level into its effects, in dB. */
export const LEVEL_DB_MIN = -36;
export const LEVEL_DB_MAX = 24;

/** dB → linear gain, for `mixer.level`. */
export function levelGain(db: number): number {
  return 10 ** (db / 20);
}

/** Every key whose meaning v11 changed or introduced. */
export const STRIP_KEYS: readonly string[] = [
  'seq.master', 'drum.master', 'sampler.master', 'mixer.level', 'drum.level', 'sampler.level',
];

/**
 * The keys only v11 has. The authoring dialect stamps v11 when its params name
 * one; a file naming only a `<lane>.master` is emitted lower and upgraded, so one
 * authored before the split keeps its meaning (channel-strip.md
 * REQ-the-upgrade-runs-at-every-door).
 */
export const LEVEL_KEYS: readonly string[] = ['mixer.level', 'drum.level', 'sampler.level'];

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The keys whose old values the upgrade moves. */
const MASTER_KEYS = ['seq.master', 'drum.master', 'sampler.master'] as const;

/** Every param id the file's motion writes: its tracks, its XY axes, its banks' overrides.
 *  Shared with the v12 and v14 upgrades (`swing-motion.ts`, `scale-motion.ts`). */
export function motionTargets(file: SongFile): Set<string> {
  const out = new Set<string>();
  if (file.xy) { out.add(file.xy.x); out.add(file.xy.y); }
  for (const a of file.motionAssigns ?? []) {
    if (a?.x) out.add(a.x);
    if (a?.y) out.add(a.y);
  }
  for (const bank of file.motionTracks ?? []) {
    for (const t of bank) if (t?.param) out.add(t.param);
  }
  return out;
}

/** The file's motion with every target `from` pointed at `to`; the steps are untouched. */
function retarget(file: SongFile, from: string, to: string): Pick<SongFile, 'xy' | 'motionAssigns' | 'motionTracks'> {
  const id = (v: string): string => (v === from ? to : v);
  return {
    xy: file.xy && { x: id(file.xy.x), y: id(file.xy.y) },
    motionAssigns: file.motionAssigns?.map((a) => a && {
      ...a,
      ...(a.x !== undefined && { x: id(a.x) }),
      ...(a.y !== undefined && { y: id(a.y) }),
    }),
    motionTracks: file.motionTracks?.map((bank) => bank.map((t) => t && (t.param === undefined ? t : { ...t, param: id(t.param) }))),
  };
}

const on = (v: number | undefined): boolean => (v ?? 0) >= 0.5;

/**
 * Whether the synth's effects respond to level only linearly, so a gain sounds the
 * same before or after them: Dirt off, and the delay off or one without a
 * saturating loop (DIGITAL, PING PONG). Wah, phaser, flanger, chorus, reverb and
 * the trigger-keyed duck are linear.
 */
function synthChainIsLinear(params: Record<string, number>): boolean {
  if (on(params['fx.dist.on'])) return false;
  if (!on(params['fx.delay.on'])) return true;
  const type = delayTypeOf(params['fx.delay.type'] ?? 0);
  return type === 'digital' || type === 'pingpong';
}

/**
 * Rewrite a pre-v11 file so it plays as it did (channel-strip.md
 * REQ-an-older-song-keeps-its-sound). Its lane volume was a gain at the head of
 * the lane's chain, which is where the LEVEL now sits, so the gain moves there and
 * the MASTER fader goes to 1 — except the synth's, which stays on its fader when
 * that is exact (a linear chain) or when motion drives it. Motion on a drum or
 * sampler volume follows it to the LEVEL. Returns a new object stamped v11; a v11
 * (or newer) file comes back as-is, so this is idempotent.
 */
export function upgradeChannelStrips(file: SongFile): SongFile {
  if (file.version >= CHANNEL_STRIP_VERSION) return file;
  const targets = motionTargets(file);
  // A file that names no lane volume plays the same either way, so it keeps its
  // version: an authored song still expands to the v3 file it always did
  // (song-authoring-dialect.md REQ-the-emitted-version-is-the-lowest-that-fits).
  if (!MASTER_KEYS.some((k) => finite(file.params[k]) || targets.has(k))) return file;
  const params = { ...file.params };
  let out: SongFile = file;

  for (const lane of ['drum', 'sampler'] as const) {
    const master = `${lane}.master`;
    const vol = params[master];
    if (finite(vol)) {
      const level = params[`${lane}.level`];
      params[`${lane}.level`] = (finite(level) ? level : 1) * vol;
      params[master] = 1;
    }
    // Same range, same linear taper: a step writes the gain it always did.
    if (targets.has(master)) out = { ...out, ...retarget(out, master, `${lane}.level`) };
  }

  const seqVol = params['seq.master'];
  if (finite(seqVol) && !targets.has('seq.master') && !synthChainIsLinear(params)) {
    const prior = params['mixer.level'];
    const wanted = (finite(prior) ? prior : 0) + 20 * Math.log10(Math.max(seqVol, 0));
    const db = Math.min(LEVEL_DB_MAX, Math.max(LEVEL_DB_MIN, wanted));
    params['mixer.level'] = db;
    // Whatever the clamp could not hold stays on the fader, so the product is
    // exact: 1 in the usual case, 0 for a muted lane.
    params['seq.master'] = db === wanted ? 1 : Math.min(1, seqVol / levelGain(db));
  }

  return { ...out, version: CHANNEL_STRIP_VERSION as SongFile['version'], params };
}
