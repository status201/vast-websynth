/**
 * Inline SVG glyphs for the waveform selectors, parallel to
 * `WAVE_LABELS` (`['sine','triangle','saw','square']`) in `state/params.ts`.
 * No inline stroke/fill — colour comes from CSS `currentColor` so the
 * `.segmented button.active` gold + glow is inherited automatically.
 */
const icon = (path: string): string =>
  `<svg class="wave-icon" viewBox="0 0 28 16" aria-hidden="true">` +
  `<path d="${path}"/></svg>`;

export const WAVE_ICONS: string[] = [
  icon('M2 8 C 6 1, 10 1, 14 8 S 22 15, 26 8'),       // sine
  icon('M2 13 L8 3 L14 13 L20 3 L26 13'),             // triangle
  icon('M3 13 L13 3 L13 13 L23 3 L23 13'),            // saw
  icon('M2 13 L2 3 L9 3 L9 13 L16 13 L16 3 L23 3 L23 13 L26 13'), // square
];

/**
 * `OSC_WAVE_LABELS`' glyphs: the basic four, none for `draw`, then each built-in
 * shape's harmonics as `shapeIconPath` draws them. Written out because the recipes load later;
 * `osc-wave-families.test.ts` fails if one drifts (custom-waves.md).
 */
export const OSC_WAVE_ICONS: string[] = [
  ...WAVE_ICONS,
  '',
  icon('M3.5 14V2M6.5 14V3M9.5 14V4.1M12.5 14V3.8M18.5 14V6.2M24.5 14V5.2'), // organ
  icon('M3.5 14V2M6.5 14V3.2M12.5 14V4.1M24.5 14V5.2'), // octaves
  icon('M3.5 14V3.8M6.5 14V5.2M9.5 14V2M12.5 14V6.2M18.5 14V4.1'), // quint
  icon('M3.5 14V2M6.5 14V8.3M9.5 14V4.5M12.5 14V7.9M15.5 14V2.8M18.5 14V6.7M21.5 14V3.1M24.5 14V8.7'), // reed
  icon('M3.5 14V4.3M6.5 14V6.1M9.5 14V3.7M12.5 14V2M15.5 14V4.2M18.5 14V8.8M21.5 14V10.9M24.5 14V10.2'), // vowel
  icon('M3.5 14V2M12.5 14V3.8M21.5 14V4.4'), // bell
  icon('M3.5 14V2M6.5 14V11.8M9.5 14V11.5M12.5 14V10.6M15.5 14V11.1M21.5 14V9.4M24.5 14V7.5'), // grit
  icon('M3.5 14V2M6.5 14V2M9.5 14V2M12.5 14V2M15.5 14V2M18.5 14V2M21.5 14V2M24.5 14V2'), // buzz
];
