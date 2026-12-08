import vm from 'vm';
import {
  AgentVirtualComputer,
  type ComputerFileMutation,
  type VirtualComputerFile,
} from './agentComputer.ts';
import {
  type ProviderRuntimeConfig,
  type UnifiedAttachment,
  type UnifiedMessage,
  type UnifiedToolDefinition,
  runLlmTurn,
} from './llmProviders.ts';
import {
  buildBasicAuthHeader,
  exchangeEmailLoginForAuthHeaders,
  listEmailMessages,
  parseEmailPasswordSecret,
  readEmailMessage,
  sendOrDraftEmailMessage,
} from './emailConnector.ts';
import { validateOutboundUrl } from './ssrf.ts';
import { decryptVaultSecret } from './vaultCrypto.ts';
import { executeHttpRequest, fetchWebPage } from './webConnector.ts';

export interface AgentMemoryContext {
  id: string;
  title: string;
  content: string;
  category: 'fact' | 'preference' | 'procedure' | 'project' | 'reflection';
  importance: number;
  tags: string[];
  projectId?: string;
}

export interface AgentProjectContext {
  id: string;
  name: string;
  slug: string;
  description: string;
  instructions: string;
  driveFolderId?: string;
}

export interface AgentSkillContext {
  id: string;
  name: string;
  slug: string;
  description: string;
  kind: 'prompt_template' | 'js_transform' | 'connector_action';
  implementation: string;
  inputParams: string[];
  version: number;
  enabled: boolean;
  connectorId?: string;
}

export interface AgentVaultConnectorContext {
  id: string;
  label: string;
  provider: string;
  category: 'llm' | 'tool' | 'storage';
  authMethod: 'api_key' | 'oauth_login' | 'session_token' | 'webhook' | 'email_password';
  baseUrl: string;
  accountHandle?: string;
  ciphertext: string;
  iv: string;
  authTag: string;
}

export interface AgentTraceStep {
  index: number;
  kind: 'reasoning' | 'tool_call' | 'tool_result' | 'final';
  toolName?: string;
  summary: string;
  payload?: string;
  durationMs: number;
}

export interface NewMemoryMutation {
  title: string;
  content: string;
  category: 'fact' | 'preference' | 'procedure' | 'project' | 'reflection';
  importance: number;
  tags: string[];
  source: 'agent' | 'workflow';
  projectId?: string;
}

export interface SkillMutation {
  action: 'create' | 'improve';
  existingSkillId?: string;
  name: string;
  slug: string;
  description: string;
  kind: 'prompt_template' | 'js_transform' | 'connector_action';
  implementation: string;
  inputParams: string[];
  connectorId?: string;
  improvementNotes?: string;
}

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

export interface GoogleWorkspaceConnectionContext {
  id: string;
  label: string;
  email: string;
  scopes: string[];
  accessToken: string;
  isPrimary?: boolean;
  driveFolderId?: string;
}

export interface AgentDocumentContext {
  name: string;
  mimeType: string;
  size?: number;
  source: 'upload' | 'drive';
  driveFileId?: string;
  textContent?: string;
  base64Data?: string;
}

export interface AgentPersonaContext {
  id: string;
  name: string;
  handle: string;
  role: string;
  systemPrompt: string;
  botStyle?: string;
  computerEnabled?: boolean;
}

export interface AgentRunResult {
  response: string;
  steps: AgentTraceStep[];
  newMemories: NewMemoryMutation[];
  skillMutations: SkillMutation[];
  pendingDriveActions: PendingDriveAction[];
  pendingWorkspaceActions: PendingWorkspaceAction[];
  computerMutations: ComputerFileMutation[];
  usedSkillIds: string[];
  durationMs: number;
}

function sanitizeSlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return cleaned || `skill_${Date.now().toString(36)}`;
}

function interpolateTemplate(template: string, inputs: Record<string, unknown>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_, key: string) => {
    const value = inputs[key];
    if (value === undefined || value === null) return '';
    return typeof value === 'string' ? value : JSON.stringify(value);
  });
}

function runSandboxedJsTransform(code: string, input: Record<string, unknown>): string {
  // Strictly isolated VM context with code generation disabled; parse JSON inside the VM realm
  // so no host object references (or host constructors) cross into the sandbox.
  const rawInputJson = JSON.stringify(input ?? {});
  const sandbox = Object.create(null) as Record<string, unknown>;
  sandbox.__rawInput = rawInputJson;

  const context = vm.createContext(sandbox, {
    codeGeneration: { strings: false, wasm: false },
  });

  const wrapped = `(function() {
    "use strict";
    const input = JSON.parse(__rawInput);
    const fn = function(input) {\n${code}\n};
    const out = fn(input);
    return typeof out === 'string' ? out : JSON.stringify(out ?? null, null, 2);
  })()`;
  const script = new vm.Script(wrapped);
  const result = script.runInContext(context, { timeout: 250 });
  return typeof result === 'string' ? result : String(result ?? '');
}

async function executeConnectorRequest(params: {
  connector: AgentVaultConnectorContext;
  ownerUid: string;
  method: string;
  pathSuffix: string;
  body?: unknown;
  queryParams?: Record<string, string>;
}): Promise<string> {
  const { connector, ownerUid, method, pathSuffix, body, queryParams } = params;
  const secret = decryptVaultSecret(
    { ciphertext: connector.ciphertext, iv: connector.iv, authTag: connector.authTag },
    ownerUid
  );

  const normalizedBase = connector.baseUrl.replace(/\/+$/, '');
  const baseOrigin = new URL(normalizedBase).origin;
  const normalizedPath = pathSuffix ? (pathSuffix.startsWith('/') ? pathSuffix : `/${pathSuffix}`) : '';
  const targetUrl = new URL(`${normalizedBase}${normalizedPath}`);
  if (targetUrl.origin !== baseOrigin) {
    throw new Error('Request path attempted to navigate outside the configured connector origin.');
  }

  if (queryParams) {
    for (const [k, v] of Object.entries(queryParams)) {
      targetUrl.searchParams.set(k, String(v));
    }
  }

  await validateOutboundUrl(targetUrl.toString());

  const safeMethod = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase())
    ? method.toUpperCase()
    : 'GET';

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'Loom-Agent-Harness/1.0',
  };

  const emailCred =
    connector.authMethod === 'email_password' ? parseEmailPasswordSecret(secret) : null;

  if (connector.provider === 'email_account' || emailCred?.authMode === 'imap_smtp') {
    throw new Error(
      `Connector "${connector.label}" is an Email (IMAP/SMTP) account. Use email_list_messages, email_read_message, or email_send_or_draft instead of HTTP call_connector.`
    );
  }

  if (connector.authMethod === 'webhook' || secret === '__NO_AUTH_PUBLIC__') {
    // Public / unauthenticated endpoint or webhook URL itself carries secret
  } else if (emailCred) {
    if (emailCred.authMode === 'json_login') {
      const loginHeaders = await exchangeEmailLoginForAuthHeaders(emailCred, connector.baseUrl);
      Object.assign(headers, loginHeaders);
    } else if (emailCred.authMode === 'basic') {
      headers.Authorization = buildBasicAuthHeader(emailCred.email, emailCred.password);
    }
  } else if (connector.provider === 'brave_search') {
    headers['Accept-Encoding'] = 'gzip';
    headers['X-Subscription-Token'] = secret;
  } else if (connector.provider === 'notion') {
    headers.Authorization = `Bearer ${secret}`;
    headers['Notion-Version'] = '2022-06-28';
  } else if (connector.provider === 'linear') {
    headers.Authorization = secret.startsWith('Bearer ') ? secret : secret;
  } else {
    headers.Authorization = secret.startsWith('Bearer ') ? secret : `Bearer ${secret}`;
  }

  if (body !== undefined && safeMethod !== 'GET') {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(targetUrl.toString(), {
    method: safeMethod,
    headers,
    body: body !== undefined && safeMethod !== 'GET' ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(12000),
  });

  const text = await response.text();
  return JSON.stringify({
    status: response.status,
    ok: response.ok,
    body: text.slice(0, 4000),
  });
}

export async function executeSkillImplementation(params: {
  skill: AgentSkillContext;
  inputs: Record<string, unknown>;
  llmConfig: ProviderRuntimeConfig;
  connectors: AgentVaultConnectorContext[];
  ownerUid: string;
}): Promise<string> {
  const { skill, inputs, llmConfig, connectors, ownerUid } = params;

  if (skill.kind === 'js_transform') {
    return runSandboxedJsTransform(skill.implementation, inputs);
  }

  if (skill.kind === 'connector_action') {
    const connector = connectors.find((c) => c.id === skill.connectorId);
    if (!connector) {
      throw new Error(`Skill "${skill.name}" references a connector that is not currently in the Vault.`);
    }
    const interpolated = interpolateTemplate(skill.implementation, inputs);
    let spec: { method?: string; path?: string; body?: unknown; queryParams?: Record<string, string> };
    try {
      spec = JSON.parse(interpolated);
    } catch {
      spec = { method: 'GET', path: interpolated.trim() };
    }
    return executeConnectorRequest({
      connector,
      ownerUid,
      method: spec.method || 'GET',
      pathSuffix: spec.path || '',
      body: spec.body,
      queryParams: spec.queryParams,
    });
  }

  // Default: prompt_template
  const renderedPrompt = interpolateTemplate(skill.implementation, inputs);
  const subTurn = await runLlmTurn({
    config: llmConfig,
    systemInstruction: `You are executing the reusable Loom agent skill "${skill.name}". Follow the skill template precisely and return clean, actionable output.`,
    messages: [{ role: 'user', content: renderedPrompt }],
    tools: [],
  });
  return subTurn.text || '(Skill completed with empty output)';
}

function hasWorkspaceScope(conn: GoogleWorkspaceConnectionContext, match: string): boolean {
  return conn.scopes.some((s) => s.includes(match));
}

function resolveWorkspaceConnection(
  connections: GoogleWorkspaceConnectionContext[],
  accountHint?: string,
  requiredScope?: string
): GoogleWorkspaceConnectionContext {
  const candidates = requiredScope
    ? connections.filter((c) => hasWorkspaceScope(c, requiredScope))
    : connections;

  if (candidates.length === 0) {
    throw new Error(
      requiredScope
        ? `No connected Google Workspace account currently has "${requiredScope}" permission active in this session.`
        : 'No Google Workspace accounts are connected in this session.'
    );
  }

  if (!accountHint || !accountHint.trim()) {
    return candidates[0];
  }

  const q = accountHint.trim().toLowerCase();
  const exact = candidates.find(
    (c) => c.email.toLowerCase() === q || c.label.toLowerCase() === q
  );
  if (exact) return exact;

  const partial = candidates.find(
    (c) => c.email.toLowerCase().includes(q) || c.label.toLowerCase().includes(q)
  );
  if (partial) return partial;

  throw new Error(
    `Connected Google Workspace account matching "${accountHint}" not found. Available: ${candidates
      .map((c) => c.email)
      .join(', ')}`
  );
}

function buildCoreTools(options: {
  enableWebConnector: boolean;
  hasBraveSearch: boolean;
  hasComputer: boolean;
  workspaceConnections: GoogleWorkspaceConnectionContext[];
  hasConnectors: boolean;
  hasEmailAccounts: boolean;
}): UnifiedToolDefinition[] {
  const {
    enableWebConnector,
    hasBraveSearch,
    hasComputer,
    workspaceConnections,
    hasConnectors,
    hasEmailAccounts,
  } = options;
  const tools: UnifiedToolDefinition[] = [
    {
      name: 'save_memory',
      description:
        'Persist an important fact, user preference, project detail, procedure, or reflection into long-term memory so future agent runs remember it.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short descriptive title (max 120 chars)' },
          content: { type: 'string', description: 'Detailed memory content to remember' },
          category: {
            type: 'string',
            enum: ['fact', 'preference', 'procedure', 'project', 'reflection'],
            description: 'Memory classification',
          },
          importance: { type: 'integer', description: 'Priority from 1 (low) to 5 (critical)' },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: 'Up to 6 short lowercase tags',
          },
        },
        required: ['title', 'content', 'category'],
      },
    },
    {
      name: 'recall_memory',
      description: 'Search persistent long-term memory entries by keyword or category.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Keyword or phrase to search in memories' },
          category: {
            type: 'string',
            enum: ['fact', 'preference', 'procedure', 'project', 'reflection'],
            description: 'Optional category filter',
          },
        },
        required: ['query'],
      },
    },
    {
      name: 'create_skill',
      description:
        'Self-improve by authoring a brand-new reusable skill and saving it into the Skill Forge. Use when the user asks you to learn a capability or when you notice a repeatable multi-step pattern.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Human-readable skill title' },
          slug: { type: 'string', description: 'Lowercase snake_case identifier (a-z, 0-9, _)' },
          description: { type: 'string', description: 'What this skill accomplishes and when to invoke it' },
          kind: {
            type: 'string',
            enum: ['prompt_template', 'js_transform'],
            description: 'prompt_template uses {{param}} placeholders; js_transform runs pure JS returning a value from `input`',
          },
          implementation: {
            type: 'string',
            description: 'Prompt template text with {{param}} placeholders, OR JavaScript function body returning output from `input`',
          },
          inputParams: {
            type: 'array',
            items: { type: 'string' },
            description: 'List of expected parameter names (e.g. ["topic", "audience"])',
          },
        },
        required: ['name', 'slug', 'description', 'kind', 'implementation'],
      },
    },
    {
      name: 'improve_skill',
      description:
        'Self-improve an existing skill by refining its implementation and incrementing its version.',
      parameters: {
        type: 'object',
        properties: {
          slug: { type: 'string', description: 'Exact slug of the existing skill to upgrade' },
          description: { type: 'string', description: 'Updated concise description' },
          implementation: { type: 'string', description: 'Improved prompt template or JS transform body' },
          improvementNotes: { type: 'string', description: 'Summary of what was improved and why' },
        },
        required: ['slug', 'implementation', 'improvementNotes'],
      },
    },
    {
      name: 'run_skill',
      description: 'Execute one of the active skills from the user Skill Forge by its slug.',
      parameters: {
        type: 'object',
        properties: {
          slug: { type: 'string', description: 'Exact slug of the skill to execute' },
          inputsJson: {
            type: 'string',
            description: 'JSON object string of parameter values matching the skill inputParams',
          },
        },
        required: ['slug'],
      },
    },
  ];

  if (enableWebConnector) {
    tools.push(
      {
        name: 'web_browse',
        description:
          'Fetch and read a public webpage (HTML, JSON, Markdown, or text). Extracts title, description, clean readable page text, and top links.',
        parameters: {
          type: 'object',
          properties: {
            url: { type: 'string', description: 'Full public http:// or https:// URL to fetch and read' },
            maxChars: { type: 'integer', description: 'Maximum text characters to return (default 8000, max 20000)' },
          },
          required: ['url'],
        },
      },
      {
        name: 'http_request',
        description:
          'Execute a direct HTTP/REST API call (GET, POST, PUT, PATCH, DELETE) to a public HTTPS URL or optionally attach an encrypted Vault connector token by connectorLabel.',
        parameters: {
          type: 'object',
          properties: {
            url: { type: 'string', description: 'Full HTTPS target URL' },
            method: {
              type: 'string',
              enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'],
              description: 'HTTP method (default GET)',
            },
            headersJson: {
              type: 'string',
              description: 'Optional JSON object string of custom request headers',
            },
            body: {
              type: 'string',
              description: 'Optional request body string (JSON or text) for POST/PUT/PATCH',
            },
            connectorLabel: {
              type: 'string',
              description:
                'Optional label/provider of a Vault connector to inject its encrypted Bearer token (only permitted when URL matches that connector origin)',
            },
          },
          required: ['url'],
        },
      }
    );
  }

  if (hasBraveSearch) {
    tools.push({
      name: 'brave_search',
      description:
        'Search the live web using the Brave Search LLM Context API (/res/v1/llm/context) to retrieve grounded web facts, snippets, and source URLs.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Natural-language search query' },
          count: {
            type: 'integer',
            description: 'Optional maximum number of search results to ground from (1-20)',
          },
          maximumNumberOfTokens: {
            type: 'integer',
            description: 'Optional token budget for extracted context (1024-32768)',
          },
        },
        required: ['query'],
      },
    });
  }

  if (hasComputer) {
    tools.push(
      {
        name: 'computer_ls',
        description:
          'List files and directories inside your isolated persistent agent computer.',
        parameters: {
          type: 'object',
          properties: {
            path: {
              type: 'string',
              description: 'Optional directory path inside your computer (defaults to /)',
            },
          },
        },
      },
      {
        name: 'computer_read_file',
        description: 'Read a file from your isolated persistent agent computer.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Virtual file path (e.g. /home/pulse/README.md)' },
          },
          required: ['path'],
        },
      },
      {
        name: 'computer_write_file',
        description:
          'Create or overwrite a script, dataset, note, or report file inside your isolated persistent agent computer.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Virtual file path (e.g. /home/pulse/report.md)' },
            content: { type: 'string', description: 'Complete file contents' },
            executable: { type: 'boolean', description: 'Set true for runnable .js/.sh scripts' },
          },
          required: ['path', 'content'],
        },
      },
      {
        name: 'computer_delete_file',
        description: 'Delete a file inside your isolated persistent agent computer.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Virtual file path to remove' },
          },
          required: ['path'],
        },
      },
      {
        name: 'computer_terminal',
        description:
          'Run shell-style terminal commands inside your isolated computer (supports ls, cat, head, tail, wc, grep, echo, touch, mkdir, cp, mv, rm, cd, pwd, node <file.js>, node -e "<code>", curl <url>, and > / >> redirection).',
        parameters: {
          type: 'object',
          properties: {
            command: {
              type: 'string',
              description: 'Terminal command line to run in your agent computer',
            },
          },
          required: ['command'],
        },
      }
    );
  }

  if (hasConnectors) {
    tools.push({
      name: 'call_connector',
      description:
        'Invoke an authenticated external tool connector stored in the Vault (e.g., GitHub, Slack, Notion, Linear, HTTP preset, saved email/password API login, or custom REST API). Credentials are injected securely on the server.',
      parameters: {
        type: 'object',
        properties: {
          connectorLabel: { type: 'string', description: 'Exact label or provider name of the connected tool' },
          method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], description: 'HTTP method' },
          path: { type: 'string', description: 'Relative API path (e.g. /user/repos or /v1/search)' },
          bodyJson: { type: 'string', description: 'Optional JSON string body for POST/PUT/PATCH requests' },
        },
        required: ['connectorLabel', 'method', 'path'],
      },
    });
  }

  if (hasEmailAccounts) {
    tools.push(
      {
        name: 'email_list_messages',
        description:
          'List or search recent emails in a saved persistent Email Account (IMAP) stored in Connector Vault.',
        parameters: {
          type: 'object',
          properties: {
            account: {
              type: 'string',
              description: 'Optional email address or Vault connection label (defaults to first connected email account)',
            },
            mailbox: { type: 'string', description: 'Mailbox folder name (default "INBOX")' },
            query: { type: 'string', description: 'Optional keyword to search subject, sender, or body' },
            unreadOnly: { type: 'boolean', description: 'If true, only return unread messages' },
            maxResults: { type: 'integer', description: 'Max emails to return (default 10, max 20)' },
          },
        },
      },
      {
        name: 'email_read_message',
        description: 'Read the full headers and plain-text body of an email message by UID from a saved Email Account (IMAP).',
        parameters: {
          type: 'object',
          properties: {
            uid: { type: 'integer', description: 'Email UID returned by email_list_messages' },
            account: { type: 'string', description: 'Optional email address or Vault connection label' },
            mailbox: { type: 'string', description: 'Mailbox folder name (default "INBOX")' },
          },
          required: ['uid'],
        },
      },
      {
        name: 'email_send_or_draft',
        description:
          'Save an email draft (default) or send an email via SMTP from a saved Email Account in Connector Vault. Use action="draft" unless the user explicitly instructed to send the email immediately.',
        parameters: {
          type: 'object',
          properties: {
            action: {
              type: 'string',
              enum: ['draft', 'send'],
              description: 'Use "draft" to save to Drafts safely, or "send" only when the user explicitly asks to send now',
            },
            to: { type: 'string', description: 'Recipient email address(es)' },
            subject: { type: 'string', description: 'Email subject line' },
            body: { type: 'string', description: 'Plain-text email body' },
            cc: { type: 'string', description: 'Optional CC email address(es)' },
            account: { type: 'string', description: 'Optional sender email address or Vault connection label' },
          },
          required: ['action', 'to', 'subject', 'body'],
        },
      }
    );
  }

  if (workspaceConnections.length > 0) {
    tools.push({
      name: 'workspace_list_accounts',
      description: 'List all currently connected Google Workspace accounts, their emails, labels, and active services.',
      parameters: {
        type: 'object',
        properties: {},
      },
    });

    const hasDrive = workspaceConnections.some(
      (c) => hasWorkspaceScope(c, 'drive')
    );
    if (hasDrive) {
      tools.push(
        {
          name: 'drive_list_files',
          description: 'List files in a connected Google Drive account.',
          parameters: {
            type: 'object',
            properties: {
              account: { type: 'string', description: 'Optional account email or connection label' },
              query: { type: 'string', description: 'Optional filename substring filter' },
              workspaceFolderOnly: {
                type: 'boolean',
                description: 'If true, restrict to the Loom Agent Workspace folder (default false when Drive readonly is enabled)',
              },
            },
          },
        },
        {
          name: 'drive_read_file',
          description: 'Read text, JSON, or exported Google Docs/Sheets content of a file in Google Drive by fileId.',
          parameters: {
            type: 'object',
            properties: {
              fileId: { type: 'string', description: 'Google Drive file ID returned by drive_list_files' },
              account: { type: 'string', description: 'Optional account email or connection label' },
            },
            required: ['fileId'],
          },
        },
        {
          name: 'propose_drive_write',
          description:
            'Propose creating or updating a file in Google Drive. Requires explicit user confirmation before writing.',
          parameters: {
            type: 'object',
            properties: {
              fileName: { type: 'string', description: 'Filename including extension (e.g., research-notes.md)' },
              content: { type: 'string', description: 'Full text or JSON content to write' },
              mimeType: { type: 'string', description: 'MIME type (e.g., text/markdown or application/json)' },
              existingFileId: { type: 'string', description: 'Optional existing Drive fileId to update' },
              account: { type: 'string', description: 'Optional target Google account email or connection label' },
              reason: { type: 'string', description: 'Plain-language summary of why this file should be saved' },
            },
            required: ['fileName', 'content', 'reason'],
          },
        }
      );
    }

    if (workspaceConnections.some((c) => hasWorkspaceScope(c, 'gmail.readonly'))) {
      tools.push({
        name: 'gmail_search_messages',
        description: 'Search and read recent emails in a connected Gmail account using Gmail search query syntax.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Gmail search query (e.g. "from:alice is:unread" or "subject:invoice")' },
            account: { type: 'string', description: 'Optional Gmail account email or connection label' },
            maxResults: { type: 'integer', description: 'Max messages to inspect (default 5, max 10)' },
          },
        },
      });
    }

    if (workspaceConnections.some((c) => hasWorkspaceScope(c, 'gmail.compose'))) {
      tools.push({
        name: 'propose_gmail_draft',
        description:
          'Propose creating an email draft in a connected Gmail account. Always requires explicit user confirmation before saving the draft.',
        parameters: {
          type: 'object',
          properties: {
            to: { type: 'string', description: 'Recipient email address' },
            subject: { type: 'string', description: 'Email subject line' },
            body: { type: 'string', description: 'Plain-text email body' },
            account: { type: 'string', description: 'Optional sender Gmail account email or connection label' },
          },
          required: ['to', 'subject', 'body'],
        },
      });
    }

    if (workspaceConnections.some((c) => hasWorkspaceScope(c, 'calendar'))) {
      tools.push(
        {
          name: 'calendar_list_events',
          description: 'List upcoming or date-filtered events from a connected Google Calendar account.',
          parameters: {
            type: 'object',
            properties: {
              account: { type: 'string', description: 'Optional Calendar account email or connection label' },
              timeMin: { type: 'string', description: 'Optional ISO-8601 start timestamp (defaults to now)' },
              timeMax: { type: 'string', description: 'Optional ISO-8601 end timestamp' },
              query: { type: 'string', description: 'Optional free-text event search query' },
              maxResults: { type: 'integer', description: 'Max events to return (default 15, max 30)' },
            },
          },
        },
        {
          name: 'propose_calendar_event',
          description:
            'Propose creating a Google Calendar event in a connected account. Always requires explicit user confirmation before creating.',
          parameters: {
            type: 'object',
            properties: {
              summary: { type: 'string', description: 'Event title / summary' },
              startIso: { type: 'string', description: 'Start ISO-8601 dateTime (e.g. 2026-11-23T10:00:00-08:00) or YYYY-MM-DD' },
              endIso: { type: 'string', description: 'End ISO-8601 dateTime or YYYY-MM-DD' },
              description: { type: 'string', description: 'Optional event notes/agenda' },
              location: { type: 'string', description: 'Optional location or meeting link' },
              attendees: { type: 'array', items: { type: 'string' }, description: 'Optional attendee email addresses' },
              account: { type: 'string', description: 'Optional target Google Calendar account email or connection label' },
            },
            required: ['summary', 'startIso', 'endIso'],
          },
        }
      );
    }

    if (workspaceConnections.some((c) => hasWorkspaceScope(c, 'documents'))) {
      tools.push({
        name: 'docs_read_document',
        description: 'Read structured text content from a Google Doc by documentId.',
        parameters: {
          type: 'object',
          properties: {
            documentId: { type: 'string', description: 'Google Docs document ID' },
            account: { type: 'string', description: 'Optional Google account email or connection label' },
          },
          required: ['documentId'],
        },
      });
    }

    if (workspaceConnections.some((c) => hasWorkspaceScope(c, 'spreadsheets'))) {
      tools.push({
        name: 'sheets_read_values',
        description: 'Read sheet names and cell values from a Google Sheet by spreadsheetId.',
        parameters: {
          type: 'object',
          properties: {
            spreadsheetId: { type: 'string', description: 'Google Sheets spreadsheet ID' },
            range: { type: 'string', description: 'Optional A1 range (e.g. "Sheet1!A1:F30")' },
            account: { type: 'string', description: 'Optional Google account email or connection label' },
          },
          required: ['spreadsheetId'],
        },
      });
    }
  }

  return tools;
}

export async function runAgentLoop(params: {
  ownerUid: string;
  prompt: string;
  conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>;
  llmConfig: ProviderRuntimeConfig;
  memories: AgentMemoryContext[];
  skills: AgentSkillContext[];
  connectors: AgentVaultConnectorContext[];
  documents?: AgentDocumentContext[];
  agentProfile?: AgentPersonaContext;
  projectContext?: AgentProjectContext;
  computerFiles?: VirtualComputerFile[];
  enableMemory: boolean;
  enableSelfImprove: boolean;
  enableWebConnector?: boolean;
  googleDriveToken?: string;
  driveFolderId?: string;
  googleWorkspaceConnections?: GoogleWorkspaceConnectionContext[];
}): Promise<AgentRunResult> {
  const startTime = Date.now();
  const steps: AgentTraceStep[] = [];
  const newMemories: NewMemoryMutation[] = [];
  const skillMutations: SkillMutation[] = [];
  const pendingDriveActions: PendingDriveAction[] = [];
  const pendingWorkspaceActions: PendingWorkspaceAction[] = [];
  const usedSkillIds = new Set<string>();

  const activeProject = params.projectContext?.id ? params.projectContext : undefined;
  const workingMemories: AgentMemoryContext[] = activeProject
    ? [
        ...params.memories
          .filter((m) => m.projectId === activeProject.id)
          .sort((a, b) => (b.importance || 0) - (a.importance || 0)),
        ...params.memories
          .filter((m) => !m.projectId)
          .sort((a, b) => (b.importance || 0) - (a.importance || 0)),
      ]
    : [
        ...params.memories.filter((m) => !m.projectId),
        ...params.memories.filter((m) => Boolean(m.projectId)),
      ];
  const workingSkills = [...params.skills];
  const toolConnectors = params.connectors.filter((c) => c.category === 'tool');
  const emailAccountConnectors = toolConnectors.filter((c) => c.provider === 'email_account');
  const httpToolConnectors = toolConnectors.filter((c) => c.provider !== 'email_account');
  const braveConnector = toolConnectors.find((c) => c.provider === 'brave_search');
  const enableWebConnector = params.enableWebConnector !== false;
  const activePersona = params.agentProfile;
  const hasComputer = Boolean(activePersona?.computerEnabled);
  const virtualComputer = hasComputer
    ? new AgentVirtualComputer({
        handle: activePersona?.handle || 'agent',
        initialFiles: params.computerFiles,
      })
    : null;

  // Normalize Google Workspace active connections (supporting multiple accounts + primary Drive fallback)
  const workspaceConnections: GoogleWorkspaceConnectionContext[] = Array.isArray(
    params.googleWorkspaceConnections
  )
    ? params.googleWorkspaceConnections.filter((c) => c && c.accessToken)
    : [];

  if (workspaceConnections.length === 0 && params.googleDriveToken) {
    workspaceConnections.push({
      id: 'primary',
      label: 'Primary Google Workspace',
      email: 'primary-account',
      scopes: ['https://www.googleapis.com/auth/drive.file'],
      accessToken: params.googleDriveToken,
      isPrimary: true,
      driveFolderId: params.driveFolderId,
    });
  }

  const memoryBlock =
    params.enableMemory && workingMemories.length > 0
      ? workingMemories
          .slice(0, 20)
          .map((m) => {
            const scopeTag = activeProject
              ? m.projectId === activeProject.id
                ? 'PROJECT'
                : 'GLOBAL'
              : m.projectId
                ? 'PROJECT'
                : 'GLOBAL';
            return `- [${scopeTag} | ${m.category} | P${m.importance}] ${m.title}: ${m.content.slice(0, 350)}`;
          })
          .join('\n')
      : activeProject
        ? `No persistent memories loaded for project "${activeProject.name}" yet.`
        : 'No persistent memories loaded yet.';

  const skillBlock =
    activeSkillsSummary(workingSkills);

  function activeSkillsSummary(list: AgentSkillContext[]): string {
    const enabled = list.filter((s) => s.enabled);
    return enabled.length > 0
      ? enabled
          .map(
            (s) =>
              `- slug="${s.slug}" (v${s.version}, ${s.kind}): ${s.description} | params: [${s.inputParams.join(', ')}]`
          )
          .join('\n')
      : 'No custom skills created yet. You can create new reusable skills with create_skill.';
  }

  const connectorBlock =
    toolConnectors.length > 0
      ? toolConnectors
          .map(
            (c) =>
              `- "${c.label}" (provider=${c.provider}, auth=${c.authMethod}${
                c.accountHandle ? `, login=${c.accountHandle}` : ''
              }, baseUrl=${c.baseUrl})`
          )
          .join('\n')
      : 'No Vault API connectors or saved email logins stored.';

  const workspaceBlock =
    workspaceConnections.length > 0
      ? workspaceConnections
          .map((c) => `- "${c.label}" <${c.email}> (scopes: ${c.scopes.map((s) => s.split('/').pop()).join(', ')})`)
          .join('\n')
      : 'No Google Workspace accounts active for this session.';

  const computerFilesList = virtualComputer ? virtualComputer.getAllFiles() : [];
  const computerSnapshot =
    virtualComputer && computerFilesList.length > 0
      ? computerFilesList
          .slice(0, 30)
          .map((f) => `- ${f.path} (${f.content.length} B${f.executable ? ', executable' : ''})`)
          .join('\n')
      : virtualComputer
        ? `Home directory ${virtualComputer.getHomeDir()} initialized (no files yet).`
        : '';

  const personaHeader = activePersona
    ? `You are acting as custom AI agent "${activePersona.name}" (@${activePersona.handle}) — Role: ${activePersona.role}.
Follow your custom persona instructions closely:
${activePersona.systemPrompt}

`
    : `You are Loom, a modular, autonomous, self-improving AI agent running inside the user's private workspace.
`;

  const projectBlock = activeProject
    ? `\n\n--- ACTIVE PROJECT WORKSPACE ---
Project Name: ${activeProject.name} (slug: ${activeProject.slug})${
        activeProject.description ? `\nDescription: ${activeProject.description}` : ''
      }${
        activeProject.instructions
          ? `\nProject Brief & Standing Instructions:\n${activeProject.instructions}`
          : ''
      }${
        activeProject.driveFolderId
          ? `\nPreferred Google Drive Folder ID: ${activeProject.driveFolderId}`
          : ''
      }
Stay tightly aligned with this project's goals, voice, and context. Any memories you save via save_memory during this chat will automatically be tagged to "${activeProject.name}" and isolated from other projects.`
    : '';

  const systemInstruction = `${personaHeader}Active LLM engine: ${params.llmConfig.provider} / ${params.llmConfig.model}.

Capabilities & Behavior:
1. You have Persistent Long-Term Memory (${params.enableMemory ? 'ENABLED' : 'PAUSED'}). Whenever the user shares preferences, project facts, decisions, or reusable lessons, proactively call save_memory.
2. You have a Self-Improving Skill Forge (${params.enableSelfImprove ? 'ENABLED' : 'PAUSED'}). When asked to learn a new workflow/tool or when a reusable pattern emerges, call create_skill (or improve_skill to upgrade an existing skill) and then test or use it via run_skill.
3. Web Browsing & HTTP Connector (${enableWebConnector ? 'ENABLED' : 'PAUSED'}): ${enableWebConnector ? 'You can read live public web pages with web_browse and invoke REST endpoints with http_request.' : 'Currently paused by the user.'}${braveConnector ? ' Brave Search LLM Context (brave_search) is CONNECTED in Vault — use brave_search whenever live web search or up-to-date factual grounding is helpful.' : ''}
4. Google Workspace (${workspaceConnections.length} connected account${workspaceConnections.length === 1 ? '' : 's'}): ${
    workspaceConnections.length > 0
      ? 'Use workspace_list_accounts to inspect active accounts, pass optional `account` to target a specific connected Google account, read files/emails/events/docs/sheets, and ALWAYS propose writes (propose_drive_write, propose_gmail_draft, propose_calendar_event) for user confirmation rather than mutating silently.'
      : 'No Google Workspace session is currently active; storage defaults to Firebase Firestore.'
  }
5. ${virtualComputer ? `Dedicated Isolated Computer (${virtualComputer.getHomeDir()}): ACTIVE. Use computer_ls, computer_read_file, computer_write_file, computer_delete_file, and computer_terminal (supports ls, cat, grep, node, curl, echo) to create scripts, run code, and persist files in your computer.` : 'Dedicated Agent Computer: Not enabled for this base session.'}
6. The user can attach local documents or Drive documents directly in the message bar. When asked to review, edit, or update an attached document, use its contents directly; if Google Drive is connected and the user wants to save/update it in Drive, call propose_drive_write (with existingFileId if updating an existing Drive document).
7. Be direct, thorough, and grounded in actual tool outputs. Never fabricate tool results.${projectBlock}

--- PERSISTENT MEMORY SNAPSHOT ---
${memoryBlock}

--- ACTIVE SKILL FORGE ---
${skillBlock}

--- CONNECTED EXTERNAL TOOLS ---
${connectorBlock}

--- CONNECTED GOOGLE WORKSPACE ACCOUNTS ---
${workspaceBlock}${
    virtualComputer
      ? `\n\n--- AGENT COMPUTER (${virtualComputer.getHomeDir()}) ---\n${computerSnapshot}`
      : ''
  }`;

  const allTools = buildCoreTools({
    enableWebConnector,
    hasBraveSearch: Boolean(braveConnector),
    hasComputer: Boolean(virtualComputer),
    workspaceConnections,
    hasConnectors: httpToolConnectors.length > 0,
    hasEmailAccounts: emailAccountConnectors.length > 0,
  }).filter((t) => {
    if (!params.enableMemory && (t.name === 'save_memory' || t.name === 'recall_memory')) return false;
    if (!params.enableSelfImprove && (t.name === 'create_skill' || t.name === 'improve_skill')) return false;
    return true;
  });

  const attachedDocs = Array.isArray(params.documents) ? params.documents : [];
  const docTextSections: string[] = [];
  const binaryAttachments: UnifiedAttachment[] = [];

  for (const doc of attachedDocs) {
    const meta = [
      `name="${doc.name}"`,
      `mimeType="${doc.mimeType}"`,
      `source="${doc.source}"`,
      doc.driveFileId ? `driveFileId="${doc.driveFileId}"` : '',
    ]
      .filter(Boolean)
      .join(' ');

    if (typeof doc.textContent === 'string' && doc.textContent.length > 0) {
      docTextSections.push(`<attached_document ${meta}>\n${doc.textContent}\n</attached_document>`);
    } else if (typeof doc.base64Data === 'string' && doc.base64Data.length > 0) {
      binaryAttachments.push({
        name: doc.name,
        mimeType: doc.mimeType,
        base64Data: doc.base64Data,
      });
      docTextSections.push(`<attached_binary_document ${meta} />`);
    }
  }

  const enrichedUserPrompt =
    docTextSections.length > 0
      ? `${params.prompt}\n\n--- ATTACHED DOCUMENTS (${attachedDocs.length}) ---\n${docTextSections.join('\n\n')}`
      : params.prompt;

  const messages: UnifiedMessage[] = [
    ...params.conversationHistory.slice(-8).map((m) => ({
      role: m.role,
      content: m.content,
    })),
    {
      role: 'user',
      content: enrichedUserPrompt,
      attachments: binaryAttachments.length > 0 ? binaryAttachments : undefined,
    },
  ];

  // Maintain native Gemini Content history when using Gemini so thought signatures & functionCall IDs stay intact.
  const geminiHistory: Array<Record<string, unknown>> = messages.map((m) => {
    const parts: Array<Record<string, unknown>> = [{ text: m.content }];
    if (m.attachments?.length) {
      for (const att of m.attachments) {
        if (att.base64Data) {
          parts.push({
            inlineData: {
              mimeType: att.mimeType,
              data: att.base64Data,
            },
          });
        }
      }
    }
    return {
      role: m.role === 'assistant' ? 'model' : 'user',
      parts,
    };
  });

  const MAX_TURNS = 12;
  let finalResponse = '';
  const seenToolCallCounts = new Map<string, number>();

  for (let turnIdx = 0; turnIdx < MAX_TURNS; turnIdx++) {
    const turnStart = Date.now();
    const turn = await runLlmTurn({
      config: params.llmConfig,
      systemInstruction,
      messages,
      geminiHistory: params.llmConfig.provider === 'gemini' ? geminiHistory : undefined,
      tools: allTools,
    });

    if (turn.toolCalls.length === 0) {
      finalResponse = turn.text || 'Completed.';
      steps.push({
        index: steps.length + 1,
        kind: 'final',
        summary: 'Synthesized final response',
        durationMs: Date.now() - turnStart,
      });
      break;
    }

    if (turn.text.trim()) {
      steps.push({
        index: steps.length + 1,
        kind: 'reasoning',
        summary: turn.text.trim().slice(0, 260),
        durationMs: Date.now() - turnStart,
      });
    }

    // Append assistant turn to both unified messages and Gemini history
    messages.push({
      role: 'assistant',
      content: turn.text,
      toolCalls: turn.toolCalls,
    });
    if (params.llmConfig.provider === 'gemini' && turn.rawGeminiContent) {
      geminiHistory.push(turn.rawGeminiContent as Record<string, unknown>);
    }

    const geminiToolResponseParts: Array<Record<string, unknown>> = [];

    for (const tc of turn.toolCalls) {
      const toolStart = Date.now();
      const callSignature = `${tc.name}:${JSON.stringify(tc.args ?? {})}`;
      const callCount = (seenToolCallCounts.get(callSignature) ?? 0) + 1;
      seenToolCallCounts.set(callSignature, callCount);

      steps.push({
        index: steps.length + 1,
        kind: 'tool_call',
        toolName: tc.name,
        summary: `Calling ${tc.name}`,
        payload: JSON.stringify(tc.args).slice(0, 600),
        durationMs: 0,
      });

      let toolOutput = '';
      try {
        if (callCount > 2) {
          throw new Error(
            `Repeated identical call to "${tc.name}" detected (${callCount}x). Stop retrying the same arguments and synthesize an answer from previous tool results or explain the failure.`
          );
        }
        if (tc.name === 'save_memory') {
          const title = String(tc.args.title || 'Untitled memory').slice(0, 140);
          const content = String(tc.args.content || '').slice(0, 8000);
          const validCategories = ['fact', 'preference', 'procedure', 'project', 'reflection'] as const;
          const rawCat = String(tc.args.category || 'fact');
          const category = (validCategories.includes(rawCat as (typeof validCategories)[number])
            ? rawCat
            : 'fact') as NewMemoryMutation['category'];
          const importance = Math.min(5, Math.max(1, Math.round(Number(tc.args.importance) || 3)));
          const tags = Array.isArray(tc.args.tags)
            ? tc.args.tags.map((t) => String(t).slice(0, 40)).slice(0, 10)
            : [];

          const mutation: NewMemoryMutation = {
            title,
            content,
            category,
            importance,
            tags,
            source: 'agent',
            ...(activeProject ? { projectId: activeProject.id } : {}),
          };
          newMemories.push(mutation);
          workingMemories.unshift({ id: `pending_${newMemories.length}`, ...mutation });
          toolOutput = JSON.stringify({
            ok: true,
            saved: title,
            category,
            importance,
            project: activeProject?.name || 'global',
          });
        } else if (tc.name === 'recall_memory') {
          const q = String(tc.args.query || '').toLowerCase();
          const cat = tc.args.category ? String(tc.args.category) : '';
          const matches = workingMemories
            .filter((m) => {
              if (cat && m.category !== cat) return false;
              return (
                !q ||
                m.title.toLowerCase().includes(q) ||
                m.content.toLowerCase().includes(q) ||
                m.tags.some((tag) => tag.toLowerCase().includes(q))
              );
            })
            .slice(0, 8);
          toolOutput = JSON.stringify({ count: matches.length, memories: matches });
        } else if (tc.name === 'create_skill') {
          const name = String(tc.args.name || 'New Skill').slice(0, 100);
          const slug = sanitizeSlug(String(tc.args.slug || name));
          const description = String(tc.args.description || 'Agent-authored skill').slice(0, 500);
          const kind = tc.args.kind === 'js_transform' ? 'js_transform' : 'prompt_template';
          const implementation = String(tc.args.implementation || '').slice(0, 12000);
          const inputParams = Array.isArray(tc.args.inputParams)
            ? tc.args.inputParams.map((p) => String(p).slice(0, 140)).slice(0, 10)
            : [];

          if (!implementation.trim()) {
            throw new Error('Skill implementation cannot be empty.');
          }

          const mutation: SkillMutation = {
            action: 'create',
            name,
            slug,
            description,
            kind,
            implementation,
            inputParams,
          };
          skillMutations.push(mutation);
          workingSkills.unshift({
            id: `pending_skill_${skillMutations.length}`,
            name,
            slug,
            description,
            kind,
            implementation,
            inputParams,
            version: 1,
            enabled: true,
          });
          toolOutput = JSON.stringify({ ok: true, createdSkill: { name, slug, kind, version: 1 } });
        } else if (tc.name === 'improve_skill') {
          const slug = sanitizeSlug(String(tc.args.slug || ''));
          const target = workingSkills.find((s) => s.slug === slug);
          if (!target) {
            throw new Error(`No existing skill found with slug "${slug}".`);
          }
          const description = String(tc.args.description || target.description).slice(0, 500);
          const implementation = String(tc.args.implementation || target.implementation).slice(0, 12000);
          const improvementNotes = String(tc.args.improvementNotes || 'Refined by agent').slice(0, 2000);

          skillMutations.push({
            action: 'improve',
            existingSkillId: target.id.startsWith('pending_') ? undefined : target.id,
            name: target.name,
            slug: target.slug,
            description,
            kind: target.kind,
            implementation,
            inputParams: target.inputParams,
            connectorId: target.connectorId,
            improvementNotes,
          });
          target.description = description;
          target.implementation = implementation;
          target.version += 1;

          toolOutput = JSON.stringify({ ok: true, improvedSkill: target.slug, newVersion: target.version });
        } else if (tc.name === 'run_skill') {
          const slug = sanitizeSlug(String(tc.args.slug || ''));
          const skill = workingSkills.find((s) => s.slug === slug);
          if (!skill) {
            throw new Error(`Skill "${slug}" not found.`);
          }
          let parsedInputs: Record<string, unknown> = {};
          if (typeof tc.args.inputsJson === 'string' && tc.args.inputsJson.trim()) {
            parsedInputs = JSON.parse(tc.args.inputsJson) as Record<string, unknown>;
          }
          const skillResult = await executeSkillImplementation({
            skill,
            inputs: parsedInputs,
            llmConfig: params.llmConfig,
            connectors: params.connectors,
            ownerUid: params.ownerUid,
          });
          if (!skill.id.startsWith('pending_')) {
            usedSkillIds.add(skill.id);
          }
          toolOutput = JSON.stringify({ ok: true, slug, output: skillResult.slice(0, 6000) });
        } else if (tc.name === 'web_browse') {
          const targetUrl = String(tc.args.url || '').trim();
          const maxChars = Number(tc.args.maxChars) || 9000;
          const page = await fetchWebPage({ url: targetUrl, maxChars });
          toolOutput = JSON.stringify(page);
        } else if (tc.name === 'brave_search') {
          if (!braveConnector) {
            throw new Error('Brave Search connector is not configured in the Vault.');
          }
          const query = String(tc.args.query || '').trim();
          if (!query) {
            throw new Error('Search query is required for brave_search.');
          }
          const secret = decryptVaultSecret(
            {
              ciphertext: braveConnector.ciphertext,
              iv: braveConnector.iv,
              authTag: braveConnector.authTag,
            },
            params.ownerUid
          );
          const normalizedBase = (braveConnector.baseUrl || 'https://api.search.brave.com').replace(
            /\/+$/,
            ''
          );
          const searchUrl = new URL(`${normalizedBase}/res/v1/llm/context`);
          searchUrl.searchParams.set('q', query.slice(0, 400));
          if (tc.args.count !== undefined) {
            const count = Math.min(20, Math.max(1, Math.round(Number(tc.args.count) || 10)));
            searchUrl.searchParams.set('count', String(count));
          }
          if (tc.args.maximumNumberOfTokens !== undefined) {
            const maxTok = Math.min(
              32768,
              Math.max(1024, Math.round(Number(tc.args.maximumNumberOfTokens) || 8192))
            );
            searchUrl.searchParams.set('maximum_number_of_tokens', String(maxTok));
          }

          const httpRes = await executeHttpRequest({
            url: searchUrl.toString(),
            method: 'GET',
            headers: {
              Accept: 'application/json',
              'Accept-Encoding': 'gzip',
              'X-Subscription-Token': secret,
            },
            requireHttps: true,
            maxChars: 16000,
          });
          toolOutput = JSON.stringify(httpRes);
        } else if (tc.name === 'http_request') {
          const targetUrl = String(tc.args.url || '').trim();
          const method = String(tc.args.method || 'GET').toUpperCase();
          let customHeaders: Record<string, string> = {};
          if (typeof tc.args.headersJson === 'string' && tc.args.headersJson.trim()) {
            const parsed = JSON.parse(tc.args.headersJson) as Record<string, unknown>;
            for (const [k, v] of Object.entries(parsed)) {
              customHeaders[k] = String(v);
            }
          }
          const connectorLabel = tc.args.connectorLabel ? String(tc.args.connectorLabel).trim() : '';
          if (connectorLabel) {
            const labelQuery = connectorLabel.toLowerCase();
            const connector = toolConnectors.find(
              (c) => c.label.toLowerCase() === labelQuery || c.provider.toLowerCase() === labelQuery
            );
            if (!connector) {
              throw new Error(`Vault connector "${connectorLabel}" not found.`);
            }
            const parsedTarget = await validateOutboundUrl(targetUrl);
            const parsedBase = new URL(connector.baseUrl);
            if (parsedTarget.origin !== parsedBase.origin) {
              throw new Error(
                `Connector "${connector.label}" credentials can only be sent to ${parsedBase.origin}.`
              );
            }
            const secret = decryptVaultSecret(
              { ciphertext: connector.ciphertext, iv: connector.iv, authTag: connector.authTag },
              params.ownerUid
            );
            const emailCred =
              connector.authMethod === 'email_password' ? parseEmailPasswordSecret(secret) : null;
            if (connector.authMethod !== 'webhook' && secret !== '__NO_AUTH_PUBLIC__') {
              if (emailCred) {
                if (emailCred.authMode === 'json_login') {
                  const loginHeaders = await exchangeEmailLoginForAuthHeaders(emailCred, connector.baseUrl);
                  customHeaders = { ...customHeaders, ...loginHeaders };
                } else if (emailCred.authMode === 'basic') {
                  customHeaders = {
                    ...customHeaders,
                    Authorization: buildBasicAuthHeader(emailCred.email, emailCred.password),
                  };
                }
              } else if (connector.provider === 'brave_search') {
                customHeaders = {
                  ...customHeaders,
                  Accept: 'application/json',
                  'Accept-Encoding': 'gzip',
                  'X-Subscription-Token': secret,
                };
              } else if (connector.provider === 'linear') {
                customHeaders = {
                  ...customHeaders,
                  Authorization: secret,
                };
              } else {
                customHeaders = {
                  ...customHeaders,
                  Authorization: secret.startsWith('Bearer ') ? secret : `Bearer ${secret}`,
                };
              }
            }
          }
          const bodyStr = typeof tc.args.body === 'string' ? tc.args.body : undefined;
          const httpRes = await executeHttpRequest({
            url: targetUrl,
            method,
            headers: customHeaders,
            body: bodyStr,
          });
          toolOutput = JSON.stringify(httpRes);
        } else if (tc.name === 'call_connector') {
          const labelQuery = String(tc.args.connectorLabel || '').toLowerCase();
          const connector = httpToolConnectors.find(
            (c) =>
              c.label.toLowerCase() === labelQuery ||
              c.provider.toLowerCase() === labelQuery ||
              (c.accountHandle && c.accountHandle.toLowerCase() === labelQuery)
          );
          if (!connector) {
            throw new Error(`Connector "${tc.args.connectorLabel}" not found in Vault.`);
          }
          let body: unknown = undefined;
          if (typeof tc.args.bodyJson === 'string' && tc.args.bodyJson.trim()) {
            body = JSON.parse(tc.args.bodyJson);
          }
          toolOutput = await executeConnectorRequest({
            connector,
            ownerUid: params.ownerUid,
            method: String(tc.args.method || 'GET'),
            pathSuffix: String(tc.args.path || ''),
            body,
          });
        } else if (
          tc.name === 'email_list_messages' ||
          tc.name === 'email_read_message' ||
          tc.name === 'email_send_or_draft'
        ) {
          if (emailAccountConnectors.length === 0) {
            throw new Error('No persistent Email Account (IMAP/SMTP) is connected in Connector Vault.');
          }
          const accountHint = tc.args.account ? String(tc.args.account).trim().toLowerCase() : '';
          const matchedConnector = accountHint
            ? emailAccountConnectors.find(
                (c) =>
                  c.label.toLowerCase() === accountHint ||
                  (c.accountHandle && c.accountHandle.toLowerCase() === accountHint) ||
                  c.label.toLowerCase().includes(accountHint) ||
                  (c.accountHandle && c.accountHandle.toLowerCase().includes(accountHint))
              )
            : emailAccountConnectors[0];
          if (!matchedConnector) {
            throw new Error(
              `Saved email account "${tc.args.account}" not found. Available: ${emailAccountConnectors
                .map((c) => `${c.label}${c.accountHandle ? ` (${c.accountHandle})` : ''}`)
                .join(', ')}`
            );
          }
          const rawSecret = decryptVaultSecret(
            {
              ciphertext: matchedConnector.ciphertext,
              iv: matchedConnector.iv,
              authTag: matchedConnector.authTag,
            },
            params.ownerUid
          );
          const emailCred = parseEmailPasswordSecret(rawSecret);
          if (!emailCred) {
            throw new Error(`Unable to parse encrypted credentials for email account "${matchedConnector.label}".`);
          }
          if (tc.name === 'email_list_messages') {
            const listRes = await listEmailMessages(emailCred, {
              mailbox: tc.args.mailbox ? String(tc.args.mailbox) : undefined,
              query: tc.args.query ? String(tc.args.query) : undefined,
              unreadOnly: Boolean(tc.args.unreadOnly),
              maxResults: tc.args.maxResults !== undefined ? Number(tc.args.maxResults) : undefined,
            });
            toolOutput = JSON.stringify(listRes);
          } else if (tc.name === 'email_read_message') {
            const readRes = await readEmailMessage(emailCred, {
              mailbox: tc.args.mailbox ? String(tc.args.mailbox) : undefined,
              uid: Number(tc.args.uid),
            });
            toolOutput = JSON.stringify(readRes);
          } else {
            const sendRes = await sendOrDraftEmailMessage(emailCred, {
              action: tc.args.action === 'send' ? 'send' : 'draft',
              to: String(tc.args.to || ''),
              subject: String(tc.args.subject || ''),
              body: String(tc.args.body || ''),
              cc: tc.args.cc ? String(tc.args.cc) : undefined,
            });
            toolOutput = JSON.stringify(sendRes);
          }
        } else if (tc.name === 'workspace_list_accounts') {
          toolOutput = JSON.stringify({
            count: workspaceConnections.length,
            accounts: workspaceConnections.map((c) => ({
              label: c.label,
              email: c.email,
              isPrimary: Boolean(c.isPrimary),
              services: c.scopes.map((s) => s.split('/').pop()),
            })),
          });
        } else if (tc.name === 'drive_list_files') {
          const conn = resolveWorkspaceConnection(
            workspaceConnections,
            tc.args.account ? String(tc.args.account) : undefined,
            'drive'
          );
          const queryParts = ['trashed = false'];
          const restrictFolder = Boolean(tc.args.workspaceFolderOnly) || !hasWorkspaceScope(conn, 'drive.readonly');
          if (restrictFolder && conn.driveFolderId) {
            queryParts.push(`'${conn.driveFolderId.replace(/'/g, '')}' in parents`);
          }
          if (tc.args.query) {
            const safeQ = String(tc.args.query).replace(/'/g, '').slice(0, 80);
            queryParts.push(`name contains '${safeQ}'`);
          }
          const url = new URL('https://www.googleapis.com/drive/v3/files');
          url.searchParams.set('q', queryParts.join(' and '));
          url.searchParams.set('pageSize', '20');
          url.searchParams.set('orderBy', 'modifiedTime desc');
          url.searchParams.set('fields', 'files(id,name,mimeType,modifiedTime,size)');

          const driveRes = await fetch(url.toString(), {
            headers: { Authorization: `Bearer ${conn.accessToken}` },
          });
          const driveData = await driveRes.json();
          if (!driveRes.ok) {
            throw new Error(`Drive list failed (${driveRes.status}): ${JSON.stringify(driveData).slice(0, 200)}`);
          }
          toolOutput = JSON.stringify({ account: conn.email, ...driveData });
        } else if (tc.name === 'drive_read_file') {
          const conn = resolveWorkspaceConnection(
            workspaceConnections,
            tc.args.account ? String(tc.args.account) : undefined,
            'drive'
          );
          const fileId = String(tc.args.fileId || '').replace(/[^a-zA-Z0-9_\-]/g, '');
          if (!fileId) throw new Error('Valid fileId is required.');

          const metaRes = await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType`,
            { headers: { Authorization: `Bearer ${conn.accessToken}` } }
          );
          const metaJson = metaRes.ok
            ? ((await metaRes.json()) as { name?: string; mimeType?: string })
            : {};

          const isGoogleDoc = metaJson.mimeType === 'application/vnd.google-apps.document';
          const isGoogleSheet = metaJson.mimeType === 'application/vnd.google-apps.spreadsheet';
          const readUrl = isGoogleDoc
            ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=text/plain`
            : isGoogleSheet
              ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=text/csv`
              : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;

          const driveRes = await fetch(readUrl, {
            headers: { Authorization: `Bearer ${conn.accessToken}` },
          });
          const content = await driveRes.text();
          if (!driveRes.ok) {
            throw new Error(`Drive read failed (${driveRes.status}): ${content.slice(0, 200)}`);
          }
          toolOutput = JSON.stringify({
            account: conn.email,
            fileId,
            name: metaJson.name,
            mimeType: metaJson.mimeType,
            content: content.slice(0, 8000),
          });
        } else if (tc.name === 'propose_drive_write') {
          const conn = resolveWorkspaceConnection(
            workspaceConnections,
            tc.args.account ? String(tc.args.account) : undefined,
            'drive'
          );
          const action: PendingDriveAction = {
            id: `drive_act_${Date.now()}_${pendingDriveActions.length + 1}`,
            action: tc.args.existingFileId ? 'update_file' : 'create_file',
            fileName: String(tc.args.fileName || 'loom-artifact.md').slice(0, 140),
            mimeType: String(tc.args.mimeType || 'text/markdown').slice(0, 80),
            content: String(tc.args.content || '').slice(0, 30000),
            existingFileId: tc.args.existingFileId ? String(tc.args.existingFileId) : undefined,
            targetAccountEmail: conn.email,
            reason: String(tc.args.reason || 'Save agent artifact to Google Drive').slice(0, 300),
          };
          pendingDriveActions.push(action);
          toolOutput = JSON.stringify({
            ok: true,
            status: 'awaiting_user_confirmation',
            targetAccount: conn.email,
            message: `Queued Google Drive write for "${action.fileName}" on ${conn.email}. Inform the user to click Confirm to write to Google Drive.`,
          });
        } else if (tc.name === 'gmail_search_messages') {
          const conn = resolveWorkspaceConnection(
            workspaceConnections,
            tc.args.account ? String(tc.args.account) : undefined,
            'gmail.readonly'
          );
          const q = String(tc.args.query || '').trim();
          const maxResults = Math.min(10, Math.max(1, Number(tc.args.maxResults) || 5));
          const listUrl = new URL('https://gmail.googleapis.com/gmail/v1/users/me/messages');
          if (q) listUrl.searchParams.set('q', q);
          listUrl.searchParams.set('maxResults', String(maxResults));

          const listRes = await fetch(listUrl.toString(), {
            headers: { Authorization: `Bearer ${conn.accessToken}` },
          });
          const listData = (await listRes.json()) as { messages?: Array<{ id: string }>; error?: unknown };
          if (!listRes.ok) {
            throw new Error(`Gmail search failed (${listRes.status}): ${JSON.stringify(listData).slice(0, 200)}`);
          }

          const ids = (listData.messages || []).slice(0, maxResults);
          const summaries = await Promise.all(
            ids.map(async ({ id }) => {
              const msgRes = await fetch(
                `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Date`,
                { headers: { Authorization: `Bearer ${conn.accessToken}` } }
              );
              if (!msgRes.ok) return { id, error: `HTTP ${msgRes.status}` };
              const msgJson = (await msgRes.json()) as {
                id: string;
                snippet?: string;
                payload?: { headers?: Array<{ name: string; value: string }> };
              };
              const hdrs: Record<string, string> = {};
              for (const h of msgJson.payload?.headers || []) {
                hdrs[h.name.toLowerCase()] = h.value;
              }
              return {
                id: msgJson.id,
                subject: hdrs.subject || '(No subject)',
                from: hdrs.from || '',
                to: hdrs.to || '',
                date: hdrs.date || '',
                snippet: msgJson.snippet || '',
              };
            })
          );
          toolOutput = JSON.stringify({ account: conn.email, count: summaries.length, messages: summaries });
        } else if (tc.name === 'propose_gmail_draft') {
          const conn = resolveWorkspaceConnection(
            workspaceConnections,
            tc.args.account ? String(tc.args.account) : undefined,
            'gmail.compose'
          );
          const to = String(tc.args.to || '').trim().slice(0, 200);
          const subject = String(tc.args.subject || '').trim().slice(0, 240);
          const body = String(tc.args.body || '').slice(0, 15000);
          const act: PendingWorkspaceAction = {
            id: `ws_act_${Date.now()}_${pendingWorkspaceActions.length + 1}`,
            service: 'gmail',
            action: 'create_gmail_draft',
            targetAccountEmail: conn.email,
            title: `Create Gmail draft to ${to}`,
            summary: `Subject: ${subject}`,
            payloadJson: JSON.stringify({ to, subject, body }, null, 2),
          };
          pendingWorkspaceActions.push(act);
          toolOutput = JSON.stringify({
            ok: true,
            status: 'awaiting_user_confirmation',
            targetAccount: conn.email,
            message: `Queued Gmail draft creation for "${conn.email}". Ask the user to confirm in the UI before saving.`,
          });
        } else if (tc.name === 'calendar_list_events') {
          const conn = resolveWorkspaceConnection(
            workspaceConnections,
            tc.args.account ? String(tc.args.account) : undefined,
            'calendar'
          );
          const maxResults = Math.min(30, Math.max(1, Number(tc.args.maxResults) || 15));
          const url = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events');
          url.searchParams.set('singleEvents', 'true');
          url.searchParams.set('orderBy', 'startTime');
          url.searchParams.set('maxResults', String(maxResults));
          url.searchParams.set('timeMin', String(tc.args.timeMin || new Date().toISOString()));
          if (tc.args.timeMax) url.searchParams.set('timeMax', String(tc.args.timeMax));
          if (tc.args.query) url.searchParams.set('q', String(tc.args.query).slice(0, 120));

          const calRes = await fetch(url.toString(), {
            headers: { Authorization: `Bearer ${conn.accessToken}` },
          });
          const calData = (await calRes.json()) as { items?: Array<Record<string, unknown>> };
          if (!calRes.ok) {
            throw new Error(`Calendar list failed (${calRes.status}): ${JSON.stringify(calData).slice(0, 200)}`);
          }
          const events = (calData.items || []).map((ev) => ({
            id: ev.id,
            summary: ev.summary,
            start: ev.start,
            end: ev.end,
            location: ev.location,
            status: ev.status,
          }));
          toolOutput = JSON.stringify({ account: conn.email, count: events.length, events });
        } else if (tc.name === 'propose_calendar_event') {
          const conn = resolveWorkspaceConnection(
            workspaceConnections,
            tc.args.account ? String(tc.args.account) : undefined,
            'calendar'
          );
          const summary = String(tc.args.summary || 'New Event').slice(0, 200);
          const startIso = String(tc.args.startIso || '').trim();
          const endIso = String(tc.args.endIso || '').trim();
          const description = tc.args.description ? String(tc.args.description).slice(0, 4000) : undefined;
          const location = tc.args.location ? String(tc.args.location).slice(0, 240) : undefined;
          const attendees = Array.isArray(tc.args.attendees)
            ? tc.args.attendees.map((a) => String(a).trim()).filter(Boolean).slice(0, 20)
            : undefined;

          const act: PendingWorkspaceAction = {
            id: `ws_act_${Date.now()}_${pendingWorkspaceActions.length + 1}`,
            service: 'calendar',
            action: 'create_calendar_event',
            targetAccountEmail: conn.email,
            title: `Create Calendar event "${summary}"`,
            summary: `${startIso} → ${endIso} (${conn.email})`,
            payloadJson: JSON.stringify(
              { summary, startIso, endIso, description, location, attendees },
              null,
              2
            ),
          };
          pendingWorkspaceActions.push(act);
          toolOutput = JSON.stringify({
            ok: true,
            status: 'awaiting_user_confirmation',
            targetAccount: conn.email,
            message: `Queued Calendar event creation on ${conn.email}. Ask the user to confirm before creating.`,
          });
        } else if (tc.name === 'docs_read_document') {
          const conn = resolveWorkspaceConnection(
            workspaceConnections,
            tc.args.account ? String(tc.args.account) : undefined,
            'documents'
          );
          const docId = String(tc.args.documentId || '').replace(/[^a-zA-Z0-9_\-]/g, '');
          if (!docId) throw new Error('Valid documentId is required.');
          const docRes = await fetch(`https://docs.googleapis.com/v1/documents/${encodeURIComponent(docId)}`, {
            headers: { Authorization: `Bearer ${conn.accessToken}` },
          });
          const docData = (await docRes.json()) as {
            title?: string;
            body?: { content?: Array<{ paragraph?: { elements?: Array<{ textRun?: { content?: string } }> } }> };
          };
          if (!docRes.ok) {
            throw new Error(`Docs read failed (${docRes.status}): ${JSON.stringify(docData).slice(0, 200)}`);
          }
          const lines: string[] = [];
          for (const block of docData.body?.content || []) {
            if (block.paragraph?.elements) {
              const line = block.paragraph.elements.map((e) => e.textRun?.content || '').join('');
              if (line) lines.push(line);
            }
          }
          toolOutput = JSON.stringify({
            account: conn.email,
            documentId: docId,
            title: docData.title || '',
            content: lines.join('').slice(0, 10000),
          });
        } else if (tc.name === 'sheets_read_values') {
          const conn = resolveWorkspaceConnection(
            workspaceConnections,
            tc.args.account ? String(tc.args.account) : undefined,
            'spreadsheets'
          );
          const sheetId = String(tc.args.spreadsheetId || '').replace(/[^a-zA-Z0-9_\-]/g, '');
          if (!sheetId) throw new Error('Valid spreadsheetId is required.');
          const metaRes = await fetch(
            `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}?fields=properties.title,sheets.properties.title`,
            { headers: { Authorization: `Bearer ${conn.accessToken}` } }
          );
          const metaData = (await metaRes.json()) as {
            properties?: { title?: string };
            sheets?: Array<{ properties?: { title?: string } }>;
          };
          if (!metaRes.ok) {
            throw new Error(`Sheets metadata failed (${metaRes.status}): ${JSON.stringify(metaData).slice(0, 200)}`);
          }
          const sheetTitles = (metaData.sheets || []).map((s) => s.properties?.title || 'Sheet1');
          const targetRange = String(tc.args.range || `${sheetTitles[0] || 'Sheet1'}!A1:Z50`);
          const valRes = await fetch(
            `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(targetRange)}`,
            { headers: { Authorization: `Bearer ${conn.accessToken}` } }
          );
          const valData = await valRes.json();
          if (!valRes.ok) {
            throw new Error(`Sheets values failed (${valRes.status}): ${JSON.stringify(valData).slice(0, 200)}`);
          }
          toolOutput = JSON.stringify({
            account: conn.email,
            title: metaData.properties?.title || '',
            sheets: sheetTitles,
            valuesData: valData,
          });
        } else if (tc.name === 'computer_ls') {
          if (!virtualComputer) throw new Error('Agent computer is not enabled for this agent.');
          const res = virtualComputer.listEntries(
            tc.args.path ? String(tc.args.path) : undefined
          );
          toolOutput = JSON.stringify(res);
        } else if (tc.name === 'computer_read_file') {
          if (!virtualComputer) throw new Error('Agent computer is not enabled for this agent.');
          const file = virtualComputer.readFile(String(tc.args.path || ''));
          toolOutput = JSON.stringify(file);
        } else if (tc.name === 'computer_write_file') {
          if (!virtualComputer) throw new Error('Agent computer is not enabled for this agent.');
          const written = virtualComputer.writeFile(
            String(tc.args.path || ''),
            String(tc.args.content || ''),
            undefined,
            tc.args.executable !== undefined ? Boolean(tc.args.executable) : undefined
          );
          toolOutput = JSON.stringify({
            ok: true,
            path: written.path,
            size: written.content.length,
            mimeType: written.mimeType,
            executable: written.executable,
          });
        } else if (tc.name === 'computer_delete_file') {
          if (!virtualComputer) throw new Error('Agent computer is not enabled for this agent.');
          const deleted = virtualComputer.deleteFile(String(tc.args.path || ''));
          toolOutput = JSON.stringify(deleted);
        } else if (tc.name === 'computer_terminal') {
          if (!virtualComputer) throw new Error('Agent computer is not enabled for this agent.');
          const termRes = await virtualComputer.runTerminalCommand(String(tc.args.command || ''));
          toolOutput = JSON.stringify(termRes);
        } else {
          toolOutput = JSON.stringify({ error: `Unknown tool: ${tc.name}` });
        }
      } catch (err) {
        toolOutput = JSON.stringify({
          error: err instanceof Error ? err.message : 'Tool execution error',
        });
      }

      steps.push({
        index: steps.length + 1,
        kind: 'tool_result',
        toolName: tc.name,
        summary: toolOutput.slice(0, 240),
        payload: toolOutput.slice(0, 1200),
        durationMs: Date.now() - toolStart,
      });

      messages.push({
        role: 'tool',
        content: toolOutput,
        toolCallId: tc.id,
        toolName: tc.name,
      });

      if (params.llmConfig.provider === 'gemini') {
        geminiToolResponseParts.push({
          functionResponse: {
            ...(tc.nativeId ? { id: tc.nativeId } : {}),
            name: tc.name,
            response: { result: toolOutput },
          },
        });
      }
    }

    if (params.llmConfig.provider === 'gemini' && geminiToolResponseParts.length > 0) {
      geminiHistory.push({
        role: 'user',
        parts: geminiToolResponseParts,
      });
    }
  }

  // If the agent spent all tool-calling turns without emitting a final text answer, force a final
  // no-tools synthesis turn so the gathered tool results are still presented clearly to the user.
  if (!finalResponse) {
    try {
      const synthStart = Date.now();
      const synthInstruction =
        'Tool-calling iteration limit reached. Do NOT request more tools. Synthesize a clear, direct final response for the user using all tool outcomes gathered above (and clearly state any errors encountered).';
      messages.push({ role: 'user', content: synthInstruction });
      if (params.llmConfig.provider === 'gemini') {
        geminiHistory.push({ role: 'user', parts: [{ text: synthInstruction }] });
      }
      const finalTurn = await runLlmTurn({
        config: params.llmConfig,
        systemInstruction,
        messages,
        geminiHistory: params.llmConfig.provider === 'gemini' ? geminiHistory : undefined,
        tools: [],
      });
      if (finalTurn.text?.trim()) {
        finalResponse = finalTurn.text.trim();
        steps.push({
          index: steps.length + 1,
          kind: 'final',
          summary: 'Synthesized final summary after reaching max tool iterations',
          durationMs: Date.now() - synthStart,
        });
      }
    } catch {
      // Fall through to trace summary fallback if synthesis call fails
    }
  }

  if (!finalResponse) {
    finalResponse = 'Agent completed maximum reasoning iterations. Review the execution trace for tool outcomes.';
  }

  return {
    response: finalResponse,
    steps,
    newMemories,
    skillMutations,
    pendingDriveActions,
    pendingWorkspaceActions,
    computerMutations: virtualComputer ? virtualComputer.getMutations() : [],
    usedSkillIds: Array.from(usedSkillIds),
    durationMs: Date.now() - startTime,
  };
}
