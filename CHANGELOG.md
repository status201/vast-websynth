# Changelog

All notable changes to VAST G1-J8 are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

<!--
  Maintainers: jot user-facing changes under "[Unreleased]" as you work, grouped
  into Added / Changed / Deprecated / Removed / Fixed / Security. At release time,
  `npm run release -- <version>` promotes this section to a dated version heading,
  builds the app, zips dist/ into a release artifact (dist-v<version>.zip), and
  prints the git + `gh release create` steps to publish. Keep entries short and
  recognisable.
-->

## [Unreleased]

## [2.28.0] - 2027-01-02

### Added

- **Four scales of your own.** The Scale list in the **Key** tab now ends with **UA** to
  **UD**. Choose one and switch on the notes you want, from 2 to 11, or start from a scale
  in the list, and give it a name, such as *UA Hirajoshi*. Under each button stand its
  scale degree and its note in the current key; hover a sharp that is really a flat to see
  its flat name. A user scale does what the others do: it shows on both keyboards, and the
  sequencer, the arpeggiator, the chord tools and **Snap** follow it. All four are saved
  with the song, and a Motion lane on the scale can switch between them (#310).
- **New demo: Express Yourself.** 80 bars for the sequencer, the drum machine and Motion.

### Changed

- **Song format v14**, for the user scales and their names. Every older song still loads,
  and one whose Motion switches scales picks the same scales as before. A song saved now
  does not open in an older version of the app.

## [2.27.1] - 2026-12-25

### Fixed

- **The reverb's SIZE no longer jumps from nearly dry to a wash.** It had only five tail
  lengths, so one percent on the knob could double the reverb: drums at 37% were nearly
  dry and at 38% a wash. There are now 17, on the synth, drum and sampler reverbs, and 0,
  25, 50, 75 and 100% sound as they did. A song you saved with a size in between plays a
  slightly shorter or longer tail than before. No demo or factory preset got more reverb
  (#306).
- **Reverbs start at 30% SIZE**, a tail of about one second, instead of 60%, which was too
  much for most sounds. A sound link shared earlier with its reverb left at 60% opens at
  30% too (#306).
- **Songs and presets are smaller when you have not drawn a wave.** They used to write the
  64 points of two empty drawings as zeros. A drawing you made is still saved, also while
  the oscillator plays another wave.

## [2.27.0] - 2026-12-24

### Added

- **Save your own drum kits.** The new **Kits…** button in the Drums tab saves the drum
  sound you made: every drum's settings, CHOKE, LEVEL and the drum effects. Your kits
  lead the **KIT** menu in every song, and picking one offers **Undo**, since it also
  replaces the song's drum effects. Export one kit or all of them to a file, and import
  a kit file there, by dropping it on the window or by pasting it. Kits travel in a
  workspace too, and the kit file has a published JSON Schema (#175).
- **Make drum kits with AI.** The Kits window has an **AI Prompt**: describe a kit, copy
  the prompt into any AI, paste the reply, and review it before it is added. The MCP
  server has three new tools for it: `get_kit_format`, `validate_kit` and, when it runs
  locally, `save_kit`.
- **The page says it is loading.** On a slow phone the page stayed blank for seconds
  while the synth was built; it now shows the name and "Loading…" until then, and says so
  when the start fails. The start itself takes as long as it did (#303).
- **Drag along the ruler to move the playhead.** On the strip above every step grid the
  outline follows your finger or mouse and a label names the beat and step; the playhead
  jumps there once, when you let go. A click still works as before (#179).
- **Latch.** A new switch beside the keyboard keeps a note or chord sounding after you
  let go, so both hands are free for the knobs. It works for the on-screen keys, the
  computer keyboard and MIDI, and keeps the arpeggiator running too. Tap **On** while
  you hold a chord, or before you play it. The next chord replaces it; keys pressed
  while another is down are added. **Shift+H** switches it on and off, and it is never
  saved with a sound or song (#196).
- **Export and import your whole workspace.** Every song with its samples, your
  own sounds, drum kits, playlists and settings go into one zip, as a backup or to move to
  another browser or device. **Export workspace** and **Import workspace…** are in
  Help & About, and Export in the Song tab offers it too. Importing, or dropping
  the file on the window, first shows what the file holds beside what you have
  here. It replaces everything once you confirm, and changes nothing if any of it
  cannot be stored. Choose **Keep mine** to leave this device's theme, size and
  other settings alone (#240).
- **Two macros in the Mod matrix.** **Macro A** and **Macro B** are knobs that do
  nothing until a row uses one as its source; then one turn moves every row that reads
  it, each by its own amount. Put a macro on an XY Pad axis or a motion lane to sweep
  several parts of the sound with one gesture (#166).
- **Aftertouch, per note.** The Mod matrix has a new source, **pressure**: how hard
  you press a held key. On a keyboard with polyphonic aftertouch, pressing one key
  of a chord opens up that note alone; with channel aftertouch the whole chord
  follows. In a sound that routes pressure, pressing drives that route only. In
  every other sound it works the mod wheel as before, and polyphonic aftertouch
  now does too (#178).
- **Program changes.** A foot controller, keyboard or DAW can now bring up songs or
  sounds. With a MIDI input connected, **Programs** in the Song tab's Sync row
  chooses what a program change picks. Choose a playlist and program 3 is its third
  song: it changes on the bar line while you play, and loads without starting when
  stopped. Choose **Sounds** and press **Assign…** to teach each number a preset, your
  own included. Off until you choose. Playlist rows show their number (#178).
- **New demo: Pink Panther.** The theme, played live by the sequencer and the
  drum machine. The slides at the ends of the long notes are step bends, so the
  lead falls away while the bass holds its pitch. Bars 41 to 54 are the rhythm
  section alone, left open for you to solo over in E minor.

### Changed

- **Demo buttons stand out in every theme.** In Race and Jungle they looked the same as
  Load, Save and the other song buttons, and in Classic nearly so. They are now orange
  in Race, deep rose in Jungle and near white in Classic, and so is **Play a demo** in
  the "Nothing to play yet" dialog. In Race and Jungle the bank bar's **+** and **−**
  and the small arrows beside effect titles light up under the pointer again.
- **The hosted MCP server needs Node 22 or newer.** Node 20 stopped getting security
  fixes in April 2026. `DEPLOYMENT.md` now lists when each version runs out.
- **The app starts faster.** It loads less code before the first screen, and builds the
  Drums, Sampler and Motion tabs right after it instead of before.
- **Note priority reads LST / LO / HI**, under PRIO beside the MOD wheel, to make room
  for LATCH. The scope is 20 px narrower. Sounds and songs are unchanged (#196).
- **Your hand wins over a motion lane.** Drag a knob, a strip, the EQ or the XY Pad
  on something a motion lane is moving and you hear your hand until you let go; then
  the lane takes over again. A pad parked with **HOLD** keeps winning until you turn
  HOLD off. The wheel, arrow keys and MIDI controllers hand back after half a second.
  Playing the XY Pad also no longer marks your sound as changed (#166).
- **A knob's arc starts where the knob does nothing.** Pan, swing, modulation
  amounts and every other knob that turns both ways now light from the top, so 0
  shows no arc and -20% reaches left. The EQ's LP and a compressor's THRESHOLD
  light from the right, so LP no longer looks full while it is off (#226).
- **The Spectrum warns in two steps.** Its bars and peak line now turn orange from
  −12 dB and red only from −10 dB, so a loud mix no longer looks like it is
  clipping. The meter beside the Equalizer is still the one that shows the peaks.

### Fixed

- **More of the app opens offline.** The sample studio, the preset manager, playlists,
  the EQ graph, widgets, recording and audio export are now fetched ahead on a normal
  visit. Until now each worked offline only if you had opened it before, or had pressed
  **Play offline**. In a rare case Play itself lit up offline but nothing ran.
- **Mono no longer plays a stray note when you let go.** With note priority on LOW or
  HIGH, lifting the sustain pedal briefly struck the other held notes. So did All Notes
  Off, an unplugged keyboard and switching to another window while holding keys (#279).
- **More controls answer while you hold a chord.** On a touch screen the ruler above
  each step grid, the scope's buttons, the tempo-lock note, a machine's Clear and Grid
  buttons and the effect picker ignored a tap while another finger held a key (#266).
- **The scratch editor keeps your points.** Grabbing a point you had just added deleted
  it, and dragging a point past another one ruined the other (#264, #265). A
  double-tap on the cue now puts it back where it was placed for you (#273).
- **The sample studio protects a new take.** An effect that was still rendering no longer
  plays over it or replaces it after Re-record, and Restore cannot throw it away.
  Reset and Load wait until an effect is done (#267, #268).
- **Chop counts what Spread will make.** After you narrow the selection, cuts outside it
  no longer count (#269).
- **A second finger no longer moves a window you are dragging**, or the scope or window
  you are resizing, or takes over a point in the scratch editor (#270, #276).
- **Rare cases in the studio and in song files.** The microphone is switched off when
  recording cannot start. An MP3 that cannot be written says so, and so does an effect
  that fails on a very long clip, which used to lock the studio's buttons. A compact song
  file with an unknown drum named "constructor" is refused like any other, and so is one
  with more `seqTranspose` offsets than chain slots, which used to lose the extra ones.
  A damaged widget list can no longer fill the page (#271, #272, #274, #277, #278).
- **A duplicated tab no longer overwrites the original's song.** Duplicating the tab
  made both autosave to one place, so after a reload one tab's work replaced the
  other's. The copy now starts from the same song and samples and keeps its own from
  there (#251).
- **Mono: turning UNI down while holding a key no longer leaves notes ringing.** The
  extra unison voices kept sounding after every key was up (#250).
- **Aftertouch reaches the arp note you are hearing**, not only the next one (#256).
- **Tempo-locked delays, LFOs and effects follow the sync master.** On a synced device
  they stayed at its own BPM knob, so echoes ran out of time with the band (#255).
- **WiFi sync agrees on the bar from the first Play.** A master sent its time signature
  only when you changed it, so a second device could count bars differently (#254).
- **Step Input stays in the bar.** In a bar shorter than 16 steps it recorded into the
  hidden steps past the end; it now wraps to step 1 (#253).
- **Importing presets with Rename never loses one.** A renamed sound could land on the
  name of another sound in the same file, and one of the two was gone (#252).
- **A long playlist Fade no longer makes the level jump.** When a Fade was longer than
  half the song, the next one started near full volume. Such a song now fades in over
  its first half and out over its second (#257).
- **Scrolling up over a playlist song's passes adds one.** It took one away (#258).
- **CHOKE works in a drum Fill too.** A closed hat in the fill now cuts a ringing open
  hat (#259).
- **The sampler's FIT button keeps up with the tempo.** What it says it will do, and
  whether you can press it, now follow a tempo or time signature change (#260).
- **Pressing Play while an export records its tail** no longer puts the new audio in the
  file: the file ends there (#261).
- **Rare cases.** Letting go of a key after Panic no longer cuts a sequencer note on the
  same pitch, a held Stutter starts over when you press Play, and a volume change as the
  app goes to the background no longer brings the sound back. A motion bank with its own
  X/Y is not removed until you reset it. A song you load while an import is asking a
  question keeps its own name, and a song or preset can be called "constructor" (#262).
- **A tied note keeps its key lit.** On the on-screen keyboard a legato tie blinked
  at every step, though the note never stopped. The key now stays lit until the note
  ends. With TIES on Re-strike it still blinks, as each step is struck again (#245).
- **A knob's modulation arc shows only the side it moves to.** An envelope, velocity,
  pressure, the mod wheel or a macro pushes one way, so its arc now runs up from the
  knob's value for a positive amount and down for a negative one. LFOs, random and
  key swing both ways and still show both sides (#248).
- **The XY Pad no longer loses your settings when motion is playing.** Touching the pad
  on a parameter a motion lane was moving could leave it at the wrong value after Stop,
  and in the saved song. Stop, HOLD off and every save now use the value you set (#166).
- **Firefox crackles less on a sound with an LFO on PULSE.** Each step of the sweep made
  Firefox rebuild a wave for every sounding note at the same instant. The notes now take
  turns, so Blue Monday's synth line no longer overloads it. Chrome is unchanged.
- **HOLD on the XY Pad keeps a sweep when the pad's axes change.** A motion bank with
  its own axes, or picking another axis, used to drop a held sweep while HOLD stayed
  lit. It now stays until HOLD goes off, which sends everything home (#166).
- **Tape Stop gives back what was there.** A held pitch wheel, or a motion lane on the
  pitch bend, no longer ends up flattened or stuck low after a Tape Stop, and turning
  the tempo during one no longer pulls it out of the dive (#166).
- **Restore to Factory Settings no longer brings your last song back.** An edit
  made just before the reset was saved again while the page reloaded. **Clear
  session** in the Debug section had the same fault.
- **Keys played on a MIDI keyboard light up on screen.** The on-screen key now
  lights while the note sounds, so one held by the sustain pedal stays lit until
  the pedal comes up. A Slave's keyboard also lights the notes its Master sends
  (#237).
- **A DAW that stops mid-note no longer leaves MIDI notes hanging.** VAST now
  follows All Notes Off, All Sound Off and Reset All Controllers (CC123, CC120
  and CC121): they release that device's own notes and put its pedal, bend, wheel
  and expression back. The transport and the sequencer play on (#178).
- **The signal-flow map is up to date.** It now shows the true-peak limiter and
  its −1 dBTP ceiling, the Spectrum and VU meters, MORPH as a Mod matrix
  destination, Dirt's LEVEL, program changes, playlists and the bipolar swing.
  FLANGER's label no longer runs into its tag, and the DUCK wire no longer
  crosses the drum row's text. The Spectrum and VU now have their own METERS
  block, with dotted lines to the two settings they read: the master volume and
  the limiter's ceiling less DRIVE. RENDER TO SAMPLER now leaves each bus before
  its MASTER, and the effects card says plainly that the drums duck the synth
  and the sampler, and are never ducked themselves.
- **A song just added to a playlist shows its `× 1` straight away**, instead of a blank
  until something else in the list changed.
- **The Duck panel shows all five knobs when there is room.** On a narrower
  screen, where the FX panels already lay their knobs out on two rows, Duck now
  shows all five on those two rows instead of hiding ATK behind the pager. On a
  screen 1900px or wider it shows all five in one row. Elsewhere it still pages
  four at a time (#224).
- **A demo's description names only the machines you will hear.** Patterns left
  behind in a machine that is switched off no longer count, so Sample Madness
  says "sampler" instead of "seq + drums + sampler".

## [2.26.1] - 2026-12-14

### Fixed

- **The meters read what comes out.** The level meter beside the Equalizer and
  the Spectrum's dB used to read the mix before the volume knob and the output
  calibration, so they showed 4–9 dB less than what reached the speakers and an
  exported WAV or MP3. Both now include the volume, so 0 dB is where the output
  clips, and turning the volume down lowers them. The meter draws a red line
  where the LIMITER starts working (its ceiling, less DRIVE): a peak past it is
  being turned down. The Wave view still keeps its size whatever the volume. The
  Spectrum turns red from −12 dB, a sign the mix is getting loud; for the real
  peaks, read the meter.

## [2.26.0] - 2026-12-14

### Added

- **Playlists.** Put your songs and demos in the order you want to play them,
  and the next one starts on the bar line where the last would have started
  again, so the beat never stumbles. Each song plays through as many times as
  you set, then hands over with a plain **Cut**, a **Sweep** that moves the
  tempo to the next song's over the last bars, or a **Fade** out and back in.
  Previous, Next, Shuffle and Repeat work as on any player, and tapping a song
  plays it. Keep as many playlists as you like, each with a name and a colour,
  and put one on the shortcuts or the widgets in that colour. Open them from
  **PLAYLIST** on the Song tab. If you have changed the song that is playing,
  you are asked before it is replaced, and an engaged loop holds the song until
  you turn it off. (#212)
- **Redo for grid edits.** Each machine's header now has a **Redo** beside
  Undo, and **Ctrl/Cmd+Shift+Z** (or **Ctrl+Y**) redoes on the machine tab you
  are looking at. An Undo pressed once too often is one press away from
  coming back. A new edit on that machine clears what was waiting to be redone.
- **Drop a sound on a sampler slot.** Drag a WAV, MP3 or other audio file from
  the desktop onto a slot's row in the Sampler tab and it loads into that slot,
  exactly as Load would. The row lights up while the file is over it. Dropping
  on a slot that already has a sound replaces it, and the toast can undo that.
  A song, preset or MIDI file dropped on a row still imports as before.
- **Every lane is a channel strip.** The synth, the drums and the sampler each
  have a **LEVEL** before their effects and a **MASTER** after them. LEVEL sets
  how hot a lane feeds its Dirt and compressor; MASTER (the Song tab's **Vol**)
  now only changes how loud the lane is, never how it sounds. The synth's LEVEL
  is the new first knob of **MIX / FEEL**, in dB, and is part of the sound; the
  drum and sampler LEVELs sit beside MASTER in their headers. Songs save as
  format v11; an older song is converted on load and plays exactly as before.
- **Dirt has a LEVEL.** A fourth knob after MIX sets how loud Dirt comes out,
  like a drive pedal's level. Dirt evens out its own output, so this is the way
  to tame a dirty sound that is too loud without cleaning it up.
- **Clear the offline copy.** While the device holds a saved offline copy, the
  Debug section in Help & About offers **Clear** on its Offline copy row. It
  deletes the saved files without a factory reset, and the app keeps working
  online. Play offline saves it again.

### Changed

- **The AI Prompt and the MCP song and sound guides explain the mix and the
  EQ.** An AI writing a song now learns that each lane has a LEVEL before its
  effects and a MASTER after them, which one to balance on, and that loudness
  is the limiter's drive. It also learns which frequency each EQ band works on,
  which the parameter list alone never said.
- **The master limiter now catches the peaks between samples, and leaves
  1 dB of headroom.** It was a sample-peak limiter, so a loud mix could still
  overshoot 0 dB where a speaker or an MP3 decoder rebuilds the waveform
  between the samples. It now detects those **true peaks** too, and its
  ceiling (CEIL) is measured in dBTP. The ceiling now starts at **−1 dB**, the
  headroom streaming services ask for, so an MP3 export no longer clips when
  it is decoded. A song saved with the old 0 dB ceiling moves to −1 dB when it
  loads, so a song that hits the limiter is held about 1 dB lower. Turn CEIL
  back to 0 if you want the old level. Songs now save as format v13. (#205)
- **Play a demo picks a showcase.** The demo the empty-Play hint starts at
  random is never one of the Illusion experiments any more. They are still in
  the Song panel's demo shelf.
- **The app downloads less before it starts.** The startup bundle is about 30 kB
  smaller (8 kB less stylesheet), and nothing you can do has gone away. The code
  for importing and exporting songs, checking a saved session, opening a song
  link, reading a dropped file, the floating windows and the "nothing to play"
  hint now loads when you first need it. It is also fetched in the background soon
  after startup, so it still works offline. If one of these pieces cannot load, you
  get a message saying so. A saved session that cannot be checked is kept for
  the next start, never deleted.
- **Swing goes both ways.** SWING now runs from −100 % to +100 %. Right of
  centre lays the off-beat 16ths back, as before; left of centre pushes them
  early, for a rushing, on-top feel, without nudging every step by hand. A song's
  swing reads the same number it did. Songs now save as format v12. A motion
  lane or XY lane that drives swing in an older song is rescaled on load, so it
  swings as before. A MIDI controller learned to SWING now has straight at its
  centre. (#209)
- **Dirt starts as a blend.** Switching Dirt on in a fresh sound now mixes 40 %
  grit under the dry signal instead of going fully wet. Saved songs and presets
  keep their own MIX. A sound link made earlier with Dirt on at MIX 100 % now
  opens at 40 %. (#208)
- **Louder output.** The app now plays at streaming loudness: a fixed +9 dB at
  the master, before the limiter, puts the demos around −16.5 LUFS (where Apple
  Music and most podcasts sit). The VOL knob reads as before; full volume is
  the calibrated level. With the limiter switched off, a hot song can now clip.
- **A preset no longer moves your volume.** `master.volume` is the player's (and
  the song's), not the sound's: picking a preset while playing keeps the level you
  set. Factory presets carry their level in the synth's LEVEL instead, and a
  preset you saved before keeps its place among yours: its old volume becomes
  its LEVEL (Dirt's LEVEL when its Dirt is on, so the grit is unchanged).
  Factory presets stored by an earlier version are refreshed to the new levels.
- **The factory presets are level-matched.** They used to span more than 30 dB,
  from pluck to wobble; they now sit within a few dB of each other and of the
  demos. The dirty ones (bass, wobble, reese, acid, growl) are turned down with
  Dirt's new LEVEL, so they sound exactly as before, only quieter.
- **The demos are level-matched.** Every demo now plays within about 2 dB of the
  others, around −16.5 LUFS; they used to spread over 12 dB. Six with a few hot
  notes (Bunk, Playing Ground, 1982, Titulaer, Blue Monday, Tosti) lean on the master
  limiter for those peaks; with the limiter off they clip by a dB or two there.
- **Note priority moved beside the MOD wheel.** LAST / LOW / HIGH now stands
  right of MOD above the keyboard, with the other controls you play with while
  holding keys. MIX / FEEL keeps the OFF / ON / LEGATO glide switch on top of
  LEVEL, NOISE, GLIDE and DRIFT, so it stays the height of its neighbours and the
  keyboard still fits a 1080p screen.
- **Smaller FX knobs on mid-size screens.** Dirt's fourth knob made the synth's
  FX rack wider, so to keep it on one row its knobs are 38 px from 1320 to 1409
  px wide (a 1366 px laptop, an iPad Pro 13" in landscape) and 42 px up to 1459
  px.

### Fixed

- **Help & About no longer leaves work running after it closes.** Opened with a
  double click, it kept refreshing its Debug readout twice a second, unseen,
  until the page was reloaded.
- **The Song tab's Record… button lights while its window is open**, as the
  other window buttons do. It still lights while a take is recording behind a
  closed window.
- **A song switched while playing no longer loses its first bar of samples.** A
  demo or project with sampler audio, or a saved song with stored samples, used
  to start before its samples were ready, so a sample due on the first beat
  could stay silent for the whole bar. The new song now starts once its samples
  are in, and the old one plays on until then.
- **Long samples no longer run on into the next song.** When you switch songs,
  any sample still playing from the old one fades out over one bar. Reverb and
  delay tails still ring on into the new song.

## [2.25.0] - 2026-12-10

### Added

- **Sampler steps play their own pitch and slice.** A sampler step now has a
  **Pitch** (±24 semitones, on top of the slot's) and a **Slice**. Cut a slot into
  2–16 equal parts with the new **SLICES** picker on the slot strip, and each step
  picks the part it plays: one slot plays a melody or a re-sequenced break. The
  grid cell shows what it plays (`3 +5`), and the mouse wheel on a cell steps its
  pitch (Shift: an octave). Pads and auditions still play the whole slot. A song
  that uses them saves as format v10; one that doesn't keeps its version (#170).

- **Shortcuts and widgets.** The scope row now ends in a dock of one-tap
  shortcuts — the Transport, Mod and Live FX windows to start with. **+** adds
  more (the XY Pad, Record, Play, a lane mute, a song or a sound), and the pencil
  moves or removes them. A new button in the scope's corner swaps the scope for
  **widgets**: Play, the Transport, Live FX and the Mod Matrix, laid
  out in the scope's space and arranged the same way. Both are remembered on this
  device. A phone keeps the plain scope row: no dock and no widgets (#195).
- **A VU meter on the Equalizer.** Beside the EQ graph, under the shortcuts and as
  wide as them, two bars show the level of the whole mix, left and right, with a
  held peak and red above 0 dB. The graph now ends where the scope does.
- **The Spectrum's dB reads true.** Its scale was the analyser's default range
  relabelled, so a tone read about 16 dB louder than it was. Now 0 dB at the top
  is a full-scale tone, a tone's peak reads its real level, and the bars stand
  lower than before.
- **A sync master can play the other device.** A new **Send notes** switch in the
  Song tab's Sync section (off by default) sends what you play live — the on-screen
  keys, the computer keys and a MIDI keyboard — to the slave, on MIDI channel 1 and
  over the WiFi link. The slave plays it through its own sound, scale and
  arpeggiator; the sequencer stays local. Turning it off, or losing the link,
  lets go of every held note (#169).
- **Render a drum bank into the sampler.** The Drums tab now has the same
  **Import into sampler** row as the Sequencer tab: it plays the bank twice
  through the drum effects and keeps the second bar, so a beat becomes a
  bar-exact, seamless loop in the slot you pick (`drum-A-120bpm`). The drum
  machine is then free for the next pattern (#176).
- **Ducking can follow the kick's velocity.** The Duck effect (synth and sampler)
  has a new **VEL** knob: at 0 every hit pulls the full amount, as before; turned
  up, a soft ghost kick pumps less than an accented one, and a ghost right after
  an accent never cuts the accent's duck short (#177).
- **FX panels can hold more than four knobs.** A panel with more shows four at a
  time, with a small `‹ 1/2 ›` pager by its ON switch. The synth Duck is the first:
  AMT · SRC · VEL · REL on page 1, ATK on page 2.
- **The XY Pad plays from the keyboard.** Tab to the pad and hold the arrow keys:
  left/right sweep X, up/down sweep Y (Shift for fine steps), and letting go
  springs it back like lifting a finger — or leaves it parked with HOLD on (#173).
- **Import a MIDI file.** Song → **Import** (or drag it onto the window) now takes
  a **.mid**. A review lists the parts: pick which play on the synth (they share
  its four tracks and keep the sound you have loaded) and whether channel 10
  plays the drums. It drafts the banks and chains, finds repeated bars, and says
  what it had to drop or approximate to fit sixteen banks before anything
  changes. Undo takes it back like any import (#171). Drum rolls and fast
  repeated notes come in as ratchets. The installed app opens `.mid` files too.
  The review can also swap in the factory sound that the busiest part's GM
  instrument suggests (a bass gets a bass, an organ an organ); keeping the
  current sound stays the default. A file whose tempo changes keeps its changes:
  they come in as `transport.bpm` steps on motion track A.
- MCP: `draft_midi` drafts a song from a `.mid` with the app's own MIDI import
  drafter: the busiest channel and the drums by default, or the channels asked
  for, as an author-dialect song with no sound yet, plus the report of what was
  dropped or approximated. The agent adds the sound and refines it (#171).
- **Mono note priority.** In Mono, letting go of a key while others are still
  held now falls back to one of them instead of going silent, as mono hardware
  does. LAST / LOW / HIGH on the MIX / FEEL panel picks which held key sounds;
  with the envelopes on SINGLE the fallback carries on without a new attack.
  Songs and the arpeggiator play exactly as before (#159).
- **Share a sound as a link or a QR code.** Presets → **Share link** gives a link
  to the sound you are hearing, ready to copy or to scan with a phone. Whoever
  opens it sees the usual import review, and one click imports the sound and
  plays it. AI agents can make these links too (#162).
- **HOLD on the XY Pad.** Turn it on and a sweep stays where you let go
  instead of springing back, so both hands are free to play; turn it off and it
  returns to where it started. Saving while it is parked keeps the sound you
  started from (#172).
- **Custom oscillator waves.** Tap the OSC 1 or OSC 2 title for new wave
  families: NATURAL and DIGITAL bring eight richer shapes, and DRAW plays a wave
  of your own. Draw it by hand, drag its harmonic bars, type a formula or pick a
  ready-made one; it is saved with your sound and travels in songs and share
  links. The new **MORPH** knob fades a shape from a sine, and the mod matrix can
  sweep it. All of them work with sync, FM, ring mod and unison. Three new factory
  presets show them off: **frost**, **aria** and **pipes** (#135).
- **Hold a mute for a drop-out.** Every mute now changes the moment you press
  it, so a drop-out lands on the beat. Tap it and it stays; hold it longer than
  half a second and it springs back when you let go: hold the drums across the
  end of a bar and release on the one. A held mute shows a dashed outline until
  release (#136).
- **A second finger makes a knob fine.** Touch screens have no Shift, so while
  you drag a knob, rest a second finger on it and the drag slows to a third for
  precise moves; lift it and full speed returns. The value never jumps when
  the speed changes, and that now holds for Shift pressed mid-drag too (#136).
- **A sound can bring its own arpeggio.** The arpeggiator's settings are now
  part of the sound: saving a preset keeps them (even with the arp off, as it
  keeps a bypassed effect's), and loading it brings them back. A new factory
  preset, **cascade**, loads armed: hold a chord and it scatters the notes at
  random over two octaves, thrown left and right by a ping-pong echo. A preset
  made without arp settings, which is every factory sound but cascade and every
  preset saved before this, now switches the arp off when picked. Songs keep and
  restore their arp exactly as before (#133).
- **Make sounds with AI.** The Presets window has an **AI Prompt** of its own:
  describe the sound you want, copy the prompt into any AI, and paste the answer
  back. You review it before it joins your presets, and you can ask for a whole
  set at once (#150).

### Changed

- The Sync section's **MIDI in** picker shows only while a MIDI input is
  connected, and **Send notes** only while Master is selected: each appears
  where it does something.
- Turning an FX panel's page slides its knobs like a strip, so you can see
  which knob left and which arrived instead of rereading every label.
- The Duck knobs read **AMT · SRC · VEL · REL · ATK** on both the synth and the
  sampler, so the two match and the knob played least comes last.
- The **AI Prompts** for songs and sounds now explain the Duck, its VEL knob
  included, so an AI can write the sidechain pump.
- The **signal flow** shows what this release added: a drum bank rendering into
  the sampler, Send notes, mono note priority, the sampler's per-step pitch and
  slice, and HOLD on the XY Pad.
- **A load asks before it replaces unsaved work.** Loading a demo, a saved song,
  an imported or pasted file, a shared link or a MIDI file now asks first when
  the song you have open holds changes that are in no saved song or exported
  file. If nothing would be lost, it loads at once as before, so clicking
  through demos never asks. This survives a reload, and the Undo toast still
  follows a load you confirm (#164).
- **Removing a bar from a chain can be undone.** The ✕ on a Song chain now
  shows a toast with **Undo**, which puts the bar back with its transpose,
  keeping anything you added since (#164).
- **The MIXER panel is now MIX / FEEL.** It holds the noise you mix in and the
  controls for how notes play into each other (glide, note priority, drift);
  the oscillator levels were never on it. Only the name changed.
- **Pitch bend moved to P (up) and L (down).** Firefox opens its page search on
  the old keys, `'` and `/`. The new ones are free in every browser and sit in the
  same place on every keyboard layout. Shift + L is still Loop (#142).
- **Lighter on phones and slower computers.** Chords need up to a quarter less
  processing power for the same sound. A moving filter cutoff costs less than
  half of what it did, and SUB, noise and unused modulation cost nothing (#153).
  Drums, samples, EQ and the compressors are a little lighter too (#155).
- **Phones on Medium use a slightly larger audio buffer** against crackling, so
  a key sounds a little later. Choose Strong in Settings to keep the short delay (#153).
- **A smaller header on phones.** SWING, the meter and Mono/Poly moved behind the
  menu button, which leaves more room for the synth (#156).
- **The spec size budget counts rules, not examples** (contributors). A spec's
  40 kB budget now leaves out its scenarios, the whole file may reach 50 kB, and
  a spec can raise its own budget by saying why. Over budget, a spec is split
  along a seam, never rewritten shorter (ADR-032). Details trimmed to fit the old
  count are back, and the storage-key inventory moved out of the architecture
  spec into its own, checked against the code (#189).

### Fixed

- **The public MCP server no longer crashes on a malformed path.** A request
  whose path is no valid URL (`//`, which the proxy makes of `POST /mcp/`)
  ended the server process; it is now answered like any other path. The local
  stdio server also answers every request already sent when its input closes.
  For maintainers: the SDD Stop hook now sees every changed file (it missed the
  first one listed), spec-lint's index checks match whole file names, a release
  can promote a prerelease (`2.25.0-rc.1` → `2.25.0`), and a failed bench or
  `cascade:fingerprint` start no longer leaves a page or vite running.

- **Format and mode switches answer a tap while you hold a chord.** The WAV / MP3
  switches (Song panel, Export, Record), MIDI clock Off / Master / Slave, the
  performance mode, the motion lane's X / Y view and the preset manager's Bank
  and Name-clash choices ignored a tap made while another finger was down. They
  now act on that finger's release, like every other switch. Every segmented row
  is now built by one component (#174).
- **Saved songs keep their samples.** Loading a song you saved used to bring
  its sampler slots back as names waiting for their files. Save now keeps the
  audio in the browser along with the song, Load brings it back, and Delete
  removes it. Importing a project zip keeps its samples with its slot too (#158).
- **Exports run as long as the song plays.** When the motion chain was longer than
  the synth, drum and sampler chains, the export stopped at the end of those and
  cut the rest off. It now renders the length the transport bar shows (#161).
- **Turning a volume knob no longer clicks in Firefox.** The same goes for the master
  volume and the delay's TIME (#155).
- **Sweeping the delay's TIME no longer buzzes in Chrome.** It did with any stereo
  sound, on DIGITAL, TAPE, BBD and SPACE ECHO (#155).
- **A compressor switched back on starts at full level.** It used to pick up the
  gain reduction it was switched off with, so the first hits came in too quiet
  (#151).
- **REVERSE delay echoes keep their place in the stereo field.** A panned sound's
  echo could vanish, or jump to the middle, when the sound ended. In Firefox the
  right side could also drop out when the sound turned stereo. The flanger had
  shorter versions of both (#151).
- **Recording many samples no longer adds up.** Each closed recording session left
  a little audio processing running until the page reloaded (#151).
- **One corrupt audio sample can't silence the instrument.** The compressors and
  filters could stay silent after a single bad value (#151).
- **Motion automation runs smoothly through a loop.** A sweep used to freeze just
  before the loop's end and start the next pass early. It also updates at its full
  rate now, where it used to skip every third frame (#149).
- **Unison chords keep whole notes.** A chord too big for the voices could end up
  with notes missing and others thinned to one detuned voice. Now its last notes
  sound in full (#149).
- **Fill respects muted drum tracks.** Holding Fill used to play them anyway (#149).
- **A preset change no longer leaves a note dull.** With key tracking on, a note
  already on its way could put its voice back on the old cutoff (#149).
- **Sweeping the cutoff follows the note you hear.** With key tracking on, moving
  CUTOFF while a sequence played could jump the filter to the next note's setting
  a moment too early (#157).
- **Volume and tempo changes are no longer lost.** Changing the volume just as the
  sound starts, or the tempo while Tape Stop recovers, used to be undone (#149).
- **The up-down arp starts a new chord cleanly.** It could play the lowest note twice
  (#149).
- **Choke groups and mono slots no longer swallow sampler hits.** A hit could
  silence one that had not played yet, such as the rest of a ratchet. A sample
  with a decay also no longer jumps back to full volume just before it is cut
  (#149).
- **Wi-Fi sync can create a link again.** Going Back in the pairing steps left the
  next link stuck on "Generating link…" (#149).
- **The scope's Wave view is the right way up.** It drew every wave upside down,
  which showed once you could compare it with a wave of your own.
- **Switching windows leaves the pitch wheel alone.** Clicking another window used
  to reset a bend held by a MIDI wheel or Tape Stop. Now it only releases a bend
  held on the computer keyboard (#142).
- **A held chord survives the arp switching.** Turning the arpeggiator off
  while holding a chord, by its switch or by picking a preset without it, used
  to silence the chord until the keys were pressed again. Now the chord keeps
  sounding. Turning the arp on over a held chord arpeggiates it at once instead
  of waiting for the keys to be pressed again (#145).
- **Scrolling the page no longer retunes the sequencer.** A mouse-wheel scroll
  that carried the step grid under a resting pointer used to catch the wheel,
  stop the page and change the pitch of the step underneath, unnoticed. A step,
  a chain chip or the note display now takes the wheel only once you point at
  it, and shows a faint ring when it will; a page scroll passes over untouched
  (#138).
- **Buttons answer while you hold a chord.** On a touch screen, holding notes on
  the keyboard used to leave the mutes, solos, switches, segmented choices, bank
  letters, transport, tabs, folds, menus, the Live FX launchers and the note
  − / + dead to a tap with the other hand. Each now acts on its own finger's
  release, once, whatever else is held (#136).
- **A Live FX momentary holds until the last finger lifts.** A second finger
  landing on a held Fill, Stutter, Drop or Tape Stop and lifting again no longer
  cuts the effect short (#143).

## [2.24.0] - 2026-11-29

### Added

- **DUAL, two filters at once.** In the **SPECIAL** family, inspired by the
  Sherman Filterbank: two multimode filters whose SHAPE becomes **ROUTE**, morphing
  smoothly from one steep low-pass, through a band-pass an octave above and two
  parallel peaks, to a gap between a low-pass and a high-pass. Raise RESO past
  halfway and the output feeds back into itself; push DRIVE and it grinds, both
  before and after the filters, without ever running away. The new factory preset
  **tank** shows it off.
- **COMB, a filter that rings at a pitch.** In the **SPECIAL** family: a short
  delay fed back into itself, so noise turns into a breathy pipe and a bright
  wave into a metallic string. CUTOFF becomes **PITCH** (at C4 with KEYTRK at 100 %
  it plays in tune with the keys, and pitch moves glide), RESO becomes **FDBK**,
  from a shimmer to a long ring that never runs away, and SHAPE becomes **DAMP**,
  from metallic to soft. The new factory preset **breath** shows it off.
- **FORMANT, a talking filter.** The new **SPECIAL** family starts with four
  band-passes tuned to a sung vowel, so the synth says A, E, I, O or U. SHAPE
  becomes **VOWEL** and glides smoothly between them (an LFO on *shape* makes it
  talk), CUTOFF becomes **SHIFT**, moving every formant together (0 is a natural
  voice), and RESO becomes **Q**, from breathy to whistling. The new factory
  preset **vox** shows it off.
- **ACID, a diode-ladder filter.** In the **LADDER** family beside GROWL and
  SCREAM: a 4-pole diode ladder in the manner of the classic acid bass box,
  whose stages pull on one another. It is rounder and darker at low resonance;
  as you raise RESO the bass thins and the resonance squelches, and at the very
  top it sings on its own at the cutoff note. The new factory preset **squelch**
  shows it off.
- **RASP, a raw 2-pole filter.** In the **2-POLE** family beside SVF: a
  Sallen-Key low-pass whose resonance runs through a clipping feedback path, so
  it turns raspy as you push RESO and screams on its own at the very top. Its
  SHAPE knob becomes **HPF**, a high-pass in front of it that turns the pair into
  a nasal band-pass as it meets the cutoff, and DRIVE adds grit without running
  away in level. The new factory preset **rasp** shows it off.
- **SVF, a 2-pole filter.** Pick the **2-POLE** family from the FILTER panel's
  title: a 12 dB state-variable filter in the Oberheim SEM manner, gentler than
  the ladders, with a round resonance that never takes over. Its SHAPE knob
  becomes **MODE**, sweeping low-pass → notch → high-pass, and an LFO on *shape*
  walks the notch through the sound. The new factory preset **hollow** shows it
  off. Switching to or from it on a held note is smooth.
- **A master limiter, LIMIT, on the Song panel beside COMP.** It is the very last
  stage, after the master volume, and it is on from the start. A mix that used to
  hard-clip, at the speakers and in WAV/MP3 exports, now gets a quick, smooth dip
  in level instead, and the meter beside it shows how much. Anything that never
  clipped sounds exactly as before. **DRIVE** pushes the mix into it for loudness;
  **CEIL** sets the highest level that ever comes out (lower it to −1 dB for MP3
  headroom).

### Changed

- **The FILTER panel's title picks a filter family.** It reads FILTER over the
  family, LADDER, and opens like the Delay's type; the switch below shows that
  family's models. GROWL and SCREAM are the LADDER family, and they sound exactly
  as before, sample for sample. To fit the two-line title, every synth panel's
  header is a few pixels taller, so the faceplate rows stay lined up.
- **The FILTER's two models are now called GROWL and SCREAM** (were LADDER and
  POLY). Both are ladder filters, so the old names said little about the
  difference, and POLY read like the MONO / POLY voicing switch beside it. GROWL
  saturates every stage and thins the bass as resonance rises; SCREAM keeps the
  low end and lets the resonance scream over it, and has the SHAPE knob. Only the
  names changed: every preset, song and share link sounds exactly as before.
- **The on-screen keyboard looks more like a real one.** Every key has rounder
  corners; each black key shows its bevel — two sloped sides and a longer front
  catching the light from the top left, meeting on soft diagonal corners; and a
  pressed white key sinks deeper, shaded more on its left than its right.
- **The acid preset is rebuilt on the ACID filter.** One saw sliding between
  tied notes, a low cutoff with a short, deep filter envelope, resonance that
  squelches without whistling, and accents (loud notes) that open and drive the
  filter harder, then overdrive and a dotted-eighth echo. If you have played
  VAST before, your browser kept the old acid: pick **Delete or revert…** in the
  Presets manager to get the new one.
- **The app's start-up download is about 13 kB smaller.** The factory preset
  sounds now load right after start-up instead of with the app. Picking one in
  the first moment waits for them, and if they fail to load, a preset you have
  stored still plays and the Presets manager still opens.
- **The synth and effect panels are screwed to the faceplate**, two small
  Phillips screws each: at the top corners of the synth panels and the bottom
  corners of the effects. The WAH has lost one.
- **The header is screwed on too**, at its two top corners like the synth
  panels, and it still follows you to the top of the page as you scroll. A
  phone's header has no room for screws and does without (#241).

### Fixed

- **The signal-flow map reads cleanly again.** FILTER's model list and MASTER
  VOL's formula stay inside their boxes, also where the map is drawn in Arial
  rather than Segoe UI, and no wire label sits on a block's edge, across the
  dashed voice frame or over another wire: the VCA's `× 0.25`, `×8 voices`, the
  oscillators' `WIDTH · FM · SYNC`, the drum and sampler `TRIG` among them. A
  label on a bus in a narrow gap now reads along the wire.
- **A readout near zero no longer flips between +0 and -0.** Semitone and cent
  knobs (DETUNE, ENV, a drum's TUNE, a sample's PITCH, the pitch bend), the EQ
  graph's hover readout and the scratch rate's pitch now read **0** for any value
  that rounds to zero, with no sign, and a sign only once there is a whole step
  (or a tenth) to show. A knob at 0 reads `0c` where it used to read `+0c`.
- **A compressor switched off no longer leaves its meter showing a reduction.**
  For a moment after the switch the compressor still runs, and its last reading
  could land on the meter after it had been cleared and stay there.

## [2.23.0] - 2026-11-25

### Added

- **Mute each Motion lane on its own.** The XY lane and lanes A–D each have a
  **mute** in their header. A muted lane's knobs go back to where you left them
  while the other lanes keep moving, and the lane stays editable. A mute is a
  parameter like any other, so one lane can switch another on and off as the bar
  plays — point lane A at `motion.t1.mute` in STEP mode. Muting lane A leaves B as
  A left it, and Stop puts every mute back. A lane cannot mute itself; a song that
  asks for that loads with a warning, and the lane's picker shows it dimmed.

- **A vocoder in the sample studio.** The editor's new **Vocoder** tab makes the
  clip talk. Press *Record voice*: the clip plays once to count you in, then again
  while you sing or speak, and the take stops by itself, lined up with the clip.
  A sampler slot can be the voice instead. *Offset* nudges the timing, and
  *Bands*, *Formant*, *Smooth*, *Clarity*, *Sibilance* and *Dry* shape the sound.
  *Audition* first; *Apply* is undoable like every other edit.

- **A signal-flow poster.** `docs/signal-flow-light.svg` and
  `docs/signal-flow-dark.svg` draw every path from a key press to the
  speakers: inputs, notes and clock, the machines, the synth voice and its
  modulation, the drum and sampler channels, the FX rack and the master
  section. The README shows it; `npm run docs:diagram` regenerates it, and
  `npm run release` redraws it with each new version number.
- **Explore the signal flow, in the app.** Help & About → *Explore the signal
  flow* opens the same poster full screen. Pick an area to zoom in and read what
  it does, or press *Next* to follow the signal from the keys to the speakers.
  Drag, scroll or pinch to look around; Escape steps back out. It follows your
  theme (light or dark) and downloads only when you open it.
- **Show in the signal flow.** Every ⓘ help topic about part of the sound —
  the filter, an envelope, the delay, the master compressor and some eighty
  more — has a button that opens the signal-flow map right there, with that
  block ringed.

### Changed

- **Black keys cast a shadow.** The on-screen keyboard's black keys throw a
  soft shadow down and to the right onto the white keys, lit from the top-left
  like the knobs. A pressed key's shadow shrinks, so it looks pushed down. The
  shadow runs right up to the top of the board, and a lit key's glow stays on
  the keys instead of spilling onto the frame around them.

- **Every Motion lane step reads its value.** A step without a value of its own
  used to show a half-height ghost bar whatever the lane was doing. It now fills
  (faded) to the value the lane plays there: the held value in STEP, the ramp in
  SLIDE. Holding or hovering it reads that value too, and the curve line is drawn
  in high contrast so it stands out over the bars on every theme. A set value is
  marked by a short amber bar on the line, and values of 0 and 1 are drawn in
  full instead of half hidden on the step's border.

- **A new app icon.** The knob made way for a little synth studio: two knobs
  and a power LED, a scope with a sine wave, and a few piano keys. It is the
  icon in your browser tab and on your home screen or taskbar, with a version
  shaped for Android's round icons. The link preview card is redrawn around it
  and now reads *G1-J8 WebSynth*.
- **Auditions sound on a muted lane.** Clicking a sampler slot's or a drum
  track's name, or hitting a MIDI pad, now plays even while that lane is muted
  or another lane is soloed. Mute and solo silence the pattern, not what you
  play by hand, as the sequencer's live keys already did.

### Fixed

- **The Sampler's Record a sound button no longer eats a column.** It now ends the
  tab's controls at the right, just above the grid, so on tablets and laptops the
  rows above it use the full width instead of stopping short of it.

- **Playing along no longer cuts your held notes.** Hold a key on a pitch the
  sequencer or the arp has just played, and it used to stop at their next step,
  or when you pressed Stop or the loop wrapped. Each sequenced note is now let go
  once, when its own gate ends, so it only ever stops itself.

- **Two tabs no longer swap their sampler audio.** The sampler clips kept for a
  reload were shared by every tab, so reloading one tab could bring back the
  other tab's sounds under its own sample names, and lose its own. Each tab's
  clips now belong to its own session, like its song, and go when that session
  does. Clips saved before this update are picked up once by the next session
  restored. The Debug panel's **Clear** for sampler clips now clears this tab's
  only.

- **A key held twice keeps sounding until you let go of both.** Two fingers on
  one on-screen key, or a finger and the computer key for the same note, used to
  stop the note at the first release while the key still looked pressed. The arp
  keeps such a key in its pattern the same way. A MIDI keyboard that repeats a
  note-on still ends the note with its one note-off, as before.

- **Shift no longer strands a note on the number row.** Holding 2, 3, 5, 6 or 7
  (the black keys of the upper octave) and then pressing Shift, say for
  Shift+Space, left the note ringing after you let go.

- **The demo you clicked last is the one that loads.** Clicking a second demo
  while the first was still downloading could end with the first one on screen,
  because whichever download finished last won. A demo that is still downloading
  now gives way to any newer choice: another demo, a saved song, an import or New.

- **A full browser storage no longer fails in silence, or stops the app.**
  Saving a song or preset when the browser's storage was full did nothing and
  said nothing. Now Save says so — and a song still downloads as a file, so the
  work is safe. An imported song that could not also be saved says that, instead
  of claiming the import failed. And the app no longer refuses to start after an
  update when storage is full or blocked: the built-in presets still play.

- **Settings from a newer version survive a preset change.** A song or preset
  made in a newer VAST can carry settings this version doesn't know; they ride
  along untouched so nothing is lost when the file goes back. Loading a second
  such preset kept the first one's value for them; it now keeps the latest.

## [2.22.2] - 2026-11-20

### Fixed

- **Busy songs free their synth voices sooner.** A released note kept its voice
  running until its tail was ~-130 dB, far below anything audible, so a dense
  song held the whole pool awake. A voice now rests once its tail is ~-96 dB,
  which sounds the same and costs less. The Wahwhat demo's synth phaser is off,
  lightening its heaviest stretch.

- **The step settings row's labels sit with their own slider.** VELOCITY,
  GATE, PROB, MICRO and BEND hung at the far left of their label space while the
  slider before them ended in a right-aligned readout, so "80% GATE" read as one
  control. A label now takes only the room its word needs and sits against its
  own track; the readout starts at its track and keeps a fixed width, so a
  changing value moves nothing. The spacing falls between the controls.

- **The Song tab's demos start on their own line.** They followed straight on
  from Load, Save, Delete … New, so the demo buttons read as more song actions;
  they now begin on the next line, with a little more space above them.

- **A short gate's note name is readable in every theme.** Past the end of a
  lit step's gate bar, the name printed in the bar's ink on the bare button —
  dark on dark in Classic, Race, Vibrant and High contrast, cream on cream in
  Light and Pastel. The name is now split where the bar ends: the bar's ink
  over the bar, the theme's text colour beyond it. Dark looks as it did.

- **A song copied with ChatGPT's copy button pastes.** That button copies the
  reply's Markdown source, with every bracket escaped as `\[` `\]`, and Paste
  refused it as "incomplete or malformed". The escapes are now undone before the
  song is read, in the Paste box and for a dropped `.json` alike; JSON that was
  fine already is left exactly as it was.

- **The About card shows the actual, up-to-date build version.** A build made
  after a release passed for the release itself; it now reads e.g.
  `2.22.1+7.c09145c` — seven commits past 2.22.1, at commit `c09145c` — with
  `.dirty` added when built from uncommitted changes. A release build still reads
  plain `2.22.1`. The Debug section's report and a failed
  import's copied report open with the same build id, so a pasted report names
  the exact build.

- **FX panel titles share one typeface.** The Dirt and Delay titles, which are
  their TYPE menus (DISTORTION, DIGITAL), were set in the serif while every other
  panel title (WAH, PHASER) is sans; they now match. The small DIRT / DELAY
  legend above them and the menu's options keep the serif.

- **The docs match the code again after the November refactors** (contributors).
  The README's project layout names the new modules (the Engine's param binders,
  the Song panel's session / import-export / demo loader, the sample studio's
  screens, the metronome) and the folders it left out. CLAUDE.md routes to them.
  30 specs that still placed work in the files it moved out of, or named
  functions that no longer exist, are corrected. The sync specs name their
  tuning constants as the code does.

## [2.22.1] - 2026-11-16

### Fixed

- **A recording can no longer be lost by accident.** One click outside the
  recorder, Escape, or the Close button sitting right beside Record threw a take
  away without a word. Clicking outside now does nothing, Escape and ✕ ask before
  discarding anything not yet in a slot or downloaded, and the Close button is gone.
  If you do discard a take, the next Record a sound offers it back.
- **The song can be stopped while you record over it.** Stopping the song meant
  closing the recorder, and so losing the take. The recorder now has the song's
  own Play/Stop in its top bar.
- **Recording in time had nothing to keep time with.** With the song stopped
  there was no tempo to play to, and a take started wherever you happened to press.
  The recorder now has a beat light that blinks on every beat (orange while the song
  plays, amber while it is stopped), a **CLICK** metronome at the song's tempo that
  is never part of an export, and an optional **Count-in** that counts one bar and
  starts the take on the downbeat, so it lines up with your bars for Fit and Chop.
- **The Record screen gave no sign it was recording.** It now shows a live input
  meter with a clip light from the moment it opens, a big button that says what it
  will do, a running timer, a red frame while recording, and the take drawn as it
  comes in. **R** starts and stops. A take stops itself after two minutes rather
  than filling memory.
- **Opening Chop, Fit & Shift or Scratch left almost no room to work.** The editor
  is now a full-screen studio, and its tools are tabs under a waveform that stays in
  view. **Load into** the chosen slot (**Replace** if it already holds a sound) is
  the one big button at the bottom, and its toast offers Undo in case you picked
  the wrong slot.
- **Undo only went back one step.** It now goes back ten edits, Redo goes forward
  again, and Reset can be undone too.
- **The Record a sound button was easy to miss.** It is now a large button at the
  top right of the Sampler tab (the bottom of the header on a phone).
- **Edit sample no longer shows a horizontal scrollbar.** The waveform's right crop
  handle hung a few pixels past the edge, which put a scrollbar under the tools at
  every window size.
- **Saving while playing no longer stores what the motion lanes were doing.** A song
  save, slot, export, share link, project zip, preset save or the session autosave
  taken mid-play captured each automated parameter wherever the sweep happened to be,
  so the reloaded song sounded different. It now stores the value Stop returns to: the
  one you set, including a knob you turned while it played. Playback is not
  interrupted.
- **A held pitch bend is no longer saved.** Saving while the PITCH wheel, the `'`/`/`
  keys, a MIDI bend or a Tape Stop dive held the pitch away from centre produced a
  song that loaded detuned. The live pitch bend is now left out of songs, the session
  autosave and presets, like the expression pedal. Per-note bends on sequencer steps
  are saved as before.
- **Firefox no longer stutters and drops out with FM on a pulse wave.** With OSC 1's
  FM up, OSC 2 on square, and an LFO on PULSE or WIDTH turned up, Firefox's audio
  ran as slow as a tenth of real time and then stopped; turning WIDTH crackled.
  Firefox rebuilds an oscillator's wavetables on its audio thread at every width
  change, which is far more expensive on an FM'd oscillator, and every voice paid
  it, sounding or not. Idle voices now skip those rebuilds. An FM'd pulse with a
  moving width now plays through the sync engine instead, free-running, which
  needs no rebuilds at all, at the same level as before. Above an FM amount of
  about 1, such patches sound a little different, because FM there does not run
  through zero.
- A tab left open across an update no longer offers a **Retry** that can never
  work. If a demo or a dialog fails to load because a newer version has been
  published since the tab opened, it now says so and offers **Reload**. Your
  session is kept. When the new version opens in another tab, the old one shows
  a notice to reload.

## [2.22.0] - 2026-11-08

### Added

- **UI size**, in Settings: zoom the whole interface from 50% to 150% in the
  browser's own zoom steps, remembered on this device. Phones and tablets, which
  have no Ctrl +/−, get the same reflowing zoom a desktop browser has; on a
  desktop it is kept even where the browser forgets its zoom between visits. It
  applies when you let go of the slider, and **Reset** returns to 100%, where
  nothing about the page changes.
- **Rickroll**, a new demo: Never Gonna Give You Up, start to finish. The strings
  and the vocal line were played through the synth and ride in the sampler,
  scoops and vibrato included; bass, keys, brass hits and drums play live.
- A little something for anyone who knows the words.
- **Three new themes**, in Settings. **Classic** is a studio rack in slate and
  onyx, with muted teal for whatever is on. **Jungle** has khaki faceplates in a
  teal and slate canopy: steps light in teal, accents in old rose, ties in olive.
  **Race** is a racing livery: golden orange on ink black, strawberry red
  accents and red cheeks with a golden pinstripe. Each keeps every label readable.

### Changed

- **A new device starts on Auto, and Auto's default is Classic.** Until you pick
  a theme, Settings shows **Auto** as selected: a system asking for more contrast
  gets High contrast, a light scheme gets Light, and anything else gets Classic
  (Auto used to fall back to Dark, and a device that hadn't chosen got Vibrant).
  A theme you picked by name stays as it was; if you picked Auto on a dark
  system, it now shows Classic where it showed Dark.
- The **Theme**, **UI size** and **Performance** headings in Settings are a
  little larger.
- Each theme tile in Settings shows its colours as a strip across the whole tile,
  rather than four small chips in the middle.
- **A clean-up pass** (contributors). 62 code comments that cited the wrong spec
  rule after the switch to named requirements are corrected, and the architecture
  notes list all six audio worklets and the whole StudioApi. The Engine's
  start/resume logic is its own module (`audio/lifecycle.ts`); the scope's maths,
  the Song tab's chain lane and the sample editor's preview player are split out
  of their oversized files. Shared helpers replace duplicated ramps, fixed
  filters, slot labels and preference storage, and dead code is gone.

### Fixed

- **An exported song no longer ends with a stray note.** The first step of the
  song used to sound again just after the last bar, in the tail of every export.
  The transport now stops in that step's place, so the tail is the song's own
  reverb and nothing else. **Import into sampler** had the same stray step at the
  end of its two passes. The clip never contained it, but you heard it, and now
  it doesn't play.
- **Legato ties follow the steps' velocities.** A tied run whose velocities
  rise now swells, as it does under Re-strike, but without re-attacking: the held
  note glides its level (and, with filter VEL up, its brightness) to each step's
  velocity across that step. A tie at an unchanged velocity sounds exactly as
  before. The 1985-2 demo's swells are back.
- Resizing the window (or changing the UI size) no longer logs a "ResizeObserver
  loop completed with undelivered notifications" error in the Debug panel. The
  on-screen keyboard's sizing watched the keyboard itself, whose height it
  changes; it now watches a zero-height strip of the same width.
- **A sampler slot's file can be removed.** Once a slot holds a file, its
  **Load** button becomes **Del**: it takes the file out and leaves the slot's
  steps alone, ready for another sound, and the toast offers **Undo**. It also
  removes the name of a file a song refers to but you don't have, which before
  only **Clear** (which wiped the steps too) or **New song** could do. Clicking
  such a missing file's name now opens the file picker, as its tooltip always
  said it would.
- **Ratchet ticks show on every step in Vibrant and High contrast.** Off the
  beat they were sky blue on a teal step (Vibrant) or yellow on amber (High
  contrast), so only the red beat columns showed them. They, and the bend stroke,
  now draw in white in those two themes, and every theme gives them a thin rim
  so they read on a lit step and on a bare one.
- **The Fullscreen button reads while it is on in every theme.** In Classic,
  Vibrant, Race and High contrast it filled with the accent colour, under an icon
  of the same colour. It now keeps its usual background with a coloured outline
  and icon, as in Dark.
- **A lit step's note name is sharp in themes with dark lettering** (Classic,
  Vibrant, Jungle, Race and High contrast). It carried a black shadow meant for
  light lettering, which only blurred dark letters.
- **Pastel's logo tagline is as wide as the logo above it**, like every other
  theme's. It used to stop well short of the G1-J8 badge on Windows, where `VAST`
  was drawn in Arial Black. `VAST` is now bold in Pastel's narrow lettering, and
  Pastel names a narrow font for each platform.
- **The help no longer tells you New and Load can't be undone** — both show an
  Undo toast. The Render help now gives its real reasons for being greyed out
  (a render already running, an empty bank, or following any external clock —
  MIDI or WiFi), and the mod-wheel help says it drives LFO 1 and is a mod-matrix
  source too.
- **The AI preset guide gives the cutoff its real range** (30..130, not 0..127),
  so an agent no longer writes a cutoff the synth clamps.
- **Space and Delete no longer reach the instrument behind Help & About, the AI
  Prompt or the start screen.** Escape over a confirm raised from the AI Prompt
  closes the confirm, not the prompt underneath it.
- **Loading a huge file into a sampler slot is refused before it is read**, like
  every other file you can open, instead of being read whole into memory first.
- **A sample name from a song file is capped** (120 characters), so an imported
  song can no longer put an endless name across the sampler strip.
- **A broken value can no longer silence or stall the audio**: the parameter bus
  refuses a NaN outright, the clock ignores a NaN phase correction from a sync
  link instead of stopping, and a NaN bank index resolves to bank A.
- **The arpeggiator swings.** At 1/8 and 1/4 it used to play dead straight while
  the sequencer and drums swung; it now runs on exactly the grid a sequencer lane
  at the same rate does, off-beats swung with the rest. At 1/16, or with swing at
  zero, nothing changes.
- **A voice released twice is not cut off early**: the second release now
  replaces the first one's timer instead of leaving it to idle the voice while
  its tail still sounds.
- **The wah rings out before its bypass disconnects it** at high Q, and the fade
  that goes quiet when a backgrounded tab breaks up now starts from the level
  the audio is actually at on Firefox too.
- **Less work at rest**: the filter's poles, the compressor's DC blocker and the
  oscillator sync pair settle to exactly zero on silence instead of decaying
  slowly through tiny numbers that are costly to compute.
- The minus and plus buttons on the note picker, the step settings and the Song
  tab's transpose are drawn icons, so Android can no longer swap them for a
  symbol from another font.

## [2.21.0] - 2026-11-05

### Added

- **summer**, a new factory preset: a mid-70s ARP 2600-style lead. One saw in
  mono, a slow glide on every note and a long spring-and-reverb tail, for slow
  octave leaps as well as solos. LFO 1 is already aimed at pitch, so turning up
  its amount adds vibrato.
- **UI themes**, and a new look by default: **Vibrant** — deep teal faceplates
  between red cheeks, with sky-blue, teal, peach and red accents. The original
  walnut-and-amber look is still there as **Dark**; pick it in Settings to get it
  back. Also new: **Light** (a cream faceplate with dark legends; the screens stay
  dark, like hardware), **Pastel** (painted faceplates on a black chassis, each
  synth section its own colour — oscillators yellow, mixer blue, filter salmon,
  envelopes green, LFOs lilac, effects apricot — with dark legends in a condensed
  face) and **High contrast** (black and white with amber and yellow, flat, every
  label at 7:1 or better; a system set to more contrast gets it until you pick
  something else). **Auto** follows your system's light/dark and high-contrast settings. Pick
  one in the new **Settings** dialog — the header's gauge button, which now
  holds the theme above the Performance tier. The choice is kept per device and
  applied before the page first draws, so a reload never flashes the wrong
  colours.

### Changed

- Groundwork for UI themes: every colour in the app now goes through a named
  theme token, so the themes above can exist. Dark looks exactly as the app
  did. One deliberate exception: a sample that needs reloading is now
  named in the same soft red as the preset wizard's error list (it was a shade
  darker).
- **rhodes** sounds like a suitcase Rhodes now. The amp's "vibrato" is really a
  stereo auto-pan, so LFO 1 pans at 1/8 and LFO 2 adds a light tremolo at 1/16,
  both in time with the song. Playing hard makes it bark: a hard note opens the
  filter further and drives it into saturation, while a soft one stays round. If
  your browser already holds the old factory rhodes, it is kept as-is; put it back
  from the Preset manager to get the new sound.
- The header's top corners are square, so while you scroll and it sticks to the
  top of the window, the page no longer shows through two little notches.

### Fixed

- A sync mode that is selected but not connected yet (the Song tab's
  *armed* Master or Slave) has an easier-to-read label: it used to be faded along
  with its button and was hard to read in the Dark theme.

## [2.20.0] - 2026-11-04

### Added

- **SINGLE trigger for Mono patches, per envelope.** A MULTI | SINGLE switch at the
  top of AMP ENV and of FILTER ENV. On SINGLE, a note played while another key is
  still held lets that envelope carry on instead of starting it again. AMP ENV at
  SINGLE gives a legato line one attack; leave FILTER ENV at MULTI and every note
  still gets its own filter sweep. MULTI, the default, is how every patch has always
  played. Both switches dim while the synth is in POLY, where they do nothing.
- **`npm run bench:perf`**: a performance test that measures the audio thread, not
  just the page: ten fixed scenarios (idle, chords, every effect, the heaviest voice
  path, two demos, the weak tier), each repeated, read from Chrome's audio trace. Save
  a run with `--name` and compare two with `--compare`.

- **ADSR graph in the envelope help.** The ⓘ badges on AMP ENV and FILTER ENV
  now draw your current envelope under the explanation. Attack, Decay and
  Release are marked as times along the bottom, and Sustain as a level, each with
  its value. The FILTER ENV badge also says where the sweep takes the cutoff, in Hz.
- **FOLLOW on the transport.** A Follow button beside Loop keeps the playing bar
  in view, as before. Switch it off to scroll to another part of a long song
  while it plays without being pulled back; switch it on to jump back to the
  playhead. The Song row and the TRANSPORT window share it.
- **Resizable TRANSPORT and XY Pad windows.** Drag the TRANSPORT window's right
  edge to see more bars of a long song, or the XY Pad's bottom-right corner to make
  the pad bigger, up to four times its size, for finer control. Both remember
  their size; double-click the edge or corner to go back to the default.

### Changed

- **A new "Ties" setting in the sequencer's edit row: LEGATO | RE-STRIKE.** LEGATO
  is the fixed tie below, and it is what every song plays from now on. RE-STRIKE is
  the old behaviour: the held voice re-attacks on each tied step, repeated plucks
  with no gap. Blue Monday, Take on Me, Sweet Dreams, Around the World,
  Luftballons, Night Rider and both Ageispolis demos are built on that sound and keep it. **If a
  song you saved relied on it, its tied runs now hold instead of re-plucking: set
  Ties to RE-STRIKE and save it again.**
- **The app now rests while nothing plays.** The scope used to redraw a flat line
  sixty times a second with no sound to show; it now stops once everything is
  still and wakes within a twentieth of a second of the next sound, or the moment
  you touch it. Measured in Chrome, the idle page's main-thread work drops from
  about 3% to 0.3%. The Debug panel's Scope row reads "asleep" while it rests.
- **The synth costs far less while it is not playing.** A voice that has finished
  sounding is now taken off the audio graph until its next note, so the browser stops
  computing it: measured in Chrome, the audio work at rest drops by about two thirds
  (17% to 6% of the budget), one held note by half, and a typical song by about a
  fifth. More headroom on phones and laptops, and less battery while the app sits
  open. Notes start exactly as before.
- The page is about 40% lighter: a dropdown builds its list the first time you
  open it, so the parameter pickers (about 440 entries each) no longer sit in the
  page unseen. Every menu looks and works the same.
- The app starts a little faster (about 40 ms in Chrome, 90 ms in Firefox): the
  three reverbs no longer prepare their impulse response until one is first
  switched on.
- **Tighter panel grids.** The synth panels now sit 5px apart (was 10px, 8px on
  phones) and the FX panels 2px apart, so the faceplate and the effects rack
  read as two distinct sections.
- **SUB / UNI's UNISON and SPREAD knobs are now labelled UNI and SPRD**, so
  their labels no longer run into each other on narrow panels and phones. The
  help topics still spell out unison and spread in full.
- **Specs are lean again** (contributors). `specs/` was cut from 3.1 MB to 2.6 MB:
  version history, post-mortems and copied lists are gone, and dozens of
  statements that no longer matched the code were corrected. `npm run spec:lint`
  now refuses version history in a spec, and warns when a spec or requirement
  outgrows its size budget.

### Fixed

- **Tie now ties.** A tied step used to keep its voice but start the envelopes
  again on the next step, so on a short-decay sound every tied step was a new pluck
  and the filter swept again. A tied run now plays as one note. Tied into a new pitch,
  the note moves there without a new attack, and with glide up it slides. Each track
  is its own line, so that works in Poly too.
- Tone and damping filters no longer add a small resonant bump at their cutoff.
  Dirt's tone, the reverb and chorus darkening, every drum and sampler TONE, the
  sample editor's low/high-pass edits and the DJ filter at rest were set as if
  their resonance were a plain number, which the browser reads in decibels: about
  +1.7 dB just under each cutoff. Through the DJ filter that lifted the top of
  every song slightly (+0.75 dB at 15 kHz); the master is now flat there. DJ
  sweeps and the sampler's RES keep the resonance they had.
- The sample editor's preview no longer clicks at the edges of a selection, or when
  you stop it mid-clip: it fades in and out the way the sampler slot will play it.
- A sampler clip that ends mid-sound (a chopped slice, a cropped recording, a loop
  cut on the beat) no longer clicks when it runs out: it fades to silence over its
  last 5 ms, the way it already faded in over its first.
- Stopping the transport while a sampler clip plays no longer sometimes ticks: the
  clip's short fade-out is timed a moment ahead, like a live note, instead of for
  an instant the audio engine may already have passed.
- In Firefox, a recording now starts when you press Record. It used to start at
  the first sound, dropping any silence before it, because Firefox hands silence
  over as no audio at all and the recorder skipped it.
- A note played on the keyboard, the computer keys or MIDI, and a drum or sampler
  pad tapped by hand, no longer sometimes starts with a click. Each was timed for
  the instant it was played, which the audio engine could already have rendered
  past, so its attack started most of the way up. They now start one audio buffer
  ahead (10 ms in Chrome on a typical Windows setup, less on low-latency devices,
  20 ms in Firefox, which does not report its buffer). Notes clicked more on a
  busy computer, especially right after MONO/POLY or Panic; a sampler pad almost
  always did, since its fade-in is shorter than the gap.
- Switching the filter between LADDER and POLY while a note sounds no longer
  clicks: the two models now crossfade over 5 ms instead of swapping on the spot.
- Moving DRIVE in a jump (a motion lane, the XY Pad, a mod-matrix route) no
  longer clicks: each change glides across one audio block.
- A mod-matrix route from RANDOM no longer clicks on every 16th. The new value
  still steps in, just with the same short slew the LFOs use, so RANDOM into amp
  is a stepped tremolo rather than a click track.
- The LFO's smoothing on AMP, PAN and SHAPE (and every LFO route in the mod
  matrix) no longer overshoots a square or saw step by about 19%.
- The TRANSPORT window no longer leaves empty space beside a song of about
  25–30 bars: the bar strip stays on the controls' line and scrolls, instead of
  dropping to a row of its own in a window still at full width.
- The carets beside the FX titles (DIRT, PHASER, DELAY) are now as tall as the
  capitals beside them, and the DIRT and DELAY carets line up with their tops
  instead of sitting a pixel low.
- The FX panels fit the screen again at widths of about 1360–1400px, such as an
  iPad Pro 13" in landscape, where the DUCK panel ran past the edge. There, the
  effect knobs are a little smaller so all six panels fit on one row.
- The open FX section reads as one piece, like MACHINES and EQUALIZER: the
  effect panels sit right under the FX bar, with no gap and square corners where
  they meet. On narrow screens, where the panels wrap onto several rows, only the
  top row joins the bar.
- **Songs keep importing as the instrument grows.** A song file may now carry up
  to 2048 parameters (was 512). Every save writes every parameter, and the app had
  grown to 437, close to refusing its own songs.
- The floating windows' minimise / restore button draws its − and + as icons,
  like every other control, instead of typed characters that some phones render
  in a different font.

## [2.19.0] - 2026-10-30

### Added

- **Dirt.** The synth and sampler Distortion is now **Dirt**, with a **TYPE**
  menu (on the synth, the panel's title is the menu). Saved songs, presets and
  links are unaffected.
  - **DISTORTION** is the effect as it was.
  - **OVERDRIVE** is softer and warmer. It cleans up when played quieter and
    keeps the bass tight.
  - **FUZZ** is a thick, buzzy wall with scooped mids that sputters as a note
    fades.
  - All three share DRIVE, TONE and MIX. Switching type is click-free, and
    nothing extra runs while DISTORTION is chosen.
- **Delay types.** Every delay (synth, drum machine and sampler) has a **TYPE**
  menu (on the synth, the panel's title is the menu) and a **CHAR** knob.
  - **DIGITAL** is the delay as it was. **PING PONG** bounces the repeats left
    and right. **TAPE** wobbles, saturates and darkens. **BBD** is the murky
    bucket-brigade echo. **SPACE ECHO** is tape with the repeats splashing
    through a spring. **REVERSE** plays each repeat backwards, so it swells
    into the beat.
  - CHAR is each type's character: the stereo width, the tape's wear, the
    BBD's age, the amount of spring, or how smoothly the reversed pieces fade
    into each other. It dims on DIGITAL, which has none.
  - Switching type mid-song lets the old echoes ring out under the new ones.
    The new types are loaded the first time you pick one, so a song that stays
    on DIGITAL costs nothing extra, and they work offline in the installed app.

- **Flanger.** The jet-plane sweep, on the synth and on the sampler.
  - It mixes the sound with a copy delayed by a few milliseconds and sweeps the
    delay, so a comb of notches glides up and down through it: pads, strings and
    arpeggios.
  - Knobs: RATE (which can lock to the tempo, like the phaser's), DEPTH, FB and
    MIX. More feedback makes it ring and whistle without getting louder.
  - It shares the Phaser's panel with the chorus: the menu by the title now
    lists **Phaser · Flanger · Chorus**, in the order the sound passes through
    them.
  - It costs nothing until you switch it on: its audio code is loaded the first
    time you do, and it works offline in the installed app.

- **Chorus.** A Juno-style stereo chorus on the synth and on the sampler.
  - It widens the sound with a slightly detuned copy drifting on each side:
    the classic shimmer for pads, strings and electric pianos.
  - Knobs: RATE, DEPTH, MIX, and MODE. MODE **FREE** uses RATE and DEPTH; **I**,
    **II** and **I+II** are fixed Juno-style settings (slow, faster and deeper, a
    fast shimmer) that take over from those two knobs, which dim while they do.
  - It shares the Phaser's panel with the Flanger. Click the panel's title, or
    the arrow next to it, to open a menu that switches between them; a lit dot
    shows which are on. All can run at once, each with its own settings.
  - A song that only uses the chorus opens with the Chorus panel showing.

- **Oscillator sync.** OSC 2 has a new SYNC switch: **hard** or **soft**.
  - **hard:** every time OSC 1 starts a cycle, OSC 2 jumps back to the start of
    its own.
  - **soft:** the same, but every edge of OSC 2 is rounded off: a darker,
    smoother sync.
  - You still hear OSC 1's note. The SYNC knob, which appears while sync is on,
    changes OSC 2's tone instead of its pitch.
  - Sweep the knob for the classic tearing sync lead. Both LFOs and the mod
    matrix have a new `sync` destination, so the filter envelope can sweep it
    on every note.
  - The jumps sync makes are smoothed, so it stays clean instead of fizzing
    with aliasing, even high on the keyboard.
  - It costs nothing until you switch it on.

- **FM and ring mod.** OSC 1 has two new knobs, FM and RING. Both are off by
  default, so existing sounds are unchanged.
  - **FM** lets OSC 1 drive OSC 2's pitch at audio rate: bells, electric pianos,
    clangs. The knob is the FM depth, and it keeps the same character up and
    down the keyboard and when OSC 2 changes octave. Turn OSC 1's LEVEL down to
    hear only the FM sound.
  - The mod matrix has a new `fm` destination. Route the filter envelope to it
    for a bright attack that mellows.
  - FM keeps working with sync on, for the classic sync-and-FM scream.
  - **RING** mixes in OSC 1 × OSC 2, a metallic, bell-like tone, at its own
    level next to the two oscillators.
  - Neither costs anything while it is at 0.

- **Five new factory presets show off FM, ring mod and sync:**
  - **tines:** an FM electric piano, bright on the strike, mellowing as it rings.
  - **chime:** an FM bell.
  - **growl:** an FM bass.
  - **clang:** ring-mod metal.
  - **tear:** a hard-sync lead whose sync sweeps on every note.

  Turn the FM, RING or SYNC knob to 0 to hear what each one adds.

- **OSC 2 has its own help badge.** OSC 1's help covers the controls both
  oscillators share, plus FM and RING. OSC 2's covers sync.

- **New demo: Take Me On.** Take on Me with a drum-and-bass break laid over its
  drums. The break is cut into its four bars, one per sampler slot, and
  stretched from 170 to 175 BPM without changing its pitch. Sampler banks A to D
  each play one bar, so reordering the sampler chain rearranges the break. It is
  a project bundle, so the break travels inside the file.

- **New demo: Luftballons.** 99 Luftballons at 192 BPM: bass and drums in the
  verse, then four POLY tracks from the chorus on (the bass, brass an octave
  above it, and both notes of the guitar's power chord).

### Changed

- **Startup loads less.** The demos' notes, WiFi sync and the MIDI-clock
  master and slave now load when they are needed rather than at startup:
  about 26 kB less JavaScript before the instrument is ready. Nothing looks or
  works differently: a demo button's tooltip gains its note a moment after the
  page opens.
- **The synth panels line up.** The wave pickers and the filter's LADDER /
  POLY switch now sit on one line at the top of their panels, and OSC 2's sync
  switch, the glide mode and the LFO destination on one line at the bottom. The
  knobs stay centred in between. Each switch used to float at a height set by
  how much else its panel held.
- **The LFO 1 / LFO 2 tabs look like a panel title.** No boxes any more: the
  labels sit on the same line as every other panel title, a dashed divider
  separates them, and the dashed line under the title runs under the tab you
  are *not* on. The lamp on a modulating LFO's tab is unchanged.
- **The glide switch reads OFF / ON / LEGATO.** ALWAYS is now ON. It is the same
  setting, so presets and songs are unaffected.
- **The demo Apex is now called Mono.**
- **A played white key looks pressed down,** as a black key already did: a
  soft shadow on each side makes it sit lower than its neighbours. Two played
  keys side by side read as one pressed span, with no shadow where they meet.
- **Every arrow is twice as big:** the FX, MACHINES and EQUALIZER folds, the
  dropdowns, the lane folds, Clear and Grid. Each grew by the same factor, so a
  big arrow is still bigger than a small one, and nothing around them moved.

### Fixed

- **The delay no longer runs away at high FEEDBACK.** Above about 82%, the
  echoes of a bright sound used to get louder instead of dying away, until they
  howled. The filter that darkens each repeat had a small bump that boosted
  part of the sound a little on every pass. It is now perfectly flat up to where
  it rolls off, so even 95% feedback fades out. The bump was a slight
  brightness, so DIGITAL echoes sound a touch softer around 3 to 4 kHz.

- **Loading one of your own presets no longer changes the song.** A preset is
  only a sound now. Before, saving one stored everything, so loading it later
  put the tempo, the key and the sequencers, drum machine and sampler back to
  how they were when you saved it. Presets saved before still load their sound;
  the song settings in them are ignored.

- Pressing Escape to close the **Clear ▾** menu or a lane's length/rate
  popover no longer also stops the song. Escape is the Panic key, and closing
  either menu used to let it through.
- **Only one menu is open at a time.** Opening a dropdown, the Clear menu, a
  lane's Grid popover or the Phaser/Flanger/Chorus menu now closes whichever menu was
  already open; before, the two stayed open and overlapped. A LEN or RATE list
  inside the Grid popover still opens without closing it, and closes along with
  it. Escape closes the list first and the popover on a second press.

- **A preset no longer inherits settings from the sound before it.** Loading
  `basic` after a synced or FM sound used to keep OSC 2 synced or the FM
  playing, and the same went for pulse width and any mod-matrix route. A preset
  you saved before a setting existed also took that setting from whatever was
  loaded before it. Loading a preset now starts every sound setting it doesn't
  mention from its default, so it sounds the way it did when it was saved. The
  key and the master compressor are left as they are. Factory presets saved by
  an older version are also brought up to date on the next start, unless you
  edited them.

- **The LFO help no longer says the two LFOs need different destinations.**
  That rule went when the mod matrix arrived: both may point at one
  destination, and they add up. The mod-wheel help now lists every destination
  it deepens, filter shape and sync included.

- **Switches no longer spill out of their panel.** On screens from 1281 to about
  1520 pixels wide, and on phones, the glide switch stuck out past the MIXER
  panel's edges, and at 1281 pixels the sync switch and wave pickers crowded
  their panel's edges too. Where a panel is narrow, its switches now tighten up
  to fit.

- **The faceplate no longer wiggles.** With the scope dragged to its full height
  on a screen just too short for it (1920×1080 in fullscreen with Machines
  folded, for one), the keyboard grew and shrank by a pixel every frame and the
  page scrollbar flickered on and off. The keyboard now holds still. In that
  layout a scrollbar stays put; drag the scope one step smaller to lose it.

## [2.18.0] - 2026-10-24

### Added

- **Read about the demos on a phone or tablet.** Each demo's tempo, length and
  notes used to appear only as a tooltip on hover, so a touch screen never showed
  them. A new **demo library** window lists every demo with its notes and a Load
  button; long notes show their first line, and **More** unfolds the rest. Open
  it with the **ⓘ** that now sits next to the demo you loaded (that demo's notes
  open in full), or switch on the info badges and tap the one on **Demos:** to
  read about every demo without loading any of them.
- **New demos: Ageispolis.** **Ageispolis-1** and **Ageispolis-2** are a sync
  pair: load one on each of two devices, pair them over WiFi sync or MIDI and
  press Play on either. One half carries the melody and chords, the other the
  bass, strings and an 808 kit, and each also plays on its own. **Ageispolis**
  is the pair in one file for a single device: Ageispolis-1 recorded into a
  sampler slot of Ageispolis-2, arranged and mixed with motion lanes over 64
  bars.

### Fixed

- **The playhead lights up when you hear the step, not before.** The lit step on
  every grid, the bar ruler, the transport readout and the Play button's beat
  blink all ran up to a tenth of a second ahead of the sound.
- **Loading a song or preset while playing no longer brings old values back on
  Stop.** With the motion lane automating a knob, stopping restored that knob to
  where it was *before* the load, so the previous song's sound leaked into the
  new one (and into it when saved). Stop now returns to the loaded value, or to
  wherever you last turned the knob.
- **MIDI clock out stays locked after you jump the playhead.** Clicking a
  different step on the ruler while playing could drop or double a 16th's worth
  of clock, leaving hardware synced to VAST a 16th early or late until you
  stopped. Starting from an odd step also sent no clock for the first 16th.
- **MIDI notes no longer hang when a keyboard is unplugged, or when you change
  the MIDI input channel while holding a key.** Unplugging also lifts that
  keyboard's sustain pedal and re-centres its pitch bend, and a pedal or bend
  held through a channel change is still released.
- **Holding two computer keys that play the same note no longer cuts it when you
  let go of one.** `,` and `Q` are both the top C, and an octave change can line
  up others.
- **The arpeggiator stays inside the playable range.** High notes with several
  octaves selected used to schedule pitches far beyond the top of the keyboard.
  Those octaves are now skipped.
- **The drum CHOKE switch now really cuts the open hat.** A closed hat faded the
  open hat out, then let its tail straight back in 10 ms later, so the choke
  barely changed anything. Demos with CHOKE on (Neon, Maison, Kutmuziek and
  others) now have tighter hats. It also works again on a track whose drum model
  you changed.
- **Stopping the transport during Render no longer leaves it stuck.** Esc, Panic
  or a media key mid-render left the button on *Rendering…* until a reload. The
  render now stops cleanly and Render works again straight away.
- **Stopping the transport during Export Song ends the export.** It used to keep
  recording forever in the background and block every later export. It now
  stops, saves nothing, and the dialog says so.
- **A second finger no longer grabs the knob you are turning.** On a touch screen,
  playing the keyboard or touching anything else while turning a knob, the pitch
  or mod strip, the EQ curve or a step slider could jump the control or end your
  drag. If the system swallows a finger's release, the control is not left
  stuck: the next touch takes it over.
- **New and Clear chain reset the slot transpose.** A song that started a fourth
  up stayed a fourth up after New, or after clearing the Sequencer chain.
- **Autosave catches every edit.** Changes to a motion extra track, adding a
  bank, copying into a bank you are not editing and changing a slot's transpose
  were not saved if you closed the tab right after.
- **Loading a song no longer blips the Mod Matrix.** For a moment during a load, a
  route could drive its old destination at its new depth.
- **Dvorak: the key that types F plays its note.** It held a drum fill instead.
  On Dvorak the fill is now the key that types U, which sits where F does on
  QWERTY, and the shortcut list in About labels it U.
- **A note held while you click into a text field is released.** Letting go of
  the key inside the field used to leave the note hanging.
- **Mod Matrix: an unused row's destination list is readable again.** Opening the
  destination picker on a row with nothing routed (LFO 2 out of the box) showed a
  see-through option list with the next row's picker bleeding through it. The row
  still fades to show it is unused, but the open list is now solid.
- **The fullscreen button knows when the app is already fullscreen.** The
  installed Android app opens fullscreen, but the button showed it as off and
  took two taps to leave. It now lights up whenever the window is fullscreen,
  including a desktop F11, and in the app one tap leaves. Fullscreen you entered
  with F11 still belongs to the browser, so press F11 or Esc to leave it.

## [2.17.1] - 2026-10-13

### Fixed

- **The master volume knob shows the real level.** It displayed half the actual
  cut: the default read −1.9 dB while playing at −3.9 dB, and halfway read −6 dB
  while playing at −12 dB. The sound does not change, only the number.
- **FILTER ENV's knobs no longer overlap on a phone.** Below 500px the five
  knobs (A, D, S, R, VEL) were squeezed onto one row too narrow for their dials.
  They now sit like the five dots on a die, as on a wide monitor: A · D on top,
  S · R below, and VEL in the middle. Knobs are also a little smaller on
  screens 720px wide and narrower, so the panels crowd less.
- **A long preset or song name no longer pushes the app off-screen.** The
  header's preset selector grew to fit the whole name, so a name of about 20
  characters at 1280px made the header wider than the window. Panic, the volume
  knob and the MIXER column were cut off at the right edge, with no way to
  scroll to them. The selector is now at most 240px wide and gives up width
  before anything else does, shrinking toward 120px when the header is tight.
  A name that doesn't fit ends in "…", and hovering shows it in full.
- **Song, preset and bank names are capped at 50 characters.** Before, a name
  could be any length. Now both Save prompts stop at 50 characters, and a longer
  name in an imported song, preset or bank (file, project zip, share link,
  paste or drag-and-drop) is shortened rather than refused. If two presets in a
  bank end up with the same name once shortened, the first is kept and the
  import shows a warning. Presets already saved under a longer name keep it,
  and the header shows it shortened. The song and preset format guide states
  the limit.
- **The header logo no longer breaks onto two lines.** When the header was
  short of room, the tagline under VAST G1-J8 could wrap onto a second line.
  The header logo never wraps and has even spacing either side of the
  divider. On screens narrower than 1680px it is now 60% of its former size;
  wider screens keep the full-size logo, as do the About and start screens.
- **The time-signature dropdown is narrower.** It is 70px instead of 80px,
  which gives the rest of the header 10px back. "12/8" still fits.

## [2.17.0] - 2026-10-11

### Added

- **Extra note in the key.** The KEY tab has an *Extra note* dropdown next to
  Scale: blue b5, blue b3, b7, maj 7 or bebop. The scale filter lets that one
  note through as written, so a song with a blue note can be set to its real key
  (*1979* is E dorian with a blue b5). It is a passing tone, not a scale degree:
  chords are still built from the scale, and chord memory plays it alone. Bebop
  picks the added note that fits the scale (#5 in major, major 7 in mixolydian
  and minor, major 3 in dorian). The note shows in its own blue on the key map
  and the keyboard, and SNAP keeps it.
- **More chord voicings.** Chord memory and the chord writer add sus2, 6th, add9
  and 9th. A 9th is voiced root-3rd-7th-9th, so no chord is more than four notes.
- **`read_midi` MCP tool.** An agent can now read a `.mid` file instead of
  guessing at a song. It returns the tempo and meter, each channel's GM
  instrument, range and polyphony, the coarsest grid every note lands on (with
  the `seq.rate`/`seq.len` that fits it, so eighth-note material is two bars per
  bank), which bars repeat, and a bar-by-bar step listing, a window at a time.
  Channel 10 is mapped to the drum machine's tracks. It is on the hosted
  endpoint too (send the file as `base64`); the local server also takes a `path`.
  The parser is pure and bounded (`src/state/midi-file.ts`), so the app can use it
  later.
- **Eleanor Rigby demo pair.** *Eleanor Rigby-1* (cello, viola and the voice) and
  *Eleanor Rigby-2* (the violins' stabs with a pizzicato bass) play together on
  two devices paired over WiFi sync or MIDI, and each is complete on its own. Both carry
  the tune; in the last chorus device 2 takes the "Ah, look at all the lonely
  people" line against device 1's chorus.
- **Radio Ga Ga demo.** A project bundle built from the song's outro, looping 24
  bars: twelve of just the drum machine and the sixteenth-note synth pulse, then
  the band comes in. Piano, bass, Rhodes, strings, guitar and the cymbals were each
  played through the synth with their own patch and recorded into a sampler
  slot, so six sampled parts play alongside the live synth and drums. The whole
  progression in the second half is one sequencer bank, transposed bar by bar.

### Changed

- **AI-written songs aim for a finished track.** The song guide behind the ✨ AI
  Prompt and the MCP `get_song_format` used to tell an agent that a complete song
  is under 80 lines, and songs came back as one bar looping. It now asks for a
  song with form (an intro, a build, a contrasting section, an ending), fits the
  length to the style rather than to a size, shows a worked 64-bar arrangement,
  and explains how to spend the banks on variations, fills and layers. It still
  tells an agent never to give up or cut the file off.
- **The key is in the AI song guide.** Agents now know what `scale.root`,
  `scale.type`, `scale.extra` and `chord.voicing` do, including that the key
  snaps the song's own notes, so a song is set to the key its notes are in.
- **The Export and Preset dialogs share one set of rows.** They look as before,
  except that the Export dialog's Song/Project rows now outline on hover, like
  the Preset manager's.
- **1979 is now in its key.** The demo is set to E dorian with the blue b5, so
  the Key tab names its key and the B flat in the bass walk-down still plays.
- **1985-1 and 1985-2 are now a Crockett's Theme pair.** Like the Eleanor Rigby
  pair, they play together on two devices paired over WiFi sync or MIDI, and each is
  complete on its own. Both carry the lead. *1985-1* has the octave bass, the
  bridge guitar and its drum kit. *1985-2* has newly written strings, struck on
  the beat and held, over its percussion, which is extended to cover the whole
  song.

### Fixed

- **Two-bar patterns stay in order on every song loop.** A lane whose pattern
  spans whole bars (16 steps at 1/8 is two bars) played its halves swapped on
  every other pass when the chain length was not a multiple of the pattern's
  bars, e.g. a 73-bar song of two-bar pages. Such a lane now restarts with its
  chain; polyrhythmic lanes (a 12-step lane in 4/4) keep drifting as before.
- **Play offline shows the real download size.** The About card's size was what
  the browser had not cached yet, unlabeled, so it read as a too-small total
  (2.3 MB for a 6.1 MB copy). It now shows the total, plus "still to download"
  when part of it is already on the device.
- **An oversized song or project is refused before it is read.** Only a dropped
  file was checked against the size limit (8 MB for a song, 256 MB for a
  project) before loading; one chosen with Import, or opened from the operating
  system into the installed app, was read into memory in full first. All three
  now check the file's size first and refuse it without reading it, and so does
  the preset manager's Import.
- **Mono samples stay mono in a project export.** Every sampler clip was written
  as a stereo WAV or MP3, so a mono sample took twice the space it needed — and
  the device's own sample store did the same, so a mono sample came back from a
  reload as stereo. A clip whose two channels are identical is now written as one
  channel, both in an exported project and on the device; it sounds exactly the
  same. A project of mono samples exports at about half the size.

## [2.16.0] - 2026-10-02

### Added

- **Per-note pitch bend in the sequencer.** Each step in the sequencer's edit
  row has a **Bend** slider (up to an octave either way) and a **Scoop / Fall**
  choice. A scoop starts away from the note and slides onto it; a fall starts
  on the note and bends away, then stays there. The bend takes the first half of
  the step's gate, moves only that note (Poly chords included), and plays again
  on every ratchet hit. A bent step shows a small rising or falling stroke in
  its corner. Bends are saved in songs, share links and project zips.
- **Up to sixteen pattern banks per machine (A–P).** The bank bar's **+** now
  keeps going past H to I, J … P. The extra banks are still optional and per
  machine, so a song that doesn't use them is unchanged. On a narrow screen the
  bank bar and the Song tab's chain palette wrap onto a second line instead of
  scrolling sideways. Songs now save as format **v9**, so an older version of
  the app reports a newer song instead of calling the file broken. The JSON
  schemas, `llms.txt`, the AI Prompt and the MCP song guide describe both the
  bends and the new bank range.
- **Keyboard control for the drum and sampler grids.** Tab into a grid, move
  with the arrow keys and press Enter to toggle a step. Space still plays and
  stops.
- **Drag and drop to import.** Drop a song, project zip or preset file onto the
  window to import it. Dropping a file no longer makes the browser leave the
  app.
- **Clear ▾ can shift a bank.** The menu on the sequencer, drum and sampler
  grids can shift the bank one step left or right. The pattern wraps around
  within the bar, every step keeps its settings, and one Undo puts it back.
- **Chord inversions.** The sequencer's chord writer has an **Inversion** picker
  (Root, 1st, 2nd, 3rd), so a written progression can move smoothly instead of
  jumping the whole chord at every change.
- **More MIDI: the sampler on channel 10, expression, aftertouch and an input
  channel.** Pads from C1 (note 36) on channel 10 trigger sampler slots 1–8 with
  their velocity, and never the synth. **CC11** (expression pedal) rides inside
  the master volume, and is never saved into a song or preset, so a pedal left
  heel-down cannot make a song load silent. **Channel aftertouch** drives the
  mod wheel destination (the larger of the two wins). The Song tab's Sync
  section has a **MIDI in** picker to choose which channel plays the synth
  (Omni by default).
- **Delete saved songs and presets.** The Song panel has a **Delete** button for
  the selected saved song, and **Presets → Delete or revert…** removes a preset
  you saved or puts an edited factory preset back. Neither changes what you are
  hearing.
- **A level meter in the Record window**, beside the timer, so you can see that
  sound is actually reaching the recording. It turns red if the take clips.
- **Shortcuts for the song transport.** **Shift+L** turns Loop on and off, and
  **Shift+Space** pauses and continues (Space is still Play/Stop).
- **Error reports without a console.** About ▸ Debug has an **Errors** row
  showing the app's last uncaught errors, and Copy report lists them, so a
  problem on a phone can be reported. On devices that can share, a **Share
  report** button sends the report straight to another app.

### Changed

- **The scope's Wave view holds a steady note still** instead of letting it
  drift sideways. Very low notes still drift, as before.
- **Offline "not downloaded yet" messages say how to avoid it next time:**
  About → Play offline. About ▸ Debug shows whether this device has an offline
  copy.
- **The on-screen keyboard adds octaves on wide screens** instead of stretching
  its keys: 4 octaves on a 3440-wide ultrawide, 6 (C1–B6) on 5120. Screens up
  to 2560 and phones are unchanged.
- **Very wide screens lay out the synth panels evenly.** Above 2560px the panels
  spread their knobs evenly and lay each group on one row (FILTER from 3200px),
  instead of mixing tight clusters with 2×2 and 3×2 blocks. 2560 and below are
  unchanged.
- **The keyboard's keys keep their shape.** They stay between 1.6× and 4.5× as
  tall as they are wide, so folding panels no longer stretches them into long
  piano keys. The height they can't use goes to the scope; the scope grip now
  sets the scope's minimum height.
- **A faster start.** The app downloads about 27 kB less before it starts: the
  Export, Paste, AI Prompt and Performance dialogs now load the first time you
  open them, and are fetched in the background afterwards so they still work
  offline.
- **The help pages and the About shortcut list cover this release's
  additions**, and the help no longer undercounts the factory sounds.

### Fixed

- **The Song panel is laid out as designed in the installed app.** Its sections
  sat closer together and the Stutter size buttons were wider than intended,
  because the published build loaded two stylesheets in a different order than
  development did. Every stylesheet now has a fixed place in the cascade, so the
  order they load in no longer matters.
- **A sequencer track's mute button no longer jumps to full size while you press
  it.**
- **A background tab keeps its groove.** When a backgrounded tab comes back
  mid-song, the first step after the restart keeps its early micro-timing
  instead of snapping to the beat.
- **Editing a chain mid-song keeps your place.** A transpose nudge, adding a
  bank or rest, moving or removing a bar now leaves the lane on the bar it was
  playing, instead of sending it back to its first bar; removing the playing bar
  moves on to the next one.
- **WiFi pairing offline.** If the QR decoder couldn't be downloaded, pressing
  Scan QR left the camera on and said "Camera unavailable". The camera now stays
  off, and the message says the decoder didn't download.
- **A failed project export says so** in an "Export failed" message, instead of
  silently downloading nothing.

### Security

- **No inline styles in the Content Security Policy.** `style-src
  'unsafe-inline'` is gone from the shipped build, which closes off CSS
  injection if markup were ever injected.
- **A WiFi pairing code is checked** to really be a connection description
  before it reaches the browser's WebRTC stack.
- **A `#songUrl=` download stops at the 8 MB song limit.** Before, a server that
  left out its size header could make the tab hold everything it sent before
  the limit was checked.

## [2.15.0] - 2026-09-26

### Added

- **Three new demo songs: `Around the World`, `Blue Monday` and `Sweet
  Dreams`.** `Around the World` replaces the older `Around` demo — its four
  sequencer tracks are the song's four instruments, with motion lanes on the
  track mutes carrying the whole arrangement. `Blue Monday` lets the drum
  machine carry the breaks over bars where the sequencer rests, and `Sweet
  Dreams` runs the sequencer at 1/8 so every bank holds two bars.
- **A PAN knob on every sequencer track**, beside its mute, so the four tracks
  spread across the stereo field instead of stacking in the middle. Centre is the
  default and changes nothing: a song that never pans keeps the graph, the mono
  insert chain and the CPU it has always had, because the per-voice panners are
  *disconnected* rather than merely centred until a track leaves the middle.
  Panning is constant power — a track does not get louder as you move it — and
  the knob is live over a held note. The bus auto-pan still sweeps the whole
  picture over the top. Old songs, presets and share links are unaffected and the
  song format is unchanged.
- **Every knob works from the keyboard.** Tab onto a knob and turn it with the
  arrow keys — Shift for fine steps, Page Up/Down for big ones, Home/End for the
  ends of the range, Delete to reset it to the preset's value. Screen readers
  now announce each knob by name, with its value exactly as it is displayed.

### Changed

- **The computer-keyboard octave shift moved to `-` and `=`** (the two keys
  right of 0, or the numpad's `-` and `+`). The arrow keys now belong to
  whatever knob or list has focus. Shift + arrows still move the playhead a
  bar.

### Fixed

- **A key held while the arpeggiator switches on no longer rings forever.** Its
  release was ignored once the arp took over the keyboard, so the note kept
  sounding until Panic — whether the arp came on from its switch, a preset or
  song, or a motion lane.
- **Starting an export during a render to the sampler no longer breaks the
  sequencer until you reload.** The export stopped the render halfway, which
  left the sequencer's settings changed and seeking, Loop and the Render button
  locked. Export and Record now wait for the render and say so while it runs.
- **A failed MP3 save no longer loses your take.** If the MP3 encoder can't load
  (offline, before it was ever downloaded), the take stays in the Record window
  with the reason, so you can retry or save it as WAV. A failed song export now
  says it failed instead of "Done — check your downloads."
- **Discarding a take just as you stop it keeps it discarded.**
- **Scrolling a note or a bar's transpose on a touchpad moves it a semitone or
  so, not thirty.** The chain chips and the sequencer's steps moved one semitone
  per scroll *event*; a touchpad sends dozens per swipe, so a gentle swipe sent
  the value straight to its limit. They now move by scroll distance — one mouse
  notch is still exactly one semitone.
- **FIT's Undo no longer overwrites a sample you loaded since.** Loading a new
  file into a slot while the FIT toast was still up, then pressing Undo, put the
  old clip back under the new file's name.
- **The last file you pick into a sampler slot is the one it keeps**, even if an
  earlier, larger file finishes decoding after it.
- **Closing the sample recorder just as a take finishes no longer leaves its
  editor running invisibly** in the background.
- **Pressing Escape to close a dropdown no longer stops the song.** It closed
  the menu and then also triggered Panic, stopping the transport and silencing
  every note.
- **Escape closes the dialog on top.** With a confirmation open over another
  window (asking to delete a preset in the preset manager, say), Escape closed
  the window underneath and left the confirmation standing — and its OK still
  did the deed.
- **Keyboard shortcuts stay quiet while a dialog is open.** Behind an open
  dialog, Delete cleared the selected step, Space started or stopped the song
  instead of pressing the dialog's button, and the letter keys played notes.

- **Switching the synth reverb on no longer turns the dry synth up by 3 dB.**
  `synthPan` received one channel with the reverb bypassed and two with it on,
  and a StereoPanner treats those differently — so the whole synth channel ran
  3.01 dB quiet whenever the reverb was off, and the auto-pan changed law with
  it. Its input is now always stereo. Three demos run with the synth reverb off
  (`1983`, `Bunk`, `Run Away`) and get that 3 dB back; `Bunk`, which also
  auto-pans, changes the character of its sweep.
- **A sequencer tie into a different note no longer leaves the first note
  ringing forever.** In poly voicing (the default) the tied note kept its own
  voice while the next note took another, and nothing ever released it — not
  the next step, not Stop, not a seek — so a looping pattern piled up droning
  voices until Panic. The tied note now ends as the next note starts. A tie
  into the same note, and every tie in mono, sounds exactly as before.
- **The phaser sweeps its whole range again, instead of stalling at the
  bottom.** Its sweep was measured in plain hertz, so the lower stages were
  pushed below 0 Hz and sat there, doing nothing, for up to a third of every
  cycle — a fifth of it even at the synth phaser's default depth. It now sweeps
  in musical intervals, as the wah already does. The top of every sweep is
  exactly where it was; only the bottom moves up. Songs that use the phaser —
  most noticeably `Gankogui`, `Neon` and `apex-twin` — sweep more evenly and a
  touch quieter.
- **Motion slides stay smooth with swing on.** A sliding motion lane used to
  jitter back and forth every 16th under swing — the automated value stepped
  back on each late off-beat and leapt ahead on the next beat — so a filter
  sweep came out as a stepped sawtooth instead of a line. The sweep now follows
  the swung groove continuously, and a stepped anchor on an off-beat still lands
  with its swung note. Nine demos swing a sliding lane and are affected, most of
  all `Nocturne` and `Bunk`; songs without swing are unchanged.
- **Letting go of Tape Stop early no longer lurches the tempo down first.** The
  recovery always restarted from the slowest speed, so releasing before the
  stop had finished dropped the tempo to a crawl for an instant before winding
  back up — and pressing again mid-recovery snapped back to full speed. Both now
  carry on from wherever the tape had got to. Tape Stop also finishes when the
  tab is in the background: switching away mid-gesture used to freeze the tempo
  and pitch wherever they were until you came back.
- **A synced slave stays in step when the master loops or jumps.** Each loop
  wrap or scrub on the master used to restart the slave a little early, and
  after a few wraps it settled a whole 16th ahead and stayed there. A slave that
  is already following now jumps along in place, exactly on the master's beat,
  over both MIDI and WiFi. Following a hardware MIDI master is tighter too: the
  slave now starts on the master's first clock pulse, where it used to start
  50 ms late and stay about 40 ms behind for the whole song.
- **Motion bank switches and rest bars land on time at fast tempos.** Above
  about 150 BPM a motion lane could switch to the next bank, or fall silent for
  a rest bar, slightly before the bar line — up to ~60 ms early at 400 BPM.

## [2.14.1] - 2026-09-22

### Fixed

- **A cancelled touch no longer writes a step.** On the seq, drum and sampler
  grids, a press the OS took away — a notification pull-down, an edge-swipe
  back, palm rejection — was treated as a release and toggled the step you were
  touching. It now writes nothing.
- **Pitch bend releases when the window loses focus.** Holding `'` or `/` and
  switching away left the synth bent, because the key-up never arrived; the bend
  springs back with the held notes now.
- **Glide starts from the note you are leaving.** On Firefox a portamento slid
  from whatever pitch was last set outright — often the oscillator's 440 Hz —
  rather than from the note in flight. Chromium was always correct; this makes
  the two agree.
- **Mono no longer cuts the note you are holding.** With voicing set to mono,
  letting go of an *older* key stopped the newer note that was actually
  sounding.
- **The arpeggiator survives a key released mid-bounce.** On the up-down
  pattern, releasing keys while the pattern was out near the top of its range
  dropped a note and logged an error.
- **"All buttons in" engages when you click it.** The drum compressor's ratio
  was smoothed like a knob, so selecting ALL took about a third of a second to
  arrive and passed through ratios the control does not offer.
- **Stopping the transport cuts samples cleanly on Firefox**, and no longer
  extends a one-shot that was already being cut.
- **The sample editor stops leaking.** Every open of "Record a sound" / "Edit
  sample" left fourteen listeners behind on every click and keystroke in the app.
  Same fix for the audio-export dialog.
- **The XY Pad springs back when its window closes.** Two-finger scrolling the
  pad and then closing the window left both assigned parameters stuck at the
  swept value.
- **A song or preset called "index" no longer hides your saved list.** The name
  collided with the index of saved names, so saving one emptied the list; the
  songs themselves were never deleted.
- **The song-format guide no longer misinforms AI tools.** It told them the app
  prevents the two LFOs sharing a destination — a rule removed some versions
  ago. That text is what the hosted MCP connector serves, so songs were being
  written around a restriction that no longer exists.
- **A throwing subscriber can no longer wedge the transport.** Play, Stop and
  seek now isolate their listeners the way the tick already did — previously a
  failure during Play could leave the transport believing it was running with
  nothing driving it.

### Performance

- **The compressor costs ~2.6× less per sample.** Its two per-sample decibel
  conversions were ~61% of the whole processor; they are the same arithmetic
  written a faster way, and produce bit-identical output. You pay this whenever
  either compressor is switched on.
- **Auditioning a sample no longer re-scans it 60 times a second.** The sample
  editor recomputed the entire waveform every animation frame just to move the
  playhead — about 17% of a frame's budget for a 10-second clip and over half of
  it for a 30-second one.
- **Scrolling with the ⓘ badges on is ~2.4× cheaper.** Positioning the 86 badges
  forced the browser to recompute layout once per badge instead of once in total.
- **Recording allocates nothing per batch on the audio thread**, where a pause
  for garbage collection is a dropout rather than a hitch.

### Security

- **Reserved keys are refused on every import path.** `__proto__` and friends
  were rejected on some payload shapes and not others; motion cells and every
  preset path were among the gaps. A preset's parameter map is now size-bounded
  like a song's.

## [2.14.0] - 2026-09-19

### Added

- **Four Motion lanes instead of two.** Under the Motion tab's XY lane there are
  now **four** single-parameter lanes (A–D) rather than two, so one bank can
  move up to six parameters — or four with the **XY Pad left free to play live**,
  which is the whole reason the lanes exist: automating through the XY lane is
  what costs you the pad. An **empty lane arrives folded** to its header row, so
  four lanes take no more height than the two used to. Picking a parameter opens
  a lane, and so does the caret beside its letter; clearing the parameter leaves
  it open, and the caret remembers what you chose. Songs written before this keep
  loading unchanged, and a song that uses only lanes A and B still exports
  byte-for-byte as it did — only a song that reaches for C or D writes anything
  new. The song format stays at version 8.
- **AI-written songs are steered to the Motion lanes.** `llms.txt`, the published
  JSON Schemas and the AI Prompt's format guide now tell an agent to automate
  through `motionTracks` and to leave the XY lane alone unless the song really
  wants a recorded pad move — so a generated song arrives with the XY Pad still
  playable.
- **Up to eight pattern banks per machine.** The Sequencer, Drum machine,
  Sampler and Motion sequencer each still start with four banks (A–D), and a
  **+** at the end of the bank bar adds a fifth, then a sixth, seventh and
  eighth (A–H). Each machine counts its own — growing the Sequencer leaves the
  Drums at four — and every new bank is empty, so nothing you already have
  changes. A **−** beside it removes the highest bank again, and stays greyed
  out (saying why) while that bank still holds steps or is used in a Song chain.
  Grown banks appear in the Song tab's chain palette like any other, and save,
  export and share links carry them. Songs written before this keep loading and
  sounding exactly as they did, and a four-bank song's pattern data still exports
  byte-for-byte as it used to — only the format version stamped on it moves.

### Changed

- **The phone's Pause button pauses the song.** On Android, the Pause button in
  the notification and on the lock screen used to stop everything, so pressing
  Play again started from the top. It now pauses the way the TRANSPORT row's
  Pause does, and Play carries on from exactly where you paused. Stop still stops.
- **A folded section's selected tab dims.** When you fold the MACHINES or
  EQUALIZER row, the selected tab now fades to a darker yellow, as the section's
  heading fades, instead of staying bright as if its page were on screen. The
  lamps in the tabs don't change, because they still show which machines are on.

### Fixed

- **The scope comes back, whatever stopped it.** After the tab had been in the
  background, the scope could freeze on its last frame and stay there — and
  nothing brought it back: Wave/Spectrum, Mono/Stereo and Zones all did nothing,
  because they only change what the redraw loop was going to draw next. The panel
  now watches itself about once a second and restarts its own drawing if frames
  have stopped arriving, so it recovers on its own within about a second without
  you touching anything. It still pauses completely while the tab is hidden, the
  way it always has. Three other ways back were added on top: every one of those
  three buttons now revives a stopped scope, and so does clicking back into the
  window. If the browser takes the panel's drawing surface away and never gives it
  back — which used to leave it dead for good, and could happen with the tab in
  front of you — the scope now replaces the surface itself after a few seconds.
  The About window's Debug section has a new **Scope** row saying whether the
  panel is drawing and how often it has had to recover, so a report of this can
  come with numbers next time.

## [2.13.0] - 2026-09-15

### Added

- **Pause, and Loop, on the song transport.** The TRANSPORT row on the Song tab
  now has the same controls as the floating TRANSPORT window. Both have
  **Play / Pause**: Pause stops where you are, and Play carries on from exactly
  there. The header's **Stop** still takes you back to where you started (or the
  last bar you clicked), so you have both. **Loop** repeats part of the song:
  switch it on, click the first and the last bar you want, and those bars play
  over and over. Clicking the same bar twice loops just that bar. The jump back
  happens exactly on the bar line, so the loop has no seam. If you switch Loop on
  somewhere else in the song, the current bar finishes before playback moves into
  the loop. While Loop is on, clicking a bar picks it instead of jumping there;
  the old loop keeps playing until you have picked both bars. Switching Loop off
  leaves the bars marked, dimmed, so switching it back on loops them again.
  Loading a song clears the loop. Looping is unavailable while an external clock
  drives the transport, and an audio export always renders the whole song.

- **Play offline.** A new button in **Help & About**, just above Restore to
  Factory Settings, saves the whole synth on your device: every demo song, every
  dialog and all the help. A progress bar counts the files and megabytes as they
  arrive, and you can cancel. Closing the About card does not stop the download,
  and a message tells you when it finishes. After that the synth opens and plays
  with no connection at all, and each new version updates the saved copy on its
  own. Before this, offline play only covered the parts of the app you had
  already opened, so a demo you had never clicked would not load.
  **Restore to Factory Settings** now clears the app's saved files as well, and
  if you had saved an offline copy it downloads a fresh one straight after the
  reload. If you're offline at the time, the saved copy is kept, so the app can
  still open.

- **The Equalizer explains itself.** With the **ⓘ** badges on, the section gets
  one badge on its header and two on every tab. They cover what the panel can't
  say in eight short labels: what **SUB, MUD, BOX, NASAL, PRES, HARSH, SIB** and
  **AIR** each mean and the frequency each sits at, how to draw, fine-tune and reset
  the curve, and how to read the graph. They also explain that a tab's lamp
  only reports (dim means on but flat), that picking a preset switches the EQ on,
  what **Custom** means, that **Reset** leaves the on/off alone, and what **HP**,
  **LP** and **Q** do. The badge on the header works while the section is still
  folded.

### Changed

- **The FX, Machines and Equalizer sections now share one heading.** Each bar
  opens with a white icon and a white title: a burst of waveform for **FX**, a pad
  machine for the new **MACHINES** heading on the Arpeggiator … Song tabs, and
  faders for **EQUALIZER**. All three sit on the same left edge, and a heading
  dims while its section is folded, so you can see which ones are open. The FX title used to be
  yellow like an active tab, and the machine tabs had no heading at all. On
  narrower screens the MACHINES row keeps just its icon, so its seven tabs still
  fit. On tablets and phones the FX section also stops sitting slightly further
  in than the sections around it.
- **The EQ's WIDTH knob is now labelled Q.** It always set the filter Q, so
  turning it *up* made every band *narrower*, which is the opposite of what
  "WIDTH" says. It now carries the standard name the Wah's knob already uses.
  Nothing about the sound changes, and songs, presets and share links saved with
  the old label load exactly as before.
- **FILTER ENV no longer makes the synth panels taller on wide screens.** Since
  **VEL** joined **A D S R**, the panel stacked its knobs three rows high, and
  from 1630px wide that made the whole row of synth panels 42px taller than it
  needed to be, taking the space from the section below. On those screens A, D, S
  and R now sit in the corners with VEL in the middle, like the five on a die. The
  panel is the same height as AMP ENV beside it. Narrower screens keep their
  layout.

### Fixed

- **Resuming mid-song no longer sends synced gear back to bar 1.** As MIDI or
  WiFi sync master, pressing Play from anywhere but the top told every slave to
  restart from bar 1 while this synth played on from the middle. It now tells
  them where to continue from.
- **The Pitch wheel's help names the right keys.** It still said **.** and **/**
  bend the pitch, long after the up key moved to **'**, the key directly above
  **/**. It now says **'** bends up and **/** bends down.
- **A tied sequencer note no longer hangs when the playhead jumps.** Moving the
  playhead at the moment a tied note was about to start could leave that note
  sounding. It now ends where its own length says it should.
- **The Debug panel's sizes and its Unregister button say what is true.** Small
  amounts of storage read as "0.0 MB", and one saved key read "1 keys"; they now
  read in kB below a megabyte ("1 key · 3 kB"). Unregister's confirmation promised
  to drop the offline cache, which it never did; it now says the saved files stay.

## [2.12.0] - 2026-09-09

### Added

- **An equalizer for each of the three machines.** A new **EQUALIZER** section
  sits between the scope and the keyboard — folded away until you want it — with
  a tab for the **Sequencer**, the **Drum Machine** and the **Sampler**. Each has
  its own eight-band EQ, off until you switch it on, and the lamp in front of each
  tab tells you which lanes are doing something. **Draw the shape you want**
  straight onto the graph; double-tap a band to put it back. **HP** and **LP** are
  real filters for cutting everything below or above them, and **WIDTH** takes each
  band from a broad tone shape to a narrow notch for one problem frequency. The
  presets cover the usual moves — Low Pass, High Pass, Band Pass, Telephone, Hiss
  Removal, Rumble Cut, Warmth, Presence, Air — plus one per problem band the
  Spectrum names: **De-Mud**, **De-Box**, **De-Nasal** and **De-Harsh**. The bands
  sit on the same frequencies and the same scale the Spectrum draws, so a bump you
  can see there is under the band that fixes it here. The panel lines up under the
  scope — same control gutter as the PITCH/OCT/MOD wheels, same width, and it grows
  when you drag the scope taller — so the curve and the spectrum read as one
  instrument. Each EQ runs at the *front* of its lane, which is what makes a
  highpass on the drums stop the kick pumping the rest of the kit.

- **The Spectrum now tells you *which* frequency you are looking at.** It reads on
  a **logarithmic** scale from 20 Hz to 20 kHz — every octave the same width, like
  the keyboard — with a ruler along the bottom marked **100, 500, 1k, 5k** and
  **10k** Hz. **Hover the graph** with a mouse for the exact frequency under the
  pointer, and press **Zones** (a new button that appears in Spectrum view) to
  shade and name the four bands that usually need fixing: **MUD** 100–200 Hz,
  **BOXY** 300–500, **NASAL** 800 Hz–1 kHz and **HARSH** 4–6 kHz. Previously the
  display was linear, which squeezed everything below 1 kHz into the leftmost few
  percent of the panel — the bass was where the problems live and where you could
  see the least.
- **A failed import can now be copied out of its dialog.** The "Import failed"
  window lists the first eight problems with a file and summarises the rest as
  "…and N more" — but the checker finds up to fifty, and those extra messages
  were written nowhere else, so closing the window threw away most of what it had
  just worked out. A **Copy errors** button now puts the *complete* list on the
  clipboard, together with the app version, the time and the file name, ready to
  paste into a message or a bug report. The same button appears on the other
  import failures: a song that would not apply, clips that would not decode, a
  demo or a shared link that would not load, and an audio file the sampler could
  not read.
- **The preset importer now tells you everything that is wrong with a file.** It
  used to show one problem at a time, so a bank with five bad sounds took five
  attempts to fix — and the other four messages were never written down anywhere.
  Every problem is now listed in a scrolling box, with the same **Copy errors**
  button.
- **A preset that will not load quite as written now says so instead of going in
  quietly.** The importer checks each value against the synth it is being loaded
  into, and warns on the review screen — a setting out of range, a control this
  version does not have, or a song setting like tempo hiding inside a sound. None
  of it stops the import: these are notes about what will not survive, not
  reasons to refuse the file.

### Changed

- **Every label on the scope now has a dark outline behind it**, so the `L`/`R`
  channel tags, the max-dB readout and the new frequency ruler stay readable when
  a full-height bar is right underneath them.

### Fixed

- **A demo that fails to load reports every reason, not just the first.** Both
  demo paths threw away the rest of the list before the message was shown.

## [2.11.2] - 2026-08-30

### Fixed

- **Switching the Wah on and off no longer clicks, and it sits at the right
  level.** The Wah was the one effect with no dry/wet control, so turning it on
  replaced the whole signal with its bandpass — and that bandpass had no output
  compensation, so the synth dropped by 16-19 dB in about 15 milliseconds and
  jumped back the same way. Nothing about the waveform was broken, which is why
  it never showed up in a measurement; it was simply a very large, very fast
  change in loudness, and that is what you heard as a click. The filter now makes
  up its own loss, tracking the Q knob, so the Wah comes in at the level it
  should have had all along and switching it in and out is a change of colour
  rather than a lurch. The demos that use it have been rebalanced to match.
- **The Wah's sweep is musical across its whole DEPTH range.** The sweep moved in
  a fixed number of hertz rather than in octaves, so past about 40 % depth the
  bottom of each cycle ran into 0 Hz, where the filter stops behaving like a
  filter and starts ticking once per cycle. It now sweeps in octaves and cannot
  reach zero however deep you set it. The top of the sweep is exactly where it
  was, so saved songs keep their brightest point; only the bottom of the sweep
  changed, and only for the better.
- **Every effect's bypass fades a little slower** (10 ms to 25 ms), which takes
  the edge off switching any of them in and out.

## [2.11.1] - 2026-08-30

### Changed

- **"Tap to start" only appears when your browser actually needs it.** The tap was
  never ours to ask for — it is there to satisfy browsers that refuse to make
  sound until you have interacted with the page. Where the browser already allows
  it (which, on a desktop you have opened the app on before, it usually does), the
  synth now just starts, faded up from silence, and you land on the instrument.
  Where the browser still insists, the modal is exactly as it was. Nothing is
  skipped along the way: the MIDI permission prompt and the Android background
  keep-alive still wait for the first thing you actually touch, rather than
  demanding a tap of their own.

### Fixed

- **Opening the app could still click, on the machines that had opened it before.**
  The fade-in added for this only ran when the browser had blocked audio until the
  tap. Once a browser had decided to trust the site, it started the audio device
  the instant the page loaded — before the start screen was even up — and the fade
  was skipped, so the device's own start-up thump came through at full volume. The
  output now stays silent until it is deliberately faded up, whichever way the app
  starts.
- **The screen could sleep while the synth was playing**, on the machines that
  now start without asking. Keeping the display awake was triggered by the audio
  device *changing* state — which never happens when the browser starts it for
  you, so nothing ever asked for it.
- **The first moment of sound could be louder than it should be.** An effect that
  your saved session had switched on came back with both its dry and wet paths
  fully open for the first fraction of a second, roughly doubling it, before
  settling to the mix you had set.
- **Clicking a demo could click, or spit out a scrap of the song before it — even
  with the transport stopped.** Loading a song rewrites every control twice, and
  four of those writes were quietly rearranging the audio graph while something
  was still ringing. Stopping the transport does not silence a drum: a cymbal
  carries on for seconds, and a reverb tail longer. All four are fixed at the
  source rather than papered over, so loading a demo mid-play still doesn't dip:
  - a switched-off delay or reverb **froze with the last song still inside it**
    and played that back when the next song switched it on. Effects now empty
    themselves before they are put away, so switching one on is both clean and
    still instant.
  - changing a drum track's **model** cut its ringing voice dead; it now fades.
  - changing the **reverb size** severed the tail; the swap is now covered — and
    covering it has to be done carefully, or loading a song can leave the reverb
    on the wrong size entirely (see below).
  - **a demo could load with the wrong reverb size** — two songs asking for 11 %
    sometimes played with a big room instead, and nudging the size up one percent
    made it *smaller*. Loading a song sets every control twice (once to its
    default, once to the song's), and the second of those two writes was checking
    against a value the first had not finished applying, so it decided nothing
    had changed and let the default stand.
  - the **drum compressor** thumped the first time anything switched it on,
    because its saturator emits a whisker of DC even for silence and the filter
    that removes it started from a standing start. Silence in, silence out now.

## [2.11.0] - 2026-08-29

### Added

- **Every sampler slot is now a voice you can shape.** A slot used to have one
  control — mute — while every synthesised drum track had eight. Select a slot and
  the strip below the grid becomes that slot's own channel: **PITCH** (±2 octaves,
  varispeed, so it changes the hit's length too), **START/END** to trim what plays,
  **REV**, **ATK/DECAY**, a **TONE/RES** filter, **PAN** and **VOL**. Everything
  sits at a no-op by default, so existing songs sound exactly as they did.
- **Chop a break into slices and spread them across the slots.** In the sample
  editor, cut the selection into 2–8 pieces — evenly, or at the transients it
  finds — drag any boundary to taste, then **Spread to slots**. Each slice becomes
  an ordinary slot with its own full channel, playable from the grid, and the
  spread is undoable in one press.
- **Choke groups and mono slots.** Put two slots in the same **CHOKE** group and
  they cut each other off, the way a closed hat stops an open one. **MONO** aims
  the same idea at a single slot, so retriggering it cuts its own previous hit
  instead of layering.
- Info badges on the slot controls that need explaining — pitch, the trim window,
  the envelope, the filter and the choke group.
- **Fit a loop to your tempo without detuning it.** A break recorded at someone
  else’s tempo can now be retimed to yours with its pitch left where it was.
  **FIT** on a slot row does it in one press, choosing the nearest bar length and
  offering **Undo**; the sample editor’s **Fit** row lets you name the target — one
  bar, or any count of sixteenths, labelled against the song’s own meter — and
  preselects whichever is closest to the clip already. Choose **Rhythmic** for
  drums and loops or **Tonal** for pads and sustained sounds.
- **Shift a sample’s pitch without changing its length** — the converse of the
  slot’s varispeed PITCH knob, ±12 semitones, in the sample editor.
- **Scratch a sample by drawing the gesture.** The sample editor gains a
  **Scratch** section: the clip on a grid of sixteenths at your tempo, with the
  speed of the record drawn underneath it. Drag a point up and the needle runs
  faster and higher; pull it below the middle line and it runs backwards. The lane
  above shows the result warping as you drag, so you can see the scratch land on
  the beat before you hear it, and the thin band on top is the **crossfader** —
  tap it to cut the sound out under a stroke, which is what turns a wobble into a
  scratch. Start from a classic (**Baby** is the short–short–long everyone knows,
  plus transformer, chirp, tear, flare, scribble and stab) or roll a random one.
  **Preview** hears it without committing, **Scratch** prints it in, and Undo
  takes it back. The result is exactly one bar — or any count of sixteenths —
  long.
- **A new demo, "Kutmuziek".** 138 BPM, 16 bars in A minor, across the sequencer,
  drums and motion lanes. Its sequencer chain plays four bars of each bank while a
  four-bar transpose cycle (0, −4, +3, −2) runs underneath, so the progression
  comes from the chain rather than from four separate banks. The arpeggiator is
  left armed: hold a key while it plays.

### Fixed

- **The DJ filter no longer crackles in Firefox.** Sweeping it by hand, or letting
  a song automate it, broke the whole mix into clicks and stutters — on Firefox
  only, and only while the value was actually moving. The filter was re-scheduling
  its sweep on every update in a way Firefox reads differently from Chrome:
  measured, the cutoff did not move *at all* while it was being written, then
  jumped whenever the writes paused. It now sweeps by a route both browsers agree
  on, so it glides identically in each. The curve is unchanged — it sounds like
  the same filter, it just works everywhere now.
- **Filter Drop no longer clicks when the DJ filter is already parked low.** The
  dive was forced to start from a fixed point above where the filter sat, so from
  a knob already swept down it snapped upwards before diving. It now glides from
  wherever the filter is.
- **A mono sample played 3 dB quieter than it should have** once a slot gained a
  pan stage: at centre, stereo passes through untouched but mono is treated as a
  source to be placed, and loses half its power to the law. Slots now hand the
  panner a stereo signal, so a mono clip sits where it always did.
- **The drum machine's TUNE knob reads in semitones again.** It showed a bare
  "0.00" for a control whose whole range is whole semitones, so the number said
  nothing. It now reads "+7st" / "-12st", like every other tuning control.
- **Chopping then aiming at a later slot no longer loses slices.** Picking a slot
  with less room behind it than the chop needed left the row still promising all
  of them, and Spread quietly wrote as many as fitted. It now says so and waits.
- **Chopped slices no longer start a few milliseconds late.** Transient detection
  cut where the energy rise *peaked*, which is just inside the attack, so every
  slice lost the front of its own hit. It now cuts at the foot of the rise.
- **The sampler’s position ruler now lines up with its steps.** Its slot rows use
  a wider label column than the drum grid, to fit a filename — but the ruler above
  them kept the drum grid’s width, so every playhead tick sat 80px to the left of
  the step it marks. Both rows now take the same width.

- **Icons no longer depend on the device having the right font.** On Android the
  two octave-shift arrows in Help & About came out in different weights, off each
  other's baseline: the app bundles no font, so `←` fell through to whatever
  symbol face the phone picked. Every glyph that labels a control — the arrows,
  the dropdown and fold carets, `‹ ›`, `◀ ▶`, the transport's return-to-start,
  the window close and pop-out marks, the gear, the pencil, the hamburger — is now
  drawn rather than typed, so it renders identically everywhere and follows the
  colour of whatever it sits in.
- **The AI Prompt, Random and pairing-hint glyphs are monochrome again.** Android
  handed `✨ 🎲 💡 ✓ ✕ ⚙` to the colour-emoji font, which put full-colour
  emoji inside an otherwise monochrome instrument.
- **The Scratch section's title is no longer stranded at the right edge.** "Scratch"
  sat hard against the far right of its own header, past the caret that opens it,
  which read as a mistake because it was one.
- **The song format an AI agent is handed is complete again.** The reference the
  ✨ AI Prompt and the MCP `get_song_format` tool serve describes the full
  canonical format in an appendix, and that appendix never gained the per-bar
  **transpose** field added in song format v7 — so an agent writing the full format
  was told the version was 7 while being shown a v6 shape, and had no way to author
  a chord progression from one bank. The field and its rules are now documented
  there, and a test fails the build if a future format addition skips it.

### Changed

- **The sample editor's three sections now fold.** **Chop**, **Fit & Shift** and
  **Scratch** each have a title on the left and a caret on the right, and clicking
  anywhere along the header opens or closes that section. All three start closed,
  so the editor opens on the waveform and the trim rather than on a wall of
  controls, and each remembers whether you left it open.
- **A screen reader no longer announces a button's decoration.** The AI Prompt
  button is now "AI Prompt" rather than "sparkles AI Prompt", and the same for
  Random, Play a demo and Clear. Buttons whose only label was a symbol keep a
  spoken name, and the About modal's arrow keycaps gained one — they previously
  had no text for a screen reader to read at all.

## [2.10.0] - 2026-08-23

### Added

- **The MCP server can now be hosted, so AI agents can write songs for the synth
  without installing anything.** A public endpoint at
  `https://vast.status201.com/mcp` speaks Streamable HTTP; add it with
  `claude mcp add --transport http websynth https://vast.status201.com/mcp`, or
  as a custom connector in Claude.ai. It is authless and read-only — the
  authoring guides, the parameter catalogue, both validators, both expanders and
  share-link building, all of which are pure functions over a public format.
  `save_song` / `save_preset` stay local-only: they write into the *server's*
  working directory, which is your own checkout locally and nobody's directory
  on a shared host. `make_share_link` is the hosted answer — a URL that opens the
  song in the synth.
- `npm run start:mcp:http` runs that server locally, `npm run pack:mcp` writes
  the deployable `mcp-v<version>.zip` without cutting a release, and
  `npm run release` produces the same zip alongside the site's. Hosting
  instructions are in DEPLOYMENT.md.
- **The ✨ AI Prompt modal points at that connector** as the shorter route: if
  your assistant supports MCP connectors, adding the URL shown there lets it
  validate and fix songs directly instead of you copying a prompt out and pasting
  the reply back. The prompt text itself is unchanged — it is read by an agent
  that, by definition, does not have the connector. `llms.txt` names the endpoint
  too, so an agent that finds the site on its own learns it can have tools rather
  than documents.

### Fixed

- **Backgrounding the app no longer leaves it silent.** On a device that suspends
  the audio while you are away, returning to the app now verifies that the
  context actually came back rather than assuming it — it retries, and if the
  platform insists on a real gesture, the next tap anywhere resumes and a toast
  says so. Previously the only way back was the Debug panel's Resume button.
- **A backgrounded, *stopped* instrument is no longer suspended at all.** The
  background watchdog exists to stop crackle; with nothing playing there is none.
- **The scope can no longer go black and stay black.** Its redraw loop can always
  be restarted, one bad frame can no longer end it, and a canvas whose backing
  store the OS reclaimed while the app was in the background is now restored
  instead of leaving the panel blank for the rest of the session.
- **An interruption while the app is in the foreground now recovers on Android
  and desktop**, not only on iOS — an audio-focus loss or a battery saver used
  to leave the instrument silent with nothing to show for it. A deliberate
  Suspend from the Debug panel still stays suspended.

## [2.9.0] - 2026-08-21

### Removed

- **The *Zombie Nation* demo.** One of the two demos that shipped as code rather
  than as a drop-in file; the shelf keeps the other 24.

### Changed

- **The *I Feel Love* demo is now called *Mordor*.** A rename only — the same
  patch, banks and chains, so it sounds exactly as it did. It is also the song
  the ✨ AI Prompt modal hands you as its worked example.

### Added

- **Two demos for the new micro-timing and time signatures features — Gankogui and
  Slouch.** *Gankogui* is West-African funk-rock in **12/8**, named for the double
  bell whose seven-stroke pattern it is built on. Three lanes run three different
  cycles against the bar — the kit locked to it, the riff looping every 16 ticks,
  the motion lane every 18 — so the whole thing only lands together once every six
  bars. Four drum lanes are switched to the percussion voices, and the closed hat
  runs in twos across the triple grouping.

  *Slouch* is the opposite: 4/4, 88 BPM, every lane following the bar, and **swing
  at zero**. All of its feel is per-step micro-timing — snare five notches behind,
  clap trailing it by two more, kick pushing ahead, and one hi-hat sitting a third
  of a step late. Hold a key over either: both leave the arpeggiator armed.

- **Micro-timing — pull a single hit off the grid.** Every step in the sequencer,
  drum machine and sampler now carries a **MICRO** setting in the per-step edit
  row: nudge one hit earlier or later without moving anything else. A snare a
  couple of notches behind the beat lays the groove back; hats pushed early drive
  it. This is the per-step counterpart to SWING, which moves every off-beat by
  the same amount.

  One notch is 1/24 of the step — about 5 ms at 120 BPM — and the range is twelve
  notches either way, half a step. Small values are the musical ones; 8 notches
  is exactly a third of a step, so a hit can land *on* a triplet rather than near
  one. Set it with the −/+ buttons for single notches, drag the slider to sweep,
  or use the left/right arrow keys. Double-click returns it to centre. The step
  itself shows the nudge on its face — the lit block slides left or right inside
  its cell — so a groove is visible on the grid, not just audible.

  Nudging can never reorder two hits: half a step is exactly the point where a
  late step and the early step after it meet without crossing. Existing songs are
  untouched, straight steps sound exactly as before, and no saved file changes
  format. Songs written by hand or by an AI can set `micro` per step too.

- **Time signatures, and lanes that fight the bar.** A **METER** dropdown next to
  BPM puts the whole instrument in 3/4, 5/4, 6/8, 7/8, 9/8, 12/8, 2/4 or 7/4 —
  every machine follows it at once, so there is nothing else to set up. The step
  grids redraw to the bar's own length (3/4 shows twelve columns, not sixteen
  with four dead ones), the position ruler numbers the bar's real beats, the red
  accent columns move with them, and the song readout counts the bar you are
  actually in. Existing songs are untouched: 4/4 is the default and no saved file
  changes format.

  Each machine also gets its own **LEN** and **RATE**. Leave them on *BAR* and
  *1/16* and nothing changes. Set the drums to 12 steps under a 16-step bar and
  the two phase against each other, re-aligning every four bars; set a lane to
  1/16 T and it plays three notes against the bar's two, inside the bar. A line
  under the controls says which you have — `14 steps = 7/8`, or
  `12 steps vs 4/4 — polyrhythm` — so two interacting dropdowns never have to be
  simulated in your head. Swing follows each lane's own grid, so a slower lane
  swings with the hats instead of sitting dead straight against them.

  5/4 and 7/4 are reached at eighth-note resolution (10 or 14 steps at 1/8): the
  grid is still sixteen cells, and a bar of 5/4 is twenty sixteenths. Rendering,
  exporting and resampling all measure a bar the song's way, so a 7/8 export is
  7/8 bars long. Two devices synced over WiFi share the meter; a MIDI cable
  cannot carry one, so set the same signature on both.

- **The keyboard shows you the key you are in.** Pick a root and a scale on the
  **Key** tab and the keyboard at the bottom of the screen picks up the same
  colours the little map there uses — orange for the root, yellow for the notes
  of the chord, brown for the rest of the scale — as a faint tint along the
  bottom of each key. It is there while you play, so live arpeggios and hunting
  for a riff no longer mean remembering which seven notes of twelve are in play
  or leaving the performance to go and look. Out-of-scale keys are left plain
  rather than dimmed: they still sound, snapped to the nearest note of the key.
  A key you are actually pressing lights up as it always did, and the tint gets
  out of its way. Nothing shows while the scale is **chromatic**, so the
  keyboard looks exactly as it always has until you choose a key.

- **Sidechain ducking — the pump that dance music is built on.** A new **Duck**
  effect closes the synth FX chain, pulling the channel down out of the way each
  time a drum hits and letting it swell back. Four controls: **AMT** how far it
  pulls, **ATK** how fast it gets out of the way, **REL** how long it takes to
  return — that one sets the groove — and **SRC**, which drum keys it (Kick is
  the classic, or Any). The sampler channel gets its own, so a loop can breathe
  around the kick the same way.
  - It follows the drum **pattern**, not a fixed rate, so ratchets, ghost notes,
    probability and fills all come along, and it lands exactly with the hit
    rather than chasing it. Mute the drums — the lane, a solo elsewhere, or the
    track itself — and the pumping stops with them.
  - It sits **last** in the chain, so the reverb tail ducks too, which is the
    sound it exists to make. The drum bus deliberately has none: its own hits are
    what key the effect.
  - Off by default, so every existing preset, song and share link is untouched.
- **A French house demo, "Maison Bleue".** 124 BPM, 24 bars, built around the
  ducker: four-on-the-floor kick keying the pump, offbeat open hats choking
  against the closed ones, a filter sweeping under the whole thing, two bars of
  silence, a riser, and a drop. Mute the drum lane while it plays and you can
  hear the ducking stop.

- **The Wah, Phaser and Delay can be locked to the tempo — and the LFO's lock got
  its own row back.** Every rate and delay-time knob now carries a small note
  glyph next to its label. Tap it and the knob becomes the note division it is
  running at — 1/8, 1/8 D, 1/4 T — with the real Hz or milliseconds still shown
  underneath, so you can see the musical value and the actual one at once. Change
  the song's tempo and a locked effect follows it, including when the tempo is
  coming in over MIDI clock; a locked delay stays on the beat instead of drifting
  the moment you speed the track up. It works on all nine rate knobs: the synth's
  Wah, Phaser and Delay, both LFOs, and the Phaser and Delay on the drum and
  sampler channels.
  - Engaging the lock picks the division closest to where the knob already is, so
    switching it on never jumps the sound, and turning it off puts the knob back
    exactly where it was — the value underneath is never overwritten.
  - Nothing takes up more space than before: the division sits in the dial's own
    footprint, so no panel grows and no row rearranges. The glyph sits just left
    of the knob's label, on the same line, so the knob stays lined up with its
    neighbours even on the small controls in the Drum and Sampler headers. The
    LFO's old full-width sync dropdown is gone entirely, which gives both LFO
    pages a spare row.
  - Divisions the current tempo puts out of a knob's reach are greyed out rather
    than hidden, so you can see the choice exists and why it is not available.
  - Existing presets and songs are unaffected — every lock starts off.

- **The Wave/Spectrum scope can be made taller.** A small grip on the
  visualizer's top edge drags the panel from its old fixed height up to twice
  that — and the PITCH, OCT and MOD wheels beside it grow with it, because they
  share the row, so the whole bottom half of the instrument gets taller together
  rather than one panel inflating on its own. Stacked stereo in particular stops
  being two cramped strips. Double-click the grip to put it back where it was, or
  nudge it with the arrow keys once it has focus. The keyboard gives up its spare
  room first and never shrinks past a playable size. Your height is remembered on
  this device between sessions — and *only* here: it never travels into a preset
  or a song, so loading someone else's work never rearranges your screen.

- **Drag a bar to where it belongs in the arrangement.** On the Song tab, the
  bank buttons add a bar to the *end* of a chain, so putting one near the front
  used to mean walking it there with ◀, one press per place. Now just drag the
  chip: a line shows the gap it will drop into, and letting go puts it there. It
  works on all four lanes — sequencer, drums, sampler and motion — and a
  transposed bar keeps its offset when it moves, so `A A+5 A+7` can be
  rearranged without being rewritten.

  A plain click still selects a bar exactly as before; the drag only starts once
  you have actually moved. ◀ and ▶ are still there for single-place nudges, and
  they now say what they do when you hover them.

### Fixed

- **The Motion curve is drawn over the lane you actually set.** Give the motion
  sequencer its own LEN — Gankogui's nine cells, say — and the curve above the
  pads was still laid out as sixteen, squeezing the whole shape into the left
  half of the row. Every jump landed in the wrong cell: the anchor on step 5 drew
  its step over step 3, with no pad under it to explain what had happened. The
  line now follows the lane, anchors past its end are not drawn at all, and
  changing LEN, RATE or the meter redraws all three lanes instead of leaving them
  showing the old shape.

- **A motion bank leaves its parameters where you drew them, not mid-sweep.**
  When the chain moves on to a bank driving other parameters — or to a rest — the
  bank it left now writes its **last anchor** one final time. That was already
  what happened while every lane matched the bar, because the bar line and the
  end of the lane were the same instant. Set a lane to fight the bar and it
  stopped being true: the bar could end anywhere inside the loop, so a sweep
  froze wherever it had got to and stayed there until that bank came round again.
  Gankogui's DJ filter now returns to centre after its bar instead of staying
  open for the rest of the song. Songs whose lanes follow the bar are unchanged —
  their bar already ended on the lane's last cell.

- **The Help button works offline, and says something when it can't.** The
  Help & About card is downloaded when you first click it rather than at
  startup, so the app boots fast — but that also meant an offline visit could
  find it missing, and pressing **?** then did nothing at all: no card, no
  message, nothing to tell you the app wasn't simply broken.

  The card is now fetched quietly in the background on every visit, so one
  online session is enough to keep help available offline from then on. And if
  it still can't be loaded — a first visit that lost the connection early, say —
  the button now says so, tells you whether you're offline or the download
  failed, and offers **Retry**. A failed attempt no longer sticks either: once
  you're back online, trying again works.

- **No button that opens a window can fail in silence any more.** The Help
  card was the one that got noticed, but the preset manager, the audio-export
  dialog, the sound recorder, the WiFi-pairing modal, the AI Prompt, the guided
  tour and the ⓘ info badges are all fetched on the click that opens them — and
  every one of them used to do nothing at all if that fetch failed. They now all
  report it the same way, name themselves, and offer **Retry**.

- **A second tab can no longer wipe out the first one's work.** The working
  session was autosaved to one place, so with two tabs of the synth open the tab
  you switched *away* from would write its own — often older — session over the
  other's, and the next reload brought that one back. Motion automation was the
  worst casualty: loading a song replaces motion outright, so a stale session
  didn't just fail to restore it, it silently emptied it while everything else
  looked untouched.

  Each tab now autosaves to its own place and can't reach anyone else's. Reload a
  tab and you get exactly that tab back; close it and open a fresh one and you get
  the most recent session, as before. Sessions from before this change are still
  picked up.

- **Drums no longer click at the end of a hit.** Every drum voice faded out to a
  whisper and was then cut off dead rather than taken all the way to silence, which
  left a step in the waveform — a click. It was loudest on the kick, where the
  track's DRIVE amplifies anything quiet by around 30 dB and a low sine gives the
  click nothing to hide behind, but every voice carried it. Voices now fade to true
  silence before they stop.

- **The DJ filter no longer clicks as it passes through the centre.** It was a
  single filter that switched between low-pass and high-pass, and switching type
  mid-signal is an instant jump — audible on everything, since it sits across the
  whole mix. Automating the knob made it constant: a motion lane whose anchors sat
  either side of centre crossed the boundary six times a bar. It is now a low-pass
  and a high-pass in series, each staying what it is, with the unused side resting
  wide open. The sweep sounds the same; the middle no longer clicks.

- **A dismissed dialog no longer lingers over the next one.** Answering a
  question left the old dialog on screen for a fifth of a second while it faded,
  so a flow that asks twice in a row — "you have your own song by this name,
  which did you mean?" — briefly stacked two of them. Closing a dialog now
  clears it out of the way the moment anything else opens.

- **A transposed bar no longer looks like the selected one.** In a sequencer
  chain, a bar carrying a transpose (`A+5`) was outlined in the same yellow that
  marks the selected bar — so transposed bars all looked selected, and clicking
  one showed nothing at all. Transposed bars now read in their own colour and
  keep the yellow outline for selection, so a chip can show both at once.

- **Loading a preset no longer switches your motion automation off.** The Motion
  machine's on/mute/slide settings were being stored inside sounds and reapplied
  when you loaded one, so auditioning a preset against a song silently killed the
  automation that song was running. Motion is part of the song, like the
  sequencer and the drums — it is no longer part of a sound.

- **The Key tab's colour legend reads in the order of the controls above it.** It
  listed root, chord, in scale while the dropdowns beside it read Root, Scale,
  Chord memory, so the two had to be matched up by hand. And the legend's chord
  entry, which is meant to disappear while no key is wearing that colour, never
  actually went away.

- **Clearing a sampler slot now actually empties it.** The Sampler tab's
  `Clear ▾` menu names the item after the file in the slot — "Clear kick.wav" —
  but it only wiped that slot's steps, so the filename stayed put. A slot holding
  just a name (the state every imported song starts in, before you re-pick the
  audio) had nothing to clear at all: the menu item did nothing, and the name
  went on riding along in every song you saved afterwards, with no way short of
  **New** to get rid of it. It now removes what it says it removes — steps, name
  and audio — and the toast's **Undo** brings all three back. **Clear bank** is
  unchanged and deliberately leaves filenames alone: the eight slots are shared
  by banks A–D, so emptying them from one bank would silence the other three.
- **`Clear ▾` no longer offers to clear rows that are already empty.** The Motion
  tab has always listed only the lanes holding something; the Sequencer, Drums
  and Sampler always offered the selected row whether or not there was anything
  in it, so the menu could hand you an item that did nothing when you picked it.
  All four now follow the same rule — an empty row simply isn't listed, leaving
  **Clear bank** on its own — and the sampler counts a loaded sample as
  something, since that is what its item removes. **Clear bank** is always
  offered; it names the bank you are editing.
- **Info badges no longer linger off-screen.** A badge whose control had scrolled
  up under the header already hid itself; one that scrolled *down* past the
  bottom of the window did not, and sat there pinned where nothing could reach
  it. Both edges behave the same way now.
- **A song that moves the pulse width no longer costs the tab ~86 MB.** The
  instrument builds a bank of 128 ready-made pulse waveforms to sweep between,
  and it built the whole bank the moment any square-wave oscillator's width left
  50% — even for a patch parked on a single width, which needs exactly one of
  them. Each one costs the browser around 670 KB behind the scenes, so a single
  knob nudge, or loading a song with PWM in it, put roughly 86 MB on the tab and
  never gave it back. Waveforms are now made the first time a width actually
  calls for one, so the shipped song that uses PWM builds six instead of 128.
  Nothing about the sound changes — it is the same waveform, made later.
- **The Motion tab no longer redraws its lanes while you are looking at another
  tab.** Both A/B lanes rebuilt their graphs and re-levelled all 32 pads on every
  bar of playback, whether or not the tab was on screen — work the XY lane
  directly above them had already learned to skip. They now repaint on reveal
  instead, so switching back still shows the current steps immediately.
- **Recording a sound from the mic no longer leaves something behind.** Each time
  the Record-a-sound window opened it created a recorder and never released it,
  so the leftovers piled up across a session of sampling.
- **A long recording is gentler on the browser.** The recorder used to hand the
  page a fresh pair of buffers 375 times a second while capturing; it now sends
  them in batches, roughly one message every 43 ms. If the page is busy — loading
  a song, opening a dialog — those messages no longer pile up waiting to be
  collected. Takes are unchanged to the sample, including the very end of one:
  stopping now waits for the last batch instead of cutting it off.

## [2.8.2] - 2026-08-14

### Fixed

- **The FX rack no longer breaks a knob onto a second row.** Adding the sixth
  effect squeezed every panel to the same narrower width, and the two that carry
  four knobs — Phaser and Duck — could no longer fit them side by side, so each
  dropped its last knob onto a row of its own and the whole rack stood taller.
  On a 1440px laptop that pushed the sequencer's step-settings row off the bottom
  of the screen, taking the ⓘ badge for the chord tool with it. Panels are now as
  wide as their own knobs need them to be, so the rack is back to a single row
  and gives the space back to the panel below it.
- **The ♪ tempo-lock button no longer knocks its knob off centre.** Every knob
  that can be locked to the tempo reserved room to its left for the little note
  glyph, which nudged it out of line with its neighbours — most visibly on the
  LFO, where RATE sat right of AMT. The glyph hangs outside the knob now, and
  only the compact effect rows on the Drums and Sampler tabs still keep clearance
  for it, where it would otherwise sit over the on/off switch.
- **Opening a dialog no longer makes the instrument stutter.** Every dialog —
  About, the preset manager, export, record-a-sound, the confirm boxes, the
  guided tour's centred steps and the start screen — dimmed the faceplate behind
  a blur, and that blur made the browser redraw the entire window on every
  single frame for as long as the dialog stayed open. Opening About mid-song cost
  roughly half the frame rate, so the playhead, the knobs and the scope all
  visibly hitched while you read it. The dim stays; only the blur is gone, and
  behind an already near-opaque dim it was buying almost nothing to look at.

## [2.8.1] - 2026-08-12

### Fixed

- **The loaded song's sound stays in the preset list.** Load a demo and its name
  now sits at the top of the Preset dropdown, above a dividing line, as something
  you can pick — not just a label. So you can try the whole factory bank against
  a demo and get its own sound back with one click, instead of reloading the demo
  and losing everything else you had changed. It restores the *sound* only: the
  tempo, the drum kit and the patterns you have been editing stay exactly as you
  left them. The entry follows whichever song is loaded, and nothing is written
  into your saved presets — auditioning nineteen demos leaves nineteen fewer
  things to tidy up afterwards.
  
- **The Preset box no longer renames itself after a preset import.** Importing a
  preset or a bank changes no sound at all, but the header quietly stopped
  showing the loaded song's name and started showing the first preset in the
  list instead — so the label and what you were hearing disagreed, with nothing
  to hint at it.

- **The demo row is in alphabetical order.** The two project-bundle demos — the
  ones carrying their own sampler audio, and the most complete songs in the
  library — were pinned to the end of the row purely for being a different kind
  of file, which pushed them behind the "All Demos" fold. Demos whose title
  differs from their filename were mis-filed too. The shelf is now one list,
  sorted by the name on the button, with the numbered ones counting properly
  (1973, 1979, 1983 rather than lexically).

- **Letting go of one key no longer stops a different note.** With more notes
  held than there are voices, the newest note takes the oldest note's voice —
  that part is normal, and every polyphonic instrument does it. What was wrong is
  what happened next: the robbed key still thought it owned that voice, so
  releasing it silenced the note that had taken it over. Hold a nine-note chord
  on the eight voices, lift the first finger, and the *last* note stopped. It
  reached further than nine fingers, too: unison spends a voice per copy, and a
  dense sequenced or chord-expanded passage runs the pool dry on its own.

- **`npm install` no longer fails with `EPERM` on a Vite binding.** Two
  developer-side processes could pin `node_modules` on Windows, which locks a
  loaded native module for as long as the process lives. `npm run bench:audio`
  started Vite through `npx` in a shell, so its cleanup killed the wrapper and
  left the real server running; the MCP server ran its song-core self-build
  in-process, holding the binding for the whole editor session. Both now build
  in a child process that dies with the run, and the bench also cleans up on
  Ctrl-C and on failure instead of only on success.

### Changed

- **The Node version the toolchain needs is written down.** A new `.nvmrc`
  (22.22.2, the floor jsdom asks for) and an `engines` field pin it, and CI reads
  the same file instead of its own hard-coded major — so a stale local Node shows
  up as one warning at install time rather than a puzzle.

- **Less to download before the first note.** The Help & About sample recorder,
  the preset manager, the audio-export dialog and the AI Prompt's guide text are
  no longer part of the initial download — each arrives with the click that opens
  it, the way the WiFi pairing screen and the MP3 encoder already did. That is
  35 kB less JavaScript (13 kB compressed) to fetch and parse before the
  instrument is playable, and nothing about the panels themselves has changed.

- **The guided tour, the info badges and Help & About now arrive when you ask
  for them.** The help copy behind the ⓘ badges and the tour is the largest
  single piece of text in the app, and the About card — shortcuts, keyboard
  diagram, factory reset, Debug panel — is the largest single screen; between
  them they were a fifth of the initial download for two things many players
  never open. Both now load on the click that opens them. The startup download
  drops from 480 kB to 389 kB of JavaScript, and nothing about how any of it
  behaves has changed: the tour still launches itself on a first visit, the ⓘ
  button still lights up the moment you press it, and both are fetched quietly
  once the app has settled, so help still works offline on a later visit.

- **The compressors think less often.** Both compressors were re-deriving their
  envelope coefficients on every audio block — thousands of times a second — to
  arrive at the same numbers, when those numbers can only change when you turn a
  knob. They now do exactly that. The sound is unchanged, and pinned that way by
  a test that compares the output sample for sample.

- **A modulation source nothing is using costs nothing.** The random
  sample-and-hold was picking a fresh value on every sixteenth whether or not any
  matrix row was listening to it. It stays quiet until a route asks for it.

## [2.8.0] - 2026-08-11

### Added

- **A mod matrix.** Eight routes, each sending one **source** — either LFO, an
  envelope, the mod wheel, velocity, the note you played, or a sample-and-hold
  **random** — into one **destination**, at its own depth. Depth is **bipolar**:
  past zero the route inverts and the source pushes its destination down instead
  of up. Two routes may point at the same destination and simply add, so the old
  rule that the two LFOs could not share one is gone — nothing that was possible
  before has changed, only what was needlessly forbidden. It also reaches
  **resonance**, which no modulator could touch until now. Open it from **MOD**
  in the Song tab's Live FX row; the window is movable and stays open while you
  play. Every existing sound is untouched — routes start empty, and the two LFO
  rows are the same `dest`/`amount` controls the LFO panel always had.

- **Modulation you can see.** A knob on the synth panels that something is
  modulating grows an **inner arc** across the range that modulation can take it
  — **green** when the route pushes up, **yellow** when it is inverted — so an
  invisible route is no longer invisible. A route from the mod wheel adds a live
  tick that follows the wheel, because that is the one source whose position the
  app can know for free. The arcs cost nothing to draw: they come from the route
  settings, not from listening to the audio.

- **A key, and chord tools to play in it.** A new **KEY** tab sets a root and a
  scale, and every note the instrument plays — sequencer, arpeggiator and
  keyboard alike — is snapped onto the nearest note of that key. It is a **live
  filter, not an edit**: the notes you stored are untouched, so switching back to
  *chromatic* restores the pattern exactly, and `chromatic` is the default, so no
  existing sound, song or share link changes. Because the snap happens *after* an
  arrangement slot's transpose, a progression built from bar transposes — like
  the one in "First Light" — now stays in key instead of drifting out of it. A
  two-octave keyboard map shows the whole key at a glance: the root, the notes of
  the chord, the rest of the scale, and the notes now out of play.

- **Chords, two ways.** **Chord memory** turns one held key into a triad, 7th,
  sus4 or power chord built from the scale — and the arpeggiator picks it up, so
  one finger drives an arpeggiated progression. On the Sequencer tab, **Chord ▾**
  writes a chord across all four tracks at the selected step, and one Undo takes
  the whole thing back. Both build chords by stacking scale degrees rather than
  from a table, so `ii` comes out minor and `vii°` diminished on their own. The
  Sequencer's **Snap** bakes the current key into the stored bank for when you do
  want it permanent — also a single Undo.

- **A second LFO.** One modulator meant every patch chose between a filter sweep
  *and* a vibrato. There are now two, identical in every control, sharing the LFO
  panel as a **1 / 2** tab pair in its title bar — so the pair costs no extra
  space on the faceplate. The two take **different destinations**: whichever one
  is in use is greyed out on the other tab, with a line naming which LFO holds
  it. A tab lights up when its LFO is moving something, so a modulation on the
  page you are not looking at is never invisible. LFO 2 starts off, so every
  existing sound, song and share link is unchanged. The mod wheel still opens
  LFO 1 only, keeping it a performance control for one thing rather than for
  everything at once.

- **A new demo, "First Light"** — 112 BPM, 16 bars. Its whole four-chord
  progression is one riff transposed bar by bar, so two banks carry what used to
  take all four; it runs the POLY filter with motion morphing the filter *type*
  across sections, uses the new hat choke and a tempo-locked LFO, and leaves the
  arpeggiator armed, so you can hold a key and play over it.

- **Playing harder now opens the filter.** Velocity moved the volume and nothing
  else, which on a subtractive synth is the one thing you expect it to do. The
  FILTER ENV panel has a new **VEL** knob: at 0 (where every existing sound
  stays) velocity leaves the filter alone exactly as before; turn it up and a
  soft note is duller, a hard one brighter. It follows the keyboard, MIDI and the
  sequencer's per-step velocities alike.

- **A closed hat can cut the open hat**, the way it does on an 808 where the two
  share one voice. The Drum tab's kit row has a **CHOKE** switch — off by
  default, since turning it on changes how a song sounds. It follows the *voice*,
  not the track, so moving an open hat to another track keeps it working.

- **The LFO can lock to the tempo.** A new **SYNC** setting on the LFO panel
  takes note divisions (1/4, 1/8 D, 1/4 T … down to 1/32) instead of a free Hz
  value, so a wobble stays in time when you change tempo — or when an external
  MIDI clock changes it for you. Leave it on *free* and nothing changes; the RATE
  knob dims while synced and returns to its own value when you go back.

- **The demo buttons now say what they are.** The row was nineteen unlabelled
  names — no tempo, no length, nothing about what any of them shows off. Hover
  one (or reach it with a screen reader) and it now reads
  *"124 BPM · 16 bars · seq + drums + motion"*, with a hand-written line for some
  of them. It also tells you what a demo has **armed for you to play**: two of
  them switch the arpeggiator on, so holding a key arpeggiates over the song, and
  three carry motion automation that is loaded but switched off. All of it is
  generated from the songs themselves whenever the demos change, so it cannot go
  stale — and the two project-zip demos, the only ones that use the sampler, are
  described for the first time instead of being labelled from their filenames.

- **A bar in the arrangement can now be transposed** — so one bank can carry a
  whole chord progression. Until now a chain slot was just a bank, which meant
  four banks of sixteen steps was the entire melodic vocabulary of a song: a
  four-chord progression spent every bank and left nothing for a chorus. Select a
  slot in the Song tab's Sequencer chain and use **−/+** (or scroll the chip;
  double-click resets it) to shift that bar by up to two octaves — the chip shows
  `A+5`, and the bank itself is never rewritten, so turning the chain off plays
  your bank exactly as written. Only the Sequencer lane has it: drums and the
  sampler have no pitch to shift.

  In the AI authoring format it is a suffix on the chain string —
  `"seqChain": "A A+5 A+7 A+3"` — and songs carrying one are format **v7**.
  Every older song still loads and sounds identical, as always.

- **The parameter list is now published**, so an AI agent can look up what the
  synth has without opening the app or running a tool. `/params.md` is the
  readable table — split into the parameters a *preset* carries and the
  song-only ones — and `/params.json` is the same list as data, with each
  parameter's taper, curve and unit, which the prose table never showed. Both
  are generated from the synth's own registry on every build, so they cannot
  quietly go stale, and a new **Formats & schemas** section in the README ties
  them together with the four file formats, their versions and their schemas.

- **`get_params` on the MCP server** — the whole parameter catalogue as JSON.
  The two format guides teach you how to *write* a file; this gives you the
  ranges to compute against.

- **The Arpeggiator tab now has a status light**, like every other machine tab.
  It is lit whenever the ARP is on, so you can see at a glance whether the
  keyboard is going to arpeggiate — the one thing about the arp you need to know
  mid-performance, and until now the only way to check was to open the tab.

### Changed

- **Writing a chord no longer means repeating yourself.** In the compact
  authoring format, the bank-level `velocity`, `gate`, `prob`, `ratchet` and
  `tie` shorthand was *refused* next to `tracks` — so the moment a bank held a
  chord, every track had to restate the same settings. They now apply to all of
  a bank's tracks, and any track or step can still override: settings cascade
  bank → track → step, nearest wins.

- **Clicking a demo no longer saves it as one of your songs.** The project-zip
  demos (1973, Run Away 2) quietly wrote themselves into a song slot because
  they rode the import path; the JSON demos never did. Demos are content, not
  your work — neither kind writes a slot now, which is also what made the two
  behave so differently when a saved song shared their name.

- **One name, two songs — the app asks which you meant.** Saving your own song
  under a demo's name ("1979") left the demo button and the Song Slot list
  offering different music behind one label, each silently picking its own. A
  demo whose name you have saved now asks: *Load the demo* or *Load mine*.
  Escape, Cancel or a click outside load neither.

- **A demo the app can no longer find falls back to a real song.** The guided
  tour asks for one demo by name, and demo files are a drop-in folder anyone can
  rename in — so renaming that one file used to turn the tour's headline step
  into a no-op, with the next step narrating a transport playing silence. An
  unknown demo name now loads the first demo instead of nothing. (Pressing Load
  on a song slot that vanished mid-click still does nothing, deliberately —
  loading something unrelated would be a worse answer.)

- **Adding or editing a demo song can no longer break the test suite.** Adding
  one demo pushed another past the ten that fit the row, into the "All Demos"
  overflow — and five tests that clicked that one by name started failing over a
  change that broke nothing. Tests now pick demos by *kind*, read expected values
  out of the shipped files, and use their own song rather than a demo as a
  fixture; a guard fails any test that spells a demo's name. Adding a demo is
  once again a pure data drop-in.

### Fixed

- **`llms.txt` told AI agents the song format was a version behind.** Its
  formats-and-versions table still advertised `websynth-song` v6 after v7 added
  per-slot transposes, so an agent reading the published guide could author to a
  stale contract. The file states the version in four places and the test that
  guards it only ever checked one of them; it now pins all four, counts the
  version-history list, and separately fails if the superseded version survives
  anywhere it should not.

- **A mistyped automation target no longer disappears in silence.** Point the XY
  pad, a per-bank override or a motion track at a parameter that does not exist
  — `filter.cuttoff` for `filter.cutoff` — and that lane simply never moved:
  nothing said so when the song was written, when it was imported, or while it
  played. Songs still **load** (one authored on a newer build may legitimately
  name a parameter this one lacks, and refusing it would orphan the song), but
  the import toast now says how many targets were not recognised, and
  `validate_song` returns them as warnings so an AI agent can fix a lane it
  cannot hear.

- **The arpeggiator's 1/32 setting now plays 1/32.** It was in the dropdown and
  it did nothing: the clock ticks in sixteenths and the arp fired once per tick
  whatever you picked, so 1/32 was note-for-note identical to 1/16. It now
  schedules both hits of the step, and the gate is measured against the shorter
  step.

- **The schema links the MCP server hands an AI agent now work.** They were
  built from a base URL that defaulted to a local dev server, so unless one
  happened to be running, every link in the song and preset guides — and every
  share link the server made — pointed nowhere. They point at the published site
  now; `WEBSYNTH_BASE_URL` still redirects them at a dev server or a fork.

- **Save no longer overwrites another song without asking.** It was the one
  path that could destroy a saved song with no dialog and no undo: type a name
  something else already used and it was gone. Saving onto a song you have not
  been working on now confirms first. Re-saving the song you *are* working on is
  unchanged — still one click, edits and all.

- **"Replace it" now sticks.** Importing a song whose name matched a saved slot
  asked "Replace your saved song?" every single time — even right after you had
  replaced it, and even when the slot already held that exact song, so the same
  share link re-asked forever. The prompt now appears only when the saved song
  genuinely *differs* from the one arriving; re-importing a song you already
  have saves silently. An edited song under a saved name still asks, which is
  what the prompt is for.

- **The LFO panel sits on its neighbours' baseline on every machine.** Its
  **1 / 2** tab row is built to be exactly as tall as a plain panel title, but
  the title's height was left to the font — and the app's Inter is whatever your
  system substitutes. Where that substitute set 10px text tighter (most Linux
  setups), every plain panel header came up 3px short and the LFO panel's knobs
  stood proud of the row. Both heights are now fixed, so the faceplate lines up
  whatever font you have.

## [2.7.1] - 2026-08-04

### Fixed

- **The Motion tab's axis pickers open a readable list again.** When an axis
  follows the XY Pad rather than carrying its own assignment, its picker is
  dimmed to say so — but that dimming was also fading the *open* parameter list
  and letting the pads below paint over it, so picking a parameter meant reading
  grey-on-grey text through the grid. The list now opens at full strength and on
  top of everything, while the picker itself still reads as inherited.
- **The model number sits straight in its box.** `G1-J8` was riding a pixel high
  and a couple of pixels left inside its outline. It is centred now — on the
  faceplate, in About, and on the start screen.

### Changed

- **The model number on the faceplate is now `G1-J8`** — the synth has eight
  voices, and the badge now says so. Nothing else changed: same instrument, same
  presets, same songs.
- **The ⓘ button now wears the badge it switches on.** While the info badges are
  showing, the button's icon fills in solid — the same orange circle with a dark
  `i` as the badges floating over the controls — so the way to switch them off
  again is the thing that looks like them. Switched off, it is the same outline
  it always was.
- **The Presets info badge moved onto the preset selector.** Perched on the Save
  button it sat almost next to the ⓘ button and drew the eye away from it.

## [2.7.0] - 2026-08-02

### Added

- **A second filter, with a character the first one cannot have.** The FILTER
  panel has a **LADDER / POLY** switch. **LADDER** is the filter you already
  know — warm, growly, saturating at every stage — and it stays the default, so
  nothing you have saved changes. **POLY** keeps its **low end** as you raise
  RESO: where the ladder trades bass away for the resonant peak, POLY lets the
  peak scream *on top of* a full bottom end. Its stages are clean and the
  distortion lives in the resonance instead, so the tone is glassier and more
  open, and DRIVE bites without turning to mush. The two are level-matched, so
  flipping the switch is a change of character, not of volume — try it on a bass
  line with RESO cranked.
- **A SHAPE knob that changes what kind of filter you have.** On POLY, SHAPE
  morphs through four shapes — **LP24** (steep and dark), **LP12** (gentler, more
  air), **BP12** (band-pass: hollow and vocal, lovely on pads) and **HP24**
  (high-pass: bass gone, all glass and attack). The instrument had no band-pass
  or high-pass at all before this. Because it is a knob and not a menu, the LFO
  can sweep it — point the LFO at the new **shape** destination — and so can the
  XY Pad and the motion sequencer, so the filter *type* can move through a bar.
  It is greyed out under LADDER, which is low-pass only.
- **Filter key tracking.** A **KEYTRK** knob adds the note you are playing to the
  cutoff, so a patch keeps its timbre as you move up the keyboard instead of
  going dull two octaves up. At full tracking a self-oscillating filter becomes
  playable as a pitched voice. It works on both filter models and defaults to
  off, so no existing sound moves.
- **Three factory presets built around the new filter** — **ember** (an acid bass
  whose bottom stays put under a screaming resonance), **vellum** (a band-pass
  pad with the LFO breathing the filter shape open and closed) and **prism** (a
  thin, glassy high-pass pluck that tracks the keyboard). Switch any of them to
  LADDER to hear what POLY is doing.
- **The LFO can now sweep the sound across the stereo field.** Pick **pan** as
  the LFO destination and the whole synth channel — including its delay and
  reverb — drifts between the speakers, following the same rate, depth and
  waveform the LFO is already set to. A slow sine gives a wide, breathing pad; a
  square wave gives hard left/right alternation. It sits at the very end of the
  synth channel, so switching it on costs nothing anywhere else, and the movement
  is captured when you render a bank to the sampler.
- **The motion sequencer now shows you the value you are setting.** Every lane —
  XY, A and B — carries a readout at the end of its header, and a small bubble
  follows the cell you are dragging. Both show the step number, the level as a
  plain 0–1 number and what the parameter itself reads (`06 · 0.40 · 40%`), and
  the readout **stays put** after you let go, so you can set A, look at it, and
  match B against it. Until now that number lived only in the hover tooltip:
  delayed on a mouse, invisible while you dragged, and absent altogether on a
  phone.
- **Hold a motion cell to read it without changing it.** Pressing a pad used to
  overwrite it instantly, which made checking what lane A holds — the exact
  thing you need before setting lane B to match — destructive. Press and hold
  still for a moment and the pad just tells you its value; nothing is written,
  on release either. A tap and a drag behave as before.
- **Pulse width, and an LFO destination that finally does something.** The square
  wave has a **WIDTH** knob — it appears only when square is selected, since it
  means nothing for the other shapes. At 50% it is the plain square you had
  before; narrowing it thins the tone toward a reedy, hollow buzz. Point the LFO
  at **pulse** and it sweeps that width for the classic PWM string/pad shimmer.
  Every width is built to be alias-free, so it stays clean at the top of the
  keyboard.

### Changed

- **Motion cells now snap to steps of 0.05, with Shift for anything in
  between.** A motion pad is 64 pixels tall and the value follows your pointer
  exactly, so landing on the same level twice — let alone on two different lanes
  — meant pixel-hunting. Drags now settle on round twentieths, which is what
  makes "give A and B the same value" a thing you can simply do, and the only
  way to do it at all on a touchscreen, where there is no modifier key. Hold
  **Shift** while dragging for fine, unsnapped control, the same modifier the
  knobs use; pressing with Shift held nudges from the value already in the cell
  instead of jumping to your finger. Nothing you have saved changes — only newly
  drawn values snap.
- **The LFO RATE knob now turns in octaves instead of hertz.** It used to be
  linear, which put everything musically useful — the slow 0.1–1 Hz drifts that
  pads and PWM live on — inside the first few millimetres of travel, while half
  the dial did nothing but climb from 10 Hz to 20 Hz. Equal turns now multiply
  the rate by an equal factor, the way the rate pot on a hardware LFO works, so
  slow rates are finally dialable and 1 Hz sits at twelve o'clock. **Your saved
  sounds are unchanged** — the rate is stored in hertz, so every patch loads at
  exactly the speed it always had; only its position on the dial has moved. The
  one exception: a **motion lane** assigned to the LFO rate stores dial
  positions rather than hertz, so such a lane replays at different speeds than
  it was recorded at. No demo song has one.
- **The LFO RATE knob now shows you where it stops mattering.** On the **pulse**
  destination the pulse width only follows the rate up to 10 Hz — that was
  written under the panel, but the knob's orange ring kept filling all the way to
  20 Hz as if something were still happening. The ring now stops at 10 Hz and the
  travel beyond it is marked in dim red, so you can see the limit coming before
  you reach it. Nothing about the sound or your saved patches changes: you can
  still turn it to 20 Hz, the readout still says so, and every other destination
  still uses the full range with no red at all.

### Fixed

- **The LFO's "pulse" setting used to silence the LFO instead of modulating
  anything.** It had been listed as a destination — and the mod-wheel help even
  promised "PWM movement" — but nothing was ever wired to it, so choosing it
  simply stopped the LFO dead. It now does what the label always said.
- **Hard tremolo no longer clicks.** With a square or sawtooth LFO shape on the
  **amp** destination, the volume used to jump between values instantly, which
  ticked on every edge. The movement is smoothed just enough to remove the tick
  without rounding off the shape.
- **The search box on long dropdowns is readable again.** Menus with 30 or more
  options carry a filter field, and it was being drawn in the faceplate serif at
  a size meant for short control labels — hard to read exactly where you are
  typing. It, and the "No match" line, now use the interface font.
- **The `BAR n/N` readout above each step grid no longer wiggles as it counts.**
  It was set in the faceplate serif, whose digits are different widths, so the
  `/N` after the bar number shuffled sideways every bar. It now uses the same
  monospaced figures as the transport's own position readout.

## [2.6.2] - 2026-07-31

### Fixed

- **On a French or German keyboard the instrument played the wrong notes.** The
  computer-keyboard mapping assumed a US layout, so on AZERTY the key in the
  bottom-left corner — the one printed **W** — sounded a D from the octave above
  instead of the bottom C, and on QWERTZ the Y and Z keys were swapped. **Help &
  About** now carries a layout picker (QWERTY, AZERTY, QWERTZ, Dvorak) that
  remaps the keys the moment you choose, and on Chrome and Edge it works out your
  layout for itself. The keyboard diagram relabels to match, so what is drawn is
  what is printed on your keys.
- **The two icons in the header did not do what they promised.** The little ⓘ
  badges that explain each section were switched on from the **?** button, behind
  a menu — while the **ⓘ** button opened the About box, which never mentioned
  them. Now each does exactly one thing: **ⓘ** turns the info badges on and off
  and lights up while they show, **?** opens Help & About. The menu between them
  is gone, and so are the three undocumented gestures that existed to skip it.
  **Take the guided tour** moved into Help & About, above the shortcuts, where it
  is the one thing in that box you can actually press.
- **The keyboard shortcuts were a wall of letters.** They are drawn as keys now,
  and the two note rows are laid out like the keyboard itself — the sharps offset
  above the naturals, with gaps where a piano has none — so the mapping can be
  seen instead of worked out. Only real keys are drawn as keys, so "**Shift** +
  drag" now reads as a key plus a mouse action rather than two keys. The list
  shows the first rows by default with **Show all** for the rest, so the box fits
  on a phone again.
- **Pitch bend sat on two keys side by side.** `.` bent up and `/` bent down,
  which is only memorable once someone tells you. Bend up moved to `'`, directly
  above `/`, so the higher key bends higher. `.` no longer bends.
- **A pitch bend could stick.** Holding `/` and pressing Shift before letting go
  left the pitch bent until you pressed a bend key again. Both bend keys are now
  recognised by their position on the board, which also makes them work on
  layouts where `'` is a dead key.
- **About and the start screen showed a flattened copy of the logo** — one plain
  line of text where the header shows the VAST / G1-J8 faceplate. All three now
  draw the same badge from the same place.

## [2.6.1] - 2026-07-31

### Security

- **A shared song can no longer take the instrument down.** Songs travel as
  links, files and project zips, so a song is a document written by whoever sent
  it — and the loader trusted it further than it should have. It now checks
  *magnitude*, not just shape: notes must be real MIDI notes, arrangements have a
  ceiling of 1024 bars, and a link or zip that unpacks to more than its size
  budget is refused while it unpacks rather than after. A link small enough to
  paste into a chat message could previously unpack to gigabytes and take the tab
  with it.
- **A `#songUrl=` link asks before it downloads anything.** These point at a song
  hosted elsewhere, and they used to fetch it the instant the page opened, before
  you had touched anything. Now you get told which site it wants to talk to and
  can say no — and the link has to be `https`, which also stops one being aimed
  at a device on your own network.
- **Importing a song no longer quietly replaces one you saved under the same
  name.** The song's name comes from the file, so a link could name itself after
  a song of yours and overwrite it at load. If the names clash you are asked
  first, and the import still loads either way — declining only keeps your saved
  copy.
- The app now ships a Content-Security-Policy and, on hosts that support response
  headers, refuses to be embedded in a frame. Nothing here was exploitable — it
  is the seatbelt for a future mistake. See `DEPLOYMENT.md` if you self-host.
- A WiFi-synced peer can no longer send a malformed tempo that stalls your
  transport, and the MCP server's `save_song` / `save_preset` can no longer be
  talked into writing outside their working directory.

### Fixed

- **Some Android phones went haywire when the screen turned off** — crackling,
  and the sequencer racing away. Two separate things were wrong. The racing was
  the app catching up: those phones freeze the page for a minute at a time while
  the audio clock keeps running, so on waking it played the whole missed minute
  at once — hundreds of notes on top of each other. It now recognises that it was
  frozen, drops the stretch it slept through, and picks up from the step it was
  on. The crackling was Android throttling the app because, playing sound the way
  a synth does, it did not look like a music player to the system. **It now
  registers as one**: an Android phone shows VAST G1-J8 in its notifications and
  on the lock screen, with working play and pause, and the system stops starving
  it. Phones and tablets that already played fine with the screen off are
  unaffected. Coming back to the app also wakes the audio up again on Android,
  which it previously only did on iOS.
- **The synth now goes quiet instead of crackling when a device can't cope with
  running it in the background.** Some phones throttle an app the moment it is
  hidden — screen off, or just switched away from — and starve its audio no matter
  how much slack you give it (a bigger buffer, fewer voices and registering as a
  media player all failed to help on a Pixel 8a, while a Samsung tablet on the same
  build plays through it fine). So the app now *listens to itself*: while it is in
  the background it watches how the audio is actually doing, and if it is genuinely
  breaking up it fades out and pauses rather than making that noise. Come back to
  the app and it picks up exactly where it was. Nothing is switched on by device
  type — a device that plays cleanly in the background is never interrupted, so
  playing with the screen off keeps working wherever it already worked. About →
  Debug now shows the readings behind that decision.

- **Opening the app could pop or click.** Sound started at full volume the
  instant the audio device woke up, so the device's own start-up transient
  arrived at full level. It now fades up over a sixth of a second — inaudible as
  a fade, but there is nothing left to click.
- **One bad note in a shared song could stop the transport dead until you
  reloaded.** A note far outside the audible range asked the oscillator for an
  impossible frequency; that raised an error inside the scheduler, which then got
  stuck re-running the same step forever — silencing the drums, sampler, motion
  lane and playhead along with it. The note is refused at import now, and, more
  to the point, the clock keeps running even when something downstream of it
  fails: one broken lane can no longer stop the others.
- **Export Song could never finish on a very long arrangement.** Past about 4096
  bars its stopping point was one the transport counted straight past, so the
  render simply kept going, filling memory until you gave up. It now counts the
  bars it has rendered rather than watching for a number that never arrives.
- A tempo of "not a number" — reachable over WiFi sync — used to be accepted and
  stall the scheduler; it is now ignored, as is a corrupt saved preset value.

## [2.6.0] - 2026-07-28

### Added

- **A floating RECORD window.** Free-form recording used to be one button on the
  Song tab, which meant going there to start a take and going back to stop one.
  It now opens a window that floats above the app and stays live on every tab —
  or press **Shift + R** to open and close it from anywhere. It has a running
  timer, a red light that actually tells you it is recording, and a **Pause**
  that pauses the *recorder* rather than the music: the transport plays on and
  the paused stretch is simply left out of the file, so you can drop out and
  punch back in.
  **Stop no longer writes the file.** It ends the take and offers **Save** or
  **Discard**, so a fluffed take never lands in your downloads uninvited —
  closing the window with one still unsaved asks before throwing it away.
- **Export Song asks how you want it rendered.** A small dialog now offers the
  format, how many times the song should play through (up to 10, for when one
  pass is too short to be a track), and **an empty bar at the end** — on by
  default — so a long reverb or delay *decays* instead of being chopped off
  350 ms after the last step. It shows how long the render will take before you
  commit, since it renders in real time.
  The Song tab's WAV/MP3 switch is now the **default** for both surfaces: each
  can override it for one export or one take without changing it.
  The dialog then **stays open and shows the render happening** — a progress bar
  and the bar it is on, then "preparing your download" while it encodes. It used
  to close and leave you watching an app that looked frozen for as long as the
  render took. There is a Cancel that genuinely cancels, and closing the dialog
  cancels too.
- Recording a free-form take **no longer locks the playhead**. Scrubbing and the
  machine rulers stayed greyed out for the whole take before; only Export Song
  and Import-into-sampler need that, because only they measure their capture in
  bars.

### Changed

- On phones, the Song tab's machine links (Sequencer, Drums, …) drop their `↗`
  glyph. The four cards are already two-up on a narrow screen, and the arrow was
  spending width the machine's name needed — it exists to advertise a hover
  affordance, which a touch device hasn't got.

### Fixed

- **Loading a song — or starting a new one — now returns the playhead to the
  start.** A song file carries patterns and chains but no position, so every load
  used to hand the incoming song the *previous* song's playhead: a demo clicked
  mid-play picked up wherever the old arrangement had reached, and after New the
  transport readout still quoted a bar from the song you had just cleared. Load,
  the demo buttons, Import/Paste/share links and New all land on bar 1 now — and
  the incoming arrangement plays its first bar in full rather than jumping a slot
  at the next bar line.
- **The transport readout no longer counts bars the song doesn't have.** It
  printed the absolute bar, so a one-bar song — the default, with no chain lane
  enabled — climbed 1.01, 2.01, 3.01 … next to a scrubber with a single cell. It
  now wraps at song length, reading the same bar the lit cell shows.
- **Stopping a song no longer leaves a note hanging.** A step tied into the next
  one deliberately schedules no note-off — the release is the *next* step's job —
  so when the transport stopped, that step never came and the note rang on until
  you hit Panic or loaded a demo. Stop now releases every sequencer track's held
  note at the point its own gate said it would end. It is a release, not a kill:
  the reverb and delay tails ring out exactly as before. A long sample on a tied
  (or full-gate) sampler step had the same problem and not even Panic could
  silence it; those are now faded out on Stop too — except during a song export or
  a bank render, where the tail is deliberately being captured.
- **Keys no longer stay lit on the on-screen keyboard.** The OCT slider shifts
  which key plays which note, and a lit key was looked up by note *again* when it
  came time to unlight it — so moving OCT while the sequencer ran, or loading a
  demo (which restores that song's own OCT), sent the unlight to a different key
  and stranded the original one until the next Stop. A lit key is now remembered
  as the key it lit, so it always clears. Two follow-ons from the same cause: OCT
  no longer hangs a voice when moved while a key is held, and the `←`/`→` octave
  shortcuts no longer strand a note when pressed mid-hold. A ratcheted step also
  keeps its key lit for the whole step instead of just the first sub-hit.

### Added

- **An audio bench, so a change to the sound gets heard before it ships.**
  `npm run bench:audio` renders a take through the *real* engine — voices,
  filter, FX chain, the app's own recorder — straight to a `.wav` you can play,
  and `npm run bench:metrics` measures or A/B-compares two takes. Nothing user-
  facing changes; it closes a gap in how this project is verified. The test
  suite proves DSP is bounded, finite and cheap, and says nothing at all about
  whether it sounds like anything — which is the *first* priority in ADR-010 and
  the one thing nothing automated was covering. See
  `specs/recipes/verify-audio-by-ear.md`.

## [2.5.2] - 2026-07-27

### Changed

- `SONG_VERSION` and the set of versions the importer accepts now live in one
  place, so the published schema, `llms.txt` and the authoring guide can't drift
  from it again — the test suite fails if any of them names a different version.

### Fixed

- **The song format's version is no longer misreported to AI agents.** Two places
  that agents actually read had fallen behind the real format (v6): the canonical
  example in the ✨ AI Prompt / MCP `get_song_format` guide still said `"version": 4`
  — contradicting the field list directly above it — and the MCP `expand_song` tool
  described its output as "v3", which it had been advertising since three format
  bumps ago. The authoring dialect's own rule was documented wrong too: it expands
  to the **lowest** version that can hold what you wrote (3, 4, 5 or 6), not "the
  latest". Nothing about how songs load or save changed.

## [2.5.1] - 2026-07-26

### Changed

- **The playhead ruler above each grid now says what it means.** It had two
  problems that made it read as inert. The mark showing "where Play will start"
  looked identical to the one showing "the transport is here", so clicking a tick
  while stopped gave no feedback at all — there are now **two** marks: a filled
  tick is the playhead, an outlined one is your start point, and while stopped you
  see only the outline, because nothing is playing. And the `BAR n` counter
  climbed forever — 1, 2, 3 … 37 — on a song that was one bank looping, which is
  what you have until you switch a Chain on. It now reads **BANK A**, matching the
  A/B/C/D buttons, and only becomes **BAR 3/4** once a chain gives you real bars —
  wrapped at the song's length, so it finally agrees with the Song tab's scrubber.
- **You can change bar from the ruler.** In bar mode the readout gains `‹` `›`
  arrows that step one bar while keeping the same step within it — the one move
  `Shift`+`←`/`→` cannot make, since those jump to the top of the bar. Previously
  the ruler could only move you *inside* the bar you were already in, and changing
  bar meant going to the Song tab.
- **Chain, Mute and Solo are on every machine's own tab**, right after its on/off
  switch — the same three controls the Song tab's lane card carries, sharing the
  same buttons and the same state, so the two surfaces always agree. Silencing a
  machine, or soloing it to hear what you are editing, no longer means a trip to
  the Song tab. Motion has no Solo, exactly as on the Song tab: it makes no sound
  of its own.

### Fixed

- A refused playhead move (while following an external clock, or mid-export) no
  longer leaves the ruler's tooltips promising a move that will not happen.

## [2.5.0] - 2026-07-26

### Added

- **You can move the playhead.** Every machine tab now has a position ruler above
  its grid: click a column to jump the transport there, while playing or while
  stopped. Stopped, it sets where Play will begin — so auditioning bar 3 of an
  A-A-B-A song no longer means playing from the top and waiting. `Home` returns to
  the start and `Shift`+`←`/`→` step a bar at a time. The ruler also shows where
  the transport is in cases the grid highlight never could: while stopped, on a
  machine that is switched off, and while you edit one bank as another plays.
  Moving the playhead is refused while following an external clock, or while a
  song export or a bank render is capturing.
- **A transport you can undock.** The Song tab gains a one-line transport row —
  back-to-start, a `bar.step` readout and a scrubber with one cell per bar of the
  song, so you can jump straight to bar 3 of an `A A B A` chain. The scrubber is
  laid out as a timeline: square segments on a black bed, one line however long
  the song is, scrolling to follow the playhead. Its **TRANSPORT** button opens a
  floating window (like LIVE FX) carrying Play/Stop as well, which keeps working
  on every other tab, so the Song panel gives that height back rather than
  duplicating it. BPM and Swing stay where they always are — in the header.
- **Help badges for both**, in help mode: one on every machine tab's ruler and one
  on the Song tab's TRANSPORT button.
- **A help badge for Live FX**, on the LIVE FX button — the last section of the
  Song tab that didn't have one. It covers the DJ filter, Fill, Stutter and its
  slice sizes, Drop, Tape Stop and the XY Pad, and reads as the companion to the
  TRANSPORT badge on the row above.
- **Long dropdowns can be typed into.** The pickers that list every parameter —
  the XY Pad's two axis assignments and the Motion sequencer's per-track params —
  hold about 200 entries, so choosing one meant scrolling roughly twenty screens.
  They now open with a search field focused: type `delay`, press Enter, done. It
  appears only on lists long enough to need it, so the small pickers (LFO
  destination, drum model, kit) look exactly as before.
- **Every dropdown answers to the arrow keys.** `↑`/`↓` step through the options
  one at a time, `Home`/`End` jump to either end, and `Enter` takes the one
  you've landed on — so any dropdown can be driven without the mouse. On a
  filtered list the arrows skip whatever the search has hidden, and running off
  the bottom puts you back in the search field.
- **Help badges are one gesture away.** Switching them off has always been a
  single click on the lit Help button; switching them *on* meant opening the Help
  box first. Now `Shift`-click the Help button — or press and hold it on a phone —
  and the badges appear immediately, with no dialog in between. The same gesture
  switches them back off, and the `?` key does either. Both are listed in the
  About box's shortcut list.

### Changed

- **Ten demo songs are visible on the Song tab**, up from six. The library has
  grown to seventeen; six inline meant two thirds of it sat behind the
  "All Demos" toggle, which still reveals the rest.
- **Sync and Audio share a row on the Song tab.** Audio export now comes last —
  it's the tab's final step — with Sync above it, and on screens wider than
  1280px the two sit on one line, Sync at the left edge and Audio at the right.
  Two short rows were spending a whole row of height on empty space.

### Fixed

- **The playhead no longer fades into place.** The position rulers and the song
  scrubber cross-faded every time the playhead moved — 9 times a second on every
  visible ruler — which read as lag and repainted for nothing. They now move
  instantly. The compressor gain-reduction meters lost their smoothing for the
  same reason and a better one: it was slower than the meter's own update rate,
  so a fast transient's peak was never actually reached and the compressors
  looked like they were working less than they were. The Play button's idle
  pulse — the app's only always-on animation — was re-cut to fade a lit overlay
  instead of repainting the LED every frame. It looks the same; it just stops
  costing anything while the app sits idle.
- **The arrow keys are readable in the About box.** The keyboard-shortcut list is
  set in a monospace face that has no arrow glyph, so the browser substituted a
  much smaller one and `←  →` came out as unreadable dashes. Arrows are now drawn
  at a legible size. The list also gained the shortcuts it had been missing —
  `Home` and `Shift`+arrows for the playhead, `Delete` and `Ctrl/Cmd+Z`.
- **Motion automation no longer freezes when you switch away.** Backgrounding the
  tab (or leaving the installed app) stopped the motion sequencer dead while
  everything else kept playing, so the song came back missing its filter sweeps —
  the params stayed stuck wherever they were the moment you looked away. Motion now
  keeps running in the background like the rest of the transport, at the same rate,
  and is exactly where the curve says when you return.

## [2.4.1] - 2026-07-24

### Changed

- **The app starts faster.** Every visit used to download and unpack all fourteen
  built-in demo songs — a third of a megabyte of data — before the synth appeared,
  to play at most one of them. Demos are now fetched the moment you click one, so
  the app boots with a much smaller download. The trade: a demo you have never
  opened is not available offline until you have played it once, which is already
  how the two project demos worked.
- **Less work between you and the sound.** The reverb used to build all five of its
  room sizes for each of the three effect chains as the app started — fifteen
  renders, most of them for sizes you never pick. Each size is now built the first
  time it is chosen and shared by all three chains. Dragging a DRIVE knob no longer
  rebuilds its distortion curve on every pixel of the drag, the filter's per-sample
  maths does half as many saturation calculations (the sound is unchanged — bit for
  bit), and a pattern grid on a tab you are not looking at stops redrawing its
  playhead sixteen times a bar. Switching to that tab still shows the step playing
  right now, not the one it was left on.

### Fixed

- **Songs with motion automation are saved again.** The Motion sequencer writes to
  its parameters continuously while the transport runs, and every one of those
  writes looked like an edit — which kept postponing the automatic save. As long as
  a motion song was playing, the working session was **never** written, so closing
  the tab lost everything since the last manual save. Playing a motion song also
  marked your preset as edited when you had touched nothing. Automation is no longer
  mistaken for an edit; the knobs still move with it exactly as before.
- **The per-step Velocity / Gate / Prob sliders no longer slow the whole app down.**
  Each of the nine sliders (three per machine) was listening to every mouse movement
  anywhere on the page, not just its own drag.
- **The Debug panel no longer costs anything while it is folded shut.** Its live
  readout refreshes twice a second, and that kept happening whenever the About
  modal was open — even with the Debug section collapsed and nothing on screen.
  Two of those rows walk your whole browser storage on every pass, which is real
  work to do behind a playing track on a slower device. The readout now runs only
  while the section is actually expanded, and the expensive rows tick on a slower
  schedule than the live ones.

## [2.4.0] - 2026-07-24

### Added

- **Paste a song straight from an AI reply** — AI agents answer with JSON in the
  chat window and almost never offer it as a download, so you had to save it to a
  file before the app would look at it. There is now a **Paste** button next to
  Import in the Song panel, and the ✨ **AI Prompt** modal ends with a third step
  that takes the reply directly. Paste the whole answer — code fences and the
  chatter around them are fine, they get stripped — and a line under the box tells
  you what it recognised before anything is applied. **Preset and bank JSON works
  in the same box**: it is routed into the preset import review instead of being
  refused.
- **AI agents can author sounds, not just songs** — the bundled MCP server gains
  `get_preset_format`, `validate_preset`, `expand_preset` and `save_preset`.
  Validation is real: a made-up parameter name or a value outside a knob's range
  is an error the agent can fix, and setting the song's tempo from inside a sound
  is flagged. A sparse patch ("just these eight parameters") is expanded to a
  **complete** sound, so it can't inherit leftovers from whatever was loaded
  before. Both preset and bank formats now have published JSON Schemas.
- **The Debug panel can now do things, not just show them** — **About → Debug**
  gains buttons for the problems you can only really hit on a phone or a remote
  test device, where there is no console: **Suspend/Resume** the audio, **Panic**
  (all notes off), a **Test tone** that goes straight to the output (so it tells
  you the device is silent even when your mix is muted), and **Copy report**,
  which puts the whole readout — version, browser, every row — on the clipboard
  to paste into a chat. New rows cover transport/tempo, audio latency, local
  storage use, the autosaved session, the service worker, MIDI ports and the
  wake lock — and the session, sampler clips and service worker each have a
  guarded **Clear/Unregister** so you can drop a wedged one without a full
  factory reset.
- **Your sampler sounds now survive a reload** — clips loaded into sampler slots
  are kept on the device (in IndexedDB, alongside the existing session autosave),
  so closing the tab and coming back gives you the audio, not just the filename
  with a "reload me" hint. Works for every way a slot gets filled: Load, a
  recorded or edited sound, an "Import into sampler" render, and a project zip.
  A short toast tells you how many clips came back, and **About → Debug** shows
  how much space they take. Restoring factory settings clears them too.
- **The Render button explains itself** — the Sequencer's "Import into sampler"
  section now carries a help badge (turn badges on from **Help**): what the
  import is for, and why pressing Render plays the bar **twice** — the second
  pass is the one it keeps, so the reverb and delay tails are already blended in
  at the start of the loop instead of the sample starting dry.

### Fixed

- **Sampler filename slots look like inputs again** — the slot showing each
  sample's name had lost its box (background, border and shadow) in the CSS
  refactor and read as flat text. It's back to a boxed field matching the Load
  and ✎ buttons beside it, and the red "reload me" border shows again.
- **Loading a song no longer leaves the previous song's samples in the sampler**
  — a slot could show the new song's filename (or a blank placeholder) while
  still holding, and playing, audio from the song before it, with no "reload me"
  hint to give it away. A load now clears the audio of any slot it renames.
  Slots the new song names identically keep their sound, so reloading a song
  whose samples you already have still just works.
- **Motion banks filled only in their A/B tracks now light up** — a bank whose
  extra motion tracks held steps but whose XY lane was empty showed as an empty
  bank in the Motion tab's bank bar, so it was easy to lose. The bank dot now
  counts all three motion lanes, and updates as you edit the tracks.

- **Rest bars read clearly on the machine tabs** — while a lane sits out a bar,
  its bank dot now glows amber (resting) instead of the red "now-playing"
  colour, and the moving playhead is hidden rather than sweeping across bank A
  underneath the rest overlay. On the Motion tab the A and B lanes now dim with
  the rest glyph too, not just the XY pad — so all three lanes rest together.

- **Loading a song no longer inherits the previous song's motion** — switching to
  a song (or demo) that has no motion used to leave the old anchors, tracks and
  XY assignments in place, still automating parameters. A song load now clears
  motion authoritatively, so the Motion tab always reflects the song you loaded.
  (Loaded samples are deliberately kept, so switching songs doesn't discard audio
  you loaded into the sampler.)

## [2.3.0] - 2026-07-23

### Added

- **Paint a run of steps in one swipe** — press a step and drag across the grid
  to fill or wipe everything the pointer touches. Starting on an empty step
  paints steps on; starting on a lit one erases, so clearing a whole hat line is
  a single gesture instead of sixteen precise clicks. Works on the sequencer,
  drum and sampler grids, with a finger or a mouse, and diagonally across
  drum/sampler rows.

- **Hold a step to edit it without switching it off** — press and hold (or
  right-click) a lit step to select it for the edit row. The step stays exactly
  as it was, ready to retune.

- **Clear ▾ on every machine** — next to each machine's Undo button, a Clear
  menu wipes the whole bank, or just one row: the selected track or slot on the
  Sequencer, Drum Machine and Sampler, and on Motion a list of whichever lanes
  (XY, A, B) currently hold steps. A message appears with an Undo button, and
  one press brings everything back — a cleared bank costs exactly one undo, not
  one per step.

- **Delete key clears the selected step** — Delete or Backspace switches off the
  step you have selected on whichever machine tab is open.

- **Presets can leave the browser** — sounds used to live only in this browser's
  storage, so clearing your profile lost them and there was no way to move a
  patch to another machine or hand it to someone else. Two new files fix that:
  a **preset** holds one sound (`<name>.preset.websynth.json`) and a **bank**
  holds many (`<name>.bank.websynth.json`) — the traditional synth naming, where
  a patch is a single sound and a bank is a collection of them.

- **One Preset button for everything** — the header's Save button now opens a
  preset manager: save the sound you are hearing, export it as a preset, export
  a bank, or import a file. The bank export offers **Mine** (everything you have
  made or changed, worked out by comparing against the factory sounds) or
  **All**, and tells you how many presets and which ones.

- **Importing presets shows you what will happen first** — choosing a file opens
  a review list marking each incoming preset as new, already identical, or
  clashing with one you have. Where names clash you choose **Keep both** (the
  default — it lands as "lead 2"), **Overwrite** or **Skip**, and the button says
  exactly how many will be written. Nothing is saved until you confirm, and your
  current sound is never touched. Re-importing a file you exported yourself
  changes nothing.

- **Motion's A and B cells read as level bars** — they no longer draw the XY
  pad's vertical centre line. A track cell only has a height, so an axis line
  down the middle suggested a horizontal position that does nothing.

- **The Motion tab is laid out by lane** — each of the three lanes now carries
  its own controls on a line directly above its own cells, instead of the XY
  lane's settings being split between the top header and a row underneath the
  pads. The XY Pad button, the Y/X graph toggle, the SLIDE/STEP switch, the two
  axis dropdowns and the "inherited / graph" readout are together in one row, so
  the toggle sits beside the value it explains. All three lanes share the same
  16 columns, so step 5 lines up vertically across them, and a single divider
  separates the XY lane from the two tracks.

- **Two more automation tracks in the Motion sequencer** — each motion bank now
  carries two extra tracks alongside the XY pair, and each one drives a single
  parameter you pick yourself. A bank can move up to four parameters at once (the
  XY pair plus these two); or, because these two tracks are independent of the XY
  Pad, move just them and keep the pad free for playing live. Pick a parameter per
  track per bank, drag the cells to set levels
  and double-click to clear, exactly like the XY steps. They follow the same
  Slide/Step curve and the same flow across the bar line, and copying a bank
  brings the tracks and their parameter choices with it.

- **Slide or Step per motion lane** — the Motion tab's SLIDE/STEP switch used to
  apply to everything at once. Each lane now has its own, so the XY sweep and the
  two extra tracks can differ: ramp a filter smoothly while another parameter
  jumps and holds, in the same bar.

- **Four sequencer tracks** — the note sequencer now has four independent
  tracks per bank instead of one, so a bank can hold a chord or a counter-line
  without faking it through the arpeggiator or a second render. Track 1 is the
  sequencer you already had, unchanged; tracks 2–4 start empty and folded away,
  and unfold with a click (a song that uses them opens them for you). Each track
  has its own mute, and each holds its own notes and ties, so one track's rest
  never cuts another's held note short. Tracks 2–4 need **poly** voicing — in
  mono they dim and say so rather than fighting over the single voice, and
  nothing is lost when you switch back.

- **Files that went through the wrong door say so** — dropping a preset or bank
  on the Song tab's Import points you at the Preset button instead of reporting
  a broken song, and vice versa.

- **Empty slot in the FX rack** — on narrower screens the five effect panels sit
  in two columns and left one cell empty. It now reads as a vacant slot with
  room for another module's front plate: an inset, borderless recess, faintly
  lit at the centre and dark at the rim, with a colour-coded loom of cables
  dropping through it from the rack above — two ranks deep, the far one dimmer
  and finer — and one unused lead dangling its jack plug in mid-air. Purely
  decorative, and deliberately almost invisible.

### Changed

- **Knobs use the whole panel on tablets and phones** — on narrower screens the
  synth panels widen, and their knobs now spread evenly across that width instead
  of bunching in the middle. Sub/Uni and Filter drop from two cramped rows to a
  single row, and every panel gets the same generous, consistent spacing. On a
  wide desktop the layout is unchanged (Sub/Uni, Filter and the envelopes stay a
  tidy 2×2).

- **Switching a step off keeps its settings** — a step you toggle off holds on to
  its note, velocity, gate, probability, ratchet and tie, so toggling it back on
  restores it exactly as it was. Clearing a bank works the same way.

- **Audio buttons spell out the format** — on the Song tab, the Audio row's
  buttons now read **Export Song as WAV** / **Record as WAV** (or MP3), following
  the Format switch, so it is obvious what each will write. While recording, the
  button still just says **Stop**.

- **The tour shows you how to paint a pattern** — a new step lands on the drum
  grid (already full of the demo you loaded a moment earlier) and demonstrates
  tapping, dragging a run on or off, holding a step to edit it, and Clear ▾.

- **Help badges caught up with the app** — the Sequencer, Drum Machine and
  Sampler badges now explain drag-to-paint, hold-to-edit, Delete, Clear ▾ and
  Undo in the same words; the Sequencer badge covers its four tracks and why
  2–4 need Poly; Motion explains its two extra parameter tracks; and the header's
  **Presets** button has a badge of its own, spelling out the difference between
  a preset and a song and what the export/import review does.

- **Help badges sit still** — the little (i) badges no longer pulse, and they are
  a touch see-through, so a screenful of them is a quiet layer over the panels
  rather than a dozen things blinking at once. They still glow, and hovering one
  brings it back to full strength.

### Fixed

- **Selecting a beat-column step now shows** — on the Drum Machine and Sampler
  grids, a lit step on beats 1, 5, 9 and 13 kept its red outline when selected,
  so there was no sign of which step the edit row was about to change. It now
  takes the same yellow outline as every other step.

## [2.2.1] - 2026-07-21

### Added

- **Machine status lights** — the Sequencer / Drum Machine / Sampler / Motion
  tabs now carry a small LED, so you can see at a glance whether a machine is
  running without opening its tab: fully lit = on and audible, half lit =
  enabled but muted (or silenced by another lane's solo), unlit = off. It is an
  indicator only — clicking anywhere on the tab still just opens it.

- **Song tab lane titles are links** — the "Sequencer" / "Drums" / "Sampler" /
  "Motion" headings on the Song tab's chain cards now open that machine's tab
  (marked with a ↗).

### Changed

- **The app starts lighter** — the MP3 encoder is a large chunk of code that
  every visitor used to download and parse before the synth would boot, whether
  or not they ever exported an MP3. It is now fetched only when something
  actually encodes MP3, cutting roughly a third off the initial download. It is
  still quietly pulled in the background once the app is idle, so exporting MP3
  offline (as an installed app) keeps working exactly as before, and the export
  itself is unchanged — same 192 kbps, same files.

- **Motion curves now flow across the bar line** — a chained motion bank used to
  wrap back into itself at the end of the bar, so a move you built up over a bank
  quietly collapsed inside its final step: a filter sweep or delay throw ending
  high at step 16 raced back down to where the bank started before the next bar
  ever got a say. Motion now hands off instead. The last anchor of a bank ramps
  toward the *next* bank's first anchor, and a bank's opening anchor continues
  from the *previous* bank's last, so a curve drawn across a chain reads as one
  continuous gesture. If the next bar can't be carried into — it rests, holds no
  anchors, or drives different parameters — the value simply holds where you left
  it rather than sliding somewhere arbitrary. The Motion tab's graph draws both
  bar edges as dashed lines at the values that will actually play, so the seam is
  visible while you author instead of a surprise on playback. A bank that repeats
  (a single-slot chain, the same bank twice, or the lane switched off) behaves
  exactly as before.

### Fixed

- **Step Input can no longer record behind your back** — the Sequencer's Step
  Input kept capturing every note you played, even from a completely different
  tab, so an afternoon of fiddling with the Arpeggiator could quietly overwrite
  a riff you had already written (and, with Bank Follow on during playback,
  smear it across all four banks). It is now scoped to what you can see: it
  records only while the Sequencer tab is open, switching tabs or folding the
  pattern row switches it back off, loading a song or hitting New clears it, and
  arming it turns Follow off so your take stays in the bank in front of you.

- **Sync no longer holds your tempo hostage** — with Sync set to Slave,
  disconnecting (unplugging the MIDI cable, closing the WiFi link, or the other
  instrument simply going away) left the setting stuck "on": the BPM knob
  stayed greyed out and unmovable at the vanished master's tempo, and it
  survived a reload. Master/Slave is still remembered, but it now only takes
  effect while something is actually connected — otherwise it greys out to
  *armed*, the status line says why ("Slave armed — no clock"), and the tempo
  is yours again. It picks up by itself when the clock comes back, including
  after a virtual MIDI cable outlives the app behind it. If the link drops
  mid-song nothing lurches: the BPM knob adopts the tempo already playing. A
  brief dropout while playing still rides through untouched.

## [2.2.0] - 2026-07-20

### Added

- **Toast notifications** — a small bottom-center toast component (one at a
  time, optional action button, 8 s auto-dismiss) for non-blocking feedback.
  First consumer: the "Loaded … — Undo" safety net.

- **Session safety net** — your working session now autosaves continuously
  (closing or reloading the tab loses nothing; it restores silently on the
  next visit), and loading a demo/song/import over your work shows an
  **Undo** toast that brings everything back — including loaded sampler
  audio. New still asks first, then offers the same Undo. Accidentally
  clicking a demo can no longer destroy your song.

- **Pattern undo** — every machine (Sequencer, Drums, Sampler, Motion) has an
  Undo button next to its bank bar, plus **Ctrl/Cmd+Z** on that machine's tab:
  step toggles, per-step setting tweaks (a drag counts as one step), and bank
  copies all revert one gesture at a time, up to 50 deep per machine. Loading
  a song starts a fresh history.

- **Drum voice models** — every drum track can now swap its voice algorithm
  via a model dropdown in the Drum tab's sound-design strip: the 8 classic
  voices plus five new percussion synths (**Conga, Bongo, Cowbell, Clave,
  Shaker**). The grid row label follows the chosen voice, the choice is saved
  in songs/presets like any knob, and existing files keep their classic
  voices untouched.

- **Percussion kit** — a new factory kit in the KIT dropdown that turns the
  drum machine into a percussion section (congas, bongo, clave, shakers,
  cowbell) in one click. Randomize still shuffles timbre only — it never
  changes the selected voices.

- **Demo pair: 1985-1 & 1985-2** — a two-instance jam built from a Hands On
  demo MIDI: 1985-1 (bass + drums) and its companion 1985-2 (staggered string
  chords + syncopated percussion on the new voices), made to run together
  over MIDI clock sync (Master/Slave).

### Changed

- **Song export is pretty-printed** — the downloaded `.websynth.json` is now
  indented (matching `npm run clean:demos` byte-for-byte), so exported songs
  dropped into `src/state/demos/` produce readable git diffs. Save slots,
  project zips and share links stay compact. `npm run build` re-canonicalizes
  the demos automatically and CI's new `check:demos` fails on drift; all
  previously single-line demos were unfolded once.

- **Guided tour shows off the Song tab** — two new steps before the sign-off:
  one on the arrangement **chains** (banks chained a bar at a time, plus the
  per-lane mute/solo/level mixer) and one on the **live DJ FX** (Fill, Stutter,
  Drop, Tape Stop and the DJ filter). The tour now finishes with the Song tab
  open and ready to play, instead of parked on the Sequencer.

- **Mod wheel help badge tells the truth** — it now explains that the wheel
  boosts the LFO amount toward whatever destination is selected (wobble /
  vibrato / tremolo / PWM), and that it does nothing while the LFO
  destination is off.

- **Help button tooltip** — reads "Help & Demo Tour" while help badges are
  off (it opens the Help chooser, not a shortcuts list).

- **Snappier step grids and knobs** — dropped the CSS fade transitions on the
  seq/drum/sampler step buttons (background + per-step viz fill) and the knob
  arc. During chained playback every bank switch restarted hundreds of these
  transitions at once for pure style/paint overhead; states now snap instantly.

### Fixed

- **Zip demo names** — project-zip demo buttons prettify the filename
  (underscores → spaces), so `Run_Away_2.websynth.zip` shows as "Run Away 2".

## [2.1.1] - 2026-07-17

### Changed

- **Active Help button switches badges off in one click** — while help badges
  are showing (the Help button glows orange), clicking Help now turns them off
  directly instead of opening the Help menu first; when inactive it opens the
  menu as before.

- **Fullscreen button shows its active state** — the header fullscreen toggle
  now glows orange while fullscreen is engaged, the same treatment the Help
  button gets while help badges are showing.

- **Rest overlay steps aside while you edit** — a machine tab's dimming rest
  overlay now hides while that panel's Bank **Follow** toggle is off (Follow
  off means you're editing, and the grid should look editable); it comes back
  as soon as Follow is switched on again while the lane is still resting.

### Fixed

- **Motion froze the wrong value going into a rest bar** — with look-ahead
  scheduling, the last slice of the bar before a rest was cut off, so a final
  low anchor never wrote and the previous (often high) value stayed frozen
  through the rest. Rests and bank switches now land exactly on the *heard*
  bar boundary.

## [2.1.0] - 2026-07-16

### Added

- **Motion Mute on the Song tab** — the Motion card now has a Mute switch like
  the other machines: muting pauses the automation and returns every driven
  knob (and the XY Pad's axes, assignments and values) to its resting state;
  unmuting resumes mid-play.

- **Motion help badge** — help mode now pins an (i) badge to the Motion tab
  explaining the machine and, in particular, the Y/X graph view (the line
  projects one axis at a time; the dots never move).

- **Motion sequencer** — a new machine between Sampler and Song that automates
  the XY Pad's two assigned params from a 16-step × 4-bank grid. Every step is
  a mini XY pad: drag to set an anchor, double-click to clear; a graph line
  traces the selected axis across the bar (Y/X view toggle). Slide mode ramps
  smoothly between anchors (filter sweeps in one bar: anchor min → max → min);
  Step mode jumps and holds (param-lock stabs). Each bank can optionally
  override which two params it drives (e.g. bank A cutoff×resonance, bank B
  delay time×mix), falling back to the XY Pad assignment. Motion has its own
  arrangement chain lane and Song-panel card, respects rests, and restores
  every automated param to its pre-play value on stop. Song files grow to v4
  (additive — older songs load unchanged); the AI authoring dialect gains a
  `motion` key and both published schemas document it.

- **holistic1 + holistic2** — twin demo songs built for multi-synth play: each
  is a funky, syncopated 12-bar groove on its own (112 BPM, E minor, 12-bar
  blues form), but sync two instances (Web MIDI or WiFi) and play them together
  and the bass and lead hocket into one composite melody while the two half-kits
  (kick/snare/low toms vs claps/hats/high toms) merge into a full drum kit —
  down to a bar-12 tom fill that cascades across both machines. Demo drop-ins
  under `src/state/demos/` are now exempt from the SDD spec guard (they're data,
  not code).
  
- **Restore to Factory Settings button** — (About modal, under the keyboard
  shortcuts) clears all data saved on the device (presets, songs,
  settings) and reloads the app into its factory state. Guarded by a styled
  confirm dialog whose fine print quotes the classic exit warning: *“Everything
  not saved will be lost.”*

### Changed

- **Motion graph matches Step mode** — with STEP selected the graph draws the
  true jump-and-hold staircase (including the wrap-around hold before the
  first anchor) instead of a slanted line; SLIDE keeps the ramp.

- **Leaner spectrum analyser** — the scope's FFT size halved on every
  performance tier (weak/medium/strong now 256/512/1024): fewer, wider
  spectrum bars that read better, at half the always-on analysis cost.

### Fixed

- **Escape with a dialog stacked over the About modal** closed the About modal
  underneath instead of the dialog on top. Escape now closes only the topmost
  layer.

## [2.0.1] - 2026-07-13

### Changed

- **Header icon buttons** — the Save / Perf / About / Help / Fullscreen
  buttons are now compact SVG icon buttons (floppy, gauge, ⓘ, ?, expand
  corners) with descriptive hover tooltips and accessible labels, decluttering
  the header; Fullscreen moved to the end of the row and swaps to a
  compress-corners icon while active. The Perf gauge still tints red / amber /
  green with the resolved performance tier.
- **Dropdowns open at the current value** — every dropdown (preset selector,
  XY Pad axis pickers, drum kit, song/seq slots, mic device) now scrolls the
  selected option into view and focuses it on open, instead of opening at the
  top of the list; closing returns focus to the dropdown button.
- **Tidier wrapped header** — when the header wraps to two rows (≤1140px) the
  layout is now deterministic: the transport cluster (Play / BPM / Swing)
  leads the second row at the far left with the voicing cluster (Mono-Poly /
  Panic / Vol) at the far right; on the first row the preset dropdown + Save
  stay left while the utility icon buttons (Perf / About / Help / Fullscreen)
  push to the far right, and the `Preset:` text label is dropped to save
  width. On phones (≤720px) the ☰ menu toggle parks at the far right of the
  brand row.
- **Compact preset dropdown on phones** — below 720px the preset dropdown no
  longer grows as wide as the selected preset/demo name: it is capped at 90px
  and a longer name truncates with an ellipsis. Wider screens are unchanged.

### Fixed

- **Sequenced synth notes clicked at note-off** — notes triggered by the
  sequencer (and arpeggiator) were cut instantly at the gate boundary instead
  of fading over the amp release, producing an audible click; live keyboard
  playing was unaffected. The envelope now anchors scheduled phase changes at
  the value the curve reaches at the scheduled time, so gated steps release
  with the proper tail. The filter envelope is fixed the same way (its cutoff
  snapped too).
- **Right edge clipped between ~993 and 1140px** (e.g. iPad Pro landscape,
  1024px): the header could neither shrink nor wrap in that range, cutting off
  the Panic button and volume knob — and, on some setups, the MIXER panel
  column. The header now wraps onto a second row from 1140px down, and the
  layout grid gives it room instead of letting the wrapped row paint over the
  panels.

## [2.0.0] - 2026-07-12

### Added

- **Songs from any AI agent** — a compact, input-only **authoring dialect**
  (`websynth-song-author`, ~40 lines instead of 576+ grid cells: note names
  like `"A2"`, drum hit-lists like `"kick": [0,4,8,12]`, chain strings like
  `"AABA"`) that import expands into a full song. Every import surface accepts
  it (Import button, OS file launch, project zips, share links); it is never
  exported. Published JSON Schema at `/schema/websynth-song-author.schema.json`
  plus an `llms.txt` for crawling agents.
- **✨ AI Prompt upgrade** — the prompt now teaches the compact dialect first
  (complete quickstart example, anti-truncation output rules, both schema
  URLs), with the full canonical format as an appendix — so weaker LLMs stop
  truncating mid-song.
- **Share links** — Export → **Copy Link** puts the whole song in a URL
  (`#song=…`, compressed into the hash; it never reaches a server). Opening
  the link loads the song; `#songUrl=<https url>` loads a hosted song/project
  file.
- **MCP server** — `scripts/mcp/` ships a zero-dependency MCP server (auto
  set-up in Claude Code via `.mcp.json`) giving tool-using AI agents a full
  authoring loop: `get_song_format`, `validate_song`, `expand_song`,
  `save_song`, `make_share_link`.

- **Install it as an app (PWA upgrades)** — added to your homescreen /
  installed from the browser menu, VAST now behaves like a native instrument:
  - **Works offline** after the first revisit (a hand-written, dependency-free
    service worker caches the app — production only, versioned per release).
  - **Keeps the screen awake while audio runs** (Screen Wake Lock, following
    the audio engine's state; released when audio stops, re-acquired on
    return to the tab).
  - **Fullscreen**: the installed Android app launches with no status bar,
    and a **Full/Exit** toggle in the header works in the browser too
    (hidden on iPhone, which has no fullscreen API).
  - **Opens song files directly** (desktop): `.json` and `.websynth.zip`
    files can be opened with the installed app and import exactly like the
    Import button.
  - **iOS polish**: a proper homescreen icon (PNG — iOS ignores SVG icons),
    and on iOS 17+ the synth now stays audible with the mute switch on via
    the standard Audio Session API (older iOS keeps the silent-loop
    workaround).
  - A second launch focuses the running instance instead of starting a
    second one (two instances would both make sound).

- **Export Project (song + sampler audio in one zip)** — the Song tab's
  **Export** now opens a chooser: **Song (.json)** (the unchanged format) or
  **Project (.zip)** — a `<name>.websynth.zip` bundling the song JSON with
  every loaded sampler clip (WAV by default, MP3 optional), so a song with
  samples re-imports in one step with **no re-loading of audio files**. Import
  auto-detects zip vs JSON on the same button; a hand-unzipped-and-re-zipped
  archive (Explorer, PowerShell) still imports. When no sampler audio is
  loaded the Project option explains itself and stays disabled. Browser save
  slots stay JSON-only, so after a page reload the usual re-load hint returns.
  Demo songs can now also ship as project zips (drop a `*.websynth.zip` into
  `src/state/demos/`). The zip reader/writer is hand-written and
  dependency-free, like everything else.

- **Import into sampler (resampling)** — a new section in the Sequencer tab
  renders the current seq bank through the live synth + FX chain and drops it
  into a sampler slot of your choice: layer harmonies on top of the live synth
  without a second synth instance. The capture is **bar-exact** (sample-accurate
  start and length, swing-safe) so it loops perfectly on the grid, and the bank
  plays twice under the hood so delay/reverb tails wrap seamlessly into the
  loop's start. Drums/sampler keep playing while you render but are never
  captured. Like all sampler audio, the rendered buffer lives until reload —
  re-render anytime (the seq bank is saved with the song).

- **Transport sync (master/slave)** — sync the transport of two VAST
  instances (or hardware gear): a **Sync** section in the Song tab sets the
  instance to **Master** (broadcasts Start/Stop + 24 PPQN clock — any local
  start, including the arpeggiator, is mirrored) or **Slave** (follows
  Start/Stop and locks onto the incoming tempo, riding out short dropouts by
  free-running at the last tempo). The status line shows the connection and,
  while slaved, the followed BPM; the BPM knob dims because the tempo is
  external. A slave that joins mid-song jumps to the right bar (Song Position)
  instead of restarting from the top. The setting is per-device (never saved
  into presets/songs).
  - **Over MIDI** — works over USB (e.g. an Android tablet in USB-MIDI mode
    plugged into a laptop) or any virtual/hardware MIDI cable.
  - **Over WiFi** — pair two devices on the same network with **no cable and
    no server**: press **WiFi link…**, then **Create** on one device and
    **Join** on the other, swapping the code by scanning a **QR** or pasting
    it. (Same network with client isolation off; cross-device needs the
    secure HTTPS site, two tabs on one computer work on localhost.)

- **Rest bars in the arrangement** — each Song-tab chain lane (seq / drum /
  sampler) gains a fifth build option, a **rest**: an always-empty bar you can
  drop into the chain without spending one of the four banks (A/B/C/D). It shows
  as a rest glyph instead of a letter. While a rest bar plays, its machine tab
  dims the step grid under a large rest symbol so the empty bar is obvious. Rests
  save with the song; older songs are unaffected.

- **Sustain pedal** — a MIDI sustain pedal (CC64) now works: releasing keys
  with the pedal down lets notes ring until the pedal lifts, and re-pressing a
  sustained key never cuts the new note short. With the arpeggiator on, the
  pedal doubles as an arp latch (held notes keep arpeggiating).

- **"Nothing to play yet" helper** — pressing Play when no machine is switched
  on with steps to play (a fresh boot, say) no longer starts a silent
  transport: a modal explains why nothing would be heard, what to do about it,
  and offers a one-click **▶ Play a demo**. A "Don't show this again" checkbox
  remembers your choice across sessions. Sync master/slave modes are exempt
  (an empty clock legitimately drives external gear).

- **Play button attention blinks** — the header Play button was easy to miss:
  while the transport is stopped its LED now pulses orange slowly, and any
  action that stays silent until you press Play — loading a demo or song,
  importing, turning a machine on, enabling a chain — switches it to a fast
  green "press play" blink until playback starts (playing keeps the familiar
  red beat blink). Honours reduced-motion.

### Changed

- **MP3 quality raised to 192 kbps** (from 128) — the high-quality sweet spot,
  applied to every MP3 the app writes: audio export, recordings, project-zip
  clips, and sample-editor saves.
- **Demo row de-cluttered** — the Song tab shows the first 6 demos inline; the
  rest tuck behind an **All Demos** toggle.

### Fixed

- **Disabled buttons now look disabled** — every switch-styled button gets a
  shared dimmed/not-allowed style when disabled (the Export modal's Copy Link
  on the Project row, the render-to-sampler button, wizard steps).

- **WiFi sync QR is now scannable** — the pairing QR was rendered too small and
  downscaled, so a full link code was unreadable by any camera. It is now drawn
  crisp and upscaled (never shrunk), large enough to scan across devices. The
  pair dialog also warns when the app isn't on a secure (HTTPS) origin and, if a
  link fails to connect, explains what to check (same Wi-Fi, router client/AP
  isolation off) instead of sitting silently.
- **WiFi sync: scan the answer QR on any device** — QR scanning previously
  needed the platform QR reader, which Windows desktop browsers and iOS Safari
  don't have, so the return code had to be moved by hand. Scanning now works on
  any device with a camera (falls back to a built-in decoder), making the QR
  handshake symmetric in both directions.
- **MIDI sync now actually locks** — a slave following over MIDI drifted a
  beat ahead of the master and could lose the tempo entirely. Cause: MIDI
  clock pulses are scheduled ahead with timestamps, so the Start message
  (sent immediately) overtook pulses already queued on the wire; the slave
  counted that stale tail into the new run, skewing both its tempo estimate
  and its beat position. The slave now ignores the possible in-flight span
  right after a Start/Continue and re-derives its beat position from pulse
  arrival times, and the master cancels its queued pulses around Start/Stop
  where the browser allows. Tempo estimation also stays reliable on bursty
  MIDI delivery (pulses arriving bunched together). WiFi sync was unaffected.
- **AI-authored songs play on import** — a compact authoring-dialect song
  imported silent unless it explicitly set `seq.on`/`drum.on`, even with banks
  full of notes (and the authoring guide wrongly claimed they defaulted on).
  Machines with hits now enable automatically on expansion — across every
  import surface (Import button, share links, OS file launch, MCP tools);
  an explicit `"seq.on": 0` still keeps one silent.
- **Copy Link is disabled for Project (.zip) exports** — a share URL embeds
  only the song JSON and can never carry sampler audio, so the button now
  disables with an explanatory tooltip while Project is selected instead of
  offering a link that would silently drop the samples.

## [1.9.0] - 2026-07-07

### Added

- **LIVE FX window** — the live DJ controls (DJ Filter, Fill, Stutter, Drop, Tape
  Stop) plus the XY Pad launcher now live in a movable, **non-modal** "LIVE FX"
  window you can pop open and keep on screen **while working on any other tab**, so
  performing the effects no longer means sitting on the Song tab. It opens from the
  **LIVE FX** button, which now also serves as the Song tab's Live FX section title
  (with a small "new window" glyph) to save space.

- **Minimise floating windows** — every floating window (the XY Pad and the new
  LIVE FX window) gained a **minimise** button on the left of its title bar that
  collapses it to just the toolbar; click again to restore. Handy for parking a
  window out of the way without closing it.

- **XY Pad** — an assignable, Kaoss-pad-style performance controller, opened from a
  button in the Song tab's **Live FX** row. Its two axes each drive **any**
  parameter (defaults X = filter cutoff, Y = filter resonance) through the correct
  taper; **drag** the square — or **two-finger scroll** it on a trackpad — to sweep
  both at once, and on release both **spring back** to where they were, so it
  colours a moment without editing the patch. It floats in a movable, **non-modal**
  window, so you can keep playing the keyboard and turning knobs while you sweep it.
  The axis assignment saves with the song (older song files load with the default
  axes).

- **10 new factory presets** — the factory bank grows from 6 to 16 sounds:
  basses **upright** (acoustic), **pbass** (electric), **reese** (DnB) and
  **acid** (303 squelch with legato slide), keys **piano**, **rhodes**, **b3**
  (tonewheel organ) and **bells**, plus **solina** (string machine) and
  **brass** (poly synth brass). Every factory preset (old and new) now sets the
  full sound — sub, unison, drift, glide mode and all FX switches included — so
  switching presets never carries a setting over from the previous patch.

- **BPM "sweet spots" help badges** — the Delay Time knobs (synth, drum, sampler)
  and the LFO / wah / phaser rate knobs gained help-mode (i) badges that list the
  musical note divisions — straight, dotted and triplet — with their value at the
  **current tempo** (milliseconds for delays, Hz for rates), filtered to each
  knob's range. **Click a value to snap the knob to it**, so getting a delay or
  LFO perfectly in time no longer means doing the math by hand. Change the BPM and
  reopen the badge to see the values recomputed.

- **Relationship help badges** — the filter cutoff, resonance and envelope-amount
  knobs, the unison detune knob, and the drum/master compressor thresholds gained
  (i) badges that explain their live derived numbers (cutoff in Hz, the
  self-oscillation pitch, the envelope sweep's top, the unison spread in cents,
  and so on) so mutually-dependent controls make sense at a glance.

  **Dialogue Windows** — new type of modal for themed alerts, prompts and confirms.
  Applied to all existing dialogs. Added a confirm dialog to clearing arrangement
  lanes.

### Changed

- **Lower steady-state CPU (less crackle on weak devices)** — two engine
  optimisations, both sonically identical:
  - the ladder filter now works out its cutoff coefficient **once per audio block**
    while the cutoff is held still (the common case), instead of recomputing an
    expensive calculation on every single sample — the biggest per-note saving,
    and it applies to every voice;
  - the oscilloscope's analysers now scale with the performance tier (FFT
    **512 / 1024 / 2048** for Weak / Medium / Strong) and this applies **live**
    when you switch tiers (no reload), trimming always-on cost on weaker devices
    with no visible change to the scope. Switching between Medium and Strong still
    needs no reload.

- **Double-tap reset returns to the loaded sound** — double-tapping a knob (or the
  drum panel's per-track Reset) now snaps it back to the value the current preset
  or song set for that control, instead of the factory default. Load *acid* and
  double-tap Cutoff and you get *acid*'s cutoff, not a generic one. Controls no
  preset/song has touched still reset to their default, and saving a preset/song
  makes the saved values the new reset target.

### Fixed

- **Editing drums no longer slows the app down (crackle that got worse over time)**
  — clicking drum steps and track labels rebuilt the per-track tuning knobs on
  every click without cleaning up the old ones, so a long session gradually piled
  up dead event handlers that starved the audio thread and caused crackle that
  only worsened and never recovered. Knobs and faders now remove their drag
  handlers when they're done, and the drum tuning strip only rebuilds when you
  actually switch to a different track.

- **Step Input inserted two steps per computer key** — with the Sequencer's Step
  Input armed, pressing a single key on the computer keyboard (e.g. `x` for D)
  filled two steps instead of one. The key was firing the note twice; it now fires
  once, matching mouse input.

## [1.8.0] - 2026-07-03

### Added

- **Reverb on the Drum Machine** — the drum bus gained a fourth effect group
  (Size / Damp / Mix), sitting last in the chain after the Delay so echoes tail
  off into the room. Off by default, so existing songs and presets sound
  unchanged.

- **Follow toggle on the bank bars** — the Sequencer, Drum Machine and Sampler
  each gained a **Follow** button before the A/B/C/D banks. While on (the
  default), the panel switches banks along with the song's arrangement, so you
  can watch a song's structure play out with the step highlight always visible.
  Clicking a bank other than the one playing turns Follow off — handy when you
  want to edit one bank while another plays.

- **Song panel button help** — every file-management button in the Song panel
  (Load, Save, Import, Export, New, Export Song, Record) now has its own (i)
  help badge explaining exactly what it does. **Save**, **Export**, and
  **Export Song** (audio) are easy to mix up — each now gets a precise,
  disambiguating explanation.

### Changed

- **Much lower CPU use on phones (mobile crackle fix)** — a series of engine
  optimisations aimed at mid-range Android devices:
  - the transport's timing pulse moved off the main thread into a Worker, so
    the groove no longer stumbles when the browser is busy and keeps playing
    when the tab is backgrounded;
  - a synth voice's filter now sleeps while the voice is silent (previously
    all 8 filters computed at full cost forever), and it processes mono
    instead of a duplicated stereo pair — identical sound at half the cost;
  - switched-off effects are now truly disconnected: bypassed reverbs,
    distortions, phasers, delays and compressors no longer burn audio CPU
    (they used to run silently behind the crossfade);
  - drum-track drive only engages its oversampling while actually driven;
  - the analogue drift ("wobble") timer only runs while Drift is turned up —
    previously it ticked every 110 ms from boot even at the default of off;
  - the spectrum scope's background gradient is now cached instead of
    reallocated every animation frame.
  Nothing changes sonically — presets and songs sound the same.

- **Weak performance tier cuts effect cost too** — on Weak, the engine now
  also widens the transport look-ahead (steadier on throttled devices), caps
  reverb tails at 1.5 s, and skips distortion oversampling. **About → Debug**'s
  audio-profile row shows the extra fields (lookahead, IR cap, oversample).

- **Drum Machine effect groups now follow the signal flow** — the header reads
  Comp / Phaser / Delay / Reverb, matching the order the audio actually passes
  through them (the compressor was always first in the chain).

- **Effect knobs hide while an effect is off** — the inline effect groups in
  the Drum Machine (Comp / Phaser / Delay / Reverb), Sampler (Dist / Phaser /
  Delay / Reverb) and the Song tab's master Comp now show only their name and on/off
  switch while bypassed. Flipping an effect on reveals its knobs in place (and
  the Comp's gain-reduction meter); loading a preset or song that uses an
  effect expands it automatically. Clears a lot of header clutter.

- **Performance mode is now three tiers** — Weak / Medium / Strong (plus Auto),
  replacing the On/Off toggle. Each tier scales latency, polyphony, and the
  visualiser's frame rate (15 / 30 / 60 fps); the header **Perf** button is
  colour-coded by tier and **About → Debug** shows the detected tier and device
  signals (cores, memory). Auto no longer forces capable tablets into the
  high-latency profile, and the canvas drop-shadow is dropped on all tiers.

### Fixed

- **iOS: audio now plays with the ring/silent switch set to silent** —
  iPhones and iPads route Web Audio through the "ambient" category, which
  honors the physical mute switch and previously left the synth silent
  whenever it was flipped. Sound now upgrades the page's audio session to
  "playback" (the same trick apps like YouTube and Spotify use) by routing a
  silent loop *through* the `AudioContext` itself, so audio reaches the
  speaker regardless of the switch. iOS-only; nothing changes on other
  platforms.
- **iOS: audio recovers automatically after phone calls, Siri, and
  backgrounding** — iOS can drop the audio session into a non-standard
  "interrupted" state that the previous resume logic didn't recognise,
  leaving the synth silent until a page reload. Resuming now also handles
  that state, and **About → Debug** gains iOS unlock/session diagnostics for
  tracking down issues in the field.
- **MIDI's permission prompt no longer appears before you've tapped to
  start** — Web MIDI access is now requested from the start-gesture handler
  instead of at page load, so Chrome's MIDI permission prompt no longer pops
  up behind the "Tap to start" modal for visitors who never plug in a
  controller.

## [1.7.0] - 2026-06-28

### Added

- **Stereo scope** — a Mono/Stereo toggle on the Wave/Spectrum visualiser. Stereo
  splits the display into independent **L** and **R** traces (side-by-side on wide
  panels, stacked on small screens), so you can see stereo effects move the channels
  apart.
- **Spectrum peak-hold** — in the Spectrum view a dotted **max-dB** line is pushed
  up by the bars to mark the loudest level reached (0 dB at the top = clipping), with
  the value shown in dB — handy when riding the compressors. It holds the peak
  briefly, then falls back very slowly; **click the graph** to reset it.
- **Mobile header menu** — on phones (≤720px) the preset controls
  (Preset / Save / Perf / About / Help) collapse behind a ☰ menu button in the
  top-right so the header stays compact; tap to reveal them. This fixes the
  header overflowing and clipping those buttons on narrow screens. Wider screens
  are unchanged.
- **Documented, validated song format** — the `.websynth.json` song format now
  has a published [JSON Schema](public/schema/websynth-song.schema.json) (served
  with the app at `/schema/websynth-song.schema.json`) for external tools and AI
  agents. Importing a song is now **validated**: a malformed file is rejected
  with specific field-level messages (which step/field is wrong) instead of a
  single generic error, and legacy/older songs still load unchanged.

### Changed

- **Smaller song & preset files** — exported `.websynth.json` songs and saved
  presets are now far more compact: numbers are rounded to a musically-inaudible
  precision and default step-cells are omitted (a dropped grid cell is just
  `{"on":false}`). A downloaded song is ~8× smaller; older files still load and
  sound identical.
- **AI song prompt revamp** — the Song panel's **✨ AI Prompt** now has a
  *"Describe your song"* box (type your idea — style, length, mood — and it's
  folded into the prompt), a much shorter prompt (a small illustrative example
  instead of an embedded full song), and an **absolute, host-resolved** schema
  link so external AI tools can actually fetch it.

### Fixed

- **Typing no longer plays the synth** — entering text in a field (such as the new
  AI Prompt brief box) no longer triggers notes, transport, or other
  computer-keyboard shortcuts.
- **AI Prompt modal fits small screens** — the dialog is now height-capped and
  scrolls internally, so its title and the **Close** button stay reachable on a
  phone (previously it could overflow the screen and be impossible to close); its
  instruction line is also now readable sentence-case.

## [1.6.0] - 2026-06-26

### Added

- **Performance mode** — a device-scoped audio-quality setting (Auto / On /
  Off) in the header **Perf** modal. On weak hardware it trades a little
  latency, polyphony, and visual fidelity to keep audio stable; **Auto**
  detects weak devices automatically. Buffer and voice count are fixed when
  audio starts, so a change applies on **reload** (the modal shows the
  effective state and a reload hint). The setting never enters presets or songs.

### Changed

- **Ladder filter** now has per-stage saturation and a smoother resonance taper
  for a warmer, more musical filter sweep (with a matching cutoff-knob taper).

### Fixed

- Synthesised drum hits no longer leak audio nodes: each one-shot hit's
  oscillators, filters, and gains are disconnected when it ends, fixing the
  crackle/distortion that built up over a long-running song (worst on mobile).
- Performance modal: the reload hint and button no longer appear on a fresh
  open when no change is pending.

## [1.5.1] - 2026-06-23

## [1.5.0] - 2026-06-23

### Added

- Per-drum sound design in the Drum Machine: every track now has **Tune**,
  **Decay**, **Tone**, **Drive**, **Pan** and volume controls in a selected-drum
  tuning strip, with a per-track **Reset**. Click a drum's name to audition and
  edit its sound. Tune now shapes **every** voice (kick, snare, hats, toms,
  clap), not just the pitched ones.
- **Drum kits**: a KIT picker with factory kits (808, 909, LoFi, Acoustic,
  Techno) plus a **Randomize** ("surprise me") button for instant new kits. Kit
  and per-drum tweaks save with presets and songs; existing presets/songs are
  unaffected.

## [1.4.0] - 2026-06-23

### Added

- Per-lane DJ mixer in the Song tab: **Mute**, **Solo**, and **Volume** for the
  Sequencer, Drums, and Sampler, so you can ride levels and drop lanes without
  switching machines. Solo isolates a lane (dimming the others); muting the
  Sequencer stops its notes while live keyboard play keeps going.

## [1.3.1] - 2026-06-22

### Added

- Custom bus compressors as AudioWorklets with gain-reduction meters: a
  1176-style FET compressor on the drum bus and an SSL-G-style VCA "glue"
  compressor on the master bus.
- Per-step settings (velocity, gate, probability, ratchet, tie) on the Drum
  Machine and Sampler, sharing the sequencer's step-hits math and edit UI; a
  choke model lets a shortened gate cut one-shots early and tie lets the last
  ratchet hit ring on. Legacy songs load unchanged.
- Per-step settings are now visualised directly on the step buttons of all three
  machines (gate width, velocity brightness, probability border, ratchet ticks,
  tie bridge).
- New demo songs (e.g. "Fat" v2 and "Run Away").

### Changed

- Demo songs are code-split into their own bundle chunk so app code and the
  rarely-changing demo data are cached separately.

### Removed

- The built-in "Knight Rider" demo song.

## [1.3.0] - 2026-06-22

- Baseline release. Covers the synth engine, FX chain, transport (clock,
  arpeggiator, 16-step sequencer, 8-track drum machine, 8-slot sampler),
  pattern banks, song chains, live DJ FX, song save/load, presets, and the
  in-app sample recorder/editor. See the git history prior to this changelog
  for the detailed evolution.

[Unreleased]: https://github.com/status201/vast-websynth/compare/v2.28.0...HEAD
[2.28.0]: https://github.com/status201/vast-websynth/compare/v2.27.1...v2.28.0
[2.27.1]: https://github.com/status201/vast-websynth/compare/v2.27.0...v2.27.1
[2.27.0]: https://github.com/status201/vast-websynth/compare/v2.26.1...v2.27.0
[2.26.1]: https://github.com/status201/vast-websynth/compare/v2.26.0...v2.26.1
[2.26.0]: https://github.com/status201/vast-websynth/compare/v2.25.0...v2.26.0
[2.25.0]: https://github.com/status201/vast-websynth/compare/v2.24.0...v2.25.0
[2.24.0]: https://github.com/status201/vast-websynth/compare/v2.23.0...v2.24.0
[2.23.0]: https://github.com/status201/vast-websynth/compare/v2.22.2...v2.23.0
[2.22.2]: https://github.com/status201/vast-websynth/compare/v2.22.1...v2.22.2
[2.22.1]: https://github.com/status201/vast-websynth/compare/v2.22.0...v2.22.1
[2.22.0]: https://github.com/status201/vast-websynth/compare/v2.21.0...v2.22.0
[2.21.0]: https://github.com/status201/vast-websynth/compare/v2.20.0...v2.21.0
[2.20.0]: https://github.com/status201/vast-websynth/compare/v2.19.0...v2.20.0
[2.19.0]: https://github.com/status201/vast-websynth/compare/v2.18.0...v2.19.0
[2.18.0]: https://github.com/status201/vast-websynth/compare/v2.17.1...v2.18.0
[2.17.1]: https://github.com/status201/vast-websynth/compare/v2.17.0...v2.17.1
[2.17.0]: https://github.com/status201/vast-websynth/compare/v2.16.0...v2.17.0
[2.16.0]: https://github.com/status201/vast-websynth/compare/v2.15.0...v2.16.0
[2.15.0]: https://github.com/status201/vast-websynth/compare/v2.14.1...v2.15.0
[2.14.1]: https://github.com/status201/vast-websynth/compare/v2.14.0...v2.14.1
[2.14.0]: https://github.com/status201/vast-websynth/compare/v2.13.0...v2.14.0
[2.13.0]: https://github.com/status201/vast-websynth/compare/v2.12.0...v2.13.0
[2.12.0]: https://github.com/status201/vast-websynth/compare/v2.11.2...v2.12.0
[2.11.2]: https://github.com/status201/vast-websynth/compare/v2.11.1...v2.11.2
[2.11.1]: https://github.com/status201/vast-websynth/compare/v2.11.0...v2.11.1
[2.11.0]: https://github.com/status201/vast-websynth/compare/v2.10.0...v2.11.0
[2.10.0]: https://github.com/status201/vast-websynth/compare/v2.9.0...v2.10.0
[2.9.0]: https://github.com/status201/vast-websynth/compare/v2.8.2...v2.9.0
[2.8.2]: https://github.com/status201/vast-websynth/compare/v2.8.1...v2.8.2
[2.8.1]: https://github.com/status201/vast-websynth/compare/v2.8.0...v2.8.1
[2.8.0]: https://github.com/status201/vast-websynth/compare/v2.7.1...v2.8.0
[2.7.1]: https://github.com/status201/vast-websynth/compare/v2.7.0...v2.7.1
[2.7.0]: https://github.com/status201/vast-websynth/compare/v2.6.2...v2.7.0
[2.6.2]: https://github.com/status201/vast-websynth/compare/v2.6.1...v2.6.2
[2.6.1]: https://github.com/status201/vast-websynth/compare/v2.6.0...v2.6.1
[2.6.0]: https://github.com/status201/vast-websynth/compare/v2.5.2...v2.6.0
[2.5.2]: https://github.com/status201/vast-websynth/compare/v2.5.1...v2.5.2
[2.5.1]: https://github.com/status201/vast-websynth/compare/v2.5.0...v2.5.1
[2.5.0]: https://github.com/status201/vast-websynth/compare/v2.4.1...v2.5.0
[2.4.1]: https://github.com/status201/vast-websynth/compare/v2.4.0...v2.4.1
[2.4.0]: https://github.com/status201/vast-websynth/compare/v2.3.0...v2.4.0
[2.3.0]: https://github.com/status201/vast-websynth/compare/v2.2.1...v2.3.0
[2.2.1]: https://github.com/status201/vast-websynth/compare/v2.2.0...v2.2.1
[2.2.0]: https://github.com/status201/vast-websynth/compare/v2.1.1...v2.2.0
[2.1.1]: https://github.com/status201/vast-websynth/compare/v2.1.0...v2.1.1
[2.1.0]: https://github.com/status201/vast-websynth/compare/v2.0.1...v2.1.0
[2.0.1]: https://github.com/status201/vast-websynth/compare/v2.0.0...v2.0.1
[2.0.0]: https://github.com/status201/vast-websynth/compare/v1.9.0...v2.0.0
[1.9.0]: https://github.com/status201/vast-websynth/compare/v1.8.0...v1.9.0
[1.8.0]: https://github.com/status201/vast-websynth/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/status201/vast-websynth/compare/v1.6.0...v1.7.0
[1.6.0]: https://github.com/status201/vast-websynth/compare/v1.5.1...v1.6.0
[1.5.1]: https://github.com/status201/vast-websynth/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/status201/vast-websynth/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/status201/vast-websynth/compare/v1.3.1...v1.4.0
[1.3.1]: https://github.com/status201/vast-websynth/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/status201/vast-websynth/releases/tag/v1.3.0
