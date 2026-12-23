import type { HelpTopic } from './topic';

/** The transport, presets, settings, the keyboard and what sits beside it, the scope and the dock. */
export const APP_TOPICS = {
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
} satisfies Record<string, HelpTopic>;
