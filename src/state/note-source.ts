/**
 * Who holds a note (input-control.md REQ-all-input-goes-through-the-bus): `keys`,
 * `pointer:<id>`, `midi`, `peer` (sync-note-forwarding.md). A pitch two sources hold sounds until both let go
 * (voicing.md REQ-a-note-sounds-while-any-source-holds-it).
 */
export type NoteSource = string;
export const DEFAULT_NOTE_SOURCE: NoteSource = 'default';

/** The bus note source a peer's notes play under (sync-note-forwarding.md
 *  REQ-a-slave-voices-a-peers-notes) — the one source a master never sends back,
 *  and the one Latch leaves alone (note-latch.md REQ-a-peers-notes-are-not-latched). */
export const PEER_NOTE_SOURCE: NoteSource = 'peer';
