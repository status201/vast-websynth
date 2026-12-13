/**
 * The diagnostics snapshot's shape and its empty value (webrtc-sync.md
 * REQ-every-sync-attempt-is-recorded): what the WiFi facade holds from boot. The
 * parser and the plain-language hints are `webrtc-diagnostics.ts`, which only the
 * lazy transport and the pair modal need (runtime-performance.md
 * REQ-a-deferred-surface-keeps-its-edges).
 */

export interface CandInfo {
  /** host | srflx | prflx | relay */
  type: string;
  /** udp | tcp */
  protocol: string;
  address: string;
}

export interface WebRtcDiagnostics {
  /** iceConnectionState transitions, in order (e.g. ['checking','disconnected']). */
  iceHistory: string[];
  /** connectionState transitions, in order. */
  connHistory: string[];
  /** latest iceGatheringState. */
  gathering: string;
  /** local ICE candidates gathered (exposes virtual-adapter subnets). */
  localCandidates: CandInfo[];
  /** how many candidates the other device sent (0 ⇒ code exchange didn't land). */
  remoteCandidateCount: number;
  /** the nominated/succeeded pair, or null if none ever connected. */
  selectedPair: { local: CandInfo; remote: CandInfo } | null;
  /** `icecandidateerror` descriptions. */
  candidateErrors: string[];
}

export function emptyDiagnostics(): WebRtcDiagnostics {
  return {
    iceHistory: [],
    connHistory: [],
    gathering: 'new',
    localCandidates: [],
    remoteCandidateCount: 0,
    selectedPair: null,
    candidateErrors: [],
  };
}
