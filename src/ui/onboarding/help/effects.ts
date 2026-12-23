import { EQ_BANDS } from '../../../state/eq';
import { formatHzFull } from '../../components/scope-math';
import { renderTempoSync, renderCompThreshold } from '../help-widgets';
import type { HelpTopic } from './topic';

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

/** The effects of every lane and the master, and the Equalizer. */
export const EFFECT_TOPICS = {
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
  'fx.drum.comp.threshold': {
    title: 'Drum Compressor — Threshold',
    body: (ctx) => renderCompThreshold(ctx, 'fx.drum.comp'),
  },
  'fx.master.comp.threshold': {
    title: 'Master Compressor — Threshold',
    body: (ctx) => renderCompThreshold(ctx, 'fx.master.comp'),
  },
} satisfies Record<string, HelpTopic>;
