export type StorageMode = 'firebase' | 'hybrid_drive';
export type MemoryCategory = 'fact' | 'preference' | 'procedure' | 'project' | 'reflection';
export type MemorySource = 'agent' | 'user' | 'workflow';
export type SkillKind = 'prompt_template' | 'js_transform' | 'connector_action';
export type VaultCategory = 'llm' | 'tool' | 'storage';
export type VaultAuthMethod = 'api_key' | 'oauth_login' | 'session_token' | 'webhook';
export type VaultStatus = 'connected' | 'error' | 'needs_reauth';

export type NavSection = 'console' | 'workflows' | 'skills' | 'memory' | 'vault' | 'drive';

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

export interface AgentRun {
  id: string;
  ownerId: string;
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

export interface PendingDriveAction {
  id: string;
  action: 'create_file' | 'update_file';
  fileName: string;
  mimeType: string;
  content: string;
  existingFileId?: string;
  reason: string;
}

export interface DriveFileRecord {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  size?: string;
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

// Validation & truncation helpers synchronized verbatim with firebase-blueprint.json
export const BLUEPRINT_LIMITS = {
  idPattern: /^[a-zA-Z0-9_-]{1,128}$/,
  slugPattern: /^[a-z0-9_]{1,64}$/,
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
  runPromptMax: 10000,
  runResponseMax: 40000,
  runStepsMax: 25,
};

export function sanitizeSlug(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, BLUEPRINT_LIMITS.skillSlugMax);
  return cleaned || `skill_${Date.now().toString(36)}`;
}

export function generateDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}
