import { GRID_GESTURES, g } from './shared';
import type { HelpTopic } from './topic';

/** The Sampler tab and its studio. */
export const SAMPLER_TOPICS = {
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
} satisfies Record<string, HelpTopic>;
