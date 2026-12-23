import { CLEAR_BTN, g } from './help/shared';
import type { TourStep } from './tour';

/** A loud, instantly-recognisable demo for the "load a demo" headline step. */
export const DEMO_FOR_TOUR = 'Night Rider';

function clickTestId(id: string): void {
  document.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.click();
}

/** The guided tour, in order (specs/recipes/add-a-tour-step.md). */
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
