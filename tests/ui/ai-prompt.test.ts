import { describe, it, expect, afterEach, vi } from 'vitest';
import { createAiPromptButton, createAiPromptOpener, type AiPromptRoutes } from '../../src/ui/components/ai-prompt';
import { buildSongPrompt, buildPresetPrompt, buildKitPrompt, buildAuthoringGuide } from '../../src/state/authoring-guide';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { Song, DEMO_SONGS } from '../../src/state/song';
import { expandAuthorSong } from '../../src/state/song-author';
import { SCALE_LABELS } from '../../src/utils/music';
import { stepsOfMask } from '../../src/state/user-scale';
import modalStyles from '../../src/ui/styles/modal.module.css';
import { anyModalOpen, pushModal, removeModal } from '../../src/ui/modal-stack';

function bus() {
  const b = new ParamBus();
  registerDefaults(b);
  return b;
}

describe('buildSongPrompt', () => {
  it('cites both schemas as absolute, host-resolved URLs', () => {
    const prompt = buildSongPrompt(bus());
    // jsdom serves an http(s) origin, so the links are absolute (not "/schema/…").
    expect(window.location.origin).toMatch(/^https?:\/\//);
    expect(prompt).toContain(
      `${window.location.origin}/schema/websynth-song.schema.json`,
    );
    expect(prompt).toContain(
      `${window.location.origin}/schema/websynth-song-author.schema.json`,
    );
  });

  it('teaches the authoring dialect first, canonical as appendix', () => {
    const prompt = buildSongPrompt(bus());
    // The QUICKSTART example is a complete author-dialect song.
    expect(prompt).toContain('QUICKSTART');
    expect(prompt).toContain('"format": "websynth-song-author"');
    expect(prompt).toContain('COMPACT AUTHOR FORMAT');
    // The canonical full form is demoted to an appendix, after the dialect.
    const appendix = prompt.indexOf('APPENDIX');
    expect(appendix).toBeGreaterThan(prompt.indexOf('COMPACT AUTHOR FORMAT'));
    expect(prompt.indexOf('"format": "websynth-song"', appendix)).toBeGreaterThan(-1);
  });

  it('carries the anti-give-up guardrails', () => {
    const prompt = buildSongPrompt(bus());
    expect(prompt).toContain('exactly ONE JSON object');
    expect(prompt).toContain('NEVER truncate');
  });

  // ai-prompt.md v9: the guards used to say "a complete song is under ~80 lines —
  // this is a short task", and songs came back as one bank looping four bars.
  it('the guards keep an agent going without capping the song (REQ-output-rules-guard-weaker-agents)', () => {
    const rules = buildSongPrompt(bus()).split('QUICKSTART')[0]!;
    expect(rules).toContain('never bail out');
    expect(rules).toContain('NEVER truncate');
    expect(rules).not.toMatch(/~80 lines|short task|1-2 banks/);
    expect(rules).toContain("keep the song's form and reuse banks");
  });

  it('SONG CRAFT asks for a finished track (REQ-the-guide-sets-the-ambition)', () => {
    const prompt = buildSongPrompt(bus());
    const craft = prompt.slice(prompt.indexOf('SONG CRAFT'), prompt.indexOf('COMPACT AUTHOR FORMAT (recommended'));
    expect(prompt.indexOf('SONG CRAFT')).toBeGreaterThan(prompt.indexOf('QUICKSTART'));
    expect(prompt).toMatch(/QUICKSTART — the SMALLEST/);
    for (const topic of ['FORM.', 'ONE TIMELINE.', 'THE BANKS.', 'LAYERS.', 'FEEL.']) expect(craft).toContain(topic);
    expect(craft.replace(/\s+/g, ' ')).toContain('Shorter is not better by default');
    // The worked form is real: every chain is 64 bars, and with the banks it names
    // it expands as a valid song.
    const chains = Object.fromEntries(
      [...craft.matchAll(/"(seqChain|drumChain)":\s*"([^"]+)"/g)].map((m) => [m[1]!, m[2]!]),
    );
    expect(Object.keys(chains)).toEqual(['seqChain', 'drumChain']);
    for (const c of Object.values(chains)) expect(c.replace(/\s/g, '')).toHaveLength(64);
    const res = expandAuthorSong({
      format: 'websynth-song-author', version: 1, name: 'Form',
      seq: [['C3'], ['F3'], ['G3']],
      drums: Array.from({ length: 6 }, () => ({ kick: [0] })),
      ...chains,
    });
    expect(res.ok).toBe(true);
  });

  it('the KEY block names the key params and what they act on (REQ-the-guide-teaches-the-key)', () => {
    const prompt = buildSongPrompt(bus());
    const key = prompt.slice(prompt.indexOf('KEY — '), prompt.indexOf('\nNOTES\n'));
    for (const id of ['scale.root', 'scale.type', 'scale.extra', 'chord.voicing']) expect(key).toContain(`"${id}"`);
    expect(key).toContain('It snaps YOUR notes too');
    expect(key).toContain('after a chain transpose');
    expect(key).toContain('It never touches the sequencer');
    // The worked example is read from the label tables: E = 4, dorian = 3, blue b5 = 1.
    expect(key).toContain('{ "scale.root": 4, "scale.type": 3, "scale.extra": 1 }');
    // The user scale example says "0 2 3 7 8, on A", and Major is the catalogue's number.
    expect(key).toContain('Major is 2741');
    const params = JSON.parse(/"params": (\{[^}]*\}), "scaleNames"/.exec(key)![1]!) as Record<string, number>;
    expect(params['scale.root']).toBe(9);
    expect(params['scale.type']).toBe(SCALE_LABELS.indexOf('UA'));
    expect(stepsOfMask(params['scale.user.a']!)).toEqual([0, 2, 3, 7, 8]);
  });

  it('injects a creative brief into the SONG REQUEST section', () => {
    const brief = 'in the style of Rockit — a 12-bar loop with crazy breaks';
    const prompt = buildSongPrompt(bus(), brief);
    expect(prompt).toContain('SONG REQUEST');
    expect(prompt).toContain(brief);
  });

  it('uses a bracketed placeholder (not the example) when no brief is given', () => {
    for (const blank of [undefined, '', '   ']) {
      const prompt = buildSongPrompt(bus(), blank);
      expect(prompt).toContain('[Describe the song you want');
      // The Rockit example lives only in the field placeholder, never the prompt.
      expect(prompt).not.toMatch(/Rockit|Herbie/);
    }
  });

  it('embeds only an illustrative skeleton, not a full song', () => {
    const prompt = buildSongPrompt(bus());
    expect(prompt).toContain('EXAMPLE SHAPE');
    expect(prompt).toContain('…');
    // No demo may be pasted in whole — asserted over all of them rather than the
    // one the modal happens to use, so renaming or swapping it changes nothing.
    for (const file of Object.values(DEMO_SONGS)) {
      expect(prompt, file.name).not.toContain(Song.toJSON(file));
    }
  });
});

describe('buildPresetPrompt (REQ-the-sound-window-is-the-short-version)', () => {
  it('asks for a sound, with the brief in its SOUND REQUEST section', () => {
    const brief = 'a glassy bell that decays slowly';
    const prompt = buildPresetPrompt(bus(), brief);
    expect(prompt.slice(prompt.indexOf('SOUND REQUEST'), prompt.indexOf('OUTPUT RULES'))).toContain(brief);
    expect(prompt).toContain('"format": "websynth-preset"');
    // A sound's parameters only: the song's are ignored when a preset loads.
    expect(prompt).toContain('- "filter.cutoff": number');
    expect(prompt).not.toContain('- "transport.bpm": number');
  });

  it('uses a bracketed placeholder when no brief is given', () => {
    for (const blank of [undefined, '', '   ']) {
      expect(buildPresetPrompt(bus(), blank)).toContain('[Describe the sound you want');
    }
  });
});

describe('buildKitPrompt (REQ-the-sound-window-is-the-short-version)', () => {
  it('asks for a drum kit, with the brief in its DRUM KIT REQUEST section', () => {
    const p = buildKitPrompt(bus(), 'a dusty kit from a small room');
    expect(p).toMatch(/DRUM KIT REQUEST\na dusty kit from a small room\n\nOUTPUT RULES/);
    expect(p).toContain('"format": "websynth-drum-kits"');
    expect(p).toContain('"fx.drum.reverb.mix": number');
    expect(p).not.toContain('"filter.cutoff"');
  });

  it('uses a bracketed placeholder when no brief is given', () => {
    expect(buildKitPrompt(bus(), '  ')).toMatch(/DRUM KIT REQUEST\n\[Describe the drum kit you want/);
  });
});

describe('AI Prompt modal', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  const routes = (): AiPromptRoutes => ({
    onSong: vi.fn(async () => true),
    onPresets: vi.fn(),
    onKits: vi.fn(),
  });

  it('joins the modal stack while open, and Escape closes it only when it is on top (regression)', async () => {
    const btn = createAiPromptButton(bus(), routes());
    document.body.appendChild(btn);
    btn.click();
    await vi.waitFor(() => expect(anyModalOpen()).toBe(true));
    const above = {};
    pushModal(above); // a dialog raised from inside it, e.g. the paste route's confirm
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(anyModalOpen()).toBe(true);
    removeModal(above);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(anyModalOpen()).toBe(false);
  });

  it('opens a card that is both base .card (capped/scrollable) and .cardWide', async () => {
    const btn = createAiPromptButton(bus(), routes());
    document.body.appendChild(btn);
    btn.click();
    // The click `import()`s the authoring guide before building the modal
    // (runtime-performance.md REQ-boot-cost-matches-the-request), so the card lands a microtask later.
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
    const card = document.querySelector('[role="dialog"]');
    expect(card).not.toBeNull();
    // Base .card carries max-height/overflow so the title + Close stay reachable
    // on small screens; .cardWide only widens it. Regressing to wide-only would
    // let the modal overflow the viewport.
    expect(card!.className).toContain(modalStyles.card!);
    expect(card!.className).toContain(modalStyles.cardWide!);
  });

  // paste-import.md REQ-one-paste-fragment-two-placements — the round trip closes inside this modal: the same
  // paste fragment the Song row's Paste button opens is embedded as step 3.
  it('embeds the paste fragment as step 3, above the Close button', async () => {
    const btn = createAiPromptButton(bus(), routes());
    document.body.appendChild(btn);
    btn.click();
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());

    const input = document.querySelector('[data-testid="paste-input"]');
    expect(input).not.toBeNull();
    const card = document.querySelector('[role="dialog"]')!;
    expect(card.textContent).toContain('3 · Paste the reply here');
    expect(card.lastElementChild!.textContent).toBe('Close');
  });

  // ai-prompt.md REQ-the-modal-offers-the-connector — the modal offers the connector, above step 1.
  it('offers the hosted MCP endpoint, origin-resolved, before step 1', async () => {
    const btn = createAiPromptButton(bus(), routes());
    document.body.appendChild(btn);
    btn.click();
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());

    const card = document.querySelector('[role="dialog"]')!;
    const url = card.querySelector(`.${modalStyles.aiConnectorUrl!}`);
    expect(url).not.toBeNull();
    // Resolved like REQ-the-prompt-cites-absolute-schema-urls's schema URLs, so a fork advertises its own host.
    expect(url!.textContent).toBe(`${window.location.origin}/mcp`);

    // NOT an anchor: the endpoint answers POST only, so a click would render a
    // 405 JSON body and read as a broken link (mcp-server.md REQ-no-sse-every-response-is-one-json-body).
    expect(card.querySelector('a[href*="/mcp"]')).toBeNull();
    expect(url!.tagName).not.toBe('A');

    // It is an aside, not a fourth step — it precedes the numbered flow.
    const text = card.textContent!;
    expect(text.indexOf('/mcp')).toBeLessThan(text.indexOf('1 · Describe your song'));
  });
});

describe('AI Prompt sound window', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  const card = () => document.querySelector<HTMLElement>('[role="dialog"]');
  /** This window, not the modal stack: earlier tests leave theirs on it. */
  const isOpen = () => card() !== null && !card()!.parentElement!.classList.contains('hidden');

  it('is the same three steps, without the song extras (REQ-the-sound-window-is-the-short-version)', async () => {
    createAiPromptOpener('sound', bus(), { onSong: vi.fn(async () => true), onPresets: vi.fn(), onKits: vi.fn() })();
    await vi.waitFor(() => expect(card()).not.toBeNull());

    const text = card()!.textContent!;
    for (const step of ['1 · Describe your sound', '2 · Copy this prompt', '3 · Paste the reply here']) {
      expect(text).toContain(step);
    }
    expect(card()!.querySelector('[data-testid="paste-input"]')).not.toBeNull();
    expect(text).not.toContain('Example');
    expect(card()!.querySelector(`.${modalStyles.aiConnector!}`)).toBeNull();
  });

  it('rebuilds the prompt as the brief is typed, and keeps the brief across a close', async () => {
    const open = createAiPromptOpener('sound', bus(), { onSong: vi.fn(async () => true), onPresets: vi.fn(), onKits: vi.fn() });
    open();
    await vi.waitFor(() => expect(card()).not.toBeNull());
    const brief = card()!.querySelector<HTMLTextAreaElement>('#ai-prompt-brief')!;
    brief.value = 'a rude brass stab';
    brief.dispatchEvent(new Event('input'));
    expect(card()!.querySelector<HTMLTextAreaElement>(`.${modalStyles.aiText!}`)!.value).toContain('a rude brass stab');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(isOpen()).toBe(false);
    open();
    await vi.waitFor(() => expect(isOpen()).toBe(true));
    expect(card()!.querySelector<HTMLTextAreaElement>('#ai-prompt-brief')!.value).toBe('a rude brass stab');
  });

  it('hands a pasted sound to onPresets with the registry warnings, then closes', async () => {
    const onPresets = vi.fn();
    createAiPromptOpener('sound', bus(), { onSong: vi.fn(async () => true), onPresets, onKits: vi.fn() })();
    await vi.waitFor(() => expect(card()).not.toBeNull());
    const input = card()!.querySelector<HTMLTextAreaElement>('[data-testid="paste-input"]')!;
    input.value = JSON.stringify({ format: 'websynth-preset', version: 1, name: 'X', params: { 'osc1.invented': 1 } });
    input.dispatchEvent(new Event('input'));
    card()!.querySelector<HTMLButtonElement>('[data-testid="paste-confirm"]')!.click();

    await vi.waitFor(() => expect(onPresets).toHaveBeenCalledTimes(1));
    const parse = onPresets.mock.calls[0]![0] as { ok: boolean; warnings?: string[] };
    expect(parse.ok).toBe(true);
    expect(parse.warnings?.join(' ')).toContain('osc1.invented');
    await vi.waitFor(() => expect(isOpen()).toBe(false));
  });
});

describe('AI Prompt drum-kit window', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('is the same three steps, and hands a pasted kit to onKits (REQ-one-window-serves-songs-and-sounds)', async () => {
    const onKits = vi.fn();
    createAiPromptOpener('kit', bus(), { onSong: vi.fn(async () => true), onPresets: vi.fn(), onKits })();
    const card = await vi.waitFor(() => {
      const el = document.querySelector<HTMLElement>('[role="dialog"]');
      expect(el).not.toBeNull();
      return el!;
    });
    expect(card.getAttribute('aria-label')).toBe('Generate a drum kit with AI');
    for (const step of ['1 · Describe your drum kit', '2 · Copy this prompt', '3 · Paste the reply here']) {
      expect(card.textContent).toContain(step);
    }
    expect(card.textContent).not.toContain('Example');
    expect(card.querySelector(`.${modalStyles.aiConnector!}`)).toBeNull();

    const input = card.querySelector<HTMLTextAreaElement>('[data-testid="paste-input"]')!;
    input.value = '```json\n{"format":"websynth-drum-kits","version":1,"name":"K","kits":{"K":{"drum.choke":1}}}\n```';
    input.dispatchEvent(new Event('input'));
    card.querySelector<HTMLButtonElement>('[data-testid="paste-confirm"]')!.click();
    await vi.waitFor(() => expect(onKits).toHaveBeenCalledWith({ ok: true, name: 'K', kits: { K: { 'drum.choke': 1 } } }));
  });
});

// The load-bearing half of REQ-the-modal-offers-the-connector: the prompt text must NOT carry the pitch.
// buildAuthoringGuide is what the MCP server's get_song_format returns, so a
// connector line there would advertise the tool to an agent already holding it;
// and in buildSongPrompt it would cost context on every paste to describe a
// capability that reader lacks. Both are easy to "helpfully" add later.
describe('the connector pitch stays out of the prompt (REQ-the-modal-offers-the-connector)', () => {
  it('is absent from every prompt and from buildAuthoringGuide', () => {
    for (const text of [buildSongPrompt(bus(), 'a brief'), buildPresetPrompt(bus(), 'a brief'), buildKitPrompt(bus(), 'a brief'), buildAuthoringGuide(bus())]) {
      expect(text).not.toMatch(/mcp/i);
      expect(text).not.toMatch(/connector/i);
    }
  });
});
