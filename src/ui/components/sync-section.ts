import type { SyncController } from '../../audio/transport/sync/sync-controller';
import type { SyncMode, SyncStatus } from '../../audio/transport/sync/sync-types';
import type { WifiLink } from '../../audio/transport/sync/wifi-sync';
import { createButton } from './button';
import { Dropdown } from './dropdown';
import { DRUM_CHANNEL, midiInputChannel, setMidiInputChannel } from '../../state/midi-channel';
import { showLazyLoadFailure } from './lazy-load-toast';
import { SegmentedGroup } from './segmented-group';
import switchStyles from '../styles/switch.module.css';
import styles from '../styles/song-panel.module.css';

/**
 * The Song panel's "Sync" section (midi-clock-sync REQ-a-sync-section-in-the-song-panel): a three-way
 * Off/Master/Slave control plus a status line. A `SegmentedGroup`, not a bus-bound `Segmented` —
 * the mode is device-scoped state on the SyncController, never a param
 * (precedent: the WAV/MP3 format selector in song-panel.ts).
 */

const MODES: Array<[label: string, mode: SyncMode]> = [
  ['Off', 'off'],
  ['Master', 'master'],
  ['Slave', 'slave'],
];

/** `programs` builds the Programs picker on demand (midi-program-change.md
 *  REQ-the-programs-picker-sits-by-midi-in); null when it would not load. */
export function buildSyncSection(
  sync: SyncController, rtc: WifiLink, programs?: () => Promise<HTMLElement | null>,
): HTMLElement {
  const root = document.createElement('div');
  root.className = styles.io!;

  const label = document.createElement('div');
  label.className = styles.sectionLabel!;
  label.textContent = 'Sync';
  root.appendChild(label);

  const ioLabel = document.createElement('span');
  ioLabel.className = styles.ioLabel!;
  ioLabel.textContent = 'MIDI clock:';
  root.appendChild(ioLabel);

  const sel = new SegmentedGroup<SyncMode>({
    options: MODES.map(([label, mode]) => ({ value: mode, label, testId: `sync-mode-${mode}` })),
    onSelect: (mode) => {
      sync.setMode(mode);
      paint(sync.status);
    },
  });
  root.appendChild(sel.el);

  const status = document.createElement('span');
  status.className = styles.ioLabel!;
  status.dataset.testid = 'sync-status';
  root.appendChild(status);

  // Which channel plays the synth (midi-input.md REQ-the-midi-input-channel-is-selectable).
  // 10 is not offered: it is the sampler's pads (REQ-channel-ten-plays-the-sampler).
  const chLabel = document.createElement('span');
  chLabel.className = styles.ioLabel!;
  chLabel.textContent = 'MIDI in:';
  root.appendChild(chLabel);
  const channelOptions = ['Omni', ...Array.from({ length: 16 }, (_, i) => i + 1)
    .filter((c) => c !== DRUM_CHANNEL).map((c) => `Ch ${c}`)];
  const labelOf = (ch: number): string => (ch === 0 ? 'Omni' : `Ch ${ch}`);
  const chDd = new Dropdown(channelOptions, labelOf(midiInputChannel()));
  chDd.el.dataset.testid = 'sync-midi-channel';
  chDd.el.title = 'Which MIDI channel plays the synth — channel 10 always plays the sampler pads';
  chDd.onChange((v) => setMidiInputChannel(v === 'Omni' ? 0 : Number(v.slice(3))));
  root.appendChild(chDd.el);
  // Only while a MIDI input is connected, in any sync mode: with no input there is
  // nothing to filter (midi-input.md REQ-the-midi-input-channel-is-selectable).
  let programsEl: HTMLElement | null = null;
  let asked = false;
  const paintChannel = (s: SyncStatus): void => {
    const none = (s.links.find((l) => l.id === 'midi')?.ins ?? 0) === 0;
    chLabel.hidden = none;
    chDd.el.hidden = none;
    if (programsEl) programsEl.hidden = none;
    // The Programs picker shows with it, and loads with the first input: once per
    // connection, so a failed load waits for the next one.
    if (none) asked = false;
    else if (programs && !programsEl && !asked) {
      asked = true;
      void programs().then((el) => {
        if (!el) return;
        programsEl = el;
        el.hidden = chDd.el.hidden;
        chDd.el.after(el);
      });
    }
  };

  // WiFi pairing (WebRTC) — coexists with MIDI; opens the serverless pair modal.
  // Lazy-loaded: pairing is rare, so the modal (+ vendored QR encoder) is
  // code-split out of the initial bundle (webrtc-sync REQ-sync-has-zero-npm-dependencies). A missing chunk
  // is reported with a retry rather than swallowed (lazy-load-failure.md) —
  // pairing is the one flow where the *other* device is the thing being blamed.
  const openPairModal = (): void => {
    void import('./sync-pair-modal').then(
      (m) => m.openSyncPairModal(rtc, sync),
      () => showLazyLoadFailure('WiFi pairing', openPairModal),
    );
  };
  const wifiBtn = createButton({
    label: 'WiFi link…',
    className: switchStyles.root!,
    testId: 'sync-wifi-link',
    onClick: openPairModal,
  });
  wifiBtn.title = 'Pair another device over WiFi (same network, client isolation off)';
  root.appendChild(wifiBtn);

  // A master's live keys play on its slaves (sync-note-forwarding.md
  // REQ-a-master-can-send-its-notes). Device-scoped like the mode, so a plain toggle,
  // and shown only while Master is selected: nowhere else does it do anything, and
  // the row must still share a line with Audio on a wide screen (song-mode.md
  // REQ-sync-and-audio-pair-up).
  const notesBtn = createButton({
    label: 'Send notes',
    led: true,
    className: switchStyles.root!,
    testId: 'sync-send-notes',
    title: 'As Master, play your keys on the linked devices too (MIDI channel 1 and WiFi)',
    onClick: () => {
      sync.setSendNotes(!sync.sendNotes);
      paintNotes();
    },
  });
  const paintNotes = (): void => {
    notesBtn.hidden = sync.mode !== 'master';
    notesBtn.classList.toggle('on', sync.sendNotes);
    notesBtn.setAttribute('aria-pressed', String(sync.sendNotes));
  };
  paintNotes();
  root.appendChild(notesBtn);

  /**
   * The **selected** mode is always the lit segment — that is what makes the
   * setting visibly remembered across a disconnect (midi-clock-sync REQ-selected-mode-versus-active-role).
   * When it isn't actually running, `armed` desaturates it: selected, not lit
   * (REQ-an-armed-sync-section).
   */
  const paintMode = (s: SyncStatus): void => {
    const armed = s.mode !== 'off' && s.activeMode === 'off';
    sel.set(s.mode);
    for (const [, m] of MODES) {
      const b = sel.button(m)!;
      const selected = m === s.mode;
      b.classList.toggle('armed', selected && armed);
      if (selected && armed) b.title = 'Remembered, but inactive until something is connected';
      else b.title = TITLES[m];
    }
  };

  const paintStatus = (s: SyncStatus): void => {
    status.textContent = statusText(s);
  };

  const paint = (s: SyncStatus): void => {
    paintMode(s);
    paintStatus(s);
    paintNotes();
    paintChannel(s);
  };

  paint(sync.status);
  sync.onStatus(paint);

  return root;
}

const TITLES: Record<SyncMode, string> = {
  off: 'No MIDI transport sync',
  master: 'Broadcast MIDI clock + start/stop to all MIDI outputs',
  slave: 'Follow MIDI clock + start/stop from any MIDI input',
};

function statusText(s: SyncStatus): string {
  const midi = s.links.find((l) => l.id === 'midi');
  const wifi = s.links.find((l) => l.id === 'wifi');

  let text: string;
  if (!midi) text = 'MIDI unavailable';
  else if (midi.ins === 0 && midi.outs === 0) text = 'No MIDI ports';
  else text = `${midi.ins} in · ${midi.outs} out`;

  if (s.activeMode === 'slave') {
    if (s.stalled) text += ' · stalled (free-running)';
    else if (s.followedBpm !== null) text += ` · following ${s.followedBpm.toFixed(1)} BPM`;
  }

  if (wifi) text += wifi.ins > 0 || wifi.outs > 0 ? ' · WiFi: linked' : ' · WiFi: not linked';

  // Spell out *why* an armed mode isn't doing anything (REQ-an-armed-sync-section) — otherwise a
  // lit-but-inert Slave reads as a bug.
  if (s.mode !== 'off' && s.activeMode === 'off') {
    if (s.mode === 'master') text += ' · Master armed — nothing connected';
    else text += s.links.some((l) => l.ins > 0)
      ? ' · Slave armed — no clock'
      : ' · Slave armed — no link';
  }
  return text;
}
