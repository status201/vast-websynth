import type { ParamBus } from '../../../state/params';

/** Runtime handed to a dynamic (function) topic body so it can read/write live
 *  params and dismiss the modal (e.g. after a click-to-snap). */
export interface HelpContext {
  bus: ParamBus;
  close: () => void;
  /** The Song panel's demo loader — the `song.demos` topic's Load buttons
   *  (demo-library.md REQ-info-mode-badges-the-demo-row-once). */
  loadDemo: (name: string) => Promise<void>;
  /** The loaded demo, read when the badge is clicked — the library marks it
   *  from this door exactly as from the row's ⓘ (REQ-info-mode-badges-the-demo-row-once). */
  loadedDemo: string | null;
}

export interface HelpTopic {
  title: string;
  /** Static light HTML (trusted, authored copy), or a live DOM builder for
   *  BPM-aware / relationship badges (see help-widgets.ts). */
  body: string | ((ctx: HelpContext) => Node);
}
