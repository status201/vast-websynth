// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { HELP_TOPICS } from '../../src/ui/onboarding/help-content';
import { APP_TOPICS } from '../../src/ui/onboarding/help/app';
import { EFFECT_TOPICS, EQ_BAND_ROLES } from '../../src/ui/onboarding/help/effects';
import { MACHINE_TOPICS } from '../../src/ui/onboarding/help/machines';
import { SAMPLER_TOPICS } from '../../src/ui/onboarding/help/sampler';
import { SONG_TOPICS } from '../../src/ui/onboarding/help/song';
import { VOICE_TOPICS } from '../../src/ui/onboarding/help/voice';
import { DEMO_FOR_TOUR, TOUR_STEPS } from '../../src/ui/onboarding/tour-steps';
import { iconLabel } from '../../src/ui/components/ui-icons';
import { demoNames } from '../../src/state/song';
import { EQ_BANDS } from '../../src/state/eq';
import { MOTION_TRACK_COUNT, MOTION_TRACK_LABELS } from '../../src/state/patterns';
import { formatHzFull } from '../../src/ui/components/scope';
import { CHORUS_MODE_LABELS } from '../../src/state/chorus';
import { THEMES } from '../../src/state/theme';

/** The Clear button as help copy renders it — the caret is an icon, not a `▾`
 *  (iconography.md REQ-a-control-glyph-is-inline-svg), so the assertions go through the same helper. */
const CLEAR_BTN = iconLabel('caretDown', 'Clear', 'after');

/** A topic's authored copy — asserts it exists and is static (not a widget). */
function bodyOf(id: keyof typeof HELP_TOPICS): string {
  const t = HELP_TOPICS[id];
  expect(t, id).toBeTruthy();
  expect(typeof t.body, id).toBe('string');
  return t.body as string;
}

/** The two transport-sync help topics (info-badges.md REQ-the-sync-section-has-two-topics / midi-clock-sync v2). */
// info-badges.md REQ-info-badges-show-per-control-help: spread together, a topic in two
// files would silently lose one of them.
it('has each topic in one file only', () => {
  const ids = [APP_TOPICS, VOICE_TOPICS, EFFECT_TOPICS, MACHINE_TOPICS, SAMPLER_TOPICS, SONG_TOPICS].flatMap((t) => Object.keys(t));
  expect(ids).toHaveLength(new Set(ids).size);
  expect(Object.keys(HELP_TOPICS).sort()).toEqual(ids.sort());
});

describe('help-content sync topics', () => {
  it('has a `sync` topic explaining Master/Slave + USB-MIDI', () => {
    const t = HELP_TOPICS['sync'];
    expect(t).toBeTruthy();
    expect(t.title).toContain('Sync');
    expect(typeof t.body).toBe('string');
    const body = t.body as string;
    expect(body).toContain('Master');
    expect(body).toContain('Slave');
    expect(body).toMatch(/USB|loopMIDI/);
  });

  it('has a `sync.wifi` topic explaining the pairing steps', () => {
    const t = HELP_TOPICS['sync.wifi'];
    expect(t).toBeTruthy();
    expect(t.title.toLowerCase()).toContain('wifi');
    expect(typeof t.body).toBe('string');
    const body = t.body as string;
    expect(body).toContain('Create link');
    expect(body).toContain('Join');
  });
});

/** The Motion machine topic (info-badges.md REQ-a-motion-topic-anchors-to-the-tab / motion-panel.md REQ-each-motion-step-is-a-mini-xy-pad). */
describe('help-content motion topic', () => {
  it('has a `motion` topic explaining the Y/X graph view', () => {
    const t = HELP_TOPICS['motion'];
    expect(t).toBeTruthy();
    expect(t.title).toContain('Motion');
    expect(typeof t.body).toBe('string');
    const body = t.body as string;
    // The confusing bit the badge exists for: the one-axis-at-a-time graph.
    expect(body).toMatch(/Y \/ X/);
    expect(body).toContain('one at a time');
    expect(body).toContain('never move');
  });

  it('explains the extra single-param lanes (v7)', () => {
    const body = bodyOf('motion');
    expect(body).toContain('four more lanes');
    expect(body).toContain('per bank');
    // Motion's Clear lists lanes, not a selected row (step-grid-editing REQ-clear-menu-clears-in-bulk).
    // Its caret is drawn, so assert against the helper rather than a character.
    expect(body).toContain(CLEAR_BTN);
  });

  // The two short per-lane badges (info-badges.md REQ-the-motion-tab-carries-two-lane-badges / motion-sequencer.md v6).
  it('has a short `motion.xy` topic for the XY lane', () => {
    const t = HELP_TOPICS['motion.xy'];
    expect(t).toBeTruthy();
    expect(t.title).toContain('XY');
    const body = bodyOf('motion.xy');
    expect(body).toMatch(/anchor/i);
    expect(body).toContain('SLIDE');
    expect(body).toContain('Y / X');
  });

  it('has a short `motion.tracks` topic for the single-param lanes', () => {
    const t = HELP_TOPICS['motion.tracks'];
    expect(t).toBeTruthy();
    // The lane letters run A..MOTION_TRACK_COUNT, so the title names the range
    // rather than the two it used to have (motion-sequencer.md REQ-extra-single-param-tracks-per-bank).
    expect(t.title).toMatch(
      new RegExp(`A-${MOTION_TRACK_LABELS[MOTION_TRACK_COUNT - 1]!}`),
    );
    const body = bodyOf('motion.tracks');
    expect(body).toContain('per bank');
    expect(body).toContain('SLIDE');
    // The fold is the reason four lanes fit where two did (REQ-an-empty-motion-lane-starts-folded).
    expect(body).toContain('folded');
  });
});

/** The grid gesture vocabulary reaches every step grid (onboarding.md REQ-help-copy-covers-the-gesture-model). */
describe('help-content grid gestures', () => {
  it.each(['seq', 'drums', 'sampler'] as const)('%s names every gesture', (id) => {
    const body = bodyOf(id);
    expect(body).toContain('drag');
    expect(body).toContain('Press and hold');
    expect(body).toContain('right-click');
    expect(body).toContain('Delete');
    expect(body).toContain(CLEAR_BTN);
    expect(body).toContain('Ctrl+Z');
  });

  it('uses identical words on all three, so the vocabulary cannot drift', () => {
    const shared = bodyOf('seq').match(/<p><strong>Editing faster:.*?<\/p>/s)?.[0];
    expect(shared).toBeTruthy();
    expect(bodyOf('drums')).toContain(shared);
    expect(bodyOf('sampler')).toContain(shared);
  });
});

/** The sequencer's four tracks (sequencer.md REQ-four-tracks-per-bank/REQ-poly-voicing-gates-the-extra-tracks,
 *  sequencer.md REQ-per-track-mute, onboarding.md REQ-help-copy-covers-the-gesture-model). */
describe('help-content seq topic', () => {
  it('explains the four tracks and the poly gate', () => {
    const body = bodyOf('seq');
    expect(body).toContain('Four tracks');
    expect(body).toContain('Poly');
    expect(body).toContain('mute');
  });
});

/** The Render button's badge (info-badges.md REQ-seq-render-has-a-help-badge / render-to-sampler.md REQ-the-render-button-carries-a-badge). */
describe('help-content seq.render topic', () => {
  it('explains the import and why the bar plays twice', () => {
    const t = HELP_TOPICS['seq.render'];
    expect(t).toBeTruthy();
    expect(t.title).toMatch(/sampler/i);
    const body = bodyOf('seq.render');
    expect(body).toMatch(/sampler slot/i);
    // The whole point of the badge: the two-pass tail bake reads as a hang.
    expect(body).toMatch(/twice/i);
    expect(body).toMatch(/reverb/i);
    // Both disabled reasons (render-to-sampler.md REQ-a-render-is-refused-while-busy).
    expect(body).toMatch(/no steps/i);
    expect(body).toContain('external clock (MIDI or WiFi)');
  });
});

/** The Drums tab's Render button (render-to-sampler.md REQ-the-render-button-carries-a-badge). */
describe('help-content drum.render topic', () => {
  it('explains the drum import, the two passes and the disabled reasons', () => {
    const t = HELP_TOPICS['drum.render'];
    expect(t.title).toMatch(/sampler/i);
    const body = bodyOf('drum.render');
    expect(body).toMatch(/sampler slot/i);
    expect(body).toMatch(/twice/i);
    expect(body).toMatch(/reverb/i);
    expect(body).toContain('drum-A-120bpm');
    expect(body).toMatch(/no steps/i);
    expect(body).toContain('external clock (MIDI or WiFi)');
  });
});

/**
 * The two topics that teach time-stretch (time-stretch.md REQ-the-editor-gains-a-fit-row/REQ-the-slot-fit-button-is-a-quick-fit).
 *
 * In-app copy has no other gate — it is the surface that goes stale silently when
 * a feature lands, so the claims a user reads are pinned here like any contract.
 */
describe('help-content time-stretch copy', () => {
  it('the sampler topic covers FIT, both modes, and that pitch stays put', () => {
    const body = bodyOf('sampler');
    expect(body).toMatch(/FIT/);
    expect(body).toMatch(/Rhythmic/i);
    expect(body).toMatch(/Tonal/i);
    expect(body).toMatch(/sixteenths/i);
    // The distinction that makes the feature worth having.
    expect(body).toMatch(/pitch stays/i);
    // …and its converse, so the two are never confused for each other.
    expect(body).toMatch(/Shift/);
    expect(body).toMatch(/Undo/);
  });

  it('the pitch topic points at the editor for length-without-pitch', () => {
    const body = bodyOf('sampler.pitch');
    // It still has to say PITCH is varispeed — that is the knob's whole character.
    expect(body).toMatch(/length/i);
    // But it must no longer read as if that were the only option.
    expect(body).toMatch(/Fit/);
    expect(body).toMatch(/Shift/);
  });
});

/** The header Presets button (info-badges.md REQ-a-presets-topic-anchors-to-the-picker). */
describe('help-content presets topic', () => {
  it('separates a preset from a song and covers export/import', () => {
    const t = HELP_TOPICS['presets'];
    expect(t.title).toContain('Preset');
    const body = bodyOf('presets');
    expect(body).toContain('one <em>sound</em>');
    expect(body).toContain('song');
    expect(body).toContain('Export preset');
    expect(body).toContain('Export bank');
    // The import wizard's whole point: nothing is written until you confirm.
    expect(body).toContain('review');
    expect(body).toContain('until you confirm');
  });
});

/** The header's Settings button (info-badges.md REQ-a-settings-topic-anchors-to-the-gauge). */
describe('help-content settings topic', () => {
  it('names every theme the picker offers, so the copy cannot fall behind the registry', () => {
    const body = bodyOf('settings');
    for (const t of THEMES) expect(body, t.name).toContain(t.name);
    expect(body).toContain('Auto');
  });

  it('says what is the default, that it is per device, and when performance needs a reload', () => {
    const body = bodyOf('settings');
    expect(body).toContain('<strong>Auto</strong> is the default');
    expect(body).toContain('anything else <strong>Classic</strong>');
    expect(body).toContain('this device');
    expect(body).toContain('song');
    for (const tier of ['Weak', 'Strong']) expect(body, tier).toContain(tier);
    expect(body).toContain('reload');
  });
});

/** The gesture tour step (onboarding.md REQ-the-tour-teaches-the-grid-gestures). */
describe('the tour', () => {
  it('teaches the grid gestures on the drum grid, before the Song-tab steps', () => {
    const i = TOUR_STEPS.findIndex((s) => s.title === 'Paint a pattern');
    expect(i).toBeGreaterThan(-1);
    const step = TOUR_STEPS[i]!;
    // Not `panel-seq`: the previous step already spotlights it, and an unmoved
    // spotlight reads as "nothing happened".
    expect(step.target).toBe('panel-drums');
    expect(step.precondition).toBeTypeOf('function');
    expect(String(step.body)).toContain('Drag');
    expect(TOUR_STEPS.findIndex((s) => s.title === 'Arrange a full song')).toBeGreaterThan(i);
  });
});

/** Playhead-ruler + Song-transport badges (info-badges.md REQ-the-playhead-ruler-carries-a-badge). */
describe('help-content transport-position topics', () => {
  const LANES = ['seq', 'drum', 'sampler', 'motion'] as const;

  it('has one ruler topic per machine tab', () => {
    for (const lane of LANES) {
      const t = HELP_TOPICS[`transport.ruler.${lane}`];
      expect(t, lane).toBeTruthy();
    }
  });

  it('shares ONE topic object across the four ids (identical copy by construction)', () => {
    const first = HELP_TOPICS['transport.ruler.seq'];
    for (const lane of LANES) expect(HELP_TOPICS[`transport.ruler.${lane}`]).toBe(first);
  });

  it('the ruler copy covers what the grid playhead cannot say, plus the keys', () => {
    const body = bodyOf('transport.ruler.seq');
    expect(body).toContain('stopped');            // it shows position while stopped
    expect(body).toMatch(/switched off/);         // …and on a disabled machine
    expect(body).toMatch(/bank/);                 // …and across banks
    expect(body).toContain('Home');
    expect(body).toContain('Shift');
  });

  it('has a `transport.song` topic covering the scrubber and the window', () => {
    const t = HELP_TOPICS['transport.song'];
    expect(t).toBeTruthy();
    expect(t.title.toLowerCase()).toContain('transport');
    const body = bodyOf('transport.song');
    expect(body).toContain('bar.step');
    expect(body).toMatch(/chains? above|chain/);  // cells line up with chain slots
    expect(body).toMatch(/floating window|window/);
    expect(body).toMatch(/external clock|export|render/); // when seeking is refused
    // transport-window.md REQ-follow-keeps-the-playhead-in-view / REQ-the-window-width-is-resizable.
    expect(body).toContain('Follow');
    expect(body).toMatch(/drag its right edge/);
  });

  // live-fx-window.md REQ-live-fx-row-carries-a-help-badge — the sibling badge on the row below the transport.
  it('has a `song.fx` topic naming every control in the Live FX row', () => {
    const t = HELP_TOPICS['song.fx'];
    expect(t).toBeTruthy();
    const body = bodyOf('song.fx');
    for (const control of ['DJ', 'Fill', 'Stutter', 'Drop', 'Tape', 'XY']) {
      expect(body).toContain(control);
    }
    expect(body).toMatch(/momentary|hold/);        // the buttons are not latches
    expect(body).toMatch(/floating window|window/); // what LIVE FX adds
    expect(body).toContain('external clock');       // Tape Stop while slaved
    expect(body).toMatch(/corner/);                 // xy-pad.md REQ-the-pad-is-resizable
    // The compressor sharing the row has its own badge; don't duplicate it.
    expect(body).not.toMatch(/compressor/i);
  });
});

/** The scale/chord badges (onboarding.md REQ-about-is-the-single-door-for-help). */
// input-control.md REQ-pitch-bend-is-p-and-l (regression) — the topic once taught a
// key for five versions after it was unbound; nothing held it to the real binding.
describe('help-content pitchBend topic', () => {
  it('names P (up) and L (down), never an unbound key', () => {
    const body = bodyOf('pitchBend');
    expect(body).toContain('<strong>P</strong>');
    expect(body).toContain('<strong>L</strong>');
    for (const key of ["'", '/', '.']) expect(body).not.toContain(`<strong>${key}</strong>`);
  });
});

describe('help-content key & chord topics', () => {
  it('has a `key` topic that leads with the non-destructive promise', () => {
    const t = HELP_TOPICS['key'];
    expect(t).toBeTruthy();
    expect(t.title).toContain('Key');
    const body = bodyOf('key');
    // The two things the panel itself cannot say, and the reason the filter is
    // safe to leave switched on.
    expect(body).toMatch(/never rewritten/i);
    expect(body).toContain('chromatic');
    // Every note source is affected, which is the surprising part.
    for (const source of ['sequencer', 'arpeggiator', 'keyboard']) {
      expect(body, source).toContain(source);
    }
    // The map's roles, by name — not by colour: a theme decides the colours
    // (ui-themes.md), and the legend under the map shows each one.
    for (const role of ['root', 'chord', 'scale', 'extra note', 'legend']) {
      expect(body, role).toContain(role);
    }
    for (const colour of ['orange', 'yellow', 'brown']) expect(body, colour).not.toContain(colour);
    // Where to make it permanent — that lives on another tab.
    expect(body).toContain('Snap');
  });

  it('has a `seq.chord` topic decoding the numerals and the four-track write', () => {
    const t = HELP_TOPICS['seq.chord'];
    expect(t).toBeTruthy();
    expect(t.title).toContain('Chord');
    const body = bodyOf('seq.chord');
    expect(body).toMatch(/one note per track|across the tracks/i);
    expect(body).toContain('Undo');            // the whole chord is one undo
    expect(body).toMatch(/greyed out|disabled/); // why the list can be dead
    expect(body).toContain('major');           // the numerals a non-musician lacks
    expect(body).toContain('minor');
    expect(body).toContain('POLY');            // tracks 2-4 need it
  });
});

/**
 * song-mode.md REQ-drop-in-demos-are-fetched-on-click (v18). The tour names its demo by string constant, while
 * `src/state/demos/` is a drop-in directory anyone may rename in. `loadDemo`
 * now falls back to the first demo, so an orphaned constant no longer breaks the
 * tour — but it would quietly demonstrate a song the script was not written for,
 * which is worth a warning. Reads the constant rather than spelling a name, so
 * adding or editing a demo can never fail this.
 */
describe('the tour names a demo that exists', () => {
  it('DEMO_FOR_TOUR is a registered demo', () => {
    expect(demoNames()).toContain(DEMO_FOR_TOUR);
  });
});

/**
 * The Equalizer's badges (info-badges.md REQ-the-equalizer-carries-seven-badges, equalizer.md REQ-the-eq-explains-itself-through-badges). The panel
 * says almost nothing about itself in words: eight abbreviations, a lamp that
 * looks like a switch, a dropdown that switches the EQ on. This is what a player
 * reads instead, so its claims are pinned like any other contract.
 */
describe('help-content equalizer topics', () => {
  const LANES = ['seq', 'drums', 'sampler'] as const;

  it('shares ONE graph topic and ONE knobs topic across the three lanes', () => {
    const graph = HELP_TOPICS['eq.graph.seq'];
    const knobs = HELP_TOPICS['eq.knobs.seq'];
    expect(graph).not.toBe(knobs);
    for (const lane of LANES) {
      expect(HELP_TOPICS[`eq.graph.${lane}`], lane).toBe(graph);
      expect(HELP_TOPICS[`eq.knobs.${lane}`], lane).toBe(knobs);
    }
  });

  it('decodes every band label, at the frequency the filters use', () => {
    const body = bodyOf('eq.graph.seq');
    for (const band of EQ_BANDS) {
      // A band added or renamed in the table without prose here would render
      // as "SIB (8 kHz) — ." — a label with nothing behind it.
      expect(EQ_BAND_ROLES[band.label], band.label).toBeTruthy();
      expect(body, band.label).toContain(
        `<strong>${band.label}</strong> (${formatHzFull(band.hz)})`,
      );
    }
    expect(body).toMatch(/sibilance/i);
    expect(body).toMatch(/presence/i);
  });

  it('names the graph gestures and how to read the axis', () => {
    const body = bodyOf('eq.graph.seq');
    expect(body).toContain('Drag');
    expect(body).toContain('Shift');
    expect(body).toContain('Double-tap');
    expect(body).toMatch(/hover/i);
    expect(body).toContain('0 dB');
    expect(body).toContain('5k');
    expect(body).toContain('Zones');
  });

  it('the section topic says the lamp only reports, and what Custom and Reset do', () => {
    const t = HELP_TOPICS['eq'];
    expect(t.title).toBe('Equalizer');
    const body = bodyOf('eq');
    expect(body).toMatch(/only report/);
    // The three lamp states, in the words a player sees.
    expect(body).toMatch(/off/);
    expect(body).toMatch(/flat/);
    expect(body).toMatch(/shaping/);
    expect(body).toContain('<strong>on</strong> switch');
    expect(body).toContain('Custom');
    expect(body).toContain('Reset');
    expect(body).toMatch(/switches the EQ on/);
    expect(body).toMatch(/no undo/);
    expect(body).toMatch(/preset/);
    expect(body).toMatch(/song/);
  });

  it('the knobs topic explains HP, LP and Q, and that Q skips the shelves', () => {
    const t = HELP_TOPICS['eq.knobs.seq'];
    expect(t.title).toContain('Q');
    const body = bodyOf('eq.knobs.seq');
    expect(body).toContain('<strong>HP</strong>');
    expect(body).toContain('<strong>LP</strong>');
    expect(body).toContain('<strong>Q</strong>');
    expect(body).toMatch(/high-pass/);
    expect(body).toMatch(/low-pass/);
    expect(body).toContain('<strong>off</strong>');
    // Up is narrower — the reason the knob is no longer called WIDTH.
    expect(body).toMatch(/narrower/);
    expect(body).toMatch(/shelves/);
  });

  it('no topic still sends the player to a WIDTH knob on the EQ', () => {
    for (const id of ['eq', 'eq.graph.seq', 'eq.knobs.seq'] as const) {
      expect(bodyOf(id), id).not.toContain('WIDTH');
    }
  });

  it('the Spectrum topic points at the Equalizer for fixing a zone', () => {
    expect(bodyOf('scope')).toContain('Equalizer');
  });
});

/** The mod matrix badge (info-badges.md REQ-the-mod-launcher-carries-a-badge). */
describe('help-content mod topic', () => {
  it('has a `mod` topic covering bipolar depth, the knob colours and the boundary', () => {
    const t = HELP_TOPICS['mod'];
    expect(t).toBeTruthy();
    expect(t.title).toContain('Mod');
    const body = bodyOf('mod');
    // "MOD" names nothing a newcomer knows, so the copy has to say what a route is.
    expect(body).toMatch(/source/i);
    expect(body).toMatch(/destination/i);
    // The three things the window itself cannot show.
    expect(body).toMatch(/bipolar/i);
    expect(body).toMatch(/invert/i);
    // Up is green in every theme; down is the theme's selected colour, named by
    // what else wears it (mod-matrix.md REQ-the-bands-direction-has-a-colour).
    expect(body).toContain('green');
    expect(body).toContain('selected switch');
    // ADR-017's boundary — without it the short list reads as a missing feature.
    expect(body).toContain('Motion');
    expect(body).toContain('XY Pad');
  });
});

/** info-badges.md REQ-each-oscillator-carries-its-own-badge — one topic per oscillator panel. */
describe('help-content oscillator topics', () => {
  it('OSC 1 explains the shared controls once, then FM and RING', () => {
    const body = bodyOf('oscillators');
    expect(HELP_TOPICS['oscillators'].title).toBe('OSC 1');
    for (const k of ['OCT', 'TUNE', 'LEVEL', 'WIDTH', 'FM', 'RING']) expect(body).toContain(`<strong>${k}</strong>`);
    // Sync is OSC 2's — it no longer crowds this topic.
    expect(body).not.toContain('<strong>hard</strong>');
  });

  it('OSC 2 covers SYNC and points back for the shared controls', () => {
    const body = bodyOf('osc2');
    expect(HELP_TOPICS['osc2'].title).toBe('OSC 2');
    expect(body).toContain('<strong>SYNC</strong>');
    expect(body).toContain('<strong>hard</strong>');
    expect(body).toContain('<strong>soft</strong>');
    expect(body).toContain('as on OSC 1');
    expect(body).not.toContain('<strong>OCT</strong> —');
  });
});

/** The flanger copy (flanger.md) — every knob, the tempo lock, and how to reach it. */
describe('help-content flanger', () => {
  it('documents every knob, the tempo lock and the shared panel', () => {
    const body = bodyOf('fx.flanger');
    for (const k of ['RATE', 'DEPTH', 'FB', 'MIX']) expect(body, k).toContain(`<strong>${k}</strong>`);
    expect(body).toContain('tempo');
    expect(body).toContain('Phaser’s panel');
  });
});

/** The chorus copy (chorus.md, fx-slot-picker.md) — help is the one docs surface a test can hold true. */
describe('help-content chorus', () => {
  it('names the chorus in the chain, in chain order, and says how to reach it', () => {
    const body = bodyOf('fx');
    expect(body).toContain('Phaser → Flanger → Chorus → Delay');
    expect(body).toContain('share a panel');
  });

  it('documents every MODE by its label and that it overrides RATE and DEPTH', () => {
    const body = bodyOf('fx.chorus');
    for (const label of CHORUS_MODE_LABELS) expect(body, label).toContain(`<strong>${label}</strong>`);
    expect(body).toContain('<strong>RATE</strong>');
    expect(body).toContain('<strong>DEPTH</strong>');
    expect(body).toContain('dim');
  });
});

describe('help-content vocoder (vocoder.md REQ-the-studio-hosts-a-vocoder-tab)', () => {
  it('names the fifth tab and how a voice take runs', () => {
    const body = bodyOf('sampler');
    expect(body).toContain('five tabs');
    expect(body).toContain('<strong>Vocoder</strong>');
    expect(body).toContain('<strong>Record voice</strong>');
    expect(body).toContain('headphones');
    expect(body).toContain('<strong>Offset</strong>');
  });
});

describe('help-content auditions on a silenced lane (song-mode.md REQ-a-lane-mute-silences-the-pattern-not-the-hands)', () => {
  it('says an audition still plays on a muted or soloed-away lane', () => {
    expect(bodyOf('drums')).toContain('even while the drum lane is muted');
    expect(bodyOf('sampler')).toContain('even while the sampler lane is muted');
    expect(bodyOf('sampler')).toContain('MIDI pad');
  });
});
