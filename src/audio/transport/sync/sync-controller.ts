import type { Clock } from '../clock';
import { PEER_NOTE_SOURCE } from '../../../state/note-source';
import type { SyncMessage, SyncStatus, SyncTransport, SyncMode, TransportId } from './sync-types';
import { readSendNotes, readSyncMode, writeSendNotes, writeSyncMode } from '../../../state/sync-mode';
import { type TickTimer, TimeoutTimer } from '../tick-timer';
import type { SyncMaster } from './sync-master';
import type { SyncSlave } from './sync-slave';
import { ListenerSet } from '../../../utils/listeners';

/** The lazy role module (REQ-the-sync-roles-load-with-the-mode). */
export type SyncRoles = typeof import('./sync-roles');

/**
 * Owns the sync mode (off | master | slave) and the role lifecycle. This is
 * the single gate (REQ-the-sync-core-is-transport-agnostic): incoming messages are dropped unless slaved, and
 * broadcasting exists only while mastered — so two cross-wired instances can
 * never feed back, and Android USB loopback is ignored.
 *
 * v2: **multi-transport** (midi-clock-sync REQ-midi-and-wifi-coexist). `addTransport(id, t)` keeps
 * a `Map` keyed by `TransportId` (MIDI + WiFi coexist; a same-id add replaces).
 * Broadcasting fans out to every transport; incoming from any is gated the same
 * way. When a transport's outputs go 0 → >0 while master, the controller
 * announces the current transport state to **that transport only** (a broadcast
 * would restart already-locked slaves at bar 0 — REQ-song-position-pointer-jumps-the-slave). Until any transport
 * is added, mode switching works but is inert and `status.links` is empty.
 *
 * v4: **selection vs. running role** (REQ-selected-mode-versus-active-role..21). `mode` is the persisted
 * *preference*; `activeMode` is what actually runs, and it needs a live link —
 * pull the cable or close the DataChannel and a slave releases the transport
 * instead of freezing the BPM knob at a vanished master's tempo. Ports alone
 * are too weak a signal (a virtual MIDI cable outlives the app behind it), so a
 * slave also needs a message within `LINK_IDLE_MS`, watchdog-polled. Incoming
 * messages stay gated on the *selection* — receiving one is what re-arms the
 * role, so gating them on `activeMode` would deadlock.
 */

/** No sync message for this long ⇒ the slave's link is dead (REQ-link-liveness-beats-port-presence). Well past
 *  the master's 100 ms idle pulses and 2 s tempo heartbeat (REQ-the-master-keeps-an-idle-clock/12). */
const LINK_IDLE_MS = 3000;
/** Liveness poll cadence while `mode === 'slave'`. */
const WATCHDOG_WAKE_MS = 500;

interface TransportEntry {
  t: SyncTransport;
  unsubs: Array<() => void>;
  lastOuts: number;
}

export interface SyncControllerOptions {
  /** AudioContext seconds -> performance.now()-domain ms. */
  toPerfMs: (audioTime: number) => number;
  /** performance.now()-domain ms -> AudioContext seconds. */
  toAudioTime: (perfMs: number) => number;
  /** The BPM knob's bus value — the slave's restore target. */
  localBpm: () => number;
  /**
   * v4 (REQ-tempo-handoff-on-release): write the BPM knob. Used once, when the link drops *while
   * playing*, to adopt the followed tempo so the handoff is jump-free and the
   * knob tells the truth. Omitted in tests that don't exercise the handoff.
   */
  setLocalBpm?: (bpm: number) => void;
  /**
   * The tempo this device's clock follows while slaved, null once it is its own
   * again (tempo-lock.md REQ-a-lock-follows-the-running-tempo). May repeat a value.
   */
  followTempo?: (bpm: number | null) => void;
  /** The song's time signature, announced to peers (meter.md REQ-meter-travels-on-the-wifi-wire). */
  meter?: () => { beats: number; unit: number };
  /** Adopt a peer's time signature while slaved (meter.md REQ-meter-travels-on-the-wifi-wire). */
  setMeter?: (beats: number, unit: number) => void;
  /**
   * Voice a peer's note (sync-note-forwarding.md REQ-a-slave-voices-a-peers-notes): the Engine
   * puts it on the bus under `PEER_NOTE_SOURCE`. Omitted, a peer's notes are dropped.
   */
  playNote?: (on: boolean, note: number, velocity: number) => void;
  /** `ParamBus.noteBatch`: a master going away lets go of its notes together
   *  (voicing.md REQ-notes-let-go-together-fall-back-once). */
  noteBatch?: (fn: () => void) => void;
  /** Read/write `websynth.midisync` and `websynth.sync.notes` (default true; tests pass false). */
  persist?: boolean;
  /** performance.now() (injectable for tests). */
  nowMs?: () => number;
  /**
   * Link-liveness poll source. A main-thread `TimeoutTimer` by default: this
   * only decides when to *release* a dead link, so sub-second precision and
   * background-tab throttling are both irrelevant — no second Worker.
   */
  watchdogTimer?: TickTimer;
  /**
   * The role classes, given synchronously (tests). Omitted, they are imported
   * when a sync mode is first selected (REQ-the-sync-roles-load-with-the-mode).
   */
  roles?: SyncRoles;
}

export class SyncController {
  private _mode: SyncMode;
  private _activeMode: SyncMode = 'off';
  private readonly transports = new Map<TransportId, TransportEntry>();
  private master: SyncMaster | null = null;
  private slave: SyncSlave | null = null;
  private slaveUnsub: (() => void) | null = null;
  private readonly statusListeners = new ListenerSet<[s: SyncStatus]>();
  private readonly persist: boolean;
  private readonly nowMs: () => number;
  private readonly watchdog: TickTimer;
  private lastMessageAtMs = -Infinity;
  /** Null until a selected mode has loaded them (REQ-the-sync-roles-load-with-the-mode). */
  private roles: SyncRoles | null;
  private rolesLoading = false;
  /** The Send notes switch (sync-note-forwarding.md REQ-a-master-can-send-its-notes). */
  private _sendNotes: boolean;
  /** Keys sent on, with the sources holding each (REQ-one-note-on-per-held-key). */
  private readonly sentNotes = new Map<number, Set<string>>();
  /** A peer's notes this slave is sounding, by the wire each came over (REQ-no-note-is-left-hanging). */
  private readonly peerNotes = new Map<number, TransportId>();

  constructor(private readonly clock: Clock, private readonly opts: SyncControllerOptions) {
    this.persist = opts.persist ?? true;
    this.nowMs = opts.nowMs ?? (() => performance.now());
    this.watchdog = opts.watchdogTimer ?? new TimeoutTimer();
    this.roles = opts.roles ?? null;
    this._mode = this.persist ? readSyncMode() : 'off';
    this._sendNotes = this.persist ? readSendNotes() : false;
    this.loadRoles();
    this.applyActiveRole();
    this.syncWatchdog();
    // Play-state is part of the status line; repaint on transport edges. Both
    // edges also re-derive the role: `clock.playing` defers a silence-based
    // release (REQ-a-stalled-pulse-stream-is-tolerated/REQ-link-liveness-beats-port-presence), so stopping frees a stalled slave at once
    // instead of leaving it latched until the next watchdog wake.
    clock.onStart(() => { this.applyActiveRole(); this.emitStatus(); });
    clock.onStop(() => { this.applyActiveRole(); this.emitStatus(); });
    // Every jump of the playhead — a user seek via Engine.seekTo, or a loop wrap
    // routed inside the clock's drain (transport-loop.md REQ-a-sync-master-announces-every-wrap) — reaches slaves
    // from here, once. A no-op in any role but master (REQ-a-midi-master-announces-its-seek).
    clock.onSeek(() => this.announcePosition());
  }

  /** The persisted *selection* — remembered across disconnects and reloads. */
  get mode(): SyncMode {
    return this._mode;
  }

  /**
   * The role **actually running** (REQ-selected-mode-versus-active-role): `'off'` whenever the selection is
   * armed but nothing is connected. Every "are we slaved?" gate reads this.
   */
  get activeMode(): SyncMode {
    return this._activeMode;
  }

  setMode(m: SyncMode): void {
    if (m === this._mode) return;
    this._mode = m;
    this.loadRoles();
    // Explicit: a deliberate exit snaps the tempo back to the knob (REQ-slave-follows-tempo-from-pulses),
    // unlike an automatic release, which adopts the followed tempo (REQ-tempo-handoff-on-release).
    this.applyActiveRole(true);
    this.syncWatchdog();
    if (this.persist) writeSyncMode(m);
    this.emitStatus();
  }

  /** Whether a master sends its live keys (sync-note-forwarding.md REQ-a-master-can-send-its-notes). */
  get sendNotes(): boolean {
    return this._sendNotes;
  }

  /** Turn sending on or off; off ends every note already sent (REQ-no-note-is-left-hanging). */
  setSendNotes(on: boolean): void {
    if (on === this._sendNotes) return;
    this._sendNotes = on;
    if (!on) this.releaseSentNotes();
    if (this.persist) writeSendNotes(on);
    this.emitStatus();
  }

  /**
   * Every note the bus plays passes through here (sync-note-forwarding.md). A running master
   * with Send notes on sends a key's note-on when its first source presses it and its
   * note-off when its last source lets go (REQ-one-note-on-per-held-key). A peer's own
   * notes are never sent back.
   */
  forwardNote(on: boolean, note: number, velocity: number, source: string): void {
    if (!this._sendNotes) return; // REQ-forwarding-costs-nothing-when-off
    if (source === PEER_NOTE_SOURCE) return;
    const holders = this.sentNotes.get(note);
    if (on) {
      if (this._activeMode !== 'master') return;
      if (holders) { holders.add(source); return; }
      this.sentNotes.set(note, new Set([source]));
      this.broadcast({ type: 'note', on: true, note, velocity });
      return;
    }
    // An off follows its on even if the role ended in between: the release
    // already sent it, and `holders` is gone then.
    if (!holders || !holders.delete(source) || holders.size > 0) return;
    this.sentNotes.delete(note);
    this.broadcast({ type: 'note', on: false, note, velocity: 0 });
  }

  private releaseSentNotes(): void {
    const notes = [...this.sentNotes.keys()];
    this.sentNotes.clear();
    for (const note of notes) this.broadcast({ type: 'note', on: false, note, velocity: 0 });
  }

  /** Let go of a peer's notes — every one, or only those that came over `from`. */
  private releasePeerNotes(from?: TransportId): void {
    if (this.peerNotes.size === 0) return;
    const release = (): void => {
      for (const [note, id] of [...this.peerNotes]) {
        if (from !== undefined && id !== from) continue;
        this.peerNotes.delete(note);
        this.opts.playNote?.(false, note, 0);
      }
    };
    if (this.opts.noteBatch) this.opts.noteBatch(release);
    else release();
  }

  /** A peer's key, voiced only while this device is really a slave (REQ-a-slave-voices-a-peers-notes). */
  private onPeerNote(from: TransportId, on: boolean, note: number, velocity: number): void {
    if (on) {
      if (this._activeMode !== 'slave') return;
      this.peerNotes.set(note, from);
      this.opts.playNote?.(true, note, velocity);
    } else if (this.peerNotes.delete(note)) {
      this.opts.playNote?.(false, note, 0);
    }
  }

  /**
   * Add (or replace) a transport under `id`. Late-called: `initMIDI` adds
   * `'midi'` post-gesture, `Engine.init` adds `'wifi'`. Replacing an id
   * unsubscribes the old wire first.
   */
  addTransport(id: TransportId, t: SyncTransport): void {
    const prev = this.transports.get(id);
    if (prev) for (const u of prev.unsubs) u();
    const entry: TransportEntry = { t, unsubs: [], lastOuts: t.ports().outs };
    entry.unsubs.push(
      t.onMessage((msg, at) => this.onIncoming(id, msg, at)),
      t.onPortsChange(() => this.onPortsChange(id)),
    );
    this.transports.set(id, entry);
    this.loadRoles(); // a retry, should an earlier import have failed
    this.applyActiveRole(); // a late-added wire can arm the selected role
    this.emitStatus();
  }

  get status(): SyncStatus {
    return {
      mode: this._mode,
      activeMode: this._activeMode,
      links: [...this.transports.entries()].map(([id, e]) => {
        const p = e.t.ports();
        return { id, ins: p.ins, outs: p.outs };
      }),
      playing: this.clock.playing,
      followedBpm: this.slave ? this.slave.followedBpm : null,
      stalled: this.slave ? this.slave.stalled : false,
    };
  }

  onStatus(cb: (s: SyncStatus) => void): () => void {
    return this.statusListeners.add(cb);
  }

  private broadcast(msg: SyncMessage, atMs?: number): void {
    for (const { t } of this.transports.values()) t.send(msg, atMs);
  }

  /**
   * Tell every peer where the playhead now is (REQ-a-midi-master-announces-its-seek). Runs on every local
   * `clock.onSeek`: slaves count pulses from their own start, so without this
   * they stay exactly the jump distance behind for the rest of the session.
   *
   * `announceTo` sends `songposition` + `continue` — deliberately not `start`,
   * which REQ-slave-restarts-from-zero-on-start makes a slave honour by restarting at bar 0, the one thing a
   * mid-song jump must not do. A no-op in any role but a running master.
   */
  announcePosition(): void {
    if (this._activeMode !== 'master') return;
    this.master?.announceTo((msg, atMs) => this.broadcast(msg, atMs));
  }

  /**
   * Tell every peer the time signature changed (meter.md REQ-meter-travels-on-the-wifi-wire). Without it a
   * peer keeps numbering bars by whatever meter it joined with, so the same
   * Song Position lands them on different bars. A no-op in any role but master.
   */
  announceMeter(): void {
    if (this._activeMode !== 'master') return;
    this.master?.announceMeter();
  }

  /**
   * The gate stays on the **selection** (REQ-the-sync-core-is-transport-agnostic/REQ-link-liveness-beats-port-presence), never on `activeMode`:
   * an arriving message is exactly what proves the link is alive, so it re-arms
   * the role — and it must do so *before* being handled, or the freshly-built
   * slave would miss the very message that woke it.
   */
  private onIncoming(from: TransportId, msg: SyncMessage, receivedAtMs: number): void {
    if (this._mode !== 'slave') return;
    this.lastMessageAtMs = this.nowMs();
    if (this.applyActiveRole()) this.emitStatus();
    if (msg.type === 'note') this.onPeerNote(from, msg.on, msg.note, msg.velocity);
    else this.slave?.handleMessage(msg, receivedAtMs);
  }

  /**
   * A transport's port counts changed — which may arm or release the role
   * (REQ-link-liveness-beats-port-presence). If its outputs came up (0 → >0) while we are master, announce the
   * current state to *that transport only* so a newly-linked peer joins in
   * phase without restarting the others (REQ-song-position-pointer-jumps-the-slave/REQ-midi-and-wifi-coexist).
   */
  private onPortsChange(id: TransportId): void {
    this.loadRoles(); // a retry, should an earlier import have failed
    const entry = this.transports.get(id);
    // A role that just activated already announced to everyone via
    // `SyncMaster.enable()`; a second targeted announce would double the join.
    const activated = this.applyActiveRole();
    if (entry) {
      // A wire that lost its link lets go of what came over it, even while another
      // wire keeps the role alive (sync-note-forwarding.md REQ-no-note-is-left-hanging).
      if (entry.t.ports().ins === 0) this.releasePeerNotes(id);
      const outs = entry.t.ports().outs;
      const wasZero = entry.lastOuts === 0;
      entry.lastOuts = outs;
      if (!activated && this._activeMode === 'master' && this.master && wasZero && outs > 0) {
        this.master.announceTo((msg, atMs) => entry.t.send(msg, atMs));
      }
    }
    this.emitStatus();
  }

  /**
   * The role a live link currently supports (REQ-selected-mode-versus-active-role/20). A selected mode with
   * nothing connected resolves to `'off'` — armed, but inert.
   */
  private desiredActiveRole(): SyncMode {
    // A role whose code has not loaded yet cannot run: armed but inert.
    if (this._mode === 'off' || !this.roles) return 'off';
    const ports = [...this.transports.values()].map((e) => e.t.ports());
    if (this._mode === 'master') return ports.some((p) => p.outs > 0) ? 'master' : 'off';
    if (!ports.some((p) => p.ins > 0)) return 'off';
    // Ports alone are too weak: a virtual MIDI cable (loopMIDI) outlives the
    // app behind it. Demand recent traffic too — except while playing, where
    // REQ-a-stalled-pulse-stream-is-tolerated's stall tolerance owns the silence (a hiccup must never yank a
    // running performance's tempo); the release then lands on the next stop.
    if (this.clock.playing) return 'slave';
    return this.nowMs() - this.lastMessageAtMs < LINK_IDLE_MS ? 'slave' : 'off';
  }

  /**
   * Re-derive and apply the running role. Idempotent — safe to call from every
   * edge (mode change, port change, transport add, clock start/stop, watchdog).
   * Returns whether the role actually changed.
   *
   * `explicit` marks a deliberate `setMode` change, which keeps REQ-slave-follows-tempo-from-pulses's
   * snap-back to the knob tempo. An *automatic* release while playing instead
   * adopts the followed tempo (REQ-tempo-handoff-on-release).
   */
  private applyActiveRole(explicit = false): boolean {
    const want = this.desiredActiveRole();
    if (want === this._activeMode) return false;

    if (this.slave && !explicit && this.clock.playing) {
      // Hand the tempo over without a jump: writing the followed BPM to the
      // knob first makes `SyncSlave.disable()`'s restore a no-op, and leaves
      // the knob showing what is actually playing.
      this.opts.setLocalBpm?.(this.currentBpm());
    }
    // Nothing may hang when a role ends (sync-note-forwarding.md REQ-no-note-is-left-hanging):
    // the master's sent keys get their offs while its wires are still there, and the
    // slave lets go of a peer's notes.
    if (this._activeMode === 'master') this.releaseSentNotes();
    if (this._activeMode === 'slave') this.releasePeerNotes();
    this.master?.disable();
    this.master = null;
    this.slave?.disable(); // restores clock.setBpm(localBpm())
    this.slaveUnsub?.();
    this.slave = null;
    this.slaveUnsub = null;
    this._activeMode = want;

    const roles = this.roles;
    if (want === 'master' && roles) {
      this.master = new roles.SyncMaster(
        this.clock,
        (msg, atMs) => this.broadcast(msg, atMs),
        this.opts.toPerfMs,
        // Fan the start/stop flush out to every transport that can cancel
        // scheduled sends (REQ-master-flush-is-best-effort); transports without flush are untouched.
        {
          flush: () => { for (const { t } of this.transports.values()) t.flush?.(); },
          ...(this.opts.meter ? { meter: this.opts.meter } : {}),
        },
      );
      this.master.enable();
    } else if (want === 'slave' && roles) {
      this.slave = new roles.SyncSlave(this.clock, {
        localBpm: this.opts.localBpm,
        toAudioTime: this.opts.toAudioTime,
        ...(this.opts.setMeter ? { setMeter: this.opts.setMeter } : {}),
      });
      this.slave.enable();
      this.slaveUnsub = this.slave.onChange(() => this.emitStatus());
    }
    return true;
  }

  /**
   * Import the roles once a mode is selected (REQ-the-sync-roles-load-with-the-mode),
   * then re-derive the role they were holding back. A failure is logged and
   * forgotten, so the next mode, wire or port change retries.
   */
  private loadRoles(): void {
    if (this.roles || this.rolesLoading || this._mode === 'off') return;
    this.rolesLoading = true;
    import('./sync-roles')
      .then((m) => {
        this.roles = m;
        if (this.applyActiveRole()) this.emitStatus();
      })
      .catch((err: unknown) => { console.warn('[sync] roles failed to load', err); })
      .finally(() => { this.rolesLoading = false; });
  }

  /** The clock's tempo, in BPM (`SyncMaster.currentBpm`'s formula). */
  private currentBpm(): number {
    return 15 / this.clock.sixteenthDuration();
  }

  /** The liveness poll only needs to run while a slave link can go stale. */
  private syncWatchdog(): void {
    if (this._mode === 'slave') {
      this.watchdog.start(() => {
        if (this.applyActiveRole()) this.emitStatus();
      }, WATCHDOG_WAKE_MS);
    } else {
      this.watchdog.stop();
    }
  }

  private emitStatus(): void {
    this.opts.followTempo?.(this.slave ? this.currentBpm() : null);
    const s = this.status;
    this.statusListeners.emit(s);
  }
}
