// All the onboarding copy lives here (kept out of params.ts so the param model
// stays pure): the interactive tour script + the contextual help topics shown
// by the ⓘ info badges.
import type { TourStep } from './tour';
import { UI_ICONS, iconLabel, type IconName } from '../components/ui-icons';
import type { ParamBus } from '../../state/params';
import { EQ_BANDS } from '../../state/eq';
import { formatHzFull } from '../components/scope-math';
import { BANK_LABELS, MIN_BANK_COUNT, MAX_BANK_COUNT } from '../../state/patterns';
import {
  renderTempoSync,
  renderFilterCutoff,
  renderFilterResonance,
  renderFilterEnvAmount,
  renderEnvelopeHelp,
  renderUnisonDetune,
  renderCompThreshold,
} from './help-widgets';
import { renderDemoLibrary } from '../components/demo-library';

/**
 * A control's glyph inside help copy, drawn rather than typed (iconography.md
 * REQ-a-control-glyph-is-inline-svg). `<strong>` because that is how this copy already marks a control's
 * name; the SVG is aria-hidden, so the label on the wrapper is what a screen
 * reader gets — without it the sentence would simply lose a word (iconography.md REQ-an-icon-is-aria-hidden).
 */
const g = (name: IconName, label: string): string =>
  `<strong role="img" aria-label="${label}">${UI_ICONS[name]}</strong>`;

/**
 * The two "Import into sampler" Render topics (render-to-sampler.md
 * REQ-the-render-button-carries-a-badge): one text, two sources, so the
 * Sequencer and Drums badges cannot drift apart.
 */
function renderTopic(source: 'seq' | 'drum'): HelpTopic {
  const seq = source === 'seq';
  return {
    title: seq ? 'Import into sampler (Render)' : 'Import drums into sampler (Render)',
    body:
      `<p>Turns the ${seq ? 'sequencer' : 'drum'} bank you are looking at into a <strong>sample</strong>. ` +
      `It records one bar of it through ${seq ? 'the live synth and all its effects' : 'the drum effects'}, ` +
      'then loads that recording into the sampler slot you picked.</p>' +
      (seq
        ? '<p>Why bother? The sampler then plays that riff on its own — so you are free to change the ' +
          'synth to a completely different sound and <strong>layer</strong> a bass under a lead, or a ' +
          'chord stab under a melody, with one synth.</p>'
        : '<p>Why bother? The sampler then plays that beat on its own, so the drum machine is free: ' +
          'program a new pattern or switch kits and <strong>layer</strong> the two. Only the drums are ' +
          'recorded; the synth and the sampler keep playing.</p>') +
      '<p><strong>It plays the bar twice — that is on purpose.</strong> The first pass gets the ' +
      'reverb and delay ringing; only the <em>second</em> pass is kept, so those tails are already ' +
      'blended in at the start of the loop. Without it the sample would begin bone dry and chop ' +
      'the echo off at the end. So expect about two bars of playing before it lands, then the ' +
      'transport stops by itself.</p>' +
      `<p>The slot is named after what you rendered, like <strong>${source}-A-120bpm</strong>. Play with ` +
      'it like any sample: put it on the sampler grid, retune it, or re-open it with ' +
      g('edit', 'Edit') + '.</p>' +
      '<p><strong>Button greyed out?</strong> Either the bank has no steps yet (there would be ' +
      'nothing to record), a render is already running (on this tab or the ' +
      `${seq ? 'Drums' : 'Sequencer'} tab), or the synth is slaved to an external ` +
      'clock (MIDI or WiFi) — it needs to own the tempo to cut the bar exactly. While a recording ' +
      'or song export is running, Render refuses with a message instead: both need the transport.</p>' +
      '<p>The recorded audio is <em>not</em> saved inside a song file (only the slot name is), the ' +
      'same as any loaded sample. Render it again after loading, or save it to disk from the ' +
      'slot’s ' + g('edit', 'Edit') + ' editor.</p>',
  };
}

/** The Clear button, which wears a caret. Referred to in three topics. */
const CLEAR_BTN = `<strong>${iconLabel('caretDown', 'Clear', 'after')}</strong>`;

/**
 * How a machine's banks grow, worded from the constants (banks.md
 * REQ-a-machine-owns-its-bank-count) — two topics say it, and both said "up to
 * eight" by hand until the ceiling moved: "4 banks (A–D) — tap + on the bank bar
 * for up to 16 (A–P)".
 */
const BANK_GROWTH =
  `${MIN_BANK_COUNT} banks (<strong>A–${BANK_LABELS[MIN_BANK_COUNT - 1]}</strong>) — ` +
  `tap <strong>+</strong> on the bank bar for up to ${MAX_BANK_COUNT} ` +
  `(<strong>A–${BANK_LABELS[MAX_BANK_COUNT - 1]}</strong>)`;

/** A loud, instantly-recognisable demo for the "load a demo" headline step. */
export const DEMO_FOR_TOUR = 'Night Rider';

function clickTestId(id: string): void {
  document.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.click();
}

export const TOUR_STEPS: TourStep[] = [
  {
    title: 'Welcome to VAST G1-J8',
    body:
      'This is a real synthesizer — knobs, oscillators, the works. ' +
      "Don't worry, in about a minute you'll be making sound. Hit <strong>Next</strong>.",
  },
  {
    target: 'keyboard',
    title: 'Press a key — hear it',
    body:
      'Click any key below, or play the bottom two letter rows of your computer keyboard. ' +
      'Notes play instantly — no setup, no Play button needed.',
    advanceOn: 'note',
  },
  {
    target: 'transport-play',
    title: 'Start & stop with Play',
    body:
      'This is the <strong>transport</strong>. Drum beats, sequences and songs only run while ' +
      "it's playing — it's separate from the keyboard on purpose, just like a real instrument.",
    placement: 'bottom',
  },
  {
    target: 'panel-song',
    title: 'Load a demo — listen',
    body:
      "Let's hear what this thing can do. Press <strong>Next</strong> and I'll load a full " +
      'demo song <em>and</em> start it for you. Turn your volume up a touch.',
    placement: 'top',
    precondition: () => clickTestId('tab-song'),
    // Awaited: the tour demo is a drop-in, so it is fetched rather than bundled
    // (song-mode.md REQ-drop-in-demos-are-fetched-on-click) — starting the transport before it lands would play
    // whatever was loaded before, which for a first-time visitor is silence.
    action: async (ctx) => {
      await ctx.applyDemo(DEMO_FOR_TOUR);
      if (!ctx.engine.clock.playing) ctx.toggleTransport();
    },
  },
  {
    target: 'knob-filter.cutoff',
    title: 'Shape the sound',
    body:
      'While it plays, drag the <strong>CUTOFF</strong> knob up and down — that bright/dark ' +
      'sweep is the filter, the heart of a synth. Drag any knob to explore; double-click resets it. ' +
      'For fine moves hold Shift, or on a touch screen rest a second finger on the knob.',
    placement: 'right',
  },
  {
    target: 'fx',
    title: 'Add effects',
    body:
      'Dirt, delay, reverb and more. Flip a switch to turn an effect on, then tweak its ' +
      'knobs. Great for turning a plain tone into something huge.',
    placement: 'top',
    precondition: (ctx) => ctx.expandFx(),
  },
  {
    target: 'panel-seq',
    title: 'Build your own patterns',
    body:
      'These tabs are where beats and melodies are made — the sequencer, drum machine and ' +
      'sampler. Click steps to switch them on; they play while the transport runs.',
    placement: 'top',
    precondition: () => clickTestId('tab-seq'),
  },
  {
    // Deliberately the DRUM grid, not the sequencer the previous step spotlights:
    // two steps sharing a target leave the spotlight rect unmoved, which reads as
    // "nothing happened". The demo loaded earlier has filled this grid, so the
    // gestures land on real content (onboarding.md REQ-the-tour-teaches-the-grid-gestures).
    target: 'panel-drums',
    title: 'Paint a pattern',
    body:
      'Tap a step to switch it on. <strong>Drag</strong> across several and they all follow — ' +
      'start on a lit step and the drag erases instead. <strong>Hold</strong> one to edit it ' +
      'without switching it off, and ' + CLEAR_BTN + ' wipes a row or the bank ' +
      '(Undo brings it back).',
    placement: 'top',
    precondition: () => clickTestId('tab-drums'),
  },
  {
    target: 'song-lane-seq',
    title: 'Arrange a full song',
    body:
      'Each machine gets a <strong>chain</strong> — a running order of banks (A B C D), one bar ' +
      'each, so your patterns become a track with an intro, a drop and a breakdown. Mute, solo ' +
      'and level every lane right here, like a DJ mixer. Mute silences a lane\'s pattern, not ' +
      'what you play by hand. Tap a mute to toggle it; hold it to drop the lane out only until ' +
      'you let go.',
    placement: 'top',
    precondition: () => clickTestId('tab-song'),
  },
  {
    target: 'perf-stutter',
    title: 'Perform it live',
    body:
      'Now play the song like an instrument: <strong>Fill</strong>, <strong>Stutter</strong>, ' +
      '<strong>Drop</strong> and <strong>Tape Stop</strong> are momentary — hold one for a build, ' +
      'a glitch or a wobbly halt — and <strong>DJ FLT</strong> sweeps the whole mix. ' +
      "It's all live and nothing here can break your song.",
    placement: 'top',
    precondition: () => clickTestId('tab-song'),
  },
  {
    target: 'info-badges',
    title: "That's it — go play",
    body:
      'You know enough to make noise. Stuck on a control? This ' + g('info', 'Info badges') +
      ' button switches ' +
      'on the info badges — one on every section, each explaining what it does. Next to it, ' +
      '<strong>?</strong> replays this tour and lists the keyboard shortcuts.',
    placement: 'bottom',
  },
];

// ---- Contextual help (the copy behind the ⓘ info badges) ----

/** Runtime handed to a dynamic (function) topic body so it can read/write live
 *  params and dismiss the modal (e.g. after a click-to-snap). */
export interface HelpContext {
  bus: ParamBus;
  close: () => void;
  /** The Song panel's demo loader — the `song.demos` topic's Load buttons
   *  (demo-library.md REQ-info-mode-badges-the-demo-row-once). */
  loadDemo: (name: string) => Promise<void>;
  /** The loaded demo, read when the badge is clicked — the library marks it
   *  from this door exactly as from the row's ⓘ (REQ-info-mode-badges-the-demo-row-once). */
  loadedDemo: string | null;
}

export interface HelpTopic {
  title: string;
  /** Static light HTML (trusted, authored copy), or a live DOM builder for
   *  BPM-aware / relationship badges (see help-widgets.ts). */
  body: string | ((ctx: HelpContext) => Node);
}

/**
 * The step-grid gesture vocabulary (step-grid-editing.md), shared verbatim by the
 * seq / drum / sampler topics. One constant, not three paraphrases: the gestures
 * are identical on all three grids, and copy that drifts between machines is
 * worse than none. Motion states its own variant — it has no tap-toggle and its
 * Clear ▾ lists lanes rather than a selected row (onboarding.md REQ-help-copy-covers-the-gesture-model).
 */
const GRID_GESTURES =
  '<p><strong>Editing faster:</strong> <strong>drag</strong> across the grid to paint a whole ' +
  'run at once — starting on a lit step erases instead of filling. <strong>Press and hold</strong> ' +
  'a step (or right-click it) to select it for editing <em>without</em> switching it off, and ' +
  '<strong>Delete</strong> clears the selected step. ' + CLEAR_BTN + ' wipes the whole bank ' +
  'or just the row you have selected, or <strong>shifts</strong> the bank one step left or right ' +
  '(it wraps around within the bar). <strong>Ctrl+Z</strong> undoes the last edit on the tab ' +
  'you are looking at — even a bulk clear comes back in one press — and <strong>Ctrl+Shift+Z</strong> ' +
  '(or the header\'s Redo) brings back what you undid.</p>';

/**
 * The playhead ruler above every machine grid (transport-position.md). One
 * constant behind four topic ids: the control is identical on all four tabs, so
 * four paraphrases of the same copy would only drift apart.
 */
const RULER_HELP: HelpTopic = {
  title: 'Playhead ruler',
  body:
    '<p>The strip above the grid is the <strong>transport position</strong>. Click any tick to ' +
    'move the playhead there — while the song is playing it jumps in time, and while it is ' +
    'stopped it sets where <strong>Play</strong> will start from.</p>' +
    '<p>There are <strong>two marks</strong>. A filled tick is the playhead, moving as the song ' +
    'plays. An <strong>outlined</strong> tick is the <em>cue</em> — where Play begins. So while ' +
    'stopped you see only the outline: that is your start point, and nothing is playing. Stop ' +
    'and Play again and you return to it. After a <strong>Pause</strong> on the Song tab, the ' +
    'outline marks where Play will carry on.</p>' +
    '<p>The readout on the left says where you are. With no chains switched on, your song is ' +
    'one bank looping, so it names that bank — <strong>BANK A</strong> — matching the lettered ' +
    'buttons. Switch on a <strong>Chain</strong> and it becomes <strong>BAR 3/4</strong> with ' +
    g('chevronLeft', 'Previous bar') + ' ' + g('chevronRight', 'Next bar') +
    ' arrows that step a bar at a time, keeping the same ' +
    'step within the bar.</p>' +
    '<p>Unlike the lit step in the grid below it, this always tells you where you are — even ' +
    'when the transport is stopped, this machine is switched off, or you are editing one bank ' +
    'while another one plays.</p>' +
    '<p><strong>Home</strong> jumps back to the start, and <strong>Shift</strong> + ' +
    g('arrowLeft', 'Left arrow') + ' / ' + g('arrowRight', 'Right arrow') +
    ' steps one bar (from the top of the bar). The Song ' +
    'tab has a scrubber for the whole arrangement.</p>',
};

/**
 * What each EQ band is for, keyed by its label in `EQ_BANDS` (info-badges.md
 * REQ-the-equalizer-carries-seven-badges). Only the prose is authored here: the band list below is generated
 * from the table the filters are built from, so the help cannot give a band a
 * frequency the audio does not use. A label with no entry fails
 * `tests/ui/help-content.test.ts`.
 */
export const EQ_BAND_ROLES: Readonly<Record<string, string>> = {
  SUB: 'sub-bass and rumble, the weight you feel more than hear',
  MUD: 'muddiness: a boomy, thick low end that clouds everything else',
  BOX: 'boxiness, hollow like singing into a carton',
  NASAL: 'a nasal, honky tone, like a cheap speaker',
  PRES: 'presence: attack and clarity, how far forward the lane sits',
  HARSH: 'harshness, the range that tires your ears fastest',
  SIB: 'sibilance: hiss, fizz, spitty “s” sounds and sizzling hi-hats',
  AIR: 'air and sparkle on the very top',
};

const EQ_BAND_LIST =
  '<ul>' +
  EQ_BANDS.map((b) => {
    const shelf =
      b.type === 'lowshelf' ? ' A <em>shelf</em>: it raises or lowers everything below it.'
        : b.type === 'highshelf' ? ' A <em>shelf</em>: it raises or lowers everything above it.'
          : '';
    return `<li><strong>${b.label}</strong> (${formatHzFull(b.hz)}) — ` +
      `${EQ_BAND_ROLES[b.label] ?? ''}.${shelf}</li>`;
  }).join('') +
  '</ul>';

/**
 * The EQ graph (equalizer.md REQ-the-curve-is-drawn-by-dragging, its gesture inventory). One object behind
 * three lane ids, for the ruler's reason: only the visible page's anchor has a
 * box, and three paraphrases of one copy would drift.
 */
const EQ_GRAPH_HELP: HelpTopic = {
  title: 'Drawing the EQ curve',
  body:
    '<p><strong>Drag across the graph</strong> to draw the shape you want: up turns that part ' +
    'of the sound up, down turns it down, and every band you sweep across follows your line. ' +
    'Hold <strong>Shift</strong> while dragging for fine moves. <strong>Double-tap</strong> a ' +
    'dot to put that band back to 0. With a mouse, <strong>hover</strong> to read the frequency ' +
    'and level under the pointer. There is no undo for a drawn curve.</p>' +
    '<p>Bass is on the left and treble on the right, on the same scale as the Spectrum view; ' +
    'the numbers along the bottom are Hz, and <strong>5k</strong> means 5,000 Hz. The brighter ' +
    'line across the middle is <strong>0 dB</strong>, no change. The faint lines mark 6 and ' +
    '12 dB either side. The shading shows what is boosted (above the line) and cut (below it). ' +
    'A dim dot is a band left at 0.</p>' +
    '<p><strong>The band names</strong> say what each one is usually for:</p>' +
    EQ_BAND_LIST +
    '<p>The faint stripes are the Spectrum’s four <strong>Zones</strong> (MUD, BOXY, NASAL and ' +
    'HARSH), and a band sits inside each one. Spot a problem on the Spectrum and pull down the ' +
    'dot above it; the <strong>De-Mud</strong>, <strong>De-Box</strong>, ' +
    '<strong>De-Nasal</strong> and <strong>De-Harsh</strong> presets do exactly that.</p>',
};

/** The HP · LP · Q row (equalizer.md REQ-a-real-highpass-and-lowpass/REQ-one-q-knob-over-the-bands). One object, three lane ids. */
const EQ_KNOBS_HELP: HelpTopic = {
  title: 'HP, LP & Q',
  body:
    '<ul>' +
    '<li><strong>HP</strong>: <em>high-pass</em>. It lets the highs pass and cuts everything ' +
    '<em>below</em> the frequency you set. Cleans up rumble and low mud, and on the drums it ' +
    'stops the kick pumping the whole kit through the compressor. Turned fully left it reads ' +
    '<strong>off</strong>.</li>' +
    '<li><strong>LP</strong>: <em>low-pass</em>. It lets the lows pass and cuts everything ' +
    '<em>above</em> it. Darkens the lane and tames hiss. Turned fully right it reads ' +
    '<strong>off</strong>.</li>' +
    '<li><strong>Q</strong>: how sharp every band is. Turn it <strong>down</strong> for broad, ' +
    'gentle tone-shaping where neighbouring bands blend into each other; turn it ' +
    '<strong>up</strong> to make each band narrower, until it is a notch that removes one ' +
    'problem frequency and leaves the rest alone. It shapes the six middle bands only: ' +
    '<strong>SUB</strong> and <strong>AIR</strong> are shelves and ignore it.</li>' +
    '</ul>' +
    '<p>Unlike the bands, which stop at 18 dB, HP and LP keep cutting further past their ' +
    'setting, which is why the <strong>Low Pass</strong>, <strong>High Pass</strong> and ' +
    '<strong>Band Pass</strong> presets sound like real filters rather than a tilt.</p>',
};

export type TopicId =
  | 'transport'
  | 'transport.swing'
  | 'meter'
  | 'voicing'
  | 'panic'
  | 'presets'
  // The header's Settings button (info-badges.md REQ-a-settings-topic-anchors-to-the-gauge).
  | 'settings'
  | 'oscillators'
  | 'osc2'
  | 'subuni'
  | 'mixer'
  | 'filter'
  | 'filter.cutoff'
  | 'filter.resonance'
  | 'filter.envAmount'
  | 'filter.model'
  | 'filter.shape'
  | 'unison.detune'
  | 'ampenv'
  | 'filterenv'
  | 'lfo'
  | 'lfo.rate'
  | 'lfo2.rate'
  | 'fx'
  // The Equalizer (info-badges.md REQ-the-equalizer-carries-seven-badges): the section, then a graph and a knob
  // row per lane — per lane for the ruler's reason below.
  | 'eq'
  | 'eq.graph.seq'
  | 'eq.graph.drums'
  | 'eq.graph.sampler'
  | 'eq.knobs.seq'
  | 'eq.knobs.drums'
  | 'eq.knobs.sampler'
  | 'fx.dist'
  | 'fx.wah'
  | 'fx.wah.rate'
  | 'fx.phaser'
  | 'fx.phaser.rate'
  | 'fx.flanger'
  | 'fx.flanger.rate'
  | 'fx.chorus'
  | 'fx.delay'
  | 'fx.delay.time'
  | 'fx.reverb'
  | 'fx.duck'
  | 'fx.drum.comp'
  | 'fx.drum.comp.threshold'
  | 'fx.drum.phaser.rate'
  | 'fx.drum.delay.time'
  | 'fx.master.comp'
  | 'fx.master.comp.threshold'
  | 'fx.master.limit'
  | 'fx.sampler.phaser.rate'
  | 'fx.sampler.flanger.rate'
  | 'fx.sampler.delay.time'
  | 'arp'
  | 'key'
  | 'seq'
  | 'seq.prob'
  | 'seq.ratchet'
  | 'seq.tie'
  | 'seq.bend'
  | 'seq.chord'
  | 'seq.render'
  | 'drums'
  | 'drum.render'
  | 'sampler'
  | 'sampler.pitch'
  | 'sampler.window'
  | 'sampler.env'
  | 'sampler.tone'
  | 'sampler.choke'
  | 'motion'
  | 'motion.xy'
  | 'motion.tracks'
  // One ruler per machine tab, and only the visible tab's badge is on screen
  // (a hidden anchor measures 0×0 and its badge hides), so each lane needs its
  // own topic id — the ids differ, the copy does not. Same shape as the
  // per-machine fx.drum.* / fx.sampler.* topics.
  | 'transport.ruler.seq'
  | 'transport.ruler.drum'
  | 'transport.ruler.sampler'
  | 'transport.ruler.motion'
  | 'transport.song'
  | 'song'
  | 'song.fx'
  | 'mod'
  | 'song.demos'
  | 'song.load'
  | 'song.save'
  | 'song.import'
  | 'song.export'
  | 'song.new'
  | 'song.exportAudio'
  | 'song.record'
  | 'sync'
  | 'sync.wifi'
  | 'keyboard'
  | 'pitchBend'
  | 'transpose'
  | 'modWheel'
  | 'priority'
  | 'latch'
  | 'scope'
  | 'dock'
  | 'playlist';

export const HELP_TOPICS: Record<TopicId, HelpTopic> = {
  transport: {
    title: 'Transport (Play)',
    body:
      '<p>Play / Stop for the whole machine. The sequencer, drum machine, sampler and songs ' +
      'only advance while the transport is running — the keyboard does <em>not</em> need it, so ' +
      'you can always play notes by hand.</p>' +
      '<p>The <strong>BPM</strong> knob beside it sets the tempo in beats per minute. The little ' +
      'LED blinks in time so you can feel the beat.</p>',
  },
  'transport.swing': {
    title: 'Swing',
    body:
      '<p><strong>Swing</strong> moves the off-beat 16th-notes, turning a stiff, straight pattern ' +
      'into a human groove. At 0% the grid is dead straight. Turn it right to lay the off-beats ' +
      'back for a shuffle; turn it left to push them early, for a rushing, on-top feel.</p>' +
      '<p>It lives on the clock, so it shapes <em>everything</em> at once — the sequencer, drums, ' +
      'sampler and arpeggiator all stay locked together. A part running slower than 16ths ' +
      'swings on its own grid: at 1/8 it moves its off-beat eighths.</p>',
  },
  meter: {
    title: 'Meter (time signature)',
    body:
      '<p><strong>METER</strong> sets the song\'s time signature. Every machine follows it at ' +
      'once — pick <strong>7/8</strong> and the step grids redraw to fourteen columns, the ruler ' +
      'numbers seven beats, and the red accent columns move with them. There is nothing else to ' +
      'set up.</p>' +
      '<p>Each machine also has its own <strong>GRID</strong> pair in its header. Leave ' +
      '<strong>LEN</strong> on <em>BAR</em> and <strong>RATE</strong> on <em>1/16</em> and it ' +
      'simply follows the meter. Change them and that lane goes its own way: 12 steps under a ' +
      '16-step bar drift against each other and line back up every four bars, and a ' +
      '<em>triplet</em> rate plays three notes against the bar\'s two. The line beside the ' +
      'controls tells you which you have, so a lane that is off the bar never looks like a ' +
      'mistake.</p>' +
      '<p><strong>5/4</strong> and <strong>7/4</strong> are twenty and twenty-eight sixteenths — ' +
      'more steps than a grid has — so those set RATE to <em>1/8</em> and use ten or fourteen ' +
      'steps.</p>',
  },
  voicing: {
    title: 'Mono / Poly',
    body:
      '<p>How many notes can sound at once.</p>' +
      '<p><strong>Poly</strong> plays chords — up to 8 notes together (5 on the Weak performance tier). Best for pads, keys and ' +
      'anything harmonic.</p>' +
      '<p><strong>Mono</strong> plays one note at a time, like a classic bass or lead synth. ' +
      'Mono is also what makes <strong>GLIDE</strong> slide musically from note to note. ' +
      'Let go of a key while others are held and Mono falls back to one of them; ' +
      '<strong>PRIO</strong>, beside the MOD wheel above the keyboard, picks which.</p>',
  },
  panic: {
    title: 'Panic',
    body:
      '<p>An emergency “all notes off”. If a note ever sticks on (a hung MIDI note, a lost ' +
      'pointer, a runaway pattern), hit <strong>Panic</strong> to silence everything instantly ' +
      'and stop the transport. Harmless to press any time. The <strong>Esc</strong> key does the ' +
      'same thing.</p>',
  },
  settings: {
    title: 'Settings',
    body:
      '<p>Settings are about <em>this device</em>, not the music: nothing here travels in a ' +
      'song, a preset or a share link.</p>' +
      '<p><strong>Theme</strong> is how the app looks. <strong>Auto</strong> is the default: ' +
      'it follows your system — more contrast gives High contrast, a light scheme gives Light, ' +
      'anything else <strong>Classic</strong>, a studio rack in slate and teal — and its tile ' +
      'shows which one it would pick. <strong>Dark</strong> is the original walnut and amber, ' +
      '<strong>Light</strong> a cream faceplate with dark screens, <strong>Pastel</strong> paints ' +
      'each synth section its own colour, <strong>Vibrant</strong> is deep teal between red ' +
      'cheeks, <strong>Jungle</strong> khaki faceplates in teal and rose, <strong>Race</strong> a ' +
      'racing livery in orange and red on ink, and <strong>High contrast</strong> keeps every ' +
      'label easy to read.</p>' +
      "<p><strong>UI size</strong> zooms the whole interface, the way your browser's zoom does: " +
      'from 50% to 150%, in the same steps. Smaller fits more on a phone; larger gives a tablet ' +
      'bigger knobs. It applies when you let go of the slider, and <strong>Reset</strong> returns ' +
      'to 100%.</p>' +
      '<p><strong>Performance</strong> matches the audio to what this device can keep up with. ' +
      '<strong>Weak</strong> uses a larger audio buffer and fewer voices, so slow hardware stops ' +
      'crackling; <strong>Strong</strong> keeps latency low on a fast machine; <strong>Auto</strong> ' +
      "picks one from your hardware. The button's colour shows the tier in use. A change to the " +
      'buffer or the number of voices waits for a reload — the dialog says when, and offers one.</p>',
  },
  presets: {
    title: 'Presets',
    body:
      '<p>A <strong>preset</strong> is one <em>sound</em> — every knob and switch on the synth, ' +
      'nothing else. (A <strong>song</strong>, over on the Song tab, is the whole arrangement: ' +
      'patterns, chains and a sound.) The dropdown flips through the factory sounds plus your own; ' +
      'pick one and play.</p>' +
      '<p>The <strong>Presets</strong> button is the one door for everything else:</p>' +
      '<ul>' +
      '<li><strong>Save current sound</strong> — keep what you are hearing under a name of your ' +
      'own, in this browser.</li>' +
      '<li><strong>Export preset</strong> — one sound as a file, to back up or send to someone.</li>' +
      '<li><strong>Share link…</strong> — the sound you are hearing as a link: copy it, or scan its ' +
      'QR code with a phone. Whoever opens it sees the import review and can load the sound.</li>' +
      '<li><strong>Export bank</strong> — many sounds in one file. It offers just the ones you ' +
      'have made or changed (worked out by comparing against the factory sounds), or all of them.</li>' +
      '<li><strong>Import</strong> — read either kind back in.</li>' +
      '<li><strong>AI Prompt…</strong> — describe a sound, copy the prompt into any AI, and paste ' +
      'its answer back.</li>' +
      '<li><strong>Delete or revert…</strong> — remove a sound you saved, or put an edited ' +
      'factory sound back the way it shipped.</li>' +
      '</ul>' +
      '<p>Importing always shows you a <strong>review</strong> first, marking each incoming sound ' +
      'as new, identical to one you have, or a name clash — where you choose <em>keep both</em>, ' +
      '<em>overwrite</em> or <em>skip</em>. Nothing is written until you confirm, and the sound ' +
      'you are currently playing is never touched.</p>',
  },
  // OSC 1 and OSC 2 carry a badge each (info-badges.md REQ-each-oscillator-carries-its-own-badge):
  // the shared controls are explained once, here, and `osc2` points back to them.
  oscillators: {
    title: 'OSC 1',
    body:
      '<p>The two oscillators are the raw tone generators, the source of the sound. ' +
      'They share their basic controls:</p>' +
      '<ul>' +
      '<li><strong>Wave</strong> — the waveform. Saw is bright and buzzy; sine is pure and soft. ' +
      'Tap the panel’s title for more: <strong>BASIC</strong> has the classic four, ' +
      '<strong>NATURAL</strong> and <strong>DIGITAL</strong> have four richer shapes each, and ' +
      '<strong>DRAW</strong> plays a wave of your own.</li>' +
      '<li><strong>OCT</strong> — shifts this oscillator up or down whole octaves.</li>' +
      '<li><strong>TUNE</strong> — fine pitch in cents. Detune OSC 2 a little against OSC 1 ' +
      'for a thick, lively sound.</li>' +
      '<li><strong>LEVEL</strong> — how loud this oscillator is in the mix.</li>' +
      '<li><strong>WIDTH</strong> — only shown on the <strong>square</strong> wave: the pulse ' +
      'width. At 50% it is a plain square; narrowing it thins the tone toward a reedy, ' +
      'hollow buzz. Point the LFO at <em>pulse</em> to sweep it for the classic PWM ' +
      'string/pad shimmer.</li>' +
      '<li><strong>MORPH</strong> — only shown on the NATURAL, DIGITAL and DRAW waves: fades ' +
      'the shape from a plain sine (0%) to its full colour (100%). Point an envelope or LFO at ' +
      '<em>morph 1</em> or <em>morph 2</em> in the mod matrix to make the tone open and close.</li>' +
      '</ul>' +
      '<p><strong>Draw your own:</strong> pick DRAW, then tap the wave button. Draw one cycle by ' +
      'hand, drag the harmonic bars, or type a formula such as <em>sin(x) + sin(3x)/3</em>. <em>Try a ' +
      'function</em> has ready-made ones that say what they are good for. You can ' +
      'keep playing while you draw, and the wave is saved with your sound.</p>' +
      '<p>OSC 1 can also <em>shape</em> OSC 2. These two knobs are its outputs into OSC 2:</p>' +
      '<ul>' +
      '<li><strong>FM</strong> — OSC 1 wobbles OSC 2’s pitch so fast you hear it as tone, ' +
      'not vibrato: bells, electric pianos, clangs and growls. Sine waves on both are the ' +
      'classic start; OSC 2’s <strong>OCT</strong> and <strong>TUNE</strong> set the ' +
      'flavour, and turning OSC 1’s <strong>LEVEL</strong> down leaves just the FM sound. ' +
      'Point the filter envelope at <em>fm</em> in the mod matrix for a bright attack that ' +
      'mellows.</li>' +
      '<li><strong>RING</strong> — mixes in OSC 1 × OSC 2, a metallic, bell-like tone made ' +
      'of their sum and difference. It has its own level: turn both LEVELs down to hear it ' +
      'alone, and detune OSC 2 off the octave for clangier results.</li>' +
      '</ul>' +
      '<p>Try the <strong>tines</strong>, <strong>chime</strong>, <strong>growl</strong> and ' +
      '<strong>clang</strong> presets to hear them, and <strong>frost</strong>, ' +
      '<strong>aria</strong> and <strong>pipes</strong> for the newer waves.</p>',
  },
  osc2: {
    title: 'OSC 2',
    body:
      '<p>The second oscillator. Wave, OCT, TUNE, LEVEL, WIDTH and MORPH work exactly as on ' +
      'OSC 1 (its own help covers them). What is OSC 2’s alone is <strong>SYNC</strong>:</p>' +
      '<ul>' +
      '<li><strong>SYNC</strong> — locks OSC 2 to OSC 1: every time OSC 1 starts a cycle, ' +
      'OSC 2 is forced to start over (<strong>hard</strong>), or starts over with ' +
      'every edge rounded off (<strong>soft</strong>, darker and smoother).</li>' +
      '<li>The note you hear stays OSC 1’s. The <strong>SYNC</strong> knob, shown while ' +
      'sync is on, now changes the <em>tone</em> instead of the pitch.</li>' +
      '<li>Sweep it — or point an LFO or the filter envelope (in the mod matrix) at ' +
      '<em>sync</em> — for the classic tearing sync lead. Saw waves on both are the ' +
      'archetype; the <strong>tear</strong> preset is one.</li>' +
      '</ul>' +
      '<p>OSC 1’s <strong>FM</strong> keeps working while sync is on, which roughens the ' +
      'tear further.</p>',
  },
  subuni: {
    title: 'Sub & Unison',
    body:
      '<p><strong>Sub-oscillator</strong> — an extra oscillator that adds weight, usually an ' +
      'octave below. Set its <strong>wave</strong>, <strong>S.OCT</strong> (octave) and ' +
      '<strong>S.LVL</strong> (level) for body and bass.</p>' +
      '<p><strong>Unison</strong> stacks detuned copies of each voice for a huge, wide sound. ' +
      '<strong>UNI</strong> (unison) sets how many copies play, 1 to 4 voices; ' +
      '<strong>SPRD</strong> (spread) sets how far apart they detune. 1 voice = off.</p>',
  },
  mixer: {
    title: 'Mix & Feel',
    body:
      '<p><strong>MIX</strong> sets how loud the sound is and adds noise; <strong>FEEL</strong> ' +
      'shapes how notes play into each other.</p>' +
      '<ul>' +
      // channel-strip.md REQ-the-synth-level-belongs-to-the-sound
      '<li><strong>LEVEL</strong> — how hot this sound feeds the synth effects, in dB. It is ' +
      'part of the sound, so a preset brings its own; Dirt bites harder as you turn it up. ' +
      'For the synth lane’s volume in the mix, use its <strong>Vol</strong> on the Song tab.</li>' +
      '<li><strong>NOISE</strong> — blends in white noise. A touch adds breath; a lot makes wind ' +
      'and percussion.</li>' +
      '<li><strong>GLIDE</strong> — slides pitch from one note to the next (portamento). Most ' +
      'obvious in Mono voicing.</li>' +
      '<li><strong>DRIFT</strong> — gentle random pitch wander that mimics the warmth of analogue ' +
      'hardware.</li>' +
      '</ul>' +
      '<p>The mode switch sets <em>when</em> glide applies: <strong>ON</strong> slides into every ' +
      'note, <strong>LEGATO</strong> only when notes overlap, and <strong>OFF</strong> never.</p>',
  },
  filter: {
    title: 'Filter',
    body:
      '<p>The tone-shaping heart of a synth — it removes frequencies to make the sound darker or ' +
      'brighter.</p>' +
      '<ul>' +
      '<li><strong>CUTOFF</strong> — where the filter starts cutting (dark ↔ bright). The classic ' +
      'sweep.</li>' +
      '<li><strong>RESO</strong> — emphasises frequencies right at the cutoff for a vocal, ' +
      'whistling edge.</li>' +
      '<li><strong>DRIVE</strong> — pushes the filter harder for grit and warmth.</li>' +
      '<li><strong>ENV</strong> — how much the Filter envelope moves the cutoff (see Filter Env).</li>' +
      '<li><strong>SHAPE</strong> — morphs the filter type (SCREAM); it is MODE on SVF, HPF on RASP, VOWEL on FORMANT, DAMP on COMB and ROUTE on DUAL. See below.</li>' +
      '<li><strong>KEYTRK</strong> — how much the note you play raises the cutoff, so the tone ' +
      'stays consistent up the keyboard.</li>' +
      '</ul>' +
      '<p>The switch at the top picks the filter <em>model</em> — different circuits, ' +
      'same knobs. Models are grouped into families: click the panel title to pick one ' +
      '(the LADDER family is below), and the switch shows the models of that family. A knob a ' +
      'model does not use is greyed out, and a model may rename a knob to say what it does there.</p>' +
      '<ul>' +
      '<li><strong>GROWL</strong> — the classic ladder. Warm and growly, and it thins out the bass as ' +
      'you raise RESO, which is exactly why it sounds the way it does.</li>' +
      '<li><strong>SCREAM</strong> — cleaner and glassier, and it <em>keeps</em> its bottom end when ' +
      'you crank RESO, so the resonance screams on top of a full sound instead of replacing it. ' +
      'It also unlocks the SHAPE knob.</li>' +
      '<li><strong>ACID</strong> — the diode ladder of the classic acid bass box: its stages pull on ' +
      'each other, so it is rounder at low RESO, and as you raise RESO the bass thins and the ' +
      'resonance squelches. Made for a filter envelope and a slide.</li>' +
      '</ul>' +
      '<p>The <strong>2-POLE</strong> family is gentler: 12 dB slopes and a rounder resonance.</p>' +
      '<ul>' +
      '<li><strong>SVF</strong> — a state-variable filter. Its SHAPE knob becomes <strong>MODE</strong>, ' +
      'sweeping from low-pass through a notch to high-pass, so one knob turns it into three ' +
      'filters and everything in between.</li>' +
      '<li><strong>RASP</strong> — a Sallen-Key low-pass whose resonance runs through a clipping ' +
      'feedback path, so it turns harsh and raspy as you push RESO, and screams at the top. ' +
      'SHAPE becomes <strong>HPF</strong>, a high-pass in front of it; raise it towards the cutoff ' +
      'and the pair becomes a thin, nasal band-pass.</li>' +
      '</ul>' +
      '<p>The <strong>SPECIAL</strong> family is filters that are not just a slope:</p>' +
      '<ul>' +
      '<li><strong>FORMANT</strong> — four band-passes tuned to a sung vowel, so the synth says A, E, ' +
      'I, O or U. SHAPE is <strong>VOWEL</strong>, CUTOFF becomes <strong>SHIFT</strong> (moves every ' +
      'formant up or down, 0 = a natural voice) and RESO becomes <strong>Q</strong> (breathy to ' +
      'whistling). Point an LFO at <em>shape</em> and it talks.</li>' +
      '<li><strong>COMB</strong> — a short delay fed back into itself, so it rings at a pitch: noise ' +
      'becomes a breathy pipe, a bright wave a metallic string. CUTOFF becomes <strong>PITCH</strong> ' +
      '(set it to C4 and KEYTRK to 100% and it plays in tune with the keys), RESO becomes ' +
      '<strong>FDBK</strong> (how long it rings) and SHAPE becomes <strong>DAMP</strong> (metallic ' +
      'to soft).</li>' +
      '<li><strong>DUAL</strong> — two filters at once, after a famous filter bank. SHAPE becomes ' +
      '<strong>ROUTE</strong>: one steep low-pass, a band-pass an octave above, two parallel peaks, ' +
      'or a gap between a low-pass and a high-pass. Raise RESO past halfway and the output feeds ' +
      'back into itself; push DRIVE and it grinds.</li>' +
      '</ul>',
  },
  'filter.model': {
    title: 'Filter — Model',
    body:
      '<p>Filters with genuinely different characters, grouped in families: click the panel ' +
      'title to pick a family, then the switch picks the model. Flip between them on the same ' +
      'patch — they are level-matched, so what you hear is character, not volume.</p>' +
      '<p>The <strong>LADDER</strong> family, all 4-pole:</p>' +
      '<ul>' +
      '<li><strong>GROWL</strong> — saturating at every stage. Warm, compressed, ' +
      'growling. Raising RESO trades bass for the resonant peak.</li>' +
      '<li><strong>SCREAM</strong> — clean stages, with the distortion moved into the ' +
      'resonance itself. Glassy and open; the bass stays put however far you push RESO, and ' +
      'the SHAPE knob turns it into a low-pass, band-pass or high-pass.</li>' +
      '<li><strong>ACID</strong> — a diode ladder, its stages coupled. Rounder at low RESO; ' +
      'pushed, the bass thins and the resonance squelches. The acid one.</li>' +
      '</ul>' +
      '<p>The <strong>2-POLE</strong> family: <strong>SVF</strong> is a 12 dB state-variable filter, ' +
      'softer slopes and a round resonance that never takes over, with a MODE knob from low-pass ' +
      'through notch to high-pass. <strong>RASP</strong> is the raw one: its resonance clips, ' +
      'and an HPF knob turns it into a band-pass.</p>' +
      '<p>The <strong>SPECIAL</strong> family: <strong>FORMANT</strong> is four vowel band-passes; ' +
      'VOWEL picks the vowel, SHIFT moves it, Q sharpens it. <strong>COMB</strong> rings at a pitch: ' +
      'PITCH, FDBK (how long it rings), DAMP (how dark). <strong>DUAL</strong> is two filters, ' +
      'their ROUTE morphing from one steep low-pass to two peaks to a gap, with feedback.</p>' +
      '<p>Try it on a bass line: same patch, crank RESO, switch models.</p>',
  },
  'filter.shape': {
    title: 'Filter — Shape',
    body:
      '<p>Morphs the SCREAM filter through four shapes, so one knob changes <em>what kind</em> of ' +
      'filter it is rather than where it sits:</p>' +
      '<ul>' +
      '<li><strong>LP24</strong> — steep low-pass. Dark and solid, the default.</li>' +
      '<li><strong>LP12</strong> — gentler low-pass. More open, keeps some air.</li>' +
      '<li><strong>BP12</strong> — band-pass. Only frequencies near the cutoff survive: hollow, ' +
      'vocal, great for pads.</li>' +
      '<li><strong>HP24</strong> — high-pass. Bass removed: thin, glassy plucks.</li>' +
      '</ul>' +
      '<p>Point the LFO at <em>shape</em> (or automate it from the motion sequencer) to sweep ' +
      'between them. Greyed out under GROWL and ACID, which are low-pass only.</p>' +
      '<p>Under <strong>SVF</strong> the same knob is labelled <strong>MODE</strong>: low-pass at the ' +
      'left, a notch in the middle, high-pass at the right. Sweep it slowly and the notch moves ' +
      'through the sound like a phaser. Under <strong>RASP</strong> it is <strong>HPF</strong>: OFF at ' +
      'the left, then a high-pass rising until, at the right, it meets the cutoff (BP). Under ' +
      '<strong>FORMANT</strong> it is <strong>VOWEL</strong>: A, E, I, O, U from left to right, ' +
      'gliding smoothly between them. Under <strong>COMB</strong> it is <strong>DAMP</strong>: bright ' +
      'and metallic at the left, soft and string-like at the right. Under <strong>DUAL</strong> it ' +
      'is <strong>ROUTE</strong>: LP-LP, LP-BP, BP+BP, LP+HP from left to right (- in series, + side by side).</p>',
  },
  'filter.cutoff': {
    title: 'Filter — Cutoff',
    body: renderFilterCutoff,
  },
  'filter.resonance': {
    title: 'Filter — Resonance',
    body: renderFilterResonance,
  },
  // Live copy + a graph of the current envelope (envelope-help-graph.md).
  ampenv: {
    title: 'Amp Envelope (ADSR)',
    body: (ctx) => renderEnvelopeHelp(ctx, 'amp'),
  },
  filterenv: {
    title: 'Filter Envelope (ADSR)',
    body: (ctx) => renderEnvelopeHelp(ctx, 'fil'),
  },
  lfo: {
    title: 'LFO',
    body:
      '<p>A Low-Frequency Oscillator — a slow, automatic “knob-wiggler” that adds movement.</p>' +
      '<ul>' +
      '<li><strong>Wave</strong> — the shape of the movement (sine for smooth, square for ' +
      'on/off).</li>' +
      '<li><strong>RATE</strong> — how fast it wiggles.</li>' +
      '<li><strong>AMT</strong> — how much it moves the target.</li>' +
      '<li><strong>Destination</strong> — what it modulates (e.g. pitch for vibrato, filter for ' +
      'wobble, pan to sweep the sound between the speakers, sync to sweep OSC 2’s sync ' +
      'tone while sync is on).</li>' +
      '</ul>' +
      '<p>There are <strong>two</strong>, on the <strong>1</strong> and <strong>2</strong> tabs ' +
      'above — so you can have a filter wobble <em>and</em> a vibrato at once. Both may point ' +
      'at the same destination, in which case they add up. A tab lights up when its LFO is ' +
      'moving something, even while you are looking at the other.</p>' +
      '<p>The mod wheel adds depth to <strong>LFO 1</strong> only, so it stays a performance ' +
      'control for one thing rather than opening everything at once.</p>',
  },
  fx: {
    title: 'Effects chain',
    body:
      '<p>The synth runs through its <strong>EQ</strong> (its own section, below the scope) and then a chain ' +
      'of eight effects: <strong>Dirt → Wah → Phaser → Flanger → Chorus → Delay → Reverb → Duck</strong>. ' +
      'Each has an on/off switch and a few knobs. Switch one on ' +
      'and tweak — they turn a plain tone into something spacious or gnarly. Click the (i) on ' +
      'each effect for details.</p>' +
      '<p>Phaser, Flanger and Chorus share a panel: click its title, or the arrow next to it, to switch ' +
      'between them. Any of them can be on at once — a lit dot in that menu shows which ones are.</p>',
  },
  'fx.dist': {
    title: 'Dirt',
    body:
      '<p>Adds harmonics and grit: the overdrive, distortion and fuzz family. The ' +
      '<strong>type</strong> menu (on the synth, the panel title) picks its character: ' +
      '<strong>DISTORTION</strong> (hard and compressed), <strong>OVERDRIVE</strong> ' +
      '(softer and warmer, it cleans up when you play quieter and keeps the bass tight) or ' +
      '<strong>FUZZ</strong> (a thick, buzzy wall with scooped mids that sputters as notes fade).</p>' +
      '<ul><li><strong>DRIVE</strong> — how hard it is pushed.</li>' +
      '<li><strong>TONE</strong> — brightness of the distorted sound.</li>' +
      '<li><strong>MIX</strong> — blend of dry vs distorted.</li>' +
      // dirt-types.md REQ-dirt-has-an-output-level
      '<li><strong>LEVEL</strong> — how loud Dirt comes out, like a pedal’s level knob. ' +
      'Dirt evens out its own output, so turn this down rather than DRIVE or MIX when a dirty ' +
      'sound is too loud.</li></ul>',
  },
  'fx.wah': {
    title: 'Wah',
    body:
      '<p>A sweeping filter that makes a vocal “wah” motion.</p>' +
      '<ul><li><strong>RATE</strong> — speed of the sweep.</li>' +
      '<li><strong>DEPTH</strong> — how far it sweeps.</li>' +
      '<li><strong>Q</strong> — sharpness of the peak (higher = more vocal).</li></ul>',
  },
  'fx.flanger': {
    title: 'Flanger',
    body:
      '<p>Mixes the sound with a copy delayed by a few thousandths of a second and sweeps that ' +
      'delay, so a comb of notches glides up and down through it — the jet-plane whoosh on pads, ' +
      'strings and arpeggios.</p>' +
      '<ul><li><strong>RATE</strong> — speed of the sweep; it can lock to the tempo.</li>' +
      '<li><strong>DEPTH</strong> — how far down the sweep reaches.</li>' +
      '<li><strong>FB</strong> — feedback; more makes it ring and whistle, without getting louder.</li>' +
      '<li><strong>MIX</strong> — wet vs dry blend; the notches are deepest around the middle.</li></ul>' +
      '<p>It shares the Phaser’s panel — click the title, or the arrow next to it, to switch.</p>',
  },
  'fx.chorus': {
    title: 'Chorus',
    body:
      '<p>Doubles the sound with a slightly detuned, drifting copy on each side — the classic ' +
      'Juno shimmer that makes pads, strings and electric pianos wide and lush.</p>' +
      '<ul><li><strong>RATE</strong> — speed of the drift.</li>' +
      '<li><strong>DEPTH</strong> — how far it detunes.</li>' +
      '<li><strong>MODE</strong> — <strong>FREE</strong> uses RATE and DEPTH; <strong>I</strong>, ' +
      '<strong>II</strong> and <strong>I+II</strong> are fixed Juno-style settings (slow, faster and ' +
      'deeper, fast shimmer) that take over from those two knobs, which dim while they do.</li>' +
      '<li><strong>MIX</strong> — wet vs dry blend; widest around the middle.</li></ul>' +
      '<p>It shares the Phaser’s panel — click the title, or the arrow next to it, to switch.</p>',
  },
  'fx.phaser': {
    title: 'Phaser',
    body:
      '<p>Creates a swirling, sweeping shimmer by phase-cancelling parts of the sound.</p>' +
      '<ul><li><strong>RATE</strong> — speed of the swirl.</li>' +
      '<li><strong>DEPTH</strong> — intensity of the effect.</li>' +
      '<li><strong>FB</strong> — feedback; more makes it more resonant and metallic.</li>' +
      '<li><strong>MIX</strong> — wet vs dry blend; the swirl is strongest around the middle.</li></ul>',
  },
  eq: {
    title: 'Equalizer',
    body:
      '<p>Turns parts of a lane’s sound up or down, from deep bass to top-end sparkle. Each ' +
      'tab is its own EQ, one for the <strong>Sequencer</strong>, the <strong>Drum ' +
      'Machine</strong> and the <strong>Sampler</strong>, so you can clean up one lane without ' +
      'touching the others. The Sequencer’s EQ is part of the synth <em>sound</em> and is saved ' +
      'with a preset; the drum and sampler EQs belong to the song.</p>' +
      '<p><strong>The lights on the tabs only report</strong>; clicking one just opens that ' +
      'tab. Dark means the EQ is off. Dim red means it is on but flat, so it is not changing ' +
      'anything yet. Bright red means it is shaping the sound. The <strong>on</strong> switch ' +
      'inside each tab is the only thing that turns it on or off.</p>' +
      '<ul>' +
      '<li><strong>Presets</strong>: picking one also switches the EQ on, so you hear it straight ' +
      'away. Once you change the curve the list says <strong>Custom</strong>. That is a report ' +
      'of what you have drawn, not a choice you can pick.</li>' +
      '<li><strong>Reset</strong>: flattens this lane’s curve and opens both filters, but leaves ' +
      'the EQ switched on or off as it was.</li>' +
      '</ul>' +
      '<p>The EQ comes <strong>first</strong> in each lane, before its effects, so it changes what ' +
      'Dirt bites on and, on the drums, what the compressor reacts to. A boost makes ' +
      'the lane <strong>louder</strong> on purpose; bring it back down with that lane’s volume. ' +
      'There is no undo for a drawn curve: double-tap a band or press Reset.</p>' +
      // vu-meter.md
      '<p>The <strong>meter</strong> beside the graph shows how loud the whole mix comes out, left ' +
      'and right, the volume knob included: 0 dB is where the speakers and an exported WAV or MP3 ' +
      'clip. The bar moves like a VU needle and the line above it holds the latest peak. The red ' +
      'line is where the LIMITER starts working (its ceiling, less DRIVE): a peak past it is ' +
      'being turned down, so to keep it clean, ' +
      'lower a lane’s volume or the master volume until the peaks stay under it. With the ' +
      'LIMITER off, red means over 0 dB.</p>',
  },
  'eq.graph.seq': EQ_GRAPH_HELP,
  'eq.graph.drums': EQ_GRAPH_HELP,
  'eq.graph.sampler': EQ_GRAPH_HELP,
  'eq.knobs.seq': EQ_KNOBS_HELP,
  'eq.knobs.drums': EQ_KNOBS_HELP,
  'eq.knobs.sampler': EQ_KNOBS_HELP,
  'fx.delay': {
    title: 'Delay',
    body:
      '<p>An echo of the sound. The <strong>type</strong> menu (on the synth, the panel title) picks it: ' +
      '<strong>DIGITAL</strong> (clean), <strong>PING PONG</strong> (bounces left and right), ' +
      '<strong>TAPE</strong> (wobbly, warm, each repeat darker), <strong>BBD</strong> (murky analog), ' +
      '<strong>SPACE ECHO</strong> (tape through a spring) or <strong>REVERSE</strong> (swells backwards).</p>' +
      '<ul><li><strong>TIME</strong> — gap between echoes.</li>' +
      '<li><strong>FB</strong> — feedback; how many times it repeats.</li>' +
      '<li><strong>CHAR</strong> — the type\'s character: width for ping pong, wear for tape, age for BBD, ' +
      'the spring for space echo, smoothness for reverse. Idle on DIGITAL.</li>' +
      '<li><strong>MIX</strong> — how loud the echoes are vs the dry sound.</li></ul>',
  },
  'fx.reverb': {
    title: 'Reverb',
    body:
      '<p>Places the sound in a space, from a small room to a vast hall.</p>' +
      '<ul><li><strong>SIZE</strong> — how big the space feels.</li>' +
      '<li><strong>DAMP</strong> — how quickly the tail darkens (soft furnishings vs tile).</li>' +
      '<li><strong>MIX</strong> — wet vs dry blend.</li></ul>',
  },
  'fx.duck': {
    title: 'Duck (sidechain)',
    body:
      '<p>Pulls the synth down out of the way each time a drum hits, then lets it swell back — ' +
      'the “pumping” of most dance music. It follows the drum pattern itself, so it only pumps ' +
      'while that drum is actually playing.</p>' +
      '<ul><li><strong>AMT</strong> — how far down it pulls.</li>' +
      '<li><strong>SRC</strong> — which drum triggers it (Kick is the classic), or Any.</li>' +
      '<li><strong>VEL</strong> — how much the hit’s velocity matters. At 0 every hit pulls the ' +
      'full AMT; turned up, a soft ghost kick pumps less than an accented one.</li>' +
      '<li><strong>REL</strong> — how long it takes to swell back; this one sets the groove.</li>' +
      '<li><strong>ATK</strong> — how fast it gets out of the way. It is on the second page: ' +
      'the arrows by the ON switch (<strong>1/2</strong>) turn to it.</li></ul>',
  },
  'fx.drum.comp': {
    title: 'Drum Compressor (1176 style)',
    body:
      '<p>A compressor evens out loudness — it turns peaks down so you can turn the whole ' +
      'thing up. This one is modelled on the <strong>UREI 1176</strong>, a FET studio classic ' +
      'famous for lightning-fast attack and aggressive punch: <em>the</em> drum compressor.</p>' +
      '<ul>' +
      '<li><strong>THR</strong> — level where compression starts. Lower = more squash.</li>' +
      '<li><strong>RATIO</strong> — how hard it clamps (4:1 … 20:1). <strong>ALL</strong> is the ' +
      'famous “all buttons in” mode: crushed, exploding drum room.</li>' +
      '<li><strong>ATK</strong> — microseconds! Fast flattens the hit; slower lets the initial ' +
      'crack punch through before the squash.</li>' +
      '<li><strong>REL</strong> — recovery speed; it also adapts to the material, like the ' +
      'hardware.</li>' +
      '<li><strong>GAIN</strong> — makeup volume to bring the squashed signal back up.</li>' +
      '</ul>' +
      '<p>The bar shows live <strong>gain reduction</strong>. Try THR low, RATIO ALL, fast ATK ' +
      'and watch it slam — it also adds a little FET grit as it works.</p>',
  },
  'fx.master.comp': {
    title: 'Master Compressor (SSL bus style)',
    body:
      '<p>Modelled on the <strong>SSL G-Series bus compressor</strong> — the “glue” on countless ' +
      'mixes. A clean VCA design with a gentle soft knee that pulls everything together so the ' +
      'whole song moves as one. It sits on the master bus, after the DJ filter.</p>' +
      '<ul>' +
      '<li><strong>THR</strong> — aim for 2–4 dB on the gain-reduction bar for classic glue.</li>' +
      '<li><strong>RATIO</strong> — 2:1 is the glue setting; 4:1 tighter; 10:1 slams.</li>' +
      '<li><strong>ATK</strong> — around 10–30 ms lets transients breathe through.</li>' +
      '<li><strong>REL</strong> — fixed times, or <strong>auto</strong> (the hardware’s trademark): ' +
      'fast after hits, slow under sustained level. Leave it on auto.</li>' +
      '<li><strong>GAIN</strong> — makeup volume.</li>' +
      '</ul>' +
      '<p>Use it subtly for a louder, denser, more “finished” mix — or hard, where it pumps ' +
      'musically with DJ filter sweeps and drops.</p>',
  },
  'fx.master.limit': {
    title: 'Master Limiter',
    body:
      '<p>The very last stage, after the master volume: a <strong>brickwall limiter</strong> that ' +
      'never lets the output past its ceiling, not even <strong>between</strong> the samples, where ' +
      'a speaker or an MP3 rebuilds the waveform (a <em>true-peak</em> limiter). It is ' +
      '<strong>on from the start</strong>, at −1 dB. It leaves every sound that fits untouched, ' +
      'and turns what used to be a harsh digital clip into a quick, smooth dip in level. ' +
      'Recordings and exports go through it too. The meter beside the <strong>Equalizer</strong> ' +
      'draws a red line where it starts working.</p>' +
      '<ul>' +
      '<li><strong>DRIVE</strong> — pushes the mix into the limiter for a louder, denser sound. ' +
      'Watch the bar: a few dB of reduction is loud, much more starts to flatten the beat.</li>' +
      '<li><strong>CEIL</strong> — the highest level that ever comes out, true peak included. ' +
      'The −1 dB it starts at is the headroom streaming services ask for, and it keeps an MP3 ' +
      'export from clipping when it is decoded. 0 dB is louder, but an MP3 of it can clip.</li>' +
      '</ul>' +
      '<p>The bar shows live <strong>gain reduction</strong>. If it moves with DRIVE at 0, the mix ' +
      'is hotter than the output can carry, so turn something down upstream or let the ' +
      'limiter catch it.</p>',
  },

  // ---- BPM-aware "sweet spots" (delays show ms, rates show Hz) ----
  'fx.delay.time': {
    title: 'Delay Time — sweet spots',
    body: (ctx) => renderTempoSync(ctx, 'fx.delay.time', 'time'),
  },
  'fx.drum.delay.time': {
    title: 'Drum Delay Time — sweet spots',
    body: (ctx) => renderTempoSync(ctx, 'fx.drum.delay.time', 'time'),
  },
  'fx.sampler.delay.time': {
    title: 'Sampler Delay Time — sweet spots',
    body: (ctx) => renderTempoSync(ctx, 'fx.sampler.delay.time', 'time'),
  },
  'lfo.rate': {
    title: 'LFO 1 Rate — sync to tempo',
    body: (ctx) => renderTempoSync(ctx, 'lfo.rate', 'freq'),
  },
  'lfo2.rate': {
    title: 'LFO 2 Rate — sync to tempo',
    body: (ctx) => renderTempoSync(ctx, 'lfo2.rate', 'freq'),
  },
  'fx.wah.rate': {
    title: 'Wah Rate — sync to tempo',
    body: (ctx) => renderTempoSync(ctx, 'fx.wah.rate', 'freq'),
  },
  'fx.phaser.rate': {
    title: 'Phaser Rate — sync to tempo',
    body: (ctx) => renderTempoSync(ctx, 'fx.phaser.rate', 'freq'),
  },
  'fx.flanger.rate': {
    title: 'Flanger Rate — sync to tempo',
    body: (ctx) => renderTempoSync(ctx, 'fx.flanger.rate', 'freq'),
  },
  'fx.drum.phaser.rate': {
    title: 'Drum Phaser Rate — sync to tempo',
    body: (ctx) => renderTempoSync(ctx, 'fx.drum.phaser.rate', 'freq'),
  },
  'fx.sampler.phaser.rate': {
    title: 'Sampler Phaser Rate — sync to tempo',
    body: (ctx) => renderTempoSync(ctx, 'fx.sampler.phaser.rate', 'freq'),
  },
  'fx.sampler.flanger.rate': {
    title: 'Sampler Flanger Rate — sync to tempo',
    body: (ctx) => renderTempoSync(ctx, 'fx.sampler.flanger.rate', 'freq'),
  },

  // ---- Mutual-dependency explainers (live derived numbers) ----
  'filter.envAmount': {
    title: 'Filter — Env Amount',
    body: renderFilterEnvAmount,
  },
  'unison.detune': {
    title: 'Unison — Spread',
    body: renderUnisonDetune,
  },
  'fx.drum.comp.threshold': {
    title: 'Drum Compressor — Threshold',
    body: (ctx) => renderCompThreshold(ctx, 'fx.drum.comp'),
  },
  'fx.master.comp.threshold': {
    title: 'Master Compressor — Threshold',
    body: (ctx) => renderCompThreshold(ctx, 'fx.master.comp'),
  },

  arp: {
    title: 'Arpeggiator',
    body:
      '<p>Hold a chord and the arpeggiator plays its notes one after another as a pattern. ' +
      'Holding a key even <strong>starts the transport for you</strong>, so it sounds without ' +
      'pressing Play.</p>' +
      '<ul><li><strong>Pattern</strong> — order of the notes (up, down, up-down, random, ' +
      'as-played).</li>' +
      '<li><strong>Rate</strong> — note speed (1/4 … 1/32).</li>' +
      '<li><strong>Octaves</strong> — how many octaves it climbs through.</li>' +
      '<li><strong>Gate</strong> — how long each note is held.</li></ul>' +
      '<p><strong>LATCH</strong>, above the keyboard, keeps it playing after you let go of the ' +
      'chord.</p>' +
      '<p>These settings are part of the <strong>sound</strong>: saving a preset keeps them, ' +
      'and picking a preset brings its own. A preset made without them switches the arp ' +
      'off; try <strong>cascade</strong> for one that comes armed.</p>',
  },
  key: {
    title: 'Key (scale & chords)',
    body:
      '<p>Pick a <strong>root</strong> and a <strong>scale</strong>, and every note the synth ' +
      'plays is nudged onto the nearest note of that key — the sequencer, the arpeggiator and ' +
      'the keyboard alike. Wrong notes stop being possible.</p>' +
      '<p>The keyboard picture is the map, one colour per role: the <strong>root</strong>, ' +
      'the notes of the <strong>chord</strong>, the rest of the <strong>scale</strong> and the ' +
      '<strong>extra note</strong> — the legend under it names each colour in your theme — and ' +
      'the plain keys are the notes now out of play.</p>' +
      '<p>Once you pick a scale, the <strong>keyboard at the bottom of the screen</strong> ' +
      'wears those same colours, faintly — so you can see the key under your fingers while ' +
      'you play, without coming back to this tab.</p>' +
      '<ul><li><strong>Scale</strong> — <em>chromatic</em> means "leave everything alone", so ' +
      'nothing changes until you choose a real scale.</li>' +
      '<li><strong>Extra note</strong> — one note outside the scale that is still allowed: a ' +
      '<em>blue note</em> (the flat 5th or flat 3rd), a 7th, or the <em>bebop</em> passing tone ' +
      'that suits the scale. It plays as written, but it is a passing note, not part of the ' +
      'chords. A song in E dorian with a bluesy B flat, for example, keeps its B flat.</li>' +
      '<li><strong>Chord memory</strong> — one held key sounds a whole chord from the scale, ' +
      'and the arpeggiator picks it up. Besides triads and 7ths there are sus2, sus4, 6th, ' +
      'add9, 9th and power chords. Needs POLY voicing.</li></ul>' +
      '<p><strong>Your notes are never rewritten.</strong> This only changes what you hear, so ' +
      'switching back to <em>chromatic</em> restores your pattern exactly. To make it permanent, ' +
      'use <strong>Snap</strong> on the Sequencer tab.</p>',
  },
  seq: {
    title: 'Sequencer',
    body:
      '<p>A 16-step melodic sequencer — it plays a repeating riff while the transport runs. Click ' +
      'a step to switch it on, then set its note (and velocity / gate for the selected step).</p>' +
      '<p>Each selected step also has <strong>Prob</strong>, <strong>Ratchet</strong>, ' +
      '<strong>Tie</strong> and <strong>Bend</strong> for variation, rolls, legato slides and ' +
      'bent notes — flip on the (i) badges beside them for the details.</p>' +
      '<p><strong>Filling it fast:</strong> arm <strong>Step Input</strong> and play notes on the ' +
      'keyboard (or MIDI) — each lands in the selected step and the cursor advances on its own. ' +
      'It records only while this tab is open, into the bank you can see: leaving the tab switches ' +
      'it back off, and arming it turns <strong>Follow</strong> off so the song can\'t move your ' +
      'take to another bank. ' +
      'Or point at a step and <strong>scroll</strong> to change its pitch, and <strong>Shift</strong>+click ± / ' +
      'Shift+scroll to jump a whole octave. The step shows a faint ring once it will take the wheel; ' +
      'scrolling the page past the grid leaves every step alone.</p>' +
      '<p><strong>Four tracks</strong> share each bank, so you can stack a chord or run a ' +
      'counter-line under the melody. Tracks 2–4 need <strong>Poly</strong> voicing — in Mono they ' +
      'dim and say so, and flipping back to Poly brings them straight back; nothing is ever ' +
      'rewritten. An empty track folds away to its header until you open it, and each has its own ' +
      '<strong>mute</strong> (tap to toggle, hold to drop the track out until you let go) and ' +
      '<strong>PAN</strong> — pan them apart and a four-track bank ' +
      'spreads right across the stereo field instead of stacking up in the middle. Panning is ' +
      'constant power, so a track does not get louder as you move it, and an auto-pan LFO still ' +
      'sweeps the whole picture over the top. Double-tap PAN to recentre it, or ' +
      'give it a <strong>Motion</strong> lane to move a track across the field ' +
      'as the song plays.</p>' +
      GRID_GESTURES +
      `<p>It starts with ${BANK_GROWTH} — `
      + 'which you fill with different riffs and chain ' +
      'together in Song mode. Switch the sequencer on with its <strong>on</strong> toggle.</p>',
  },
  'seq.prob': {
    title: 'Step Probability',
    body:
      '<p><strong>Prob</strong> is the chance the selected step fires each time the pattern comes ' +
      'round. At 100% it always plays; lower it and the step drops in and out at random, so the ' +
      'loop never repeats exactly.</p>' +
      '<p>Great for ghost notes, hats and fills that keep evolving on their own.</p>',
  },
  'seq.ratchet': {
    title: 'Ratchet',
    body:
      '<p><strong>Ratchet</strong> retriggers the step <strong>1–4 times</strong> inside its own ' +
      'slot — a quick roll or stutter on a single step. 1 is a normal hit; 4 fires four ' +
      'evenly-spaced sub-hits.</p>',
  },
  'seq.tie': {
    title: 'Tie / Slide',
    body:
      '<p><strong>Tie</strong> holds the step into the next one: the next step carries on the same ' +
      'note instead of starting a new one, so a tied run is one attack — a smooth legato line. ' +
      'It still follows each step\'s <strong>velocity</strong>, gliding there across the step, so ' +
      'velocities rising over a tied run make a swell.</p>' +
      '<p>Tied into a <em>different</em> pitch, the note moves there without a new attack, and with ' +
      '<strong>glide</strong> turned up it <em>slides</em> — the classic acid-bassline slide. Each ' +
      'track is its own line, so this works in Poly too.</p>' +
      '<p><strong>Ties</strong> beside it sets this for the whole song: <strong>LEGATO</strong> is the ' +
      'above; <strong>RE-STRIKE</strong> re-attacks the held voice on every tied step, the older ' +
      'behaviour some songs are built on — repeated plucks with no gap between them.</p>' +
      '<p>That sounds close to an untied step at <strong>gate 100%</strong>, but is not the same. ' +
      'At gate 100% the note is released as the next one starts, so in Poly the next note takes a ' +
      'fresh voice from silence while the old one fades out under it, and in Mono a LEGATO glide ' +
      'does not slide into it. RE-STRIKE keeps the one voice and re-attacks it from wherever it ' +
      'had decayed to, with no tail, and it still slides.</p>',
  },
  'seq.bend': {
    title: 'Bend (scoop / fall)',
    body:
      '<p><strong>Bend</strong> bends the note of the selected step by up to an octave either way, ' +
      'over the first half of its gate. <strong>Scoop</strong> starts that far away and slides ' +
      'onto the note; <strong>Fall</strong> starts on the note and bends away, then stays there.</p>' +
      '<p>Try a scoop of −1 or −2 into a lead note, or a fall of −12 at the end of a phrase. ' +
      'Unlike Tie, it bends only this note and works in Poly too. A bent step shows a small ' +
      'rising or falling stroke in its corner; double-click the slider for no bend.</p>',
  },
  'seq.chord': {
    title: 'Chord (write a chord across the tracks)',
    body:
      '<p>Writes a whole chord into the selected step, one note per track — so the four ' +
      'sequencer tracks sound together as a chord. Pick a degree and it is written straight ' +
      'away; one <strong>Undo</strong> takes the whole chord back.</p>' +
      '<p>The degrees are built from the key you set on the <strong>Key</strong> tab, which is ' +
      'why the list is greyed out until you choose a scale. Roman numerals tell you the chord: ' +
      'capital <em>I</em> is major, small <em>ii</em> is minor, <em>vii°</em> is diminished.</p>' +
      '<p>Pick an <strong>Inversion</strong> (Root, 1st, 2nd or 3rd) to put a different chord tone ' +
      'at the bottom, so a progression moves smoothly instead of jumping the whole chord.</p>' +
      '<p>The chord keeps each step\'s own velocity, gate and ratchet — it only sets the notes. ' +
      'Tracks 2–4 need <strong>POLY</strong> voicing to be heard.</p>',
  },
  'seq.render': renderTopic('seq'),
  'drum.render': renderTopic('drum'),
  drums: {
    title: 'Drum Machine',
    body:
      '<p>A classic 16-step drum grid with eight tracks (kick, snare, hats, toms, clap). Click ' +
      'cells to place hits; each track has a <strong>mute</strong> (hold it for a drop-out that ' +
      'ends when you let go) and you can audition a sound ' +
      'by clicking its name, even while the drum lane is muted or another lane is soloed. Runs ' +
      'while the transport plays.</p>' +
      GRID_GESTURES +
      // channel-strip.md REQ-a-lane-has-a-level-and-a-master
      '<p><strong>LEVEL</strong> sets how hot the kit feeds its effects (so how hard the ' +
      'compressor works); <strong>MASTER</strong> is the kit’s volume in the mix, after them. ' +
      'There are dedicated drum effects. It ' +
      `starts with ${BANK_GROWTH} — which chain together in Song mode.</p>`,
  },
  sampler: {
    title: 'Sampler',
    body:
      '<p>Eight slots that each play your own sound as a one-shot on a 16-step grid. ' +
      '<strong>Load</strong> a WAV/MP3 into a slot, or use <strong>Record a sound</strong> ' +
      '(at the right end of the tab\'s controls, just above the grid) to capture from your mic and edit it. The ' + g('edit', 'Edit') +
      ' button re-opens a loaded sound in the editor. Click a loaded slot\'s name to hear it — ' +
      'it plays even while the sampler lane is muted or another lane is soloed, and so does a ' +
      'MIDI pad. <strong>Del</strong> takes a slot\'s file ' +
      'out again and leaves its steps where they are, ready for another sound; the toast ' +
      'offers <strong>Undo</strong>.</p>' +
      '<p>With a MIDI pad controller, <strong>channel 10</strong> plays the slots: C1 (note 36) ' +
      'is slot 1, up to slot 8, and how hard you hit is how loud it plays.</p>' +
      // channel-strip.md REQ-a-lane-has-a-level-and-a-master
      '<p>In the header, <strong>LEVEL</strong> sets how hot the slots feed the sampler’s ' +
      'effects and <strong>MASTER</strong> is its volume in the mix, after them.</p>' +
      GRID_GESTURES +
      '<p>Select a slot and the strip below the grid becomes <em>that slot\'s</em> voice: ' +
      'tune it, trim it, reverse it, filter it, place it in the stereo field. The controls ' +
      'that need explaining carry their own badge while these are on.</p>' +
      '<p>The recorder fills the screen. Its input meter is live before you press ' +
      '<strong>Record</strong>, so you can check your level first; the timer and a red frame ' +
      'show while it records. <strong>Count-in</strong> counts one bar first, so the take ' +
      'starts on a downbeat. <strong>Play</strong> at the top starts and stops the song without ' +
      'leaving the recorder, the light beside it blinks on every beat, and <strong>CLICK</strong> ' +
      'turns on a metronome click (use headphones, or the mic hears it too) that is never part of an export. Nothing ' +
      'you record is thrown away without asking, and a discarded take can be restored the ' +
      'next time you open it.</p>' +
      '<p>The editor keeps its tools on five tabs under the waveform — ' +
      '<strong>Effects</strong>, <strong>Chop</strong>, <strong>Fit &amp; Shift</strong>, ' +
      '<strong>Scratch</strong> and <strong>Vocoder</strong>. <strong>Undo</strong> and <strong>Redo</strong> step through ' +
      'every edit, and <strong>Load into</strong> puts the result in the slot you pick.</p>' +
      '<p>Open <strong>Chop</strong> to cut a break into slices and spread them ' +
      'across the slots — the classic way to turn one bar of drums into eight playable hits.</p>' +
      '<p>A loop recorded at someone else\'s tempo can be made to fit yours. ' +
      '<strong>FIT</strong> on the slot row retimes it to the nearest bar length in one press, ' +
      'and offers <strong>Undo</strong> afterwards. The editor\'s <strong>Fit &amp; Shift</strong> ' +
      'tab lets you name the length yourself — one bar, or any count of sixteenths — and pick ' +
      '<em>Rhythmic</em> for drums and loops or <em>Tonal</em> for pads and sustained sounds. ' +
      'The pitch stays exactly where it was, which is what separates this from PITCH. ' +
      '<strong>Shift</strong>, on the same tab, does the opposite: it moves the pitch and ' +
      'leaves the length alone.</p>' +
      '<p>Open <strong>Scratch</strong> in the editor to draw a turntable gesture over the ' +
      'clip. The lower lane is the <em>speed</em> of the record: drag a point up and the ' +
      'needle runs faster and higher, drag it below the middle line and it runs backwards. ' +
      'The lane above it shows what will come out, laid over the sixteenths of your bar, so ' +
      'you can see the scratch land on the beat before you hear it. The thin band at the top ' +
      'is the <em>crossfader</em> — tap it to cut the sound out under a stroke, which is what ' +
      'turns a wobble into a scratch. The strip at the bottom is the clip itself: drag the marker to ' +
      'choose where the needle drops, or double-tap it to put it back. Start from a preset (<em>Baby</em> is the classic short, ' +
      'short, long), roll a random one, hit <strong>Preview</strong> to hear it, and ' +
      '<strong>Scratch</strong> to print it into the clip. Undo takes it straight back.</p>' +
      '<p>The <strong>Vocoder</strong> tab makes the clip talk. Press <strong>Record voice</strong>: ' +
      'the clip plays once to count you in (its last bar, if it is longer), then plays again ' +
      'while you sing or speak, and the recording stops by itself. Put headphones on, or the mic ' +
      'hears the clip too. Or pick a sampler slot as the voice instead. <strong>Offset</strong> ' +
      'slides the voice earlier or later until the words land where you want them. ' +
      '<strong>Bands</strong>, <strong>Formant</strong>, <strong>Smooth</strong>, ' +
      '<strong>Clarity</strong>, <strong>Sibilance</strong> and <strong>Dry</strong> shape the sound. ' +
      '<strong>Audition</strong> to hear it, and <strong>Apply</strong> to print it. Undo takes it back.</p>' +
      '<p>Plays while the transport runs, with its own master and effects. A saved ' +
      '<strong>song</strong> stores only the slots\' filenames, so you re-load the audio after ' +
      'opening one (click a slot\'s name to pick its file); export a <strong>project</strong> ' +
      'instead and the audio travels with it.</p>',
  },

  'sampler.pitch': {
    title: 'Slot — Pitch',
    body:
      '<p>Tunes the slot up or down two octaves, by playing the sample <em>faster or ' +
      'slower</em> — so it changes the <strong>length</strong> as well as the note. Down an ' +
      'octave is twice as long: a chop that filled its step will now run past it, which is ' +
      'the sound, not a bug.</p>' +
      '<p>This knob tunes the whole <em>slot</em>. A step can add its own on top: select ' +
      'it and set <strong>Pitch</strong> in the row below the grid, or roll the mouse ' +
      'wheel over the step. That is how one sampled note plays a whole bass line.</p>' +
      '<p>When you want one without the other, the sample editor separates them: ' +
      '<strong>Fit</strong> changes the length and leaves the pitch alone, ' +
      '<strong>Shift</strong> changes the pitch and leaves the length alone. Both rewrite the ' +
      'clip; this knob stays live and undoable.</p>',
  },

  'sampler.window': {
    title: 'Slot — Start & End',
    body:
      '<p>Chooses <em>which part</em> of the file plays, as a position from its beginning to ' +
      'its end. Pull <strong>START</strong> in to skip a slow attack; pull ' +
      '<strong>END</strong> back to cut a long tail.</p>' +
      '<p>With <strong>REV</strong> on the numbers keep meaning what you see on the waveform ' +
      '— START is still the front of the sound, so reversing does not turn your trim inside ' +
      'out.</p>' +
      '<p>Drag END below START and it holds at the shortest playable sliver rather than ' +
      'going silent, so a slot never stops responding.</p>' +
      '<p><strong>SLICES</strong> cuts what START and END leave into equal parts, and a ' +
      "step's <strong>Slice</strong> (in the row below the grid) picks the part it plays. " +
      'Fit a one-bar break to the bar, set 16 slices, and slice 5 is the fifth 16th note: ' +
      'reorder the slices to re-sequence the break from one row.</p>',
  },

  'sampler.env': {
    title: 'Slot — Attack & Decay',
    body:
      '<p><strong>DECAY</strong> at 0 means <em>no envelope</em>: the sample plays to its ' +
      'natural end. Turn it up and the hit fades out over that time instead — how a long ' +
      'sound becomes a short, tight one without re-editing the file.</p>' +
      '<p><strong>ATK</strong> fades the hit <em>in</em>. Even at 0 there is a half-millisecond ' +
      'ramp: audio that does not begin at silence would otherwise click on every hit, and a ' +
      'sample you recorded is exactly the kind that does.</p>' +
      '<p>Whichever comes first wins — the END trim, the decay, or a shortened ' +
      '<strong>gate</strong> on the step itself.</p>',
  },

  'sampler.tone': {
    title: 'Slot — Tone & Res',
    body:
      '<p>A low-pass filter on this slot alone. <strong>TONE</strong> at 100% is fully open ' +
      '(off); lower it to take the top off a loop so it sits behind something brighter.</p>' +
      '<p><strong>RES</strong> at 0% is flat. Raising it peaks the filter right at the cutoff ' +
      '— the classic filtered-break sweep — and it gets loud fast, so ride ' +
      '<strong>VOL</strong> with it.</p>',
  },

  'sampler.choke': {
    title: 'Slot — Choke & Mono',
    body:
      '<p><strong>CHOKE</strong> puts the slot in one of four groups. Two slots in the same ' +
      'group cut each other off, so a closed hat stops an open one dead instead of the two ' +
      'ringing together — the same trick on an 808, and it works for any pair you like.</p>' +
      '<p><strong>MONO</strong> is the same idea aimed at itself: retriggering the slot cuts ' +
      'its own previous hit rather than layering. Off, hits stack.</p>' +
      '<p>The drum machine has a single CHOKE switch because it can tell a closed hat from an ' +
      'open one by its voice. A sampler slot holds whatever you put in it, so here you say ' +
      'which slots belong together.</p>',
  },
  motion: {
    title: 'Motion sequencer',
    body:
      '<p>Automates the two knobs assigned to the <strong>XY Pad</strong> while the transport ' +
      'plays. Each of the 16 mini pads is an optional <em>anchor</em>: drag inside one to set an ' +
      'X/Y position for that step, double-click to clear it. <strong>SLIDE</strong> ramps ' +
      'smoothly between anchors; <strong>STEP</strong> jumps at each anchor and holds. Each ' +
      'lane has its own SLIDE/STEP switch, so the XY sweep and the single-param lanes can ' +
      'differ.</p>' +
      '<p>Under the XY lane sit <strong>four more lanes</strong>, each driving a single ' +
      'parameter you choose yourself — and you choose it <em>per bank</em>, so bank A can ride the ' +
      'delay mix while bank B moves the drive. Drag a cell to set its level, double-click to clear ' +
      'it. Between the XY pair and these four, one bank can move up to <strong>six</strong> ' +
      'parameters at once — or move just these four and leave the XY Pad\'s own two knobs to ' +
      'you.</p>' +
      '<p><strong>Your hand wins.</strong> Drag a knob or the XY Pad on something a lane is ' +
      'moving and you hear your hand until you let go; then the lane takes over again. With ' +
      '<strong>HOLD</strong> on, the pad keeps your sweep until you switch HOLD off.</p>' +
      '<p>There is no on/off tap here — a cell either holds a value or it does not — so ' +
      CLEAR_BTN + ' lists whichever lanes currently hold steps (XY, A-D) rather than ' +
      'a selected row. <strong>Ctrl+Z</strong> undoes the last edit, a bulk clear included, and ' +
      '<strong>Ctrl+Shift+Z</strong> redoes it.</p>' +
      '<p><strong>Reading the graph:</strong> every dot stores <em>two</em> values (X and Y), but ' +
      'the overlay line can only trace one at a time. The <strong>Y / X</strong> toggle picks ' +
      'which one it shows — <strong>Y</strong> (the default) draws each anchor’s vertical ' +
      'position, <strong>X</strong> its horizontal position. The dots themselves never move; only ' +
      'the line is re-projected. The row above the pads shows which parameter each axis ' +
      'drives.</p>' +
      '<p>In Song mode the Motion card chains banks like the other machines, and its ' +
      '<strong>Mute</strong> pauses automation — every driven knob returns to its resting value. ' +
      'Each lane also has its own <strong>mute</strong> in its header, to silence just that lane.</p>',
  },
  'motion.xy': {
    title: 'XY Pad lane',
    body:
      '<p>These 16 mini pads automate the <strong>two knobs the XY Pad is wired to</strong>. ' +
      'Drag inside a pad to drop an X/Y <em>anchor</em> for that step; double-click to clear it.</p>' +
      '<p>The value shows in the readout at the end of this row, and in a bubble above the pad ' +
      'while you drag. Drags land on <strong>steps of 0.05</strong>, so two lanes can be given ' +
      'exactly the same value; hold <strong>Shift</strong> for fine control in between. ' +
      '<strong>Hold a pad still</strong> to read what is in it without changing it.</p>' +
      '<p><strong>SLIDE</strong> ramps smoothly between anchors, <strong>STEP</strong> jumps at ' +
      'each and holds. The <strong>Y / X</strong> toggle only picks which axis the overlay line ' +
      'traces — the dots never move.</p>' +
      '<p><strong>mute</strong> silences this lane alone: both knobs return to where you left ' +
      'them and the XY Pad goes back to its own assignment, while lanes A-D keep moving.</p>',
  },
  'motion.tracks': {
    title: 'Motion lanes A-D',
    body:
      '<p>Four lanes that each automate <strong>one parameter you choose</strong> — and you ' +
      'choose it <em>per bank</em> — so you can move four params here and keep the XY Pad ' +
      '<strong>free to play live</strong>, or add the XY lane on top for six in all. Automate ' +
      'here first: the XY lane moves the pad\'s own two knobs, so playing the pad interrupts it.</p>' +
      '<p>An <strong>empty lane is folded</strong> to its header row, so four lanes cost no more ' +
      'height than the two used to. Pick a parameter, or click the <strong>caret</strong> beside ' +
      'the lane letter, and it opens. Clearing the parameter leaves it open — the caret folds it ' +
      'again when you are done.</p>' +
      '<p>Drag a cell up or down to set its level, double-click to clear it. Each lane has its own ' +
      '<strong>SLIDE / STEP</strong>, so it can move differently from the XY sweep and from the ' +
      'other lanes.</p>' +
      '<p>Giving two lanes the <em>same</em> value is the common case, so drags land on ' +
      '<strong>steps of 0.05</strong> and each lane shows its value in the readout at the end of ' +
      'its row (plus a bubble above the cell while you drag). <strong>Hold a cell still</strong> ' +
      'to read it without changing it — that is how you check A before setting B. Hold ' +
      '<strong>Shift</strong> while dragging for fine, unsnapped control.</p>' +
      '<p>Each lane’s <strong>mute</strong> silences it alone — its knob returns to where you ' +
      'left it — and the lane stays editable while muted. A mute is a parameter like any other, ' +
      'so one lane can <strong>mute another</strong>: point lane A at <em>motion.t1.mute</em> in ' +
      'STEP mode and it switches lane B on and off as the bar plays. Mute lane A and B stays ' +
      'as A left it; <strong>Stop</strong> puts every mute back. A lane cannot mute itself.</p>',
  },
  // One body, four ids — see RULER_HELP.
  'transport.ruler.seq': RULER_HELP,
  'transport.ruler.drum': RULER_HELP,
  'transport.ruler.sampler': RULER_HELP,
  'transport.ruler.motion': RULER_HELP,
  'transport.song': {
    title: 'Transport & song position',
    body:
      '<p>Where you are in the <strong>whole song</strong>, not just the bar. The readout is ' +
      '<strong>bar.step</strong>, and the numbered cells beside it are one per bar of your ' +
      'arrangement — click one to jump straight to that bar instead of playing from the top and ' +
      'waiting. ' + g('toStart', 'Back to the start') + ' goes back to the start.</p>' +
      '<p>Each cell lines up with a slot in the chains above, so cell&nbsp;3 and the third chip ' +
      'in a lane are the same bar.</p>' +
      '<p><strong>Play / Pause</strong> (<strong>Shift+Space</strong>) continues from where you paused. The header\'s ' +
      '<strong>Stop</strong> is the other half: it goes back to where you started, or to the ' +
      'last bar you clicked.</p>' +
      '<p><strong>Loop</strong> repeats a stretch of the song. Switch it on, then click the first ' +
      'and the last bar you want (the same bar twice loops one bar). While Loop is on, clicking ' +
      'a bar picks it rather than jumping there. Playback always changes over on a bar line, so ' +
      'the loop never cuts in mid-bar. Switching Loop off keeps the bars dimmed, ready for next ' +
      'time; loading a song clears them. <strong>Shift+L</strong> switches Loop on and off.</p>' +
      '<p>A long song scrolls, and <strong>Follow</strong> keeps the playing bar in view. Switch ' +
      'it off to scroll to another part of the song while it plays without being pulled back; ' +
      'switch it on again to jump back to the playhead.</p>' +
      '<p><strong>TRANSPORT</strong> opens all of this in a floating window that keeps working ' +
      'on every other tab, so you can start, pause, loop and relocate while designing a ' +
      'sound. For a long song, drag its right edge to see more bars at once; it remembers the ' +
      'width, and a double-click on the edge sets it back to automatic.</p>' +
      '<p>Moving the playhead and looping are unavailable while an external clock is driving ' +
      'the transport, or while a song export or bank render is recording.</p>',
  },
  song: {
    title: 'Song mode',
    body:
      '<p>Arrange your patterns into a full track. Chain banks for the sequencer, drums, ' +
      'sampler and motion sequencer, add live DJ-style FX (<strong>Fill, Stutter, Drop, ' +
      'Tape&nbsp;Stop</strong> and a sweepable DJ filter), and save / load / export songs.</p>' +
      '<p>The demo buttons load complete examples — remember to press <strong>Play</strong> ' +
      'afterwards to hear them. The ' + g('info', 'Info') + ' beside the one you loaded, and ' +
      'the info badge on <strong>Demos:</strong>, open the <strong>demo library</strong>: what ' +
      'every demo is and what to listen for, readable without loading it.</p>' +
      '<p>A bank button <em>appends</em> to the chain, so to put a bar somewhere else just ' +
      '<strong>drag the chip</strong> to where it belongs — a line shows the gap it will drop ' +
      'into. ' + g('triangleLeft', 'Move left') + ' and ' + g('triangleRight', 'Move right') +
      ' do the same one place at a time. On the ' +
      'sequencer lane a chip can also be <strong>transposed</strong>: select it and use ' +
      '<strong>−</strong> / <strong>+</strong> (or point at the chip and scroll), and it reads ' +
      '<strong>A+5</strong> in its own colour — one bank becomes a whole progression.</p>' +
      '<p>Not sure what a button does? <strong>Save</strong>, <strong>Export</strong> and the ' +
      'audio <strong>Export Song</strong> are easy to mix up — each file button has its own (i) ' +
      'badge with the details.</p>',
  },
  // Deliberately the sibling of `transport.song` above: same shape — what the
  // row is, then each control, then what the floating window adds, then where
  // it is reduced. The two rows sit next to each other, so their badges should
  mod: {
    title: 'Mod Matrix',
    body:
      '<p>Where movement comes from. Each row sends one <strong>source</strong> — an LFO, an ' +
      'envelope, the mod wheel, velocity, the note you played, how hard you press it, or a ' +
      'random value — into one ' +
      '<strong>destination</strong>, by as much as you set. Eight rows, so several things can ' +
      'move at once, and two rows may share a destination: they simply add.</p>' +
      '<p><strong>Pressure</strong> is MIDI aftertouch. On a keyboard with polyphonic ' +
      'aftertouch, pressing one key of a chord moves that note alone.</p>' +
      '<p><strong>Macro A</strong> and <strong>Macro B</strong>, the knobs at the top, do ' +
      'nothing until a row uses one as its source. Then one turn moves every row that reads ' +
      'it, each by its own amount. Pick one as an axis of the <strong>XY Pad</strong> or as ' +
      'the parameter of a <strong>Motion</strong> lane to play them all at once.</p>' +
      '<p>The first two rows are <strong>LFO 1</strong> and <strong>LFO 2</strong>. They are ' +
      'the same controls that live on the LFO panel, shown here beside the rest.</p>' +
      '<p><strong>Amount is bipolar.</strong> Past zero the route inverts — the source pushes ' +
      'its destination <em>down</em> instead of up. On the synth panels a modulated knob draws ' +
      'an inner arc over the range it can now reach: <strong>green</strong> for up, and the ' +
      'colour of a selected switch for down. An envelope, velocity, pressure, the mod wheel ' +
      'and the macros push one way, so their arc starts at the knob’s value; an LFO, the ' +
      'random value and the note you played swing both ways. A mod-wheel or macro route also shows a moving ' +
      'tick, so you can see where it currently is.</p>' +
      '<p>The destination list is short on purpose: these are the things the synth can move ' +
      '<em>as it plays a note</em>, at full audio rate, for free. To move anything else — an ' +
      'effect mix, a level, the tempo — use a <strong>Motion</strong> lane or the ' +
      '<strong>XY Pad</strong> instead.</p>',
  },
  // read as a pair (live-fx-window.md REQ-live-fx-row-carries-a-help-badge).
  'song.fx': {
    title: 'Live FX',
    body:
      '<p>Hands on the <strong>whole song</strong> while it plays — the DJ moves you make on ' +
      'top of an arrangement rather than editing into it. Nothing here is recorded: the four ' +
      'buttons are <strong>momentary</strong>, so an effect lasts exactly as long as you hold ' +
      'it and the song is untouched when you let go.</p>' +
      '<p><strong>DJ&nbsp;FLT</strong> sweeps one filter across everything — left of centre ' +
      'takes the top off, right takes the bottom out, centre is off. <strong>Fill</strong> ' +
      'rolls the drums. <strong>Stutter</strong> loops the slice you are on, and the ' +
      '<strong>1 / 1/8 / 1/4</strong> buttons set how long that slice is. ' +
      '<strong>Drop</strong> dives the filter for a build. <strong>Tape&nbsp;Stop</strong> ' +
      'drags the tempo and the pitch down together, then winds back up on release. ' +
      '<strong>XY&nbsp;Pad</strong> opens the two-axis controller for whichever pair of ' +
      'parameters it is assigned. Drag its bottom-right corner to make it bigger for finer ' +
      'control; it remembers the size, and a double-click on the corner shrinks it back. ' +
      'From the keyboard, Tab to the pad and hold the arrow keys: letting go is like lifting ' +
      'your finger (Shift moves it finer).</p>' +
      '<p><strong>LIVE FX</strong> opens all of this in a floating window that keeps working ' +
      'on every other tab, so you can perform while a different tab is in front of you.</p>' +
      '<p>They need the transport running to do much — Fill and Stutter act on the steps as ' +
      'they play. While an external clock is driving the transport, Tape&nbsp;Stop bends the ' +
      'pitch only and leaves the tempo to the clock.</p>',
  },
  // The demo row's one badge: its body IS the demo library, so every demo's
  // notes can be read without loading one (demo-library.md REQ-info-mode-badges-the-demo-row-once).
  'song.demos': {
    title: 'Demo library',
    body: (ctx) => renderDemoLibrary({ loadDemo: ctx.loadDemo, close: ctx.close, focus: ctx.loadedDemo }),
  },
  'song.load': {
    title: 'Load',
    body:
      '<p>Loads the song chosen in the <strong>Slot</strong> dropdown back from your browser, ' +
      "replacing the current banks, chains and settings, and brings its sampler audio back. " +
      "Slots are the songs you've <strong>Saved</strong> (plus the demos).</p>" +
      '<p>Loading replaces your current work. If it holds changes you have not saved or exported, ' +
      'Load asks first. The <strong>Undo</strong> toast that appears right after a load brings ' +
      'your work back; <strong>Save</strong> first if you want to keep it as a song.</p>',
  },
  'song.save': {
    title: 'Save',
    body:
      '<p><strong>Save</strong> keeps the whole song. It asks for a name, then does two things: ' +
      'stores it in your browser so it appears in the <strong>Slot</strong> list (ready to ' +
      '<strong>Load</strong> later) <em>and</em> downloads a <strong>.json</strong> backup file. ' +
      'The browser copy keeps your sampler audio too; the .json file does not, so to back up a ' +
      'sampled song outside the browser, <strong>Export</strong> it as a <strong>Project (.zip)</strong>. ' +
      'To back up every song at once, export a <strong>Workspace (.zip)</strong>.</p>' +
      '<p>This is the one to use to keep a song you are working on. By contrast, ' +
      '<strong>Export</strong> only downloads the file — it does <em>not</em> add a slot.</p>' +
      '<p><strong>Delete</strong>, beside it, removes the selected saved song and its samples from ' +
      'your browser after asking. It leaves what is loaded alone, and demos cannot be deleted.</p>',
  },
  'song.import': {
    title: 'Import',
    body:
      '<p>Opens a song file from your computer — a <strong>.json</strong> song or a ' +
      '<strong>.websynth.zip</strong> project — one you or someone else <strong>Exported</strong> ' +
      'or <strong>Saved</strong> — loads it, and adds it to your <strong>Slot</strong> list so ' +
      'you can reach it again. A project zip also brings its sampler audio back into the slots.</p>' +
      '<p>It is the counterpart to <strong>Export</strong>: Export writes the file, Import reads ' +
      'it back in. You can also just <strong>drag</strong> a song, project zip, workspace or ' +
      'preset file onto the window.</p>' +
      '<p>A <strong>workspace</strong> file holds everything from a browser, so it does not add to ' +
      'yours: it <strong>replaces</strong> it. You first see what the file holds beside what you ' +
      'have here, and nothing changes until you confirm.</p>' +
      '<p>A <strong>MIDI file</strong> (.mid) opens a review first: pick which parts play on the ' +
      'synth (they share its four tracks and keep the current sound, or take the factory sound ' +
      'their instrument suggests) and whether channel 10 plays the drums. It drafts the banks and chains for you, and says what it had to drop or ' +
      'approximate to fit sixteen banks. Tempo changes come in on motion track A. A draft is a ' +
      'starting point to arrange from.</p>',
  },
  'song.export': {
    title: 'Export',
    body:
      '<p>Downloads the current song — the editable project (banks, chains, settings), ' +
      '<em>not</em> rendered audio. It asks which kind: <strong>Song (.json)</strong>, a compact ' +
      'file without sampler audio, or <strong>Project (.zip)</strong>, which bundles the song ' +
      'with every loaded sampler clip so it re-imports in one step. Good for sharing a song or ' +
      'backing it up outside the browser; bring either back with <strong>Import</strong>.</p>' +
      '<p><strong>Workspace (.zip)</strong> is everything in this browser in one file: all your ' +
      'songs with their samples, your sounds, playlists and settings. Use it as a backup, or to ' +
      'move to another browser or device. It is in <strong>Help &amp; About</strong> too.</p>' +
      '<p>Two things it is <em>not</em>: unlike <strong>Save</strong> it does not add the song to ' +
      'your <strong>Slot</strong> list, and unlike <strong>Export Song</strong> (below) it does ' +
      'not render any sound.</p>',
  },
  'song.new': {
    title: 'New',
    body:
      '<p>Clears every bank and chain — sequencer, drums, sampler and motion — back to empty so ' +
      'you can start a fresh song. It asks for confirmation first, and the <strong>Undo</strong> toast ' +
      'that follows brings the old song back if you change your mind.</p>' +
      '<p><strong>Save</strong> or <strong>Export</strong> anything you want to keep before ' +
      'pressing it.</p>',
  },
  'song.exportAudio': {
    title: 'Export Song (audio)',
    body:
      '<p>Renders the arrangement to an <strong>audio file</strong> you can play anywhere. It opens ' +
      'a small dialog first, because there are three things worth choosing:</p>' +
      '<p><strong>Format</strong> — WAV (lossless) or MP3. <strong>Runs</strong> — how many times ' +
      'the song plays through, up to 10, for when one pass is too short to be a track. ' +
      '<strong>An empty bar at the end</strong> — leave this on and the recording keeps rolling for ' +
      'one silent bar after the last step, so a long reverb or delay <em>decays</em> instead of ' +
      'being chopped off mid-tail.</p>' +
      '<p>It renders in <em>real time</em> — the dialog shows how long that will take before you ' +
      'commit. This is the actual <em>sound</em>; to save the editable project instead, use ' +
      '<strong>Export</strong> (a <strong>.json</strong> file) up above.</p>',
  },
  'song.record': {
    title: 'Record',
    body:
      '<p>Opens the <strong>RECORD</strong> window, which captures everything that plays — live ' +
      'notes, patterns, knob tweaks. It floats above the app, so once it is open you can record ' +
      'while working on <em>any</em> tab. <strong>Shift + R</strong> opens and closes it from ' +
      'anywhere.</p>' +
      '<p><strong>Record</strong> starts the take (and the transport, if it is stopped); a timer ' +
      'shows how much you have, and the meter beside it shows that sound is actually reaching ' +
      'the recording (red if it clips). <strong>Pause</strong> pauses the <em>recorder</em> — the music ' +
      'keeps playing, and the paused stretch is simply left out of the file, so you can drop out ' +
      'and punch back in.</p>' +
      '<p><strong>Stop</strong> ends the take but writes nothing yet: you then choose ' +
      '<strong>Save</strong> or <strong>Discard</strong>, so a fluffed take never lands in your ' +
      'downloads. Closing the window with a take still unsaved asks first. If a save fails — an ' +
      'MP3 while you are offline, say — the take stays put, so you can try again or save it as ' +
      'WAV.</p>' +
      '<p>Record is greyed out while a render to the sampler runs; both need the transport, and ' +
      'it frees up by itself a few seconds later.</p>' +
      '<p>Use it to grab a jam; use <strong>Export Song</strong> for a clean, automatic render of ' +
      'the whole arrangement.</p>',
  },
  sync: {
    title: 'Sync (Master / Slave)',
    body:
      '<p>Lock this synth to another one so they play in step. One is the ' +
      '<strong>Master</strong> — its Play/Stop and tempo drive the other — and the other is the ' +
      '<strong>Slave</strong>, which follows. It speaks standard MIDI clock, so it also syncs ' +
      'with hardware gear.</p>' +
      '<ul>' +
      '<li><strong>USB-MIDI</strong> — connect the two over USB. On Android, put the device in ' +
      'its built-in <em>USB-MIDI peripheral</em> mode; on Windows, a virtual MIDI cable such as ' +
      '<strong>loopMIDI</strong> bridges two apps on one machine.</li>' +
      '<li>Pick <strong>Master</strong> on one instrument and <strong>Slave</strong> on the other. ' +
      'The status line shows the port count and the followed tempo.</li>' +
      '</ul>' +
      '<p>Your choice is remembered, but it only takes effect while something is actually ' +
      'connected — disconnect and it greys out to <em>armed</em>, the BPM knob comes back to ' +
      'you, and it picks up again by itself when the clock returns.</p>' +
      '<p><strong>MIDI in</strong> (shown once a MIDI input is connected) chooses which channel ' +
      'plays the synth. <em>Omni</em>, the ' +
      'default, listens on every channel but 10, which always plays the sampler.</p>' +
      '<p><strong>Programs</strong> (shown beside it; off by default) decides what a program change ' +
      'from your keyboard, foot controller or DAW brings up. Choose a <strong>playlist</strong> and ' +
      'program 1 is its first song, program 2 its second: while you play, the song changes on the ' +
      'bar line; stopped, it loads and waits for Play. Choose <strong>Sounds</strong> and press ' +
      '<strong>Assign…</strong> to teach it: pick a sound, then send the program you want it on. ' +
      'Some devices count programs from 0, so their 0 is program 1 here. As a Slave, a song changes ' +
      'as soon as it is ready instead of on the bar line.</p>' +
      '<p><strong>Send notes</strong> (shown once you pick Master; off by default) lets a Master play the other device too: ' +
      'what you play on its keys — on screen, on the computer keys or from a MIDI keyboard — ' +
      'is sent on MIDI channel 1 and over the WiFi link, and the Slave plays it through its ' +
      'own sound, scale and arpeggiator, lighting the keys it plays. The sequencer is not sent; ' +
      'each device plays its own.</p>' +
      '<p>No cable? Use <strong>WiFi link…</strong> instead (see its own badge).</p>',
  },
  'sync.wifi': {
    title: 'WiFi sync (no cable)',
    body:
      '<p>Pair two devices over the same WiFi — no server, no account. It works when both are on ' +
      'the same network with <strong>client isolation off</strong> (some guest/public WiFi blocks ' +
      'device-to-device traffic).</p>' +
      '<ol>' +
      '<li>On one device press <strong>WiFi link…</strong> → <strong>Create link</strong>.</li>' +
      '<li>On the other press <strong>WiFi link…</strong> → <strong>Join a link</strong>, and give ' +
      'it the first device’s code (paste it, or <strong>scan the QR</strong> where your camera ' +
      'supports it).</li>' +
      '<li>Send the answer code back to the first device to finish. When both show ' +
      '<strong>' + iconLabel('check', 'Linked', 'after') + '</strong> you’re synced — ' +
      'set one to Master and the other to Slave.</li>' +
      '</ol>' +
      '<p>Cross-device WiFi needs the secure (HTTPS) site; two tabs on one computer work on ' +
      '<em>localhost</em>.</p>',
  },
  keyboard: {
    title: 'Keyboard',
    body:
      '<p>Click the on-screen keys to play, or use your computer keyboard: the bottom letter ' +
      'row is the lower octave, the top one the upper, with the sharps on the row above each — ' +
      'a piano laid over the keys. <strong>Help &amp; About</strong> draws the exact mapping for ' +
      'your keyboard layout. The <strong>-</strong> and <strong>=</strong> keys (right of 0) shift ' +
      'octave.</p>' +
      '<p>Notes sound immediately, with or without the transport running. On a very wide ' +
      'screen the keyboard adds octaves (up to six) instead of stretching its keys.</p>',
  },
  pitchBend: {
    title: 'Pitch wheel',
    body:
      '<p>Drag up or down to bend the pitch of held notes, then release — it springs back to ' +
      'centre, just like the wheel on a hardware synth. Great for expressive lead lines. The ' +
      '<strong>P</strong> key bends it up and <strong>L</strong>, on the row below, bends it ' +
      'down (on Dvorak, the same two keys type L and N).</p>',
  },
  transpose: {
    title: 'Octave',
    body:
      '<p>Shifts the whole keyboard up or down in octaves, so you can reach low bass or high ' +
      'leads without running out of keys. It stays where you set it (no spring-back).</p>',
  },
  // voicing.md REQ-priority-sits-beside-the-wheels
  priority: {
    title: 'Note priority',
    body:
      '<p><strong>LST / LO / HI</strong> is Mono note priority: with several keys held, ' +
      'which one sounds — the last (newest), the lowest or the highest. Let go of it and the synth ' +
      'falls back to the next key still held, the way mono hardware plays a trill or a bass ' +
      'line. With the envelopes on SINGLE the fallback carries on without a new attack, and ' +
      'with glide on LEGATO it slides back.</p>' +
      '<p>Dimmed in Poly, where every key sounds. A sound keeps its own setting, so a preset ' +
      'can bring LO for a bass line.</p>',
  },
  // note-latch.md
  latch: {
    title: 'Latch',
    body:
      '<p>Keeps a note or chord sounding after you let go, so both hands are free for the ' +
      'knobs. Play it with Latch <strong>On</strong>, or tap On while you are holding it. ' +
      'It works for the on-screen keys, your computer keyboard and a MIDI keyboard.</p>' +
      '<p>The next chord <strong>replaces</strong> it. To add notes, press them while ' +
      'another key is still down. <strong>Off</strong> lets go of everything you are not ' +
      'holding, and so does <strong>Panic</strong>.</p>' +
      '<p>With the arpeggiator on, a latched chord keeps it running. You can pick other ' +
      'sounds while a chord is latched; only one that switches between Mono and Poly ' +
      'lets go of it. <strong>Shift+H</strong> switches Latch on and off. It is not saved ' +
      'with a sound or a song.</p>',
  },
  modWheel: {
    title: 'Mod wheel',
    body:
      '<p>Boosts <strong>LFO 1</strong> on top of its Amount knob — pushing the wheel up deepens ' +
      'whatever LFO 1 is pointed at: <strong>wobble</strong> (cutoff), <strong>vibrato</strong> ' +
      '(pitch), <strong>tremolo</strong> (amp), <strong>PWM movement</strong> (pulse), ' +
      '<strong>auto-pan</strong> (pan), a <strong>filter-shape sweep</strong> (shape) or a ' +
      '<strong>sync sweep</strong> (sync).</p>' +
      '<p>On a MIDI keyboard, <strong>aftertouch</strong> (pressing harder on a held key) ' +
      'drives it too; the higher of the two wins. A sound that routes <strong>pressure</strong> ' +
      'in the Mod matrix uses your aftertouch there instead, and the wheel stays put.</p>' +
      '<p>It is also a source in the <strong>Mod matrix</strong>: route it there to drive any ' +
      'other destination. With LFO 1 off and no matrix route using it, the wheel does nothing.</p>',
  },
  scope: {
    title: 'Wave / Spectrum view',
    body:
      '<p>A live visualiser of the sound. <strong>Wave</strong> shows the waveform like an ' +
      'oscilloscope (you can see the shape of the tone); <strong>Spectrum</strong> shows the ' +
      'frequency content (bass on the left, treble on the right). Click the button to switch.</p>' +
      '<p>The <strong>Spectrum</strong> scale is logarithmic — like octaves on the keyboard, so ' +
      'every octave is the same width — and the ruler along the bottom marks ' +
      '<strong>100, 500, 1k, 5k</strong> and <strong>10k</strong> Hz. <strong>Hover the graph</strong> ' +
      'with a mouse to read the exact frequency under the pointer.</p>' +
      '<p><strong>Zones</strong> shades the four bands that most often need fixing: ' +
      '<strong>MUD</strong> (100–200 Hz, boomy and thick), <strong>BOXY</strong> (300–500 Hz, ' +
      'like singing into a carton), <strong>NASAL</strong> (800 Hz–1 kHz, cheap and honky) and ' +
      '<strong>HARSH</strong> (4–6 kHz, the range that fatigues your ears fastest). Find the ' +
      'offending band here, then go after it with the filter cutoff, the oscillator mix, ' +
      'the FX that put it there, or the <strong>Equalizer</strong> below, which has a band ' +
      'sitting inside each of these zones.</p>' +
      '<p><strong>Wave</strong> auto-ranges like a scope’s volts/div knob, so a quiet song ' +
      'still draws a readable waveform instead of a flat line — a loud one still draws ' +
      'taller, but the height is not a level meter. For actual level, read the meter beside ' +
      'the <strong>Equalizer</strong>.</p>' +
      '<p>The <strong>Mono/Stereo</strong> button splits the view: <strong>Stereo</strong> shows ' +
      'the <strong>L</strong> and <strong>R</strong> channels separately, so you can see stereo ' +
      'effects (the reverb and the chorus) move the channels apart.</p>' +
      '<p>In <strong>Spectrum</strong> a dotted <strong>max-dB</strong> line is pushed up by the ' +
      'bars to mark the loudest level reached, at the level that comes out, the volume knob ' +
      'included. A single tone reads its true level: 0 dB at the top is a full-scale tone. A full ' +
      'mix spreads over many bars, so each reads several dB lower than the whole, which is why ' +
      'the bars and the line turn orange from <strong>−12 dB</strong> and red from <strong>−10 dB</strong>: a sign the mix is getting ' +
      'loud, not that it clips. The meter beside the <strong>Equalizer</strong> shows the mix’s ' +
      'actual peaks. It holds the peak briefly, then falls back very slowly; ' +
      '<strong>click the graph</strong> to reset it.</p>' +
      '<p>The <strong>Wave</strong> view taps the signal <em>before</em> the volume knob, so its ' +
      'size stays steady whatever your volume.</p>' +
      // widget-area.md
      '<p>The button in the bottom-right corner swaps the view for <strong>Widgets</strong>: the ' +
      'Transport, Live FX and Mod Matrix windows, your playlists, and a big Play button, laid out in the ' +
      'same space. <strong>+</strong> adds a widget, the pencil moves or removes them, and the ' +
      'same corner button brings the view back. A widget and its window can both be open. ' +
      'Drag the top edge taller to fit more. A phone keeps the scope: the widgets need a ' +
      'wider screen.</p>',
  },
  // shortcut-dock.md REQ-the-dock-carries-a-help-badge.
  dock: {
    title: 'Shortcuts',
    body:
      '<p>One-tap doors onto the things you reach for while playing, on screen whatever tab is ' +
      'open. A window shortcut opens and closes the same window as its button on the ' +
      '<strong>Song</strong> tab, and lights while it is open; a mute lights while its lane is ' +
      'muted; <strong>Play</strong> lights while the song runs.</p>' +
      '<p><strong>+</strong> adds a shortcut: a window, Record, Play, a lane mute, one of your ' +
      'songs or a demo, a sound, or a playlist. A song shortcut loads that song (asking first if you have ' +
      'unsaved work); a sound shortcut loads that sound; a playlist shortcut, in the playlist\'s ' +
      'colour, opens that playlist and lights while it plays.</p>' +
      '<p>The pencil arranges them: drag a shortcut to move it, or press its ' +
      '<strong>×</strong> to remove it (Undo brings it back). Press the pencil again when you ' +
      'are done. A shortcut to a song, sound or playlist you have since deleted is dimmed, and pressing ' +
      'it offers to remove it.</p>' +
      '<p>The shortcuts belong to this device, not to a song. A phone has no room for them ' +
      'beside the scope, so they show on wider screens only.</p>',
  },
  // playlist.md REQ-the-window-carries-a-help-badge.
  playlist: {
    title: 'Playlists',
    body:
      '<p>A playlist is a set: your songs and demos in the order you play them. Make as many ' +
      'as you like, each with a name and a colour, and add one to the shortcuts or the ' +
      'widgets to have it one tap away.</p>' +
      '<p><strong>Play</strong> starts the first song. Each song plays through as many times ' +
      'as its <strong>× N</strong> says, and the next one starts on the bar line where it ' +
      'would have started again — so the beat never stumbles. <strong>Next</strong> and ' +
      '<strong>Previous</strong> start the transition at once, so a Cut changes song on the next ' +
      'bar line; tapping a song plays it. The number in front of a song is the MIDI program ' +
      'that brings it up, once you choose this playlist under <strong>Programs</strong> in the ' +
      'Sync row (shown with a MIDI keyboard connected).</p>' +
      '<p>The transition decides how one song hands over to the next: <strong>Cut</strong> ' +
      'just changes, <strong>Sweep</strong> moves the tempo to the next song\'s over the last ' +
      'bars, and <strong>Fade</strong> fades out and brings the next song back in (shorter than you ' +
      'chose when the song itself is too short for it). Move the ' +
      'tempo or an expression pedal during one and it is yours from there. With the ' +
      'Loop on, the playlist waits: the loop holds the song until you turn it off.</p>' +
      '<p>If you have changed the song that is playing, you are asked before it is replaced. ' +
      'Playlists belong to this device.</p>',
  },
};
