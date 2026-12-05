/**
 * The MIDI import review (midi-import.md REQ-the-review-shows-the-draft-before-it-lands).
 *
 * A lazy chunk with the parser and the drafter (REQ-the-importer-loads-on-demand):
 * the Song panel's Import and the window drop reach it through
 * `SongIo.importMidi`. The dialog owns no song state — it hands the draft back
 * through `onImport`, which lands it like any file import
 * (REQ-an-import-lands-like-any-import).
 */
import { Modal } from './modal';
import { createButton } from './button';
import { onPress } from '../press';
import { chooserRows, chooserRow } from './chooser';
import switchStyles from '../styles/switch.module.css';
import dialogStyles from '../styles/dialog.module.css';
import styles from '../styles/midi-import.module.css';
import { parseMidiFile, analyzeMidi, type MidiChannelSummary } from '../../state/midi-file';
import {
  draftMidiSong, defaultMidiParts, gmSound, type MidiDraft, type MidiDraftSong, type MidiMachineReport,
} from '../../state/midi-draft';
import { GM_PROGRAMS } from '../../state/gm-names';
import { Presets, type FactoryBank } from '../../state/preset';
import { cleanName } from '../../state/names';

export interface MidiImportOptions {
  bytes: Uint8Array;
  fileName: string;
  /** The current sound, read once as the dialog opens. */
  patch: () => Record<string, number>;
  /** A file the parser refuses: the import failure alert. */
  onErrors: (errors: string[]) => Promise<void>;
  /** Land the draft; resolves to whether it applied. */
  onImport: (song: MidiDraftSong) => Promise<boolean>;
}

const DRUM_CHANNEL = 10;

function machineLine(label: string, m: MidiMachineReport): string {
  const parts = [
    `${label}: ${m.rate}, ${m.barsPerBank === 1 ? '1 bar' : `${m.barsPerBank} bars`} per bank, ${m.banks} bank${m.banks === 1 ? '' : 's'}`,
  ];
  if (m.approximatedBars) parts.push(`${m.approximatedBars} bar${m.approximatedBars === 1 ? '' : 's'} approximated`);
  if (m.droppedNotes) parts.push(`${m.droppedNotes} note${m.droppedNotes === 1 ? '' : 's'} dropped`);
  if (m.cutNotes) parts.push(`${m.cutNotes} cut short`);
  return parts.join(' · ');
}

function channelDesc(c: MidiChannelSummary): string {
  const poly = c.maxPolyphony <= 1 ? 'one note at a time' : `up to ${c.maxPolyphony} at once`;
  return `${c.notes} notes · ${poly} · ${c.range}`;
}

/**
 * Parse the file and open the review. Resolves once the dialog closes: true when
 * the draft was imported. A file the parser refuses opens no dialog.
 */
export async function openMidiImport(opts: MidiImportOptions): Promise<boolean> {
  const parsed = parseMidiFile(opts.bytes);
  if (!parsed.ok) {
    await opts.onErrors(parsed.errors);
    return false;
  }
  const { file } = parsed;
  const analysis = analyzeMidi(file, { toBar: 1 });
  if (!analysis.ok) {
    await opts.onErrors(analysis.errors);
    return false;
  }
  if (file.notes.length === 0) {
    await opts.onErrors(['The file has no notes.']);
    return false;
  }

  const name = cleanName(opts.fileName.replace(/\.midi?$/i, '')) || 'MIDI import';
  const patch = opts.patch();
  // The suggested sound's source (REQ-a-gm-program-suggests-a-sound): usually
  // loaded since boot; a bank that fails to load just offers no suggestion.
  const factory: FactoryBank | null = await Presets.ready().catch(() => null);
  const melodic = analysis.channels.filter((c) => c.channel !== DRUM_CHANNEL);
  const drumChannel = analysis.channels.find((c) => c.channel === DRUM_CHANNEL);
  const parts = defaultMidiParts(file);
  const synth = new Set<number>(parts.synthChannels);
  let drums = parts.drums;
  let suggest = false;
  let draft: MidiDraft | null = null;
  let confirmed = false;

  return new Promise<boolean>((resolve) => {
    const modal = new Modal({
      title: 'Import MIDI',
      cardClass: Modal.cardWideClass,
      dismissOnBackdrop: false,
      closeButton: true,
      closeTestId: 'midi-import-close',
      onClose: () => {
        resolve(confirmed && draft ? opts.onImport(draft.song) : false);
      },
    });
    modal.body.dataset.testid = 'midi-import-modal';

    const summary = document.createElement('p');
    summary.className = styles.summary!;
    summary.dataset.testid = 'midi-import-summary';
    summary.textContent = `${opts.fileName} · ${analysis.tempo.bpm} BPM · ${analysis.meter.first} · `
      + `${analysis.bars} bars · grid ${analysis.grid.label}`;
    modal.body.appendChild(summary);

    const heading = (text: string): HTMLElement => {
      const h = document.createElement('h3');
      h.className = styles.heading!;
      h.textContent = text;
      return h;
    };

    const toggles: { el: HTMLButtonElement; on: () => boolean }[] = [];
    const toggle = (title: string, desc: string, testId: string, on: () => boolean, flip: () => void): HTMLButtonElement => {
      const row = chooserRow(title, desc, testId);
      onPress(row, () => { flip(); render(); });
      toggles.push({ el: row, on });
      return row;
    };

    if (melodic.length) {
      modal.body.appendChild(heading('Synth — the parts share four tracks of the current sound'));
      const rows = chooserRows();
      rows.classList.add(styles.channels!);
      for (const c of melodic) {
        rows.appendChild(toggle(
          `Ch ${c.channel} · ${c.instrument}`, channelDesc(c), `midi-import-channel-${c.channel}`,
          () => synth.has(c.channel),
          () => { if (!synth.delete(c.channel)) synth.add(c.channel); },
        ));
      }
      modal.body.appendChild(rows);
    }

    // The Sound choice (REQ-a-gm-program-suggests-a-sound): Keep current, or the
    // factory sound the busiest selected channel's GM program names.
    const soundHeading = heading('Sound');
    const soundRows = chooserRows();
    const keepRow = chooserRow('Keep current', 'the sound you have loaded now', 'midi-import-sound-keep');
    const suggestRow = chooserRow('', '', 'midi-import-sound-suggest');
    for (const [row, on] of [[keepRow, false], [suggestRow, true]] as const) {
      onPress(row, () => { suggest = on; render(); });
      toggles.push({ el: row, on: () => suggest === on });
      soundRows.appendChild(row);
    }
    if (factory) modal.body.append(soundHeading, soundRows);

    /** The busiest selected melodic channel's suggested factory sound, if any. */
    const suggestion = (): { sound: string; instrument: string } | null => {
      const lead = melodic.filter((c) => synth.has(c.channel))
        .reduce<MidiChannelSummary | null>((a, c) => (!a || c.notes > a.notes ? c : a), null);
      if (!lead || !factory) return null;
      const sound = gmSound(Math.max(0, GM_PROGRAMS.indexOf(lead.instrument)));
      return factory[sound] ? { sound, instrument: lead.instrument } : null;
    };

    const drumMap = document.createElement('ul');
    drumMap.className = styles.drumMap!;
    drumMap.dataset.testid = 'midi-import-drum-map';
    if (drumChannel) {
      modal.body.appendChild(heading('Drums'));
      const rows = chooserRows();
      rows.appendChild(toggle(
        `Ch 10 · drums`, `${drumChannel.notes} hits, onto the drum machine`, 'midi-import-drums',
        () => drums, () => { drums = !drums; },
      ));
      modal.body.appendChild(rows);
      modal.body.appendChild(drumMap);
    }

    modal.body.appendChild(heading('Draft'));
    const report = document.createElement('ul');
    report.className = styles.report!;
    report.dataset.testid = 'midi-import-report';
    modal.body.appendChild(report);

    const actions = document.createElement('div');
    actions.className = dialogStyles.actions!;
    actions.appendChild(createButton({
      label: 'Cancel',
      className: switchStyles.root!,
      testId: 'midi-import-cancel',
      onClick: () => modal.close(),
    }));
    const importBtn = createButton({
      label: 'Import',
      className: switchStyles.root!,
      testId: 'midi-import-confirm',
      onClick: () => {
        if (importBtn.disabled) return;
        confirmed = true;
        modal.close();
      },
    });
    actions.appendChild(importBtn);
    modal.body.appendChild(actions);

    const item = (list: HTMLUListElement, text: string, cls?: string): void => {
      const li = document.createElement('li');
      li.textContent = text;
      if (cls) li.className = cls;
      list.appendChild(li);
    };

    function render(): void {
      for (const t of toggles) {
        t.el.classList.toggle('on', t.on());
        t.el.setAttribute('aria-pressed', String(t.on()));
      }
      const any = synth.size > 0 || drums;
      const sug = suggestion();
      soundHeading.hidden = soundRows.hidden = !sug;
      if (sug) {
        suggestRow.firstElementChild!.textContent = sug.sound;
        suggestRow.lastElementChild!.textContent = `the factory sound for ${sug.instrument}`;
      }
      const sound = suggest && sug ? factory![sug.sound]! : patch;
      draft = any ? draftMidiSong(file, { name, synthChannels: [...synth], drums, patch: sound }) : null;
      // Nothing to play is nothing to import: a channel 10 of cymbals only drafts
      // an empty song, which would replace the current one.
      const playable = !!draft && (draft.report.seq !== null || draft.report.drums !== null);
      importBtn.disabled = !playable;

      report.replaceChildren();
      drumMap.replaceChildren();
      drumMap.hidden = !drums;
      for (const d of draft?.report.drumMap ?? []) {
        item(drumMap, `${d.name} → ${d.target ?? 'not played'}`, d.target ? undefined : styles.unplayed);
      }
      if (!draft || !playable) {
        item(report, draft ? 'Nothing in the parts that are on can play here.' : 'Turn on a part to import.', styles.warning);
        return;
      }
      const r = draft.report;
      item(report, `Song: ${r.bars} bars from bar ${r.startBar} · ${r.bpm} BPM · ${r.meter}`);
      if (r.seq) item(report, machineLine('Synth', r.seq));
      if (r.drums) item(report, machineLine('Drums', r.drums));
      if (r.tempo) {
        const t = r.tempo;
        item(report, `Tempo: ${t.changes} change${t.changes === 1 ? '' : 's'} on motion track A · `
          + `${t.banks} bank${t.banks === 1 ? '' : 's'}`
          + (t.approximatedBars ? ` · ${t.approximatedBars} bar${t.approximatedBars === 1 ? '' : 's'} approximated` : ''));
      }
      for (const w of r.warnings) item(report, w, styles.warning);
    }

    render();
    modal.open();
    importBtn.focus();
  });
}
