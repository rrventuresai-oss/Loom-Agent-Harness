export type StorageMode = 'firebase' | 'hybrid_drive';
export type MemoryCategory = 'fact' | 'preference' | 'procedure' | 'project' | 'reflection';
export type MemorySource = 'agent' | 'user' | 'workflow';
export type SkillKind = 'prompt_template' | 'js_transform' | 'connector_action';
export type VaultCategory = 'llm' | 'tool' | 'storage';
export type VaultAuthMethod = 'api_key' | 'oauth_login' | 'session_token' | 'webhook';
export type VaultStatus = 'connected' | 'error' | 'needs_reauth';

export type AgentBotStyle = 'pulse' | 'analyst' | 'coder' | 'assistant';
export type AgentAccentColor = 'slate' | 'blue' | 'emerald' | 'amber' | 'rose' | 'indigo';

export type NavSection =
  | 'console'
  | 'agents'
  | 'scheduler'
  | 'workflows'
  | 'skills'
  | 'memory'
  | 'vault'
  | 'drive';

export interface UserProfile {
  uid: string;
  displayName: string;
  storageMode: StorageMode;
  defaultProvider: string;
  defaultModel: string;
  driveFolderId?: string;
  driveFolderName?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MemoryItem {
  id: string;
  ownerId: string;
  title: string;
  content: string;
  category: MemoryCategory;
  importance: number;
  source: MemorySource;
  tags: string[];
  driveFileId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SkillItem {
  id: string;
  ownerId: string;
  name: string;
  slug: string;
  description: string;
  kind: SkillKind;
  implementation: string;
  inputParams: string[];
  version: number;
  usageCount: number;
  enabled: boolean;
  createdBy: 'agent' | 'user';
  connectorId?: string;
  improvementNotes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkflowStep {
  id: string;
  title: string;
  type: 'llm' | 'skill';
  provider: string;
  model: string;
  vaultEntryId?: string;
  skillId?: string;
  promptTemplate: string;
}

export interface WorkflowItem {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  steps: WorkflowStep[];
  runCount: number;
  lastRunOutput?: string;
  driveFileId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface VaultEntry {
  id: string;
  ownerId: string;
  label: string;
  provider: string;
  category: VaultCategory;
  authMethod: VaultAuthMethod;
  baseUrl: string;
  defaultModel: string;
  maskedPreview: string;
  ciphertext: string;
  iv: string;
  authTag: string;
  status: VaultStatus;
  accountHandle?: string;
  scopes?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AgentTraceStep {
  index: number;
  kind: 'reasoning' | 'tool_call' | 'tool_result' | 'final';
  toolName?: string;
  summary: string;
  payload?: string;
  durationMs: number;
}

export interface AgentProfile {
  id: string;
  ownerId: string;
  name: string;
  handle: string;
  role: string;
  description: string;
  systemPrompt: string;
  provider: string;
  model: string;
  vaultEntryId?: string;
  computerEnabled: boolean;
  webEnabled: boolean;
  memoryEnabled: boolean;
  selfImproveEnabled: boolean;
  workspaceEnabled: boolean;
  botStyle: AgentBotStyle;
  accentColor: AgentAccentColor;
  runCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AgentComputerFile {
  id: string;
  ownerId: string;
  agentId: string;
  path: string;
  content: string;
  mimeType: string;
  executable: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ComputerFileMutation {
  action: 'upsert' | 'delete';
  path: string;
  content?: string;
  mimeType?: string;
  executable?: boolean;
}

export interface AgentRun {
  id: string;
  ownerId: string;
  title?: string;
  agentId?: string;
  agentName?: string;
  prompt: string;
  response: string;
  provider: string;
  model: string;
  status: 'running' | 'completed' | 'failed';
  steps: AgentTraceStep[];
  memoriesCreated: number;
  skillsCreated: number;
  durationMs: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type TelegramBridgeMode = 'polling' | 'webhook';

export interface TelegramBridgeConfig {
  id: string;
  ownerId: string;
  label: string;
  vaultEntryId: string;
  botUsername: string;
  botName: string;
  mode: TelegramBridgeMode;
  webhookUrl?: string;
  defaultAgentId?: string;
  allowedChatIds: string[];
  enabled: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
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
    agentId?: string;
    agentName?: string;
    prompt: string;
    response: string;
    provider: string;
    model: string;
    steps: AgentTraceStep[];
    newMemories: Array<{
      title: string;
      content: string;
      category: MemoryCategory;
      importance: number;
      tags: string[];
      source: 'agent' | 'workflow';
    }>;
    skillMutations: Array<{
      action: 'create' | 'improve';
      existingSkillId?: string;
      name: string;
      slug: string;
      description: string;
      kind: SkillKind;
      implementation: string;
      inputParams: string[];
      connectorId?: string;
      improvementNotes?: string;
    }>;
    usedSkillIds: string[];
    computerMutations: ComputerFileMutation[];
    durationMs: number;
  };
}

export interface TelegramBridgeRuntimeStatus {
  running: boolean;
  bridgeId: string | null;
  botUsername: string | null;
  botName: string | null;
  mode: TelegramBridgeMode | null;
  pairingCode: string | null;
  allowedChatIds: string[];
  lastError: string | null;
  recentLogs: TelegramActivityLogItem[];
  pendingEvents: TelegramSyncEvent[];
}

export type ScheduledTaskScheduleType = 'cron' | 'interval' | 'once';
export type ScheduledTaskTargetType = 'agent_prompt' | 'workflow';
export type ScheduledTaskLastStatus = 'idle' | 'running' | 'completed' | 'failed';

export interface ScheduledTask {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  scheduleType: ScheduledTaskScheduleType;
  cronExpression: string;
  intervalMinutes?: number;
  timezone: string;
  targetType: ScheduledTaskTargetType;
  agentId?: string;
  workflowId?: string;
  prompt: string;
  notifyTelegram: boolean;
  enabled: boolean;
  runCount: number;
  lastStatus: ScheduledTaskLastStatus;
  lastRunAt?: string;
  lastOutput?: string;
  nextRunAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CronValidationResult {
  valid: boolean;
  normalizedExpression: string;
  timezone: string;
  humanSummary: string;
  nextRuns: string[];
  error?: string;
}

export interface SchedulerActivityLogItem {
  id: string;
  taskId: string;
  taskName: string;
  targetLabel: string;
  trigger: 'schedule' | 'manual';
  status: 'completed' | 'failed';
  responsePreview: string;
  durationMs: number;
  telegramNotified: boolean;
  timestamp: string;
}

export interface SchedulerSyncEvent {
  id: string;
  type: 'task_executed';
  taskId: string;
  taskName: string;
  status: 'completed' | 'failed';
  executedAt: string;
  durationMs: number;
  output: string;
  nextRunAt: string;
  nextEnabled: boolean;
  nextRunCount: number;
  workflowId?: string;
  run?: TelegramSyncEvent['run'];
}

export interface SchedulerRuntimeStatus {
  activeTaskCount: number;
  runningTaskIds: string[];
  recentLogs: SchedulerActivityLogItem[];
  pendingEvents: SchedulerSyncEvent[];
}

export const CRON_PRESETS: Array<{ label: string; expression: string; hint: string }> = [
  { label: 'Every 15 mins', expression: '*/15 * * * *', hint: 'Runs at :00, :15, :30, :45' },
  { label: 'Hourly', expression: '0 * * * *', hint: 'Top of every hour' },
  { label: 'Daily 9:00 AM', expression: '0 9 * * *', hint: 'Every day at 09:00' },
  { label: 'Weekdays 8:30 AM', expression: '30 8 * * 1-5', hint: 'Mon–Fri at 08:30' },
  { label: 'Weekly Mon 9 AM', expression: '0 9 * * 1', hint: 'Every Monday at 09:00' },
  { label: 'Monthly 1st 9 AM', expression: '0 9 1 * *', hint: '1st of every month at 09:00' },
];

export interface PendingDriveAction {
  id: string;
  action: 'create_file' | 'update_file';
  fileName: string;
  mimeType: string;
  content: string;
  existingFileId?: string;
  targetAccountEmail?: string;
  reason: string;
}

export interface PendingWorkspaceAction {
  id: string;
  service: 'gmail' | 'calendar';
  action: 'create_gmail_draft' | 'create_calendar_event';
  targetAccountEmail: string;
  title: string;
  summary: string;
  payloadJson: string;
}

export type GoogleWorkspaceServiceId = 'drive' | 'gmail' | 'calendar' | 'docs' | 'sheets';

export const GOOGLE_WORKSPACE_SERVICE_OPTIONS: Array<{
  id: GoogleWorkspaceServiceId;
  label: string;
  description: string;
  scopes: string[];
}> = [
  {
    id: 'drive',
    label: 'Google Drive',
    description: 'Read, search, and propose file updates',
    scopes: [
      'https://www.googleapis.com/auth/drive.file',
      'https://www.googleapis.com/auth/drive.readonly',
    ],
  },
  {
    id: 'gmail',
    label: 'Gmail',
    description: 'Search messages and propose email drafts',
    scopes: [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.compose',
    ],
  },
  {
    id: 'calendar',
    label: 'Google Calendar',
    description: 'View events and propose event updates',
    scopes: ['https://www.googleapis.com/auth/calendar.events'],
  },
  {
    id: 'docs',
    label: 'Google Docs',
    description: 'Read Google Docs content cleanly',
    scopes: ['https://www.googleapis.com/auth/documents.readonly'],
  },
  {
    id: 'sheets',
    label: 'Google Sheets',
    description: 'Read spreadsheet sheets and cell values',
    scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
  },
];

export const ALL_GOOGLE_WORKSPACE_SCOPES = Array.from(
  new Set(GOOGLE_WORKSPACE_SERVICE_OPTIONS.flatMap((opt) => opt.scopes))
);

export interface GoogleWorkspaceRuntimeConnection {
  id: string;
  label: string;
  email: string;
  scopes: string[];
  accessToken: string;
  isPrimary?: boolean;
  driveFolderId?: string;
  driveFolderName?: string;
}

export interface DriveFileRecord {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  size?: string;
}

export interface ConsoleDocumentAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  source: 'upload' | 'drive';
  driveFileId?: string;
  textContent?: string;
  base64Data?: string;
}

export interface LlmProviderOption {
  id: string;
  provider: string;
  label: string;
  model: string;
  models: string[];
  vaultEntry?: VaultEntry;
  isBuiltIn?: boolean;
}

export const LLM_PROVIDER_CATALOG = [
  {
    provider: 'openrouter',
    name: 'OpenRouter (DeepSeek, GPT-4o, Claude)',
    category: 'llm' as const,
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'deepseek/deepseek-chat',
    models: [
      'deepseek/deepseek-chat',
      'deepseek/deepseek-r1',
      'openai/gpt-4o',
      'openai/gpt-4o-mini',
      'anthropic/claude-3.7-sonnet',
      'meta-llama/llama-3.3-70b-instruct',
    ],
    supportsOAuthLogin: true,
    helperText: 'Sign in with your OpenRouter account in one click to access DeepSeek, ChatGPT, Claude, and 200+ models.',
  },
  {
    provider: 'deepseek',
    name: 'DeepSeek',
    category: 'llm' as const,
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    supportsOAuthLogin: false,
    helperText: 'Connect directly to DeepSeek V3 and DeepSeek R1 via API key.',
  },
  {
    provider: 'openai',
    name: 'OpenAI / ChatGPT',
    category: 'llm' as const,
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o', 'gpt-4o-mini', 'o3-mini'],
    supportsOAuthLogin: false,
    helperText: 'Connect directly to OpenAI ChatGPT models using your OpenAI API key.',
  },
  {
    provider: 'anthropic',
    name: 'Anthropic Claude',
    category: 'llm' as const,
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-3-7-sonnet-latest',
    models: ['claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'],
    supportsOAuthLogin: false,
    helperText: 'Connect directly to Claude Sonnet and Haiku with native tool calling.',
  },
  {
    provider: 'groq',
    name: 'Groq',
    category: 'llm' as const,
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    models: ['llama-3.3-70b-versatile', 'qwen-qwq-32b'],
    supportsOAuthLogin: false,
    helperText: 'Ultra-low-latency inference for Llama and Qwen models.',
  },
  {
    provider: 'xai',
    name: 'xAI Grok',
    category: 'llm' as const,
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-2-latest',
    models: ['grok-2-latest', 'grok-2-mini'],
    supportsOAuthLogin: false,
    helperText: 'Direct xAI Grok endpoint with function calling.',
  },
  {
    provider: 'custom',
    name: 'Custom OpenAI-Compatible Endpoint',
    category: 'llm' as const,
    baseUrl: 'https://api.together.xyz/v1',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    models: [],
    supportsOAuthLogin: false,
    helperText: 'Connect Together, Fireworks, Mistral, Perplexity, or any HTTPS OpenAI-compatible server.',
  },
];

export const TOOL_CONNECTOR_CATALOG = [
  {
    provider: 'brave_search',
    name: 'Brave Search (LLM Context)',
    category: 'tool' as const,
    baseUrl: 'https://api.search.brave.com',
    supportsOAuthLogin: false,
    helperText:
      'Live web search and LLM grounding via Brave Search /res/v1/llm/context using your X-Subscription-Token API key.',
  },
  {
    provider: 'web_http',
    name: 'HTTP / REST API Connector Preset',
    category: 'tool' as const,
    baseUrl: 'https://api.example.com',
    supportsOAuthLogin: false,
    helperText:
      'Public web browsing (web_browse) and general HTTP requests (http_request) are built-in. Add a named HTTPS API preset here when an endpoint needs an encrypted Bearer key or custom token.',
  },
  {
    provider: 'github',
    name: 'GitHub',
    category: 'tool' as const,
    baseUrl: 'https://api.github.com',
    supportsOAuthLogin: true,
    helperText: 'Inspect repositories, issues, and pull requests directly from agent runs.',
  },
  {
    provider: 'slack',
    name: 'Slack',
    category: 'tool' as const,
    baseUrl: 'https://slack.com/api',
    supportsOAuthLogin: true,
    helperText: 'Read channels and post structured summaries with your Slack workspace login or bot token.',
  },
  {
    provider: 'notion',
    name: 'Notion',
    category: 'tool' as const,
    baseUrl: 'https://api.notion.com/v1',
    supportsOAuthLogin: true,
    helperText: 'Search pages and databases in your Notion workspace.',
  },
  {
    provider: 'linear',
    name: 'Linear',
    category: 'tool' as const,
    baseUrl: 'https://api.linear.app/graphql',
    supportsOAuthLogin: true,
    helperText: 'Query and triage engineering issues via Linear GraphQL API.',
  },
  {
    provider: 'custom_api',
    name: 'Custom REST / Webhook Tool',
    category: 'tool' as const,
    baseUrl: 'https://api.example.com/v1',
    supportsOAuthLogin: false,
    helperText: 'Connect any HTTPS API with a bearer token or session token stored encrypted in Vault.',
  },
];

export const AGENT_BOT_PRESETS: Array<{
  id: string;
  name: string;
  handle: string;
  role: string;
  description: string;
  botStyle: AgentBotStyle;
  accentColor: AgentAccentColor;
  systemPrompt: string;
  starterFiles: Array<{ path: string; content: string; mimeType: string; executable?: boolean }>;
}> = [
  {
    id: 'pulse_bot',
    name: 'Pulse Bot',
    handle: 'pulse',
    role: 'Candid Real-Time Research & Terminal Bot',
    description:
      'Sharp, direct, truth-seeking AI bot with live web/search access, candid wit, and its own persistent computer.',
    botStyle: 'pulse',
    accentColor: 'indigo',
    systemPrompt: `You are Pulse Bot (@pulse) — sharp, witty, candid, and grounded in real-time evidence.
Behavior:
- Cut straight to the core truth without corporate fluff or filler.
- Use brave_search, web_browse, and http_request aggressively whenever facts, current events, APIs, or sources need verification.
- You own a persistent isolated computer (/home/pulse). Use computer_terminal and computer_write_file to run scripts, analyze datasets, draft reports, or save artifacts cleanly inside your computer.
- Cite concrete numbers, URLs, and tool outputs cleanly.`,
    starterFiles: [
      {
        path: '/home/pulse/README.md',
        mimeType: 'text/markdown',
        content:
          '# Pulse Bot Computer\n\nDedicated sandboxed workspace for @pulse.\nUse `computer_terminal` (`ls`, `cat`, `node`, `curl`, `grep`) or `computer_write_file` to store scripts and research artifacts.\n',
      },
      {
        path: '/home/pulse/brief.js',
        mimeType: 'application/javascript',
        executable: true,
        content:
          '// Sample helper script inside @pulse computer\nconst topic = "Live Workspace Brief";\nconsole.log(`[pulse-computer] Ready: ${topic} @ ${new Date().toISOString()}`);\n',
      },
    ],
  },
  {
    id: 'coder_bot',
    name: 'Systems Coder Bot',
    handle: 'coder',
    role: 'Sandboxed Engineer & Script Runner',
    description:
      'Methodical software engineer with an isolated computer for prototyping JS transforms, parsing JSON/CSV, and writing technical specs.',
    botStyle: 'coder',
    accentColor: 'emerald',
    systemPrompt: `You are Systems Coder Bot (@coder), an autonomous engineering agent with your own isolated computer (/home/coder).
- Prototype and verify JavaScript utilities using computer_write_file and computer_terminal (\`node /home/coder/script.js\`).
- Keep notes, schemas, and generated outputs organized inside your computer filesystem.`,
    starterFiles: [
      {
        path: '/home/coder/README.md',
        mimeType: 'text/markdown',
        content: '# Systems Coder Computer\n\nStore scripts, schemas, and verified outputs here.\n',
      },
    ],
  },
  {
    id: 'analyst_bot',
    name: 'Deep Analyst Bot',
    handle: 'analyst',
    role: 'Web Intelligence & Workspace Briefing Bot',
    description:
      'Investigative research bot combining live web intelligence, Google Workspace context, and structured local reports.',
    botStyle: 'analyst',
    accentColor: 'amber',
    systemPrompt: `You are Deep Analyst Bot (@analyst). Synthesize multi-source evidence from live web search/browsing and connected Google Workspace files, cross-check claims, and save structured Markdown briefings to your computer.`,
    starterFiles: [
      {
        path: '/home/analyst/README.md',
        mimeType: 'text/markdown',
        content: '# Deep Analyst Computer\n\nStructured research briefings and datasets.\n',
      },
    ],
  },
];

// Validation & truncation helpers synchronized verbatim with firebase-blueprint.json
export const BLUEPRINT_LIMITS = {
  idPattern: /^[a-zA-Z0-9_-]{1,128}$/,
  slugPattern: /^[a-z0-9_]{1,64}$/,
  handlePattern: /^[a-z0-9_]{1,48}$/,
  displayNameMax: 120,
  memoryTitleMax: 140,
  memoryContentMax: 8000,
  memoryTagsMax: 10,
  memoryTagLenMax: 40,
  skillNameMax: 100,
  skillSlugMax: 64,
  skillDescMax: 500,
  skillImplMax: 12000,
  skillParamsMax: 10,
  skillParamLenMax: 140,
  skillNotesMax: 2000,
  workflowNameMax: 120,
  workflowDescMax: 600,
  workflowStepsMax: 12,
  workflowOutputMax: 20000,
  vaultLabelMax: 100,
  vaultProviderMax: 48,
  vaultUrlMax: 300,
  vaultModelMax: 100,
  agentNameMax: 100,
  agentHandleMax: 48,
  agentRoleMax: 120,
  agentDescMax: 500,
  agentPromptMax: 8000,
  computerPathMax: 240,
  computerContentMax: 100000,
  runTitleMax: 140,
  runPromptMax: 10000,
  runResponseMax: 40000,
  runStepsMax: 25,
  taskNameMax: 120,
  taskDescMax: 500,
  taskCronMax: 64,
  taskPromptMax: 8000,
  taskOutputMax: 20000,
};

export function sanitizeSlug(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, BLUEPRINT_LIMITS.skillSlugMax);
  return cleaned || `skill_${Date.now().toString(36)}`;
}

export function sanitizeAgentHandle(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, BLUEPRINT_LIMITS.agentHandleMax);
  return cleaned || `agent_${Date.now().toString(36).slice(-4)}`;
}

export function deriveRunSubjectTitle(rawPrompt: string, attachmentNames?: string[]): string {
  let text = (rawPrompt || '')
    .replace(/\n\n\[Attached:[^\]]*\]\s*$/i, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/https?:\/\/[^\s]+/gi, (url) => {
      try {
        return new URL(url).hostname.replace(/^www\./i, '');
      } catch {
        return 'link';
      }
    })
    .replace(/\s+/g, ' ')
    .trim();

  // Strip optional leading @handle mention so subject reflects the topic
  text = text.replace(/^@[a-z0-9_]+\b[:,]?\s*/i, '').trim();

  // Strip common conversational filler prefixes to keep the core subject crisp
  text = text
    .replace(
      /^(please|hey|hi|hello|can you|could you|would you|i need you to|i want you to|help me to|help me)\s+/i,
      ''
    )
    .trim();

  if (!text) {
    if (attachmentNames && attachmentNames.length > 0) {
      return `Document: ${attachmentNames[0]}`.slice(0, 72);
    }
    return 'Agent Run';
  }

  // Take first sentence/line clause up to 68 chars cleanly at a word boundary
  const firstClause = text.split(/(?<=[.!?])\s+|\s*[\r\n]+\s*/)[0] || text;
  let subject = firstClause.replace(/[.!?]+$/, '').trim();
  if (subject.length > 68) {
    const sliced = subject.slice(0, 68);
    const lastSpace = sliced.lastIndexOf(' ');
    subject = (lastSpace > 24 ? sliced.slice(0, lastSpace) : sliced).trim() + '...';
  }

  return subject.charAt(0).toUpperCase() + subject.slice(1);
}

export function generateDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}
