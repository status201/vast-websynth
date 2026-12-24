// The AI Prompt modal's body (ai-prompt.md), one for every kind: what differs is
// the AI_PROMPTS table. Split from `ai-prompt.ts` so the opener stays on the boot
// path and this — plus the guide and the paste fragment — loads with the first
// click (runtime-performance.md REQ-boot-cost-matches-the-request).
import type { ParamBus } from '../../state/params';

import switchStyles from '../styles/switch.module.css';
import { createButton } from './button';
import { copyText, flashCopied } from '../clipboard';
import { buildPasteImport } from './paste-import';
import { Modal } from './modal';
import modalStyles from '../styles/modal.module.css';
import type { AiPromptKind, AiPromptRoutes } from './ai-prompt';
import { AI_PROMPTS } from './ai-prompt-kinds';

/**
 * The shorter route, offered before the three-step round trip
 * (REQ-the-modal-offers-the-connector). An agent with MCP connector support does
 * not need this modal at all, and the person most likely to benefit is the one
 * who just opened it.
 *
 * Origin-resolved like REQ-the-prompt-cites-absolute-schema-urls's schema URLs, so
 * a fork points at its own host rather than advertising ours. Plain text, NOT an
 * anchor: the endpoint answers POST only, so a click would render a 405 JSON body
 * and read as a broken link (mcp-server.md REQ-no-sse-every-response-is-one-json-body).
 *
 * Nothing about this goes into the prompt text — that requirement has the reasoning.
 */
function connectorAside(text: string): HTMLElement {
  const connector = document.createElement('div');
  connector.className = modalStyles.aiConnector!;

  const connectorText = document.createElement('span');
  connectorText.textContent = text;

  const connectorUrl = document.createElement('span');
  connectorUrl.className = modalStyles.aiConnectorUrl!;
  connectorUrl.textContent = `${window.location.origin}/mcp`;

  const copyConnector = createButton({
    label: 'Copy URL',
    onClick: () =>
      flashCopied(copyConnector, 'Copy URL', copyText(connectorUrl.textContent!)),
  });

  connector.append(connectorText, connectorUrl, copyConnector);
  return connector;
}

export function buildModal(
  bus: ParamBus,
  close: () => void,
  routes: AiPromptRoutes,
  kind: AiPromptKind,
): HTMLElement {
  const content = AI_PROMPTS[kind];
  const { noun } = content;

  const backdrop = document.createElement('div');
  backdrop.className = `${Modal.backdropClass} hidden`;
  backdrop.addEventListener('pointerdown', (e) => {
    if (e.target === backdrop) close();
  });

  const card = document.createElement('div');
  // Base .card gives the 86vh cap + internal scroll (so the title/actions stay
  // reachable on small screens); .cardWide widens it (wins on width by source
  // order) — the same composition the reusable Modal helper uses.
  card.className = `${Modal.cardClass} ${Modal.cardWideClass}`;
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', `Generate a ${noun} with AI`);

  const title = document.createElement('div');
  title.className = Modal.titleClass;
  title.textContent = `Generate a ${noun} with AI`;

  const tag = document.createElement('div');
  tag.className = Modal.tagClass;
  tag.textContent =
    `Describe your ${noun}, copy the prompt into any AI agent, then paste the ` +
    'JSON it answers with straight back here.';

  // Editable creative brief. Seeded only as a placeholder so an un-typed copy
  // never injects the example text; the prompt updates live as the user types.
  const briefLabel = document.createElement('label');
  briefLabel.className = modalStyles.aiLabel!;
  briefLabel.textContent = `1 · Describe your ${noun}`;
  briefLabel.htmlFor = 'ai-prompt-brief';

  const brief = document.createElement('textarea');
  brief.id = 'ai-prompt-brief';
  brief.className = modalStyles.aiBrief!;
  brief.placeholder = content.briefPlaceholder;

  const promptLabel = document.createElement('div');
  promptLabel.className = modalStyles.aiLabel!;
  promptLabel.textContent = '2 · Copy this prompt into any AI agent';

  const ta = document.createElement('textarea');
  ta.className = modalStyles.aiText!;
  ta.readOnly = true;
  ta.value = content.buildPrompt(bus, brief.value);
  ta.addEventListener('focus', () => ta.select());

  // Rebuild the prompt's REQUEST section live as the brief changes.
  brief.addEventListener('input', () => {
    ta.value = content.buildPrompt(bus, brief.value);
  });

  const actions = document.createElement('div');
  actions.className = modalStyles.aiActions!;

  const copyPrompt = createButton({
    label: 'Copy Prompt',
    onClick: () => flashCopied(copyPrompt, 'Copy Prompt', copyText(ta.value)),
  });
  const closeBtn = createButton({
    label: 'Close',
    className: `${switchStyles.root!} ${Modal.closeBtnClass}`,
    onClick: close,
  });

  actions.append(copyPrompt, ...(content.exampleActions?.() ?? []));

  // Step 3 — the shared paste fragment (paste-import.md REQ-one-paste-fragment-two-placements). Agents answer
  // in chat rather than with a download, so the round trip closes here instead
  // of via a save-to-disk detour. A successful load closes the modal so the
  // user sees what just landed.
  const paste = buildPasteImport({
    ...routes,
    bus, // a pasted sound is checked against the registry (preset-authoring.md REQ-semantic-severity-is-the-callers-choice)
    label: '3 · Paste the reply here',
    onDone: close,
  });

  card.appendChild(title);
  card.appendChild(tag);
  if (content.connectorText) card.appendChild(connectorAside(content.connectorText));
  card.appendChild(briefLabel);
  card.appendChild(brief);
  card.appendChild(promptLabel);
  card.appendChild(ta);
  card.appendChild(actions);
  card.appendChild(paste.el);
  card.appendChild(closeBtn);
  backdrop.appendChild(card);
  return backdrop;
}
