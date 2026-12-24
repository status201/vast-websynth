import { renderDemoLibrary } from '../../components/demo-library';
import { iconLabel } from '../../components/ui-icons';
import { g } from './shared';
import type { HelpTopic } from './topic';

/** The Song tab: chains, files, demos, recording, sync and playlists. */
export const SONG_TOPICS = {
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
      'it back in. You can also just <strong>drag</strong> a song, project zip, workspace, ' +
      'preset or drum-kit file onto the window.</p>' +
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
      'songs with their samples, your sounds, drum kits, playlists and settings. Use it as a backup, or to ' +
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
} satisfies Record<string, HelpTopic>;
