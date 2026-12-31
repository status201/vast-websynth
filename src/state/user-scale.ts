/**
 * The player's own four scales (user-scales.md): their param ids, how a mask reads as
 * notes, and `readScale`, the one answer to "which scale is on". Pure and small: the
 * param registry and the KEY tab put it on the boot path.
 */
import type { ParamBus, ParamId } from './params';
import {
  FIRST_USER_SCALE, SCALE_LABELS, USER_SCALE_COUNT, isScaleActive, type ScaleRef,
} from '../utils/music';

/** One mask param per bank, UA..UD. */
export const USER_SCALE_IDS: readonly ParamId[] = ['scale.user.a', 'scale.user.b', 'scale.user.c', 'scale.user.d'];

/** Twelve bits, one per semitone above the root (REQ-a-user-scale-is-a-mask). */
export const USER_SCALE_MASK_MAX = 0xfff;

/** Eleven notes is the most the editor allows: twelve is chromatic. */
export const USER_SCALE_MAX_NOTES = 11;

const ID_SET: ReadonlySet<string> = new Set(USER_SCALE_IDS);

export const isUserScaleId = (id: string): boolean => ID_SET.has(id);

/**
 * A mask's semitone steps, ascending from the root, or `[]` for a bank with no note
 * besides it (REQ-an-empty-user-scale-is-chromatic). The root is present whatever
 * bit 0 says.
 */
export function stepsOfMask(mask: number): readonly number[] {
  const bits = (Math.round(mask) & USER_SCALE_MASK_MAX) | 1;
  if (bits === 1) return [];
  const steps: number[] = [];
  for (let s = 0; s < 12; s++) if (bits & (1 << s)) steps.push(s);
  return steps;
}

/** The mask holding `steps` and the root; 0, the empty bank, when the root is all there is. */
export function maskOfSteps(steps: readonly number[]): number {
  const bits = steps.reduce((m, s) => m | (1 << s), 1) & USER_SCALE_MASK_MAX;
  return bits === 1 ? 0 : bits;
}

/** The bank a `scale.type` names, 0..3, or -1 for a built-in scale. */
export function userBankOf(type: number): number {
  const bank = type - FIRST_USER_SCALE;
  return bank >= 0 && bank < USER_SCALE_COUNT ? bank : -1;
}

/** What `scale.type` means to the theory: a built-in index, a user bank's steps, or 0
 *  (chromatic) for a bank that is empty. */
export function scaleRef(type: number, maskOf: (bank: number) => number): ScaleRef {
  const bank = userBankOf(type);
  if (bank < 0) return type;
  const steps = stepsOfMask(maskOf(bank));
  return steps.length > 0 ? steps : 0;
}

/** The key as it is sounding, off the bus. */
export interface ScaleState { root: number; type: number; scale: ScaleRef; extra: number }

export function readScale(bus: ParamBus): ScaleState {
  const type = Math.round(bus.get('scale.type'));
  return {
    root: Math.round(bus.get('scale.root')),
    type,
    scale: scaleRef(type, (bank) => bus.get(USER_SCALE_IDS[bank]!)),
    extra: Math.round(bus.get('scale.extra')),
  };
}

/** Whether anything is re-pitching notes. Never `scale.type > 0`: an empty bank is not. */
export const scaleIsOn = (bus: ParamBus): boolean => isScaleActive(readScale(bus).scale);

/** Whether a user scale without notes is chosen, so that it plays as chromatic. */
export const isEmptyUserScale = ({ type, scale }: ScaleState): boolean => userBankOf(type) >= 0 && scale === 0;

/** Every param `readScale` depends on. */
export const SCALE_PARAMS: readonly ParamId[] = ['scale.root', 'scale.type', 'scale.extra', ...USER_SCALE_IDS];

/**
 * Run `fn` now and on every change of `ids`. `ParamBus.subscribe` fires as it
 * subscribes; the gate keeps that to one call instead of one per param.
 */
export function onParams(bus: ParamBus, ids: readonly ParamId[], fn: () => void): () => void {
  let wired = false;
  const offs = ids.map((id) => bus.subscribe(id, () => { if (wired) fn(); }));
  wired = true;
  fn();
  return () => { for (const off of offs) off(); };
}

/**
 * A scale as the player reads it: `UA Hirajoshi` for a named user scale, else the
 * param's own label (REQ-a-user-scale-can-be-named). The prefix keeps every label
 * unique, whatever the names are.
 */
export function scaleLabel(type: number, names: readonly (string | null)[]): string {
  const label = SCALE_LABELS[type] ?? '';
  const name = names[userBankOf(type)];
  return name ? `${label} ${name}` : label;
}
