import {
  renderTempoSync,
  renderFilterCutoff,
  renderFilterResonance,
  renderFilterEnvAmount,
  renderEnvelopeHelp,
  renderUnisonDetune,
} from '../help-widgets';
import type { HelpTopic } from './topic';

/** How a note sounds before the effects: voicing, oscillators, filter, envelopes, LFOs, mod matrix. */
export const VOICE_TOPICS = {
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
  'unison.detune': {
    title: 'Unison — Spread',
    body: renderUnisonDetune,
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
  // ---- Mutual-dependency explainers (live derived numbers) ----
  'filter.envAmount': {
    title: 'Filter — Env Amount',
    body: renderFilterEnvAmount,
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
  'lfo.rate': {
    title: 'LFO 1 Rate — sync to tempo',
    body: (ctx) => renderTempoSync(ctx, 'lfo.rate', 'freq'),
  },
  'lfo2.rate': {
    title: 'LFO 2 Rate — sync to tempo',
    body: (ctx) => renderTempoSync(ctx, 'lfo2.rate', 'freq'),
  },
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
} satisfies Record<string, HelpTopic>;
