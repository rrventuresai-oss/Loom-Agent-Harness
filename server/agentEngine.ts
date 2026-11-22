import vm from 'vm';
import {
  ProviderRuntimeConfig,
  UnifiedMessage,
  UnifiedToolDefinition,
  runLlmTurn,
} from './llmProviders.ts';
import { validateOutboundUrl } from './ssrf.ts';
import { decryptVaultSecret } from './vaultCrypto.ts';

export interface AgentMemoryContext {
  id: string;
  title: string;
  content: string;
  category: 'fact' | 'preference' | 'procedure' | 'project' | 'reflection';
  importance: number;
  tags: string[];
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
  authMethod: 'api_key' | 'oauth_login' | 'session_token' | 'webhook';
  baseUrl: string;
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
  reason: string;
}

export interface AgentRunResult {
  response: string;
  steps: AgentTraceStep[];
  newMemories: NewMemoryMutation[];
  skillMutations: SkillMutation[];
  pendingDriveActions: PendingDriveAction[];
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

  if (connector.authMethod === 'webhook') {
    // Webhook URL itself may be the secret or baseUrl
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

function buildCoreTools(hasDriveToken: boolean, hasConnectors: boolean): UnifiedToolDefinition[] {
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

  if (hasConnectors) {
    tools.push({
      name: 'call_connector',
      description:
        'Invoke an authenticated external tool connector stored in the Vault (e.g., GitHub, Slack, Notion, Linear, or custom REST API). Credentials are injected securely on the server.',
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

  if (hasDriveToken) {
    tools.push(
      {
        name: 'drive_list_files',
        description: 'List files inside the user Google Drive Loom Agent Workspace.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Optional filename substring filter' },
          },
        },
      },
      {
        name: 'drive_read_file',
        description: 'Read text/JSON content of a specific file in Google Drive by fileId.',
        parameters: {
          type: 'object',
          properties: {
            fileId: { type: 'string', description: 'Google Drive file ID returned by drive_list_files' },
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
            reason: { type: 'string', description: 'Plain-language summary of why this file should be saved' },
          },
          required: ['fileName', 'content', 'reason'],
        },
      }
    );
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
  enableMemory: boolean;
  enableSelfImprove: boolean;
  googleDriveToken?: string;
  driveFolderId?: string;
}): Promise<AgentRunResult> {
  const startTime = Date.now();
  const steps: AgentTraceStep[] = [];
  const newMemories: NewMemoryMutation[] = [];
  const skillMutations: SkillMutation[] = [];
  const pendingDriveActions: PendingDriveAction[] = [];
  const usedSkillIds = new Set<string>();

  const workingMemories = [...params.memories];
  const workingSkills = [...params.skills];
  const toolConnectors = params.connectors.filter((c) => c.category === 'tool');

  const memoryBlock =
    params.enableMemory && workingMemories.length > 0
      ? workingMemories
          .slice(0, 20)
          .map((m) => `- [${m.category} | P${m.importance}] ${m.title}: ${m.content.slice(0, 350)}`)
          .join('\n')
      : 'No persistent memories loaded yet.';

  const activeSkills = workingSkills.filter((s) => s.enabled);
  const skillBlock =
    activeSkills.length > 0
      ? activeSkills
          .map(
            (s) =>
              `- slug="${s.slug}" (v${s.version}, ${s.kind}): ${s.description} | params: [${s.inputParams.join(', ')}]`
          )
          .join('\n')
      : 'No custom skills created yet. You can create new reusable skills with create_skill.';

  const connectorBlock =
    toolConnectors.length > 0
      ? toolConnectors.map((c) => `- "${c.label}" (provider=${c.provider}, baseUrl=${c.baseUrl})`).join('\n')
      : 'No external REST/OAuth tool connectors active.';

  const systemInstruction = `You are Loom, a modular, autonomous, self-improving AI agent running inside the user's private workspace.
Active LLM engine: ${params.llmConfig.provider} / ${params.llmConfig.model}.

Capabilities & Behavior:
1. You have Persistent Long-Term Memory (${params.enableMemory ? 'ENABLED' : 'PAUSED'}). Whenever the user shares preferences, project facts, decisions, or reusable lessons, proactively call save_memory.
2. You have a Self-Improving Skill Forge (${params.enableSelfImprove ? 'ENABLED' : 'PAUSED'}). When asked to learn a new workflow/tool or when a reusable pattern emerges, call create_skill (or improve_skill to upgrade an existing skill) and then test or use it via run_skill.
3. ${params.googleDriveToken ? 'Google Drive workspace storage is CONNECTED. You can list/read files with drive_list_files and drive_read_file, and propose saving artifacts via propose_drive_write (the user will confirm before writing).' : 'Google Drive is not currently connected for this session; storage defaults to Firebase Firestore.'}
4. Be direct, thorough, and grounded in actual tool outputs. Never fabricate tool results.

--- PERSISTENT MEMORY SNAPSHOT ---
${memoryBlock}

--- ACTIVE SKILL FORGE ---
${skillBlock}

--- CONNECTED EXTERNAL TOOLS ---
${connectorBlock}`;

  const allTools = buildCoreTools(Boolean(params.googleDriveToken), toolConnectors.length > 0).filter((t) => {
    if (!params.enableMemory && (t.name === 'save_memory' || t.name === 'recall_memory')) return false;
    if (!params.enableSelfImprove && (t.name === 'create_skill' || t.name === 'improve_skill')) return false;
    return true;
  });

  const messages: UnifiedMessage[] = [
    ...params.conversationHistory.slice(-8).map((m) => ({
      role: m.role,
      content: m.content,
    })),
    { role: 'user', content: params.prompt },
  ];

  // Maintain native Gemini Content history when using Gemini so thought signatures & functionCall IDs stay intact.
  const geminiHistory: Array<Record<string, unknown>> = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  const MAX_TURNS = 6;
  let finalResponse = '';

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
          };
          newMemories.push(mutation);
          workingMemories.unshift({ id: `pending_${newMemories.length}`, ...mutation });
          toolOutput = JSON.stringify({ ok: true, saved: title, category, importance });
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
        } else if (tc.name === 'call_connector') {
          const labelQuery = String(tc.args.connectorLabel || '').toLowerCase();
          const connector = toolConnectors.find(
            (c) => c.label.toLowerCase() === labelQuery || c.provider.toLowerCase() === labelQuery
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
        } else if (tc.name === 'drive_list_files') {
          if (!params.googleDriveToken) {
            throw new Error('Google Drive is not connected.');
          }
          const queryParts = ['trashed = false'];
          if (params.driveFolderId) {
            queryParts.push(`'${params.driveFolderId.replace(/'/g, '')}' in parents`);
          }
          if (tc.args.query) {
            const safeQ = String(tc.args.query).replace(/'/g, '').slice(0, 80);
            queryParts.push(`name contains '${safeQ}'`);
          }
          const url = new URL('https://www.googleapis.com/drive/v3/files');
          url.searchParams.set('q', queryParts.join(' and '));
          url.searchParams.set('pageSize', '20');
          url.searchParams.set('fields', 'files(id,name,mimeType,modifiedTime,size)');

          const driveRes = await fetch(url.toString(), {
            headers: { Authorization: `Bearer ${params.googleDriveToken}` },
          });
          const driveData = await driveRes.json();
          if (!driveRes.ok) {
            throw new Error(`Drive list failed (${driveRes.status}): ${JSON.stringify(driveData).slice(0, 200)}`);
          }
          toolOutput = JSON.stringify(driveData);
        } else if (tc.name === 'drive_read_file') {
          if (!params.googleDriveToken) {
            throw new Error('Google Drive is not connected.');
          }
          const fileId = String(tc.args.fileId || '').replace(/[^a-zA-Z0-9_\-]/g, '');
          if (!fileId) throw new Error('Valid fileId is required.');
          const driveRes = await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
            {
              headers: { Authorization: `Bearer ${params.googleDriveToken}` },
            }
          );
          const content = await driveRes.text();
          if (!driveRes.ok) {
            throw new Error(`Drive read failed (${driveRes.status}): ${content.slice(0, 200)}`);
          }
          toolOutput = JSON.stringify({ fileId, content: content.slice(0, 6000) });
        } else if (tc.name === 'propose_drive_write') {
          const action: PendingDriveAction = {
            id: `drive_act_${Date.now()}_${pendingDriveActions.length + 1}`,
            action: tc.args.existingFileId ? 'update_file' : 'create_file',
            fileName: String(tc.args.fileName || 'loom-artifact.md').slice(0, 140),
            mimeType: String(tc.args.mimeType || 'text/markdown').slice(0, 80),
            content: String(tc.args.content || '').slice(0, 30000),
            existingFileId: tc.args.existingFileId ? String(tc.args.existingFileId) : undefined,
            reason: String(tc.args.reason || 'Save agent artifact to Google Drive').slice(0, 300),
          };
          pendingDriveActions.push(action);
          toolOutput = JSON.stringify({
            ok: true,
            status: 'awaiting_user_confirmation',
            message: `Queued Google Drive write for "${action.fileName}". Inform the user to click Confirm to write to Google Drive.`,
          });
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
            id: tc.id,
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

  if (!finalResponse) {
    finalResponse = 'Agent completed maximum reasoning iterations. Review the execution trace for tool outcomes.';
  }

  return {
    response: finalResponse,
    steps,
    newMemories,
    skillMutations,
    pendingDriveActions,
    usedSkillIds: Array.from(usedSkillIds),
    durationMs: Date.now() - startTime,
  };
}
