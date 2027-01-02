import { BANK_GROWTH, CLEAR_BTN, GRID_GESTURES, g } from './shared';
import type { HelpTopic } from './topic';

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

/**
 * The playhead ruler above every machine grid (transport-position.md). One
 * constant behind four topic ids: the control is identical on all four tabs, so
 * four paraphrases of the same copy would only drift apart. It takes four ids because
 * only the visible tab's badge is on screen: a hidden anchor measures 0×0.
 */
const RULER_HELP: HelpTopic = {
  title: 'Playhead ruler',
  body:
    '<p>The strip above the grid is the <strong>transport position</strong>. Click any tick to ' +
    'move the playhead there — while the song is playing it jumps in time, and while it is ' +
    'stopped it sets where <strong>Play</strong> will start from. Or <strong>drag</strong> ' +
    'along the strip: the outline follows, a label names the step, and the playhead jumps ' +
    'there when you let go.</p>' +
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

/** The Arpeggiator, Key, Sequencer, Drums and Motion tabs, and the ruler over their grids. */
export const MACHINE_TOPICS = {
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
      '<li><strong>UA to UD</strong> — four scales of your own, at the end of the list. Choose one ' +
      'and an editor appears: switch on the notes you want, counted in semitones above the root, ' +
      'or <strong>Start from</strong> a scale in the list. Under each button stand its scale ' +
      'degree and its note in your key; hover a sharp that is really a flat to see its flat name. ' +
      'Give the scale a <strong>name</strong> if you like. All four are saved with the song, and a ' +
      'Motion lane on the scale can switch between them. ' +
      'An empty one leaves your notes alone.</li>' +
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
      // drum-kits.md
      '<p><strong>KIT</strong> sets the sound of all eight drums at once; <strong>Random</strong> ' +
      'rolls a new one. Keep a drum sound you made with <strong>Kits…</strong>: a saved kit holds ' +
      'every drum’s settings, CHOKE, LEVEL and the drum effects, and leads the KIT menu in every ' +
      'song. Picking one offers <strong>Undo</strong>, because it also replaces the drum effects. ' +
      'The menu says <em>Custom</em> when what is set is no kit. <strong>Kits…</strong> also ' +
      'exports kits to a file, imports and deletes them, and its <strong>AI Prompt…</strong> lets ' +
      'any AI make one from your description.</p>' +
      // channel-strip.md REQ-a-lane-has-a-level-and-a-master
      '<p><strong>LEVEL</strong> sets how hot the kit feeds its effects (so how hard the ' +
      'compressor works); <strong>MASTER</strong> is the kit’s volume in the mix, after them. ' +
      'There are dedicated drum effects. It ' +
      `starts with ${BANK_GROWTH} — which chain together in Song mode.</p>`,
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
} satisfies Record<string, HelpTopic>;
