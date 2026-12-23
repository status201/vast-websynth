// Info badges: while on, small ⓘ badges hover over each section; clicking one
// opens a contextual explanation in a Modal. While off there is zero added
// chrome, so the synth still looks like a real instrument.
//
// The badges are named for the glyph they draw, which is also the glyph on the
// header button that switches them on (info-badges.md REQ-info-badges-show-per-control-help/REQ-the-info-button-is-a-toggle). What a badge
// *opens* is still a "help topic" — hence `HELP_TOPICS` and the `data-help`
// anchors below; the boundary is deliberate.
import { Modal } from '../components/modal';
import { createButton } from '../components/button';
import switchStyles from '../styles/switch.module.css';
import styles from '../styles/tour.module.css';
import { HELP_TOPICS, type TopicId } from './help-content';
import type { ParamBus } from '../../state/params';
import { localRect, viewportHeight, type LocalRect } from '../ui-scale';
import { SIGNAL_FLOW_LINKS } from '../signal-flow/help-links';
import { openSignalFlow } from '../signal-flow/open';

type Placement = 'corner' | 'corner-left' | 'after';

interface Anchor {
  topic: TopicId;
  /** Locate the element the badge should pin to (null = skip if absent). */
  find: () => Element | null;
  /**
   * Where to place the badge relative to its anchor. 'corner' (default) tucks
   * it into the anchor's top-right corner — good for full-width panels and
   * controls. 'after' sits just to the right of a content-width label so it
   * doesn't cover the text (the FX effect titles, whose on/off switch is pushed
   * to the far right, leaving a gap). 'corner-left' is the top-left corner, for a
   * header button whose right side is the ⓘ toggle itself (info-badges.md
   * REQ-a-settings-topic-anchors-to-the-gauge).
   */
  place?: Placement;
}

/** Badge diameter — keep in sync with `.badge` width/height in tour.module.css. */
const BADGE_SIZE = 20;

const byTestId = (id: string): Element | null => document.querySelector(`[data-testid="${id}"]`);
const byHelp = (name: string): Element | null => document.querySelector(`[data-help="${name}"]`);

// One anchor per topic (so `info-badge-<topic>` testids stay unique). Most pin
// to an existing data-testid; section panels pin via a `data-help` attribute.
const ANCHORS: Anchor[] = [
  { topic: 'transport', find: () => byTestId('transport-play') },
  { topic: 'transport.swing', find: () => byTestId('knob-transport.swing') },
  // Pinned to the picker rather than a machine's GRID pair: the meter is one
  // song-wide setting, and the topic covers the per-lane overrides too.
  { topic: 'meter', find: () => byTestId('meter-picker') },
  { topic: 'voicing', find: () => byTestId('seg-voicing.mode') },
  { topic: 'panic', find: () => byTestId('panic') },
  // Covers the whole preset cluster — the selector plus the one door beside it
  // for save / export preset / export bank / import-with-review (presets.md
  // REQ-one-door-for-saving). Pinned to the selector rather than that button (info-badges.md
  // REQ-a-presets-topic-anchors-to-the-picker): on Save the badge sat close enough to the ⓘ toggle to pull the eye
  // off it, and the topic's copy opens on the dropdown anyway.
  { topic: 'presets', find: () => byTestId('preset-select') },
  // The dialog it explains is not on screen while the badges show, so the button
  // carries it — on the corner away from the ⓘ toggle beside it.
  { topic: 'settings', find: () => byTestId('perf-settings'), place: 'corner-left' },
  { topic: 'oscillators', find: () => byHelp('oscillators') },
  { topic: 'osc2', find: () => byHelp('osc2') },
  { topic: 'subuni', find: () => byHelp('subuni') },
  { topic: 'mixer', find: () => byHelp('mixer') },
  { topic: 'filter', find: () => byHelp('filter') },
  { topic: 'filter.cutoff', find: () => byTestId('knob-filter.cutoff') },
  { topic: 'filter.resonance', find: () => byTestId('knob-filter.resonance') },
  // The model switch is the one control here a player cannot guess from its
  // label, so it earns its own badge (filter-models.md, ADR-014).
  { topic: 'filter.model', find: () => byTestId('seg-filter.model') },
  { topic: 'filter.shape', find: () => byTestId('knob-filter.shape') },
  { topic: 'ampenv', find: () => byHelp('ampenv') },
  { topic: 'filterenv', find: () => byHelp('filterenv') },
  { topic: 'lfo', find: () => byHelp('lfo') },
  { topic: 'fx', find: () => byTestId('fx') },
  { topic: 'fx.dist', find: () => byHelp('fx.dist'), place: 'after' },
  { topic: 'fx.wah', find: () => byHelp('fx.wah'), place: 'after' },
  { topic: 'fx.phaser', find: () => byHelp('fx.phaser'), place: 'after' },
  { topic: 'fx.flanger', find: () => byHelp('fx.flanger'), place: 'after' },
  { topic: 'fx.chorus', find: () => byHelp('fx.chorus'), place: 'after' },
  { topic: 'fx.delay', find: () => byHelp('fx.delay'), place: 'after' },
  { topic: 'fx.reverb', find: () => byHelp('fx.reverb'), place: 'after' },
  { topic: 'fx.duck', find: () => byHelp('fx.duck'), place: 'after' },
  // Pin to the group root, not the GR meter — the meter hides while the
  // compressor is bypassed (fx-group collapse) and help must stay reachable.
  { topic: 'fx.drum.comp', find: () => byTestId('fxgroup-fx.drum.comp') },
  { topic: 'fx.master.comp', find: () => byTestId('fxgroup-fx.master.comp') },
  { topic: 'fx.master.limit', find: () => byTestId('fxgroup-fx.master.limit') },
  // The Equalizer (info-badges.md REQ-the-equalizer-carries-seven-badges). The section badge pins to the root, as
  // `fx` does, so it stays reachable while the section is folded. The page badges
  // are one id per lane: only the visible page's anchor has a box.
  { topic: 'eq', find: () => byTestId('eq-section') },
  { topic: 'eq.graph.seq', find: () => byTestId('eq-graph-seq') },
  { topic: 'eq.knobs.seq', find: () => byHelp('eq.knobs.seq') },
  { topic: 'eq.graph.drums', find: () => byTestId('eq-graph-drums') },
  { topic: 'eq.knobs.drums', find: () => byHelp('eq.knobs.drums') },
  { topic: 'eq.graph.sampler', find: () => byTestId('eq-graph-sampler') },
  { topic: 'eq.knobs.sampler', find: () => byHelp('eq.knobs.sampler') },
  { topic: 'arp', find: () => byTestId('tab-arp') },
  // Pinned to the tab, like the other machines: an active key silently re-pitches
  // every note, so the explanation has to be reachable from the tab itself.
  { topic: 'key', find: () => byTestId('tab-key') },
  { topic: 'seq', find: () => byTestId('tab-seq') },
  { topic: 'seq.prob', find: () => byTestId('seq-prob') },
  { topic: 'seq.ratchet', find: () => byTestId('seq-ratchet') },
  { topic: 'seq.tie', find: () => byTestId('seq-tie') },
  { topic: 'seq.bend', find: () => byTestId('seq-bend') },
  // The one control on the step row that writes to FOUR tracks at once, and the
  // only one whose options are disabled until something on another tab is set.
  { topic: 'seq.chord', find: () => byTestId('seq-chord') },
  // "Import into sampler" (render-to-sampler.md REQ-the-render-button-carries-a-badge): the section is
  // unexplained on screen and the two-pass render looks like a hang.
  { topic: 'seq.render', find: () => byTestId('seq-import-render') },
  { topic: 'drums', find: () => byTestId('tab-drums') },
  { topic: 'drum.render', find: () => byTestId('drum-import-render') },
  { topic: 'sampler', find: () => byTestId('tab-sampler') },
  // The selected-slot strip (sampler.md REQ-each-slot-has-a-channel/REQ-a-hit-plays-a-window-of-the-buffer). These pin to the strip's
  // persistent CELLS, not to the knobs: a Knob binds its paramId at construction,
  // so the strip rebuilds every control when the grid cursor moves to another
  // slot, and a badge holding one of those would be left on a detached node.
  { topic: 'sampler.pitch', find: () => byHelp('sampler.pitch') },
  { topic: 'sampler.window', find: () => byHelp('sampler.window') },
  { topic: 'sampler.env', find: () => byHelp('sampler.env') },
  { topic: 'sampler.tone', find: () => byHelp('sampler.tone') },
  // Anchored on the CHOKE label, not the cell: the cell is a label plus a
  // dropdown, and a badge placed against its box lands inside the picker and
  // reads as part of it. On the label it tucks exactly as the knob badges do.
  { topic: 'sampler.choke', find: () => byHelp('sampler.choke') },
  { topic: 'motion', find: () => byTestId('tab-motion') },
  // Short per-lane Motion badges (info-badges.md REQ-the-motion-tab-carries-two-lane-badges): pinned to the panel via
  // data-help, so they hide/reposition on tab switch like the other in-panel badges.
  { topic: 'motion.xy', find: () => byHelp('motion.xy') },
  { topic: 'motion.tracks', find: () => byHelp('motion.tracks') },
  { topic: 'song', find: () => byTestId('tab-song') },
  // Per-button badges on the Song panel's file/audio controls (the Save vs
  // Export confusion lives here). They pin to existing testids and reposition
  // /hide on tab switch via the same reflow path as the seq-step badges.
  { topic: 'song.load', find: () => byTestId('song-load') },
  // One badge for the whole demo row, on its label, rather than one per demo
  // (demo-library.md REQ-info-mode-badges-the-demo-row-once): most demos sit in
  // the folded overflow, where a per-demo badge would have nothing to pin to.
  // Tucked into the label's corner like the knob badges: placed 'after', it
  // would land on the first demo button.
  { topic: 'song.demos', find: () => byHelp('song.demos') },
  { topic: 'song.save', find: () => byTestId('song-save') },
  { topic: 'song.import', find: () => byTestId('song-import') },
  { topic: 'song.export', find: () => byTestId('song-export') },
  { topic: 'song.new', find: () => byTestId('song-new') },
  { topic: 'song.exportAudio', find: () => byTestId('song-export-audio') },
  { topic: 'song.record', find: () => byTestId('song-record') },
  // The playhead ruler on each machine tab (transport-position.md REQ-a-position-ruler-above-every-grid). One
  // per lane because only the visible tab's anchor has a box — the others
  // measure 0×0 and their badges hide, so a single shared badge would be
  // reachable on exactly one tab.
  { topic: 'transport.ruler.seq', find: () => byTestId('ruler-seq') },
  { topic: 'transport.ruler.drum', find: () => byTestId('ruler-drum') },
  { topic: 'transport.ruler.sampler', find: () => byTestId('ruler-sampler') },
  { topic: 'transport.ruler.motion', find: () => byTestId('ruler-motion') },
  // The Song tab's transport row; the launcher doubles as its section title, so
  // the badge lands on the row's leading control (transport-window.md REQ-the-transport-launcher-is-the-section-title).
  { topic: 'transport.song', find: () => byTestId('transport-open') },
  // The Live FX row directly below it — same arrangement, so the same rule:
  // the LIVE FX launcher doubles as the section title (live-fx-window.md
  // REQ-launcher-doubles-as-section-title/REQ-live-fx-row-carries-a-help-badge), so its badge leads the row too.
  { topic: 'song.fx', find: () => byTestId('livefx-open') },
  // The MOD launcher sits in the same row but is NOT a Live FX control — it opens the
  // patch's modulation routing. A divider says so visually; this says what it is.
  { topic: 'mod', find: () => byTestId('perf-mod') },
  // Transport-sync section (Song tab): the mode control + the WiFi pairing button.
  { topic: 'sync', find: () => byTestId('sync-mode-master') },
  { topic: 'sync.wifi', find: () => byTestId('sync-wifi-link') },
  { topic: 'keyboard', find: () => byTestId('keyboard') },
  { topic: 'pitchBend', find: () => byTestId('strip-master.pitchBend') },
  { topic: 'transpose', find: () => byTestId('strip-keyboard.transpose') },
  { topic: 'modWheel', find: () => byTestId('strip-master.modWheel') },
  { topic: 'priority', find: () => byTestId('seg-voicing.priority') },
  { topic: 'latch', find: () => byTestId('seg-latch') },
  { topic: 'scope', find: () => byTestId('scope-toggle') },
  // The shortcut dock (shortcut-dock.md REQ-the-dock-carries-a-help-badge).
  { topic: 'dock', find: () => byTestId('dock') },
  // The PLAYLIST door in the Song row (playlist.md REQ-the-window-carries-a-help-badge).
  { topic: 'playlist', find: () => byTestId('playlist-open') },
  // Tempo "sweet spots" — delay times (ms) + LFO/phaser/wah rates (Hz). The
  // drum/sampler ones sit on their tabs and stay hidden until that panel lays
  // out (same reflow path as the Song per-button badges above).
  { topic: 'fx.delay.time', find: () => byTestId('knob-fx.delay.time') },
  { topic: 'lfo.rate', find: () => byTestId('knob-lfo.rate') },
  { topic: 'lfo2.rate', find: () => byTestId('knob-lfo2.rate') },
  { topic: 'fx.wah.rate', find: () => byTestId('knob-fx.wah.rate') },
  { topic: 'fx.phaser.rate', find: () => byTestId('knob-fx.phaser.rate') },
  { topic: 'fx.flanger.rate', find: () => byTestId('knob-fx.flanger.rate') },
  { topic: 'fx.drum.delay.time', find: () => byTestId('knob-fx.drum.delay.time') },
  { topic: 'fx.drum.phaser.rate', find: () => byTestId('knob-fx.drum.phaser.rate') },
  { topic: 'fx.sampler.delay.time', find: () => byTestId('knob-fx.sampler.delay.time') },
  { topic: 'fx.sampler.phaser.rate', find: () => byTestId('knob-fx.sampler.phaser.rate') },
  { topic: 'fx.sampler.flanger.rate', find: () => byTestId('knob-fx.sampler.flanger.rate') },
  // Relationship explainers (live derived numbers).
  { topic: 'filter.envAmount', find: () => byTestId('knob-filter.envAmount') },
  { topic: 'unison.detune', find: () => byTestId('knob-unison.detune') },
  { topic: 'fx.drum.comp.threshold', find: () => byTestId('knob-fx.drum.comp.threshold') },
  { topic: 'fx.master.comp.threshold', find: () => byTestId('knob-fx.master.comp.threshold') },
];

/** Containers that resize when badges have to move. */
const WATCHED = [
  '[data-testid="fx"]', '[data-testid="pattern-row"]', '[data-testid="panel-seq"]',
  // The LFO panel's first page — a display:none <-> flex shell like
  // panel-seq, so the lfo.rate badge needs it to come back after a page
  // switch (info-badges.md REQ-a-container-must-tell-badges-when-it-hides). Page 2 needs no entry: revealing it is
  // what collapses page 1, which is what fires this.
  '[data-testid="ppage-lfo-1"]',
  // The Equalizer's fold and its three page shells (REQ-a-container-must-tell-badges-when-it-hides, v27). Neither
  // gesture reliably resizes the body: unfolding is absorbed by the keyboard
  // row's slack, and the pages share one height (`--scope-h`), so a lane
  // switch changes only the two shells trading places — any pair of lanes
  // can be the two, hence all three.
  '[data-testid="eq-section"]', '[data-testid="panel-eq-seq"]',
  '[data-testid="panel-eq-drums"]', '[data-testid="panel-eq-sampler"]',
  // The shared Phaser/Flanger/Chorus views (fx-slot-picker.md REQ-a-slot-view-tells-badges-when-it-hides):
  // a view swap resizes no other container, so each view is watched itself.
  '[data-testid="fxview-fx.phaser"]', '[data-testid="fxview-fx.flanger"]', '[data-testid="fxview-fx.chorus"]',
  '[data-testid="fxgroup-fx.sampler.phaser"]', '[data-testid="fxgroup-fx.sampler.flanger"]',
  '[data-testid="fxgroup-fx.sampler.chorus"]',
];

export class InfoBadges {
  private active = false;
  private layer: HTMLElement | null = null;
  private badges: Array<{ el: HTMLElement; anchor: Element; place: Placement; inHeader: boolean }> = [];
  /** Topics and containers not in the page yet; see `pin`. */
  private unpinned: Anchor[] = [];
  private unwatched: string[] = [];
  /** Scratch for `position()`'s read phase, reused across frames so batching
   *  the reads costs no allocation (REQ-no-allocation-in-a-hot-loop). */
  private readonly rects: LocalRect[] = [];
  private rafQueued = false;
  private ro: ResizeObserver | null = null;
  private headerEl: Element | null = null;

  /** The bus is threaded in so dynamic (function) topic bodies can read live
   *  params — e.g. the BPM-aware delay "sweet spots"; `loadDemo` and
   *  `loadedDemo` so the demo library topic can load what it lists and mark
   *  what is already loaded. */
  constructor(
    private readonly bus: ParamBus,
    private readonly loadDemo: (name: string) => Promise<void>,
    private readonly loadedDemo: () => string | null,
  ) {}

  get isActive(): boolean {
    return this.active;
  }

  toggle(): void {
    if (this.active) this.disable();
    else this.enable();
  }

  enable(): void {
    if (this.active) return;
    this.active = true;

    const layer = document.createElement('div');
    layer.className = styles.badgeLayer!;
    layer.dataset.testid = 'info-badge-layer';
    document.body.appendChild(layer);
    this.layer = layer;
    this.headerEl = byTestId('app-header');

    window.addEventListener('resize', this.reflow, true);
    window.addEventListener('scroll', this.reflow, true);
    // Collapsing/expanding a panel (or switching tabs) reflows the layout
    // without a scroll/resize event — and when the faceplate fits the viewport
    // the body doesn't even change height. So observe the containers that DO
    // resize on those toggles; any one resizing repositions every badge.
    this.ro = new ResizeObserver(() => { this.pin(); this.reflow(); });
    this.ro.observe(document.body);
    this.unpinned = ANCHORS.slice();
    this.unwatched = WATCHED.slice();
    this.pin();
    this.position();
  }

  /**
   * Pin the badges whose anchor is in the page, and watch the containers that are.
   * The rest wait: a panel built after boot brings its anchors later, and shows by
   * resizing a watched container (info-badges.md REQ-a-late-panel-gets-its-badges).
   */
  private pin(): void {
    const { layer } = this;
    if (!layer) return;
    this.unpinned = this.unpinned.filter((a) => {
      const anchor = a.find();
      if (!anchor) return true;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = styles.badge!;
      el.textContent = 'i';
      el.dataset.testid = `info-badge-${a.topic}`;
      el.setAttribute('aria-label', `Info: ${HELP_TOPICS[a.topic].title}`);
      el.addEventListener('click', () => this.openTopic(a.topic));
      layer.appendChild(el);
      this.badges.push({
        el,
        anchor,
        place: a.place ?? 'corner',
        inHeader: this.headerEl?.contains(anchor) ?? false,
      });
      return false;
    });
    this.unwatched = this.unwatched.filter((sel) => {
      const el = document.querySelector(sel);
      if (el) this.ro?.observe(el);
      return !el;
    });
  }

  disable(): void {
    if (!this.active) return;
    this.active = false;
    window.removeEventListener('resize', this.reflow, true);
    window.removeEventListener('scroll', this.reflow, true);
    this.ro?.disconnect();
    this.ro = null;
    this.layer?.remove();
    this.layer = null;
    this.badges = [];
    this.unpinned = [];
    this.unwatched = [];
    this.headerEl = null;
  }

  private readonly reflow = (): void => {
    if (this.rafQueued || !this.active) return;
    this.rafQueued = true;
    requestAnimationFrame(() => {
      this.rafQueued = false;
      if (this.active) this.position();
    });
  };

  private position(): void {
    // A badge is shown only where it can be reached (info-badges.md REQ-a-badge-shows-only-where-reachable), so
    // the viewport is bounded at BOTH ends: the sticky header's bottom edge,
    // which content badges must not scroll up into (they'd paint over it), and
    // the fold, past which a badge is pinned where nothing can click it.
    // Local px throughout: left/top and BADGE_SIZE are lengths the UI scale's
    // zoom applies to (ui-scale.md REQ-coordinates-are-converted-at-the-read).
    // At 100% localRect returns the rect itself, so this hot path allocates nothing.
    const headerBottom = this.headerEl ? localRect(this.headerEl.getBoundingClientRect()).bottom : 0;
    const fold = viewportHeight();

    // READ PHASE — every measurement before any write
    // (runtime-performance.md REQ-layout-reads-precede-writes). A style write
    // marks layout dirty, so interleaving made each of these ~86 rect reads
    // force a synchronous reflow rather than one for the whole loop: 0.330 ms
    // per frame against 0.135 ms, measured in Chromium (jsdom has no layout and
    // cannot show it).
    if (this.rects.length !== this.badges.length) this.rects.length = this.badges.length;
    for (let i = 0; i < this.badges.length; i++) {
      this.rects[i] = localRect(this.badges[i]!.anchor.getBoundingClientRect());
    }

    // WRITE PHASE.
    for (let i = 0; i < this.badges.length; i++) {
      const { el, place, inHeader } = this.badges[i]!;
      const r = this.rects[i]!;
      // Hidden (collapsed/zero-size) anchors → hide the badge rather than pin
      // it to (0,0).
      if (r.width === 0 && r.height === 0) {
        el.style.display = 'none';
        continue;
      }
      let left: number;
      let top: number;
      if (place === 'after') {
        // Just right of a content-width label, vertically centred on it.
        left = r.right + 4;
        top = r.top + r.height / 2 - BADGE_SIZE / 2;
      } else if (place === 'corner-left') {
        // The mirror of 'corner': the badge overhangs the left edge by as much.
        left = r.left - 6;
        top = r.top - 6;
      } else {
        left = r.right - 14;
        top = r.top - 6;
      }
      // A content control scrolled under the sticky header → hide its badge.
      // Header-anchored controls (transport/voicing/panic) never scroll away.
      // Below the fold is the mirror of that, and takes no such exemption: a
      // header anchor is never down there. Both test *any* overlap with the
      // band, so a half-clipped badge — as unreachable as a hidden one, and
      // uglier — never survives at either edge.
      if ((!inHeader && top < headerBottom) || top + BADGE_SIZE > fold) {
        el.style.display = 'none';
        continue;
      }
      el.style.display = '';
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
    }
  }
  private openTopic(id: TopicId): void {
    const topic = HELP_TOPICS[id];
    const modal = new Modal({ title: topic.title });
    const content = document.createElement('div');
    content.className = Modal.metaClass;
    if (typeof topic.body === 'string') {
      content.innerHTML = topic.body;
    } else {
      // Dynamic body (BPM-aware "sweet spots" / relationship badges): build live
      // DOM with access to the bus and a close() for click-to-snap.
      // `loadedDemo()` read now, at the click: a demo loaded while the badges
      // were showing must be the one this library marks.
      content.appendChild(topic.body({
        bus: this.bus, close: () => modal.close(), loadDemo: this.loadDemo, loadedDemo: this.loadedDemo(),
      }));
    }
    modal.body.appendChild(content);
    // Where this topic sits in the whole instrument (signal-flow-map.md
    // REQ-a-help-topic-shows-its-place) — only for topics on the signal path.
    const link = SIGNAL_FLOW_LINKS[id];
    if (link) {
      modal.body.appendChild(
        createButton({
          label: 'Show in the signal flow',
          className: `${switchStyles.root!} ${Modal.closeBtnClass}`,
          testId: 'help-signal-flow',
          onClick: () => {
            modal.close();
            void openSignalFlow(link);
          },
        }),
      );
    }
    modal.body.appendChild(
      createButton({
        label: 'Close',
        className: `${switchStyles.root!} ${Modal.closeBtnClass}`,
        onClick: () => modal.close(),
      }),
    );
    modal.open();
  }
}
