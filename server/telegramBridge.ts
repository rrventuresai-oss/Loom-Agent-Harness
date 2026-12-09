import crypto from 'crypto';
import { type VirtualComputerFile } from './agentComputer.ts';
import {
  type AgentMemoryContext,
  type AgentPersonaContext,
  type AgentProjectContext,
  type AgentSkillContext,
  type AgentTraceStep,
  type AgentVaultConnectorContext,
  type GoogleWorkspaceConnectionContext,
  type NewMemoryMutation,
  type SkillMutation,
  runAgentLoop,
} from './agentEngine.ts';
import {
  PROVIDER_DEFAULTS,
  type ProviderId,
  type ProviderRuntimeConfig,
} from './llmProviders.ts';
import {
  loadEncryptedRuntimeState,
  saveEncryptedRuntimeState,
  stripEphemeralOAuthTokens,
} from './runtimeStateStore.ts';
import { decryptVaultSecret, deriveServerSubkey } from './vaultCrypto.ts';

export interface SyncedVaultLlmEntry {
  id: string;
  provider: string;
  defaultModel: string;
  baseUrl: string;
  ciphertext: string;
  iv: string;
  authTag: string;
}

export interface SyncedAgentEntry extends AgentPersonaContext {
  provider: string;
  model: string;
  vaultEntryId?: string;
  webEnabled: boolean;
  memoryEnabled: boolean;
  selfImproveEnabled: boolean;
  workspaceEnabled: boolean;
  computerFiles: VirtualComputerFile[];
}

export interface TelegramContextSnapshot {
  defaultProvider: string;
  defaultModel: string;
  defaultVaultLlmId?: string;
  vaultLlms: SyncedVaultLlmEntry[];
  defaultAgentId?: string;
  agents: SyncedAgentEntry[];
  projects?: AgentProjectContext[];
  memories: AgentMemoryContext[];
  skills: AgentSkillContext[];
  connectors: AgentVaultConnectorContext[];
  googleWorkspaceConnections: GoogleWorkspaceConnectionContext[];
  driveFolderId?: string;
}

export interface TelegramActivityLogItem {
  id: string;
  chatId: string;
  senderLabel: string;
  prompt: string;
  responsePreview: string;
  agentLabel: string;
  status: 'completed' | 'failed' | 'rejected' | 'paired';
  durationMs: number;
  timestamp: string;
}

export interface TelegramSyncEvent {
  id: string;
  type: 'run_completed' | 'chat_paired';
  bridgeId: string;
  createdAt: string;
  pairedChatId?: string;
  pairedSenderLabel?: string;
  run?: {
    title: string;
    projectId?: string;
    threadId?: string;
    agentId?: string;
    agentName?: string;
    prompt: string;
    response: string;
    provider: string;
    model: string;
    steps: AgentTraceStep[];
    newMemories: NewMemoryMutation[];
    skillMutations: SkillMutation[];
    usedSkillIds: string[];
    computerMutations: Array<{
      action: 'upsert' | 'delete';
      path: string;
      content?: string;
      mimeType?: string;
      executable?: boolean;
    }>;
    durationMs: number;
  };
}

interface ChatSessionState {
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  activeAgentId?: string;
  activeProjectId?: string;
  busy: boolean;
}

interface ActiveBridgeState {
  bridgeId: string;
  ownerUid: string;
  botToken: string;
  botUsername: string;
  botName: string;
  mode: 'polling' | 'webhook';
  webhookUrl?: string;
  webhookSecret: string;
  pairingCode: string;
  running: boolean;
  lastError: string | null;
  lastUpdateOffset: number;
  pollingAbortController: AbortController | null;
  pollingTimer: ReturnType<typeof setTimeout> | null;
  allowedChatIds: Set<string>;
  processedUpdateIds: Set<number>;
  chatSessions: Map<string, ChatSessionState>;
  context: TelegramContextSnapshot;
  recentLogs: TelegramActivityLogItem[];
  pendingEvents: TelegramSyncEvent[];
}

interface PersistedTelegramBridgeRecord {
  ownerUid: string;
  bridgeId: string;
  botToken: string;
  botUsername: string;
  botName: string;
  mode: 'polling' | 'webhook';
  webhookUrl?: string;
  allowedChatIds: string[];
  context: TelegramContextSnapshot;
}

const TELEGRAM_STATE_FILE = 'telegram-bridges.enc.json';

interface TelegramUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
}

interface TelegramChat {
  id: number;
  type: string;
  title?: string;
  username?: string;
  first_name?: string;
}

interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  date: number;
  text?: string;
  caption?: string;
}

interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
}

const bridgesByUid = new Map<string, ActiveBridgeState>();
const bridgesById = new Map<string, ActiveBridgeState>();

function generatePairingCode(): string {
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

export function deriveTelegramWebhookSecret(bridgeId: string, ownerUid: string): string {
  const configured = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return crypto
      .createHmac('sha256', configured)
      .update(`${ownerUid}:${bridgeId}`, 'utf8')
      .digest('hex');
  }
  return deriveServerSubkey('telegram-webhook-secret-v1', `${ownerUid}:${bridgeId}`).toString('hex');
}

function isCloudRunRuntime(): boolean {
  return Boolean(process.env.K_SERVICE) || process.env.TELEGRAM_WEBHOOK_AWAIT === 'true';
}

function persistActiveTelegramBridges(): void {
  const records: PersistedTelegramBridgeRecord[] = [];
  for (const state of bridgesByUid.values()) {
    if (!state.running) continue;
    records.push({
      ownerUid: state.ownerUid,
      bridgeId: state.bridgeId,
      botToken: state.botToken,
      botUsername: state.botUsername,
      botName: state.botName,
      mode: state.mode,
      webhookUrl: state.webhookUrl,
      allowedChatIds: Array.from(state.allowedChatIds),
      context: stripEphemeralOAuthTokens(state.context),
    });
  }
  saveEncryptedRuntimeState(TELEGRAM_STATE_FILE, records);
}

function safeSecretCompare(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function sanitizeTelegramError(err: unknown, botToken?: string): string {
  let msg = err instanceof Error ? err.message : String(err || 'Telegram request failed');
  if (botToken) {
    msg = msg.split(botToken).join('[REDACTED_TOKEN]');
  }
  msg = msg.replace(/bot\d{4,20}:[A-Za-z0-9_-]{10,}/g, 'bot[REDACTED_TOKEN]');
  return msg.slice(0, 400);
}

export function validateTelegramTokenFormat(raw: string): string {
  const token = raw.trim();
  if (!/^\d{5,20}:[A-Za-z0-9_-]{20,}$/.test(token)) {
    throw new Error('Invalid Telegram Bot Token format. Expected <bot_id>:<secret> from @BotFather.');
  }
  return token;
}

async function telegramApi<T>(
  botToken: string,
  method: string,
  payload?: Record<string, unknown>,
  signal?: AbortSignal
): Promise<T> {
  if (!/^[a-zA-Z]+$/.test(method)) {
    throw new Error('Invalid Telegram API method name.');
  }
  const cleanToken = validateTelegramTokenFormat(botToken);
  const url = `https://api.telegram.org/bot${cleanToken}/${method}`;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Loom-Agent-Harness/1.0',
      },
      body: JSON.stringify(payload || {}),
      signal: signal || AbortSignal.timeout(25_000),
    });

    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      result?: T;
      description?: string;
      error_code?: number;
    } | null;

    if (!res.ok || !data?.ok || data.result === undefined) {
      throw new Error(data?.description || `Telegram API returned HTTP ${res.status}`);
    }
    return data.result;
  } catch (err) {
    throw new Error(sanitizeTelegramError(err, cleanToken));
  }
}

export async function verifyTelegramBotToken(rawToken: string): Promise<{
  id: number;
  username: string;
  firstName: string;
  canJoinGroups: boolean;
}> {
  const token = validateTelegramTokenFormat(rawToken);
  const me = await telegramApi<{
    id: number;
    is_bot: boolean;
    first_name: string;
    username?: string;
    can_join_groups?: boolean;
  }>(token, 'getMe');

  if (!me.is_bot || !me.username) {
    throw new Error('Provided Telegram token did not resolve to an active bot.');
  }

  return {
    id: me.id,
    username: me.username,
    firstName: me.first_name || me.username,
    canJoinGroups: Boolean(me.can_join_groups),
  };
}

function splitTelegramText(text: string, maxChunk = 3850): string[] {
  const clean = (text || '').trim() || '(No output generated.)';
  if (clean.length <= maxChunk) return [clean];

  const chunks: string[] = [];
  let remaining = clean;
  while (remaining.length > maxChunk) {
    let splitIdx = remaining.lastIndexOf('\n\n', maxChunk);
    if (splitIdx < maxChunk * 0.4) {
      splitIdx = remaining.lastIndexOf('\n', maxChunk);
    }
    if (splitIdx < maxChunk * 0.4) {
      splitIdx = remaining.lastIndexOf(' ', maxChunk);
    }
    if (splitIdx < maxChunk * 0.25) {
      splitIdx = maxChunk;
    }
    chunks.push(remaining.slice(0, splitIdx).trim());
    remaining = remaining.slice(splitIdx).trim();
  }
  if (remaining) {
    chunks.push(remaining);
  }
  return chunks;
}

async function sendTelegramMessage(botToken: string, chatId: string, text: string): Promise<void> {
  const chunks = splitTelegramText(text);
  for (const chunk of chunks) {
    await telegramApi(botToken, 'sendMessage', {
      chat_id: chatId,
      text: chunk,
      disable_web_page_preview: true,
    });
  }
}

function deriveSubjectTitle(prompt: string): string {
  const cleaned = prompt
    .replace(/^@[a-z0-9_]+\b[:,]?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Telegram Remote Run';
  const short = cleaned.length > 62 ? `${cleaned.slice(0, 59).trim()}...` : cleaned;
  return `TG: ${short}`;
}

function resolveSyncedLlmConfig(
  state: ActiveBridgeState,
  targetAgent?: SyncedAgentEntry
): ProviderRuntimeConfig {
  const ctx = state.context;
  let chosenEntry: SyncedVaultLlmEntry | undefined;
  let desiredProvider = (ctx.defaultProvider || '').trim();
  let desiredModel = (ctx.defaultModel || '').trim();

  if (targetAgent) {
    desiredProvider = (targetAgent.provider || desiredProvider).trim();
    desiredModel = (targetAgent.model || desiredModel).trim();
    if (targetAgent.vaultEntryId) {
      chosenEntry = ctx.vaultLlms.find((v) => v.id === targetAgent.vaultEntryId);
    }
    if (!chosenEntry && desiredProvider && desiredProvider !== 'gemini') {
      chosenEntry = ctx.vaultLlms.find((v) => v.provider === desiredProvider);
    }
  } else if (ctx.defaultVaultLlmId) {
    chosenEntry = ctx.vaultLlms.find((v) => v.id === ctx.defaultVaultLlmId);
  } else if (desiredProvider && desiredProvider !== 'gemini') {
    chosenEntry = ctx.vaultLlms.find((v) => v.provider === desiredProvider);
  }

  // If no explicit provider or matching entry, prefer the first connected Vault LLM instead of Google Gemini
  if (!chosenEntry && desiredProvider !== 'gemini' && ctx.vaultLlms.length > 0) {
    chosenEntry = ctx.vaultLlms[0];
    desiredProvider = chosenEntry.provider;
    if (!desiredModel) {
      desiredModel = chosenEntry.defaultModel;
    }
  }

  if (desiredProvider === 'gemini' && !chosenEntry) {
    return {
      provider: 'gemini',
      model: desiredModel || 'gemini-4-hydrogen',
    };
  }

  if (!chosenEntry) {
    throw new Error(
      'No LLM provider configured. Connect an LLM provider (such as OpenRouter, OpenAI, Anthropic, or DeepSeek) in Vault.'
    );
  }

  const apiKey = decryptVaultSecret(
    {
      ciphertext: chosenEntry.ciphertext,
      iv: chosenEntry.iv,
      authTag: chosenEntry.authTag,
    },
    state.ownerUid
  );

  const validProvider = (
    ['openai', 'deepseek', 'anthropic', 'openrouter', 'groq', 'xai', 'custom'].includes(
      chosenEntry.provider
    )
      ? chosenEntry.provider
      : 'custom'
  ) as ProviderId;

  return {
    provider: validProvider,
    model: desiredModel || chosenEntry.defaultModel || PROVIDER_DEFAULTS[validProvider].defaultModel,
    apiKey,
    baseUrl: chosenEntry.baseUrl || PROVIDER_DEFAULTS[validProvider].baseUrl,
  };
}

function pushActivityLog(state: ActiveBridgeState, entry: TelegramActivityLogItem) {
  state.recentLogs.unshift(entry);
  if (state.recentLogs.length > 25) {
    state.recentLogs.length = 25;
  }
}

function getSenderLabel(msg: TelegramMessage): string {
  const handle = msg.from?.username ? `@${msg.from.username}` : '';
  const name = [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ').trim();
  if (handle && name) return `${name} (${handle})`;
  return handle || name || `Chat ${msg.chat.id}`;
}

function applyComputerMutationsInMemory(
  agent: SyncedAgentEntry,
  mutations: Array<{
    action: 'upsert' | 'delete';
    path: string;
    content?: string;
    mimeType?: string;
    executable?: boolean;
  }>
) {
  if (!mutations.length) return;
  for (const mut of mutations) {
    const idx = agent.computerFiles.findIndex((f) => f.path === mut.path);
    if (mut.action === 'delete') {
      if (idx >= 0) agent.computerFiles.splice(idx, 1);
    } else {
      const nextFile: VirtualComputerFile = {
        path: mut.path,
        content: mut.content ?? '',
        mimeType: mut.mimeType || 'text/plain',
        executable: Boolean(mut.executable || mut.path.endsWith('.js')),
      };
      if (idx >= 0) {
        agent.computerFiles[idx] = nextFile;
      } else {
        agent.computerFiles.push(nextFile);
      }
    }
  }
}

async function processIncomingMessage(state: ActiveBridgeState, msg: TelegramMessage): Promise<void> {
  const rawText = (msg.text || msg.caption || '').trim();
  const chatId = String(msg.chat.id);
  const senderLabel = getSenderLabel(msg);

  if (!rawText) {
    if (state.allowedChatIds.has(chatId)) {
      await sendTelegramMessage(
        state.botToken,
        chatId,
        'Send a text prompt (optionally starting with @handle) or /help to see commands.'
      );
    }
    return;
  }

  // Handle /pair <code> BEFORE authorization gate so the owner can pair a Telegram chat
  const pairMatch = rawText.match(/^\/pair(?:@[a-zA-Z0-9_]+)?\s+([a-zA-Z0-9_-]{4,32})$/i);
  if (pairMatch) {
    const candidate = pairMatch[1].trim().toUpperCase();
    if (safeSecretCompare(candidate, state.pairingCode)) {
      state.allowedChatIds.add(chatId);
      // Rotate pairing code immediately after successful one-time pairing
      state.pairingCode = generatePairingCode();
      persistActiveTelegramBridges();

      state.pendingEvents.push({
        id: `evt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        type: 'chat_paired',
        bridgeId: state.bridgeId,
        createdAt: new Date().toISOString(),
        pairedChatId: chatId,
        pairedSenderLabel: senderLabel,
      });

      pushActivityLog(state, {
        id: `log_${Date.now()}`,
        chatId,
        senderLabel,
        prompt: '/pair [REDACTED_CODE]',
        responsePreview: `Paired Chat ID ${chatId}`,
        agentLabel: 'System',
        status: 'paired',
        durationMs: 0,
        timestamp: new Date().toISOString(),
      });

      const availableHandles = state.context.agents.map((a) => `@${a.handle}`).join(', ');
      await sendTelegramMessage(
        state.botToken,
        chatId,
        [
          `Paired successfully with Loom (@${state.botUsername}).`,
          `Authorized Chat ID: ${chatId}`,
          availableHandles ? `Available AI Agents: ${availableHandles}` : 'Using main Loom Agent.',
          '',
          'Send any prompt, use @handle <prompt> to target a specific bot, or send /help for commands.',
        ].join('\n')
      );
      return;
    }

    pushActivityLog(state, {
      id: `log_${Date.now()}`,
      chatId,
      senderLabel,
      prompt: '/pair [INVALID_CODE]',
      responsePreview: 'Rejected invalid pairing code.',
      agentLabel: 'Guard',
      status: 'rejected',
      durationMs: 0,
      timestamp: new Date().toISOString(),
    });
    await sendTelegramMessage(
      state.botToken,
      chatId,
      'Invalid pairing code. Check the current pairing code in Loom > Connector Vault > Telegram Remote.'
    );
    return;
  }

  // Enforce strict Chat ID allowlist before exposing workspace state or running LLMs
  if (!state.allowedChatIds.has(chatId)) {
    const isHelpOrId = /^\/(start|id)(?:@[a-zA-Z0-9_]+)?(?:\s|$)/i.test(rawText);
    if (!isHelpOrId) {
      pushActivityLog(state, {
        id: `log_${Date.now()}`,
        chatId,
        senderLabel,
        prompt: rawText.slice(0, 120),
        responsePreview: `Blocked unauthorized Chat ID ${chatId}`,
        agentLabel: 'Guard',
        status: 'rejected',
        durationMs: 0,
        timestamp: new Date().toISOString(),
      });
    }
    await sendTelegramMessage(
      state.botToken,
      chatId,
      [
        `This Telegram chat is not authorized yet.`,
        `Chat ID: ${chatId}`,
        ``,
        `To link this chat:`,
        `1) Send /pair <CODE> using the pairing code shown in Loom > Connector Vault > Telegram Remote, OR`,
        `2) Add Chat ID ${chatId} to the Allowed Chat IDs list in Loom.`,
      ].join('\n')
    );
    return;
  }

  // Authorized session commands
  let session = state.chatSessions.get(chatId);
  if (!session) {
    session = { history: [], busy: false };
    state.chatSessions.set(chatId, session);
  }

  if (/^\/id(?:@[a-zA-Z0-9_]+)?(?:\s|$)/i.test(rawText)) {
    await sendTelegramMessage(state.botToken, chatId, `Authorized Telegram Chat ID: ${chatId}`);
    return;
  }

  if (/^\/(start|help)(?:@[a-zA-Z0-9_]+)?(?:\s|$)/i.test(rawText)) {
    const activeBot =
      state.context.agents.find((a) => a.id === (session?.activeAgentId || state.context.defaultAgentId)) ||
      null;
    const activeProj = (state.context.projects || []).find((p) => p.id === session?.activeProjectId) || null;
    const handles = state.context.agents.map((a) => `• @${a.handle} — ${a.name} (${a.model})`).join('\n');
    const projList = (state.context.projects || [])
      .map((p) => `• ${p.name} (/project ${p.slug})`)
      .join('\n');
    await sendTelegramMessage(
      state.botToken,
      chatId,
      [
        `Loom Remote Bridge connected (@${state.botUsername})`,
        `Active Bot: ${activeBot ? `${activeBot.name} (@${activeBot.handle})` : `Loom Agent (${state.context.defaultModel})`}`,
        `Active Project: ${activeProj ? `${activeProj.name} (${activeProj.slug})` : 'General (No Project)'}`,
        '',
        'Commands:',
        '/projects — List Project Workspaces',
        '/project <slug|name|none> — Switch active project for this chat',
        '/agents — List configured Loom AI agents',
        '/use <handle|default> — Switch active bot for this chat',
        '/new — Clear conversation context for this chat',
        '/id — Show this Telegram Chat ID',
        '',
        projList ? `Projects:\n${projList}\n` : '',
        handles ? `Custom Bots:\n${handles}` : 'Tip: Create custom AI bots in Loom > AI Agents.',
      ]
        .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
        .join('\n')
    );
    return;
  }

  if (/^\/projects(?:@[a-zA-Z0-9_]+)?(?:\s|$)/i.test(rawText)) {
    const projects = state.context.projects || [];
    if (projects.length === 0) {
      await sendTelegramMessage(
        state.botToken,
        chatId,
        'No Project Workspaces configured yet. Create projects in Loom > Agent Console > + Project.'
      );
      return;
    }
    const lines = projects.map((p) => {
      const marker = p.id === session.activeProjectId ? ' [ACTIVE]' : '';
      const desc = p.description ? ` — ${p.description}` : '';
      return `• ${p.name} (${p.slug})${marker}${desc}`;
    });
    await sendTelegramMessage(
      state.botToken,
      chatId,
      `Project Workspaces:\n\n${lines.join('\n')}\n\nSend /project <slug> to switch, or /project none for General.`
    );
    return;
  }

  const projectMatch = rawText.match(/^\/project(?:@[a-zA-Z0-9_]+)?\s+(.+)$/i);
  if (projectMatch) {
    const queryStr = projectMatch[1].trim().toLowerCase();
    if (queryStr === 'none' || queryStr === 'general' || queryStr === 'clear' || queryStr === 'default') {
      session.activeProjectId = undefined;
      session.history = [];
      await sendTelegramMessage(
        state.botToken,
        chatId,
        'Switched to General (no active project) and started a fresh thread.'
      );
      return;
    }
    const projects = state.context.projects || [];
    const found = projects.find(
      (p) => p.slug.toLowerCase() === queryStr || p.name.toLowerCase() === queryStr
    ) || projects.find((p) => p.name.toLowerCase().includes(queryStr) || p.slug.toLowerCase().includes(queryStr));
    if (!found) {
      await sendTelegramMessage(
        state.botToken,
        chatId,
        `Project "${projectMatch[1].trim()}" not found. Send /projects to see available workspaces.`
      );
      return;
    }
    session.activeProjectId = found.id;
    session.history = [];
    await sendTelegramMessage(
      state.botToken,
      chatId,
      `Switched active project to ${found.name} (${found.slug}).\nMemories & chats in this thread are now scoped to ${found.name}.`
    );
    return;
  }

  if (/^\/agents(?:@[a-zA-Z0-9_]+)?(?:\s|$)/i.test(rawText)) {
    const activeId = session.activeAgentId || state.context.defaultAgentId;
    if (state.context.agents.length === 0) {
      await sendTelegramMessage(
        state.botToken,
        chatId,
        `No custom AI agents configured yet. Running with Loom Agent (${state.context.defaultProvider}/${state.context.defaultModel}).`
      );
      return;
    }
    const lines = state.context.agents.map((a) => {
      const marker = a.id === activeId ? ' [ACTIVE]' : '';
      const comp = a.computerEnabled ? ' · computer' : '';
      return `• @${a.handle} (${a.name})${marker}\n  ${a.provider}/${a.model}${comp} — ${a.role}`;
    });
    await sendTelegramMessage(
      state.botToken,
      chatId,
      `Configured Loom AI Agents:\n\n${lines.join('\n')}\n\nSend @handle <prompt> or /use <handle>.`
    );
    return;
  }

  const useMatch = rawText.match(/^\/use(?:@[a-zA-Z0-9_]+)?\s+(@?[a-zA-Z0-9_-]+)$/i);
  if (useMatch) {
    const rawTarget = useMatch[1].replace(/^@/, '').toLowerCase();
    if (rawTarget === 'default' || rawTarget === 'loom') {
      session.activeAgentId = undefined;
      await sendTelegramMessage(
        state.botToken,
        chatId,
        `Switched this chat to main Loom Agent (${state.context.defaultProvider}/${state.context.defaultModel}).`
      );
      return;
    }
    const found = state.context.agents.find((a) => a.handle.toLowerCase() === rawTarget);
    if (!found) {
      await sendTelegramMessage(
        state.botToken,
        chatId,
        `Agent "@${rawTarget}" not found. Send /agents to see available handles.`
      );
      return;
    }
    session.activeAgentId = found.id;
    await sendTelegramMessage(
      state.botToken,
      chatId,
      `Switched active bot for this chat to ${found.name} (@${found.handle} · ${found.provider}/${found.model}).`
    );
    return;
  }

  if (/^\/(new|reset)(?:@[a-zA-Z0-9_]+)?(?:\s|$)/i.test(rawText)) {
    session.history = [];
    await sendTelegramMessage(state.botToken, chatId, 'Cleared Telegram conversation history for this chat.');
    return;
  }

  if (session.busy) {
    await sendTelegramMessage(
      state.botToken,
      chatId,
      'Still processing your previous prompt — please wait a moment.'
    );
    return;
  }

  session.busy = true;
  const typingInterval = setInterval(() => {
    void telegramApi(state.botToken, 'sendChatAction', {
      chat_id: chatId,
      action: 'typing',
    }).catch(() => {});
  }, 4200);

  void telegramApi(state.botToken, 'sendChatAction', {
    chat_id: chatId,
    action: 'typing',
  }).catch(() => {});

  const startedAt = Date.now();
  try {
    // Route @handle prefix if present at start of prompt
    const mentionMatch = rawText.match(/^@([a-zA-Z0-9_]+)\b[:,]?\s*/);
    const mentionedAgent = mentionMatch
      ? state.context.agents.find((a) => a.handle.toLowerCase() === mentionMatch[1].toLowerCase())
      : undefined;

    const targetAgent =
      mentionedAgent ||
      state.context.agents.find((a) => a.id === (session.activeAgentId || state.context.defaultAgentId));

    if (mentionedAgent) {
      session.activeAgentId = mentionedAgent.id;
    }

    const activeProject = session.activeProjectId
      ? (state.context.projects || []).find((p) => p.id === session.activeProjectId)
      : undefined;

    const llmConfig = resolveSyncedLlmConfig(state, targetAgent);
    const computerFiles =
      targetAgent && targetAgent.computerEnabled ? targetAgent.computerFiles : [];

    const result = await runAgentLoop({
      ownerUid: state.ownerUid,
      prompt: rawText.slice(0, 10000),
      conversationHistory: session.history.slice(-8),
      llmConfig,
      memories: state.context.memories,
      skills: state.context.skills,
      connectors: state.context.connectors,
      projectContext: activeProject,
      agentProfile: targetAgent
        ? {
            id: targetAgent.id,
            name: targetAgent.name,
            handle: targetAgent.handle,
            role: targetAgent.role,
            systemPrompt: targetAgent.systemPrompt,
            botStyle: targetAgent.botStyle,
            computerEnabled: targetAgent.computerEnabled,
          }
        : undefined,
      computerFiles,
      enableMemory: targetAgent ? targetAgent.memoryEnabled : true,
      enableSelfImprove: targetAgent ? targetAgent.selfImproveEnabled : true,
      enableWebConnector: targetAgent ? targetAgent.webEnabled : true,
      driveFolderId: activeProject?.driveFolderId || state.context.driveFolderId,
      googleWorkspaceConnections:
        !targetAgent || targetAgent.workspaceEnabled
          ? state.context.googleWorkspaceConnections
          : [],
    });

    // Update local conversation history and computer state so rapid follow-ups stay coherent
    session.history.push({ role: 'user', content: rawText });
    session.history.push({ role: 'assistant', content: result.response });
    if (session.history.length > 16) {
      session.history = session.history.slice(-16);
    }

    if (targetAgent && result.computerMutations.length > 0) {
      applyComputerMutationsInMemory(targetAgent, result.computerMutations);
    }

    // Queue event for browser Firestore persistence
    const agentLabel = targetAgent ? `${targetAgent.name} (@${targetAgent.handle})` : 'Loom Agent';
    state.pendingEvents.push({
      id: `evt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      type: 'run_completed',
      bridgeId: state.bridgeId,
      createdAt: new Date().toISOString(),
      run: {
        title: deriveSubjectTitle(rawText),
        projectId: activeProject?.id,
        threadId: `tg_${chatId}_${activeProject?.id || 'general'}`.slice(0, 128),
        agentId: targetAgent?.id,
        agentName: targetAgent ? `${targetAgent.name} (@${targetAgent.handle})` : undefined,
        prompt: rawText.slice(0, 10000),
        response: result.response.slice(0, 40000),
        provider: llmConfig.provider,
        model: llmConfig.model,
        steps: result.steps,
        newMemories: result.newMemories,
        skillMutations: result.skillMutations,
        usedSkillIds: result.usedSkillIds,
        computerMutations: result.computerMutations,
        durationMs: result.durationMs,
      },
    });

    pushActivityLog(state, {
      id: `log_${Date.now()}`,
      chatId,
      senderLabel,
      prompt: rawText.slice(0, 140),
      responsePreview: result.response.slice(0, 160),
      agentLabel: activeProject ? `${agentLabel} · ${activeProject.name}` : agentLabel,
      status: 'completed',
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    });

    const headerParts: string[] = [];
    if (activeProject) headerParts.push(`Project: ${activeProject.name}`);
    if (targetAgent) headerParts.push(`${targetAgent.name} (@${targetAgent.handle})`);
    const header = headerParts.length > 0 ? `[${headerParts.join(' · ')}]\n` : '';
    await sendTelegramMessage(state.botToken, chatId, `${header}${result.response}`);
  } catch (err) {
    const message = sanitizeTelegramError(err, state.botToken);
    pushActivityLog(state, {
      id: `log_${Date.now()}`,
      chatId,
      senderLabel,
      prompt: rawText.slice(0, 140),
      responsePreview: message,
      agentLabel: 'Error',
      status: 'failed',
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    });
    await sendTelegramMessage(
      state.botToken,
      chatId,
      `Execution error: ${message}`
    ).catch(() => {});
  } finally {
    clearInterval(typingInterval);
    session.busy = false;
  }
}

function scheduleNextPoll(state: ActiveBridgeState, delayMs: number) {
  if (!state.running || state.mode !== 'polling') return;
  if (state.pollingTimer) clearTimeout(state.pollingTimer);
  state.pollingTimer = setTimeout(() => {
    void pollLoopTick(state);
  }, delayMs);
}

async function pollLoopTick(state: ActiveBridgeState) {
  if (!state.running || state.mode !== 'polling') return;
  const controller = new AbortController();
  state.pollingAbortController = controller;

  try {
    const updates = await telegramApi<TelegramUpdate[]>(
      state.botToken,
      'getUpdates',
      {
        offset: state.lastUpdateOffset > 0 ? state.lastUpdateOffset : undefined,
        timeout: 20,
        allowed_updates: ['message'],
      },
      controller.signal
    );

    state.lastError = null;
    for (const upd of updates) {
      if (upd.update_id >= state.lastUpdateOffset) {
        state.lastUpdateOffset = upd.update_id + 1;
      }
      if (upd.message) {
        await processIncomingMessage(state, upd.message);
      }
    }

    if (state.running && state.mode === 'polling') {
      scheduleNextPoll(state, 250);
    }
  } catch (err) {
    if (!state.running || controller.signal.aborted) {
      return;
    }
    state.lastError = sanitizeTelegramError(err, state.botToken);
    scheduleNextPoll(state, 4000);
  }
}

export async function startTelegramBridge(params: {
  ownerUid: string;
  bridgeId: string;
  botToken?: string;
  vaultCredential?: { ciphertext: string; iv: string; authTag: string };
  mode: 'polling' | 'webhook';
  webhookUrl?: string;
  allowedChatIds: string[];
  context: TelegramContextSnapshot;
}): Promise<{
  bridgeId: string;
  botUsername: string;
  botName: string;
  mode: 'polling' | 'webhook';
  webhookUrl?: string;
  pairingCode: string;
  running: boolean;
}> {
  const existing = bridgesByUid.get(params.ownerUid);

  const botToken = params.botToken
    ? validateTelegramTokenFormat(params.botToken)
    : params.vaultCredential
      ? validateTelegramTokenFormat(decryptVaultSecret(params.vaultCredential, params.ownerUid))
      : existing?.botToken;

  if (!botToken) {
    throw new Error('Telegram Bot Token is required to start the bridge.');
  }

  const botInfo = await verifyTelegramBotToken(botToken);

  // Stop any prior polling loop cleanly before replacing state
  if (existing) {
    stopBridgeInternal(existing);
    bridgesById.delete(existing.bridgeId);
  }

  const webhookSecret = deriveTelegramWebhookSecret(params.bridgeId, params.ownerUid);
  const pairingCode = existing?.pairingCode || generatePairingCode();

  const state: ActiveBridgeState = {
    bridgeId: params.bridgeId,
    ownerUid: params.ownerUid,
    botToken,
    botUsername: botInfo.username,
    botName: botInfo.firstName,
    mode: params.mode,
    webhookUrl: params.webhookUrl,
    webhookSecret,
    pairingCode,
    running: true,
    lastError: null,
    lastUpdateOffset: existing?.lastUpdateOffset || 0,
    pollingAbortController: null,
    pollingTimer: null,
    allowedChatIds: new Set(params.allowedChatIds.map((id) => String(id).trim()).filter(Boolean)),
    processedUpdateIds: existing?.processedUpdateIds || new Set(),
    chatSessions: existing?.chatSessions || new Map(),
    context: params.context,
    recentLogs: existing?.recentLogs || [],
    pendingEvents: existing?.pendingEvents || [],
  };

  if (params.mode === 'webhook') {
    if (!params.webhookUrl || !params.webhookUrl.startsWith('https://')) {
      throw new Error('Webhook mode requires a public HTTPS URL (https://...).');
    }
    await telegramApi(botToken, 'setWebhook', {
      url: params.webhookUrl,
      secret_token: webhookSecret,
      allowed_updates: ['message'],
    });
  } else {
    // Clear any leftover Telegram webhook so getUpdates long polling works cleanly
    await telegramApi(botToken, 'deleteWebhook', { drop_pending_updates: false });
  }

  bridgesByUid.set(params.ownerUid, state);
  bridgesById.set(params.bridgeId, state);
  persistActiveTelegramBridges();

  if (state.mode === 'polling') {
    scheduleNextPoll(state, 50);
  }

  return {
    bridgeId: state.bridgeId,
    botUsername: state.botUsername,
    botName: state.botName,
    mode: state.mode,
    webhookUrl: state.webhookUrl,
    pairingCode: state.pairingCode,
    running: state.running,
  };
}

function stopBridgeInternal(state: ActiveBridgeState) {
  state.running = false;
  if (state.pollingTimer) {
    clearTimeout(state.pollingTimer);
    state.pollingTimer = null;
  }
  if (state.pollingAbortController) {
    state.pollingAbortController.abort();
    state.pollingAbortController = null;
  }
}

export async function stopTelegramBridge(ownerUid: string): Promise<void> {
  const state = bridgesByUid.get(ownerUid);
  if (!state) return;
  stopBridgeInternal(state);
  if (state.mode === 'webhook') {
    await telegramApi(state.botToken, 'deleteWebhook', { drop_pending_updates: false }).catch(
      () => {}
    );
  }
  persistActiveTelegramBridges();
}

export function shutdownTelegramBridgesForExit(): void {
  // Cleanly abort long-polling loops on SIGTERM without deleting registered HTTPS webhooks
  for (const state of bridgesByUid.values()) {
    if (state.mode === 'polling') {
      stopBridgeInternal(state);
    }
  }
}

export function restorePersistedTelegramBridges(): number {
  const records = loadEncryptedRuntimeState<PersistedTelegramBridgeRecord[]>(TELEGRAM_STATE_FILE);
  if (!Array.isArray(records) || records.length === 0) {
    return 0;
  }

  let restored = 0;
  for (const rec of records) {
    if (!rec?.ownerUid || !rec?.bridgeId || !rec?.botToken) continue;
    try {
      const cleanToken = validateTelegramTokenFormat(rec.botToken);
      const mode: 'polling' | 'webhook' = rec.mode === 'webhook' ? 'webhook' : 'polling';
      const state: ActiveBridgeState = {
        bridgeId: rec.bridgeId,
        ownerUid: rec.ownerUid,
        botToken: cleanToken,
        botUsername: rec.botUsername || 'loom_bot',
        botName: rec.botName || 'Loom Bot',
        mode,
        webhookUrl: rec.webhookUrl,
        webhookSecret: deriveTelegramWebhookSecret(rec.bridgeId, rec.ownerUid),
        pairingCode: generatePairingCode(),
        running: true,
        lastError: null,
        lastUpdateOffset: 0,
        pollingAbortController: null,
        pollingTimer: null,
        allowedChatIds: new Set(
          Array.isArray(rec.allowedChatIds)
            ? rec.allowedChatIds.map((id) => String(id).trim()).filter(Boolean)
            : []
        ),
        processedUpdateIds: new Set(),
        chatSessions: new Map(),
        context: rec.context,
        recentLogs: [],
        pendingEvents: [],
      };
      bridgesByUid.set(state.ownerUid, state);
      bridgesById.set(state.bridgeId, state);
      if (state.mode === 'polling') {
        scheduleNextPoll(state, 500);
      }
      restored += 1;
    } catch {
      // Skip malformed persisted bridge record
    }
  }
  return restored;
}

export function syncTelegramBridgeContext(params: {
  ownerUid: string;
  bridgeId?: string;
  allowedChatIds?: string[];
  context: TelegramContextSnapshot;
}): { synced: boolean; running: boolean } {
  const state = bridgesByUid.get(params.ownerUid);
  if (!state) {
    return { synced: false, running: false };
  }
  if (params.bridgeId && state.bridgeId !== params.bridgeId) {
    return { synced: false, running: state.running };
  }
  state.context = params.context;
  if (Array.isArray(params.allowedChatIds)) {
    state.allowedChatIds = new Set(
      params.allowedChatIds.map((id) => String(id).trim()).filter(Boolean)
    );
  }
  persistActiveTelegramBridges();
  return { synced: true, running: state.running };
}

export function rotateTelegramPairingCode(ownerUid: string): string | null {
  const state = bridgesByUid.get(ownerUid);
  if (!state) return null;
  state.pairingCode = generatePairingCode();
  return state.pairingCode;
}

export function getTelegramBridgeStatus(ownerUid: string) {
  const state = bridgesByUid.get(ownerUid);
  if (!state) {
    return {
      running: false,
      bridgeId: null,
      botUsername: null,
      botName: null,
      mode: null,
      pairingCode: null,
      allowedChatIds: [] as string[],
      lastError: null,
      recentLogs: [] as TelegramActivityLogItem[],
      pendingEvents: [] as TelegramSyncEvent[],
    };
  }
  return {
    running: state.running,
    bridgeId: state.bridgeId,
    botUsername: state.botUsername,
    botName: state.botName,
    mode: state.mode,
    pairingCode: state.pairingCode,
    allowedChatIds: Array.from(state.allowedChatIds),
    lastError: state.lastError,
    recentLogs: state.recentLogs,
    pendingEvents: state.pendingEvents,
  };
}

export function ackTelegramSyncEvents(ownerUid: string, eventIds: string[]): void {
  const state = bridgesByUid.get(ownerUid);
  if (!state || !eventIds.length) return;
  const ackSet = new Set(eventIds);
  state.pendingEvents = state.pendingEvents.filter((evt) => !ackSet.has(evt.id));
}

export async function verifyAndProcessWebhook(params: {
  bridgeId: string;
  secretHeader: string | undefined;
  update: TelegramUpdate;
}): Promise<{ ok: boolean; status: number; error?: string; awaited?: boolean }> {
  const state = bridgesById.get(params.bridgeId);
  if (!state || !state.running || state.mode !== 'webhook') {
    return { ok: false, status: 404, error: 'Bridge not active in webhook mode.' };
  }
  if (!params.secretHeader || !safeSecretCompare(params.secretHeader, state.webhookSecret)) {
    return { ok: false, status: 401, error: 'Invalid Telegram webhook secret token.' };
  }

  const updateId = typeof params.update?.update_id === 'number' ? params.update.update_id : null;
  if (updateId !== null) {
    if (state.processedUpdateIds.has(updateId)) {
      return { ok: true, status: 200, awaited: false };
    }
    state.processedUpdateIds.add(updateId);
    if (state.processedUpdateIds.size > 200) {
      const oldest = state.processedUpdateIds.values().next().value;
      if (typeof oldest === 'number') {
        state.processedUpdateIds.delete(oldest);
      }
    }
  }

  if (params.update?.message) {
    const workPromise = processIncomingMessage(state, params.update.message).catch((err) => {
      state.lastError = sanitizeTelegramError(err, state.botToken);
    });

    if (isCloudRunRuntime()) {
      // On Cloud Run (scale-to-zero), keep the request alive until the agent finishes replying
      // (capped at 45s so Telegram receives HTTP 200 before its 60s webhook timeout).
      await Promise.race([
        workPromise,
        new Promise<void>((resolve) => setTimeout(resolve, 45_000)),
      ]);
      return { ok: true, status: 200, awaited: true };
    }
    void workPromise;
  }
  return { ok: true, status: 200, awaited: false };
}

export async function sendTelegramNotificationToOwner(
  ownerUid: string,
  text: string
): Promise<number> {
  const state = bridgesByUid.get(ownerUid);
  if (!state || !state.botToken || state.allowedChatIds.size === 0) {
    return 0;
  }

  let sentCount = 0;
  for (const chatId of Array.from(state.allowedChatIds)) {
    try {
      await sendTelegramMessage(state.botToken, chatId, text);
      sentCount += 1;
    } catch {
      // Skip individual chat delivery errors so remaining chats still receive notifications
    }
  }
  return sentCount;
}

