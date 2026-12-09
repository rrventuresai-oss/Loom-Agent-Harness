import crypto from 'crypto';
import { type VirtualComputerFile } from './agentComputer.ts';
import {
  type AgentTraceStep,
  type NewMemoryMutation,
  type SkillMutation,
  executeSkillImplementation,
  runAgentLoop,
} from './agentEngine.ts';
import {
  PROVIDER_DEFAULTS,
  type ProviderId,
  type ProviderRuntimeConfig,
  runLlmTurn,
} from './llmProviders.ts';
import {
  loadEncryptedRuntimeState,
  saveEncryptedRuntimeState,
  stripEphemeralOAuthTokens,
} from './runtimeStateStore.ts';
import {
  type SyncedAgentEntry,
  type SyncedVaultLlmEntry,
  type TelegramContextSnapshot,
  sendTelegramNotificationToOwner,
} from './telegramBridge.ts';
import { decryptVaultSecret } from './vaultCrypto.ts';

export interface SyncedWorkflowStep {
  id: string;
  title: string;
  type: 'llm' | 'skill';
  provider: string;
  model: string;
  vaultEntryId?: string;
  skillId?: string;
  promptTemplate: string;
}

export interface SyncedWorkflowEntry {
  id: string;
  name: string;
  description: string;
  steps: SyncedWorkflowStep[];
  runCount: number;
}

export interface SchedulerContextSnapshot extends TelegramContextSnapshot {
  workflows: SyncedWorkflowEntry[];
}

export interface SyncedScheduledTask {
  id: string;
  name: string;
  description: string;
  scheduleType: 'cron' | 'interval' | 'once';
  cronExpression: string;
  intervalMinutes?: number;
  timezone: string;
  targetType: 'agent_prompt' | 'workflow';
  projectId?: string;
  agentId?: string;
  workflowId?: string;
  prompt: string;
  notifyTelegram: boolean;
  enabled: boolean;
  runCount: number;
  lastStatus: 'idle' | 'running' | 'completed' | 'failed';
  lastRunAt?: string;
  nextRunAt?: string;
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
  run?: {
    title: string;
    projectId?: string;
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

interface UserSchedulerState {
  ownerUid: string;
  tasks: Map<string, SyncedScheduledTask>;
  inFlightTaskIds: Set<string>;
  context: SchedulerContextSnapshot;
  recentLogs: SchedulerActivityLogItem[];
  pendingEvents: SchedulerSyncEvent[];
}

export interface CronValidationResult {
  valid: boolean;
  normalizedExpression: string;
  timezone: string;
  humanSummary: string;
  nextRuns: string[];
  error?: string;
}

interface ParsedCronField {
  values: Set<number>;
  isWildcard: boolean;
}

interface ParsedCronSpec {
  normalized: string;
  minute: ParsedCronField;
  hour: ParsedCronField;
  dom: ParsedCronField;
  month: ParsedCronField;
  dow: ParsedCronField;
}

const MONTH_ALIASES: Record<string, number> = {
  JAN: 1,
  FEB: 2,
  MAR: 3,
  APR: 4,
  MAY: 5,
  JUN: 6,
  JUL: 7,
  AUG: 8,
  SEP: 9,
  OCT: 10,
  NOV: 11,
  DEC: 12,
};

const DOW_ALIASES: Record<string, number> = {
  SUN: 0,
  MON: 1,
  TUE: 2,
  WED: 3,
  THU: 4,
  FRI: 5,
  SAT: 6,
};

const CRON_MACROS: Record<string, string> = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *',
};

const MAX_MONTH_DAYS: Record<number, number> = {
  1: 31,
  2: 29,
  3: 31,
  4: 30,
  5: 31,
  6: 30,
  7: 31,
  8: 31,
  9: 30,
  10: 31,
  11: 30,
  12: 31,
};

interface PersistedSchedulerStateRecord {
  ownerUid: string;
  tasks: SyncedScheduledTask[];
  context: SchedulerContextSnapshot;
}

const SCHEDULER_STATE_FILE = 'scheduler-state.enc.json';

const userStates = new Map<string, UserSchedulerState>();
let tickerHandle: ReturnType<typeof setInterval> | null = null;

function persistSchedulerStates(): void {
  const records: PersistedSchedulerStateRecord[] = [];
  for (const state of userStates.values()) {
    records.push({
      ownerUid: state.ownerUid,
      tasks: Array.from(state.tasks.values()),
      context: stripEphemeralOAuthTokens(state.context),
    });
  }
  saveEncryptedRuntimeState(SCHEDULER_STATE_FILE, records);
}

function parseFieldAtom(
  token: string,
  min: number,
  max: number,
  aliases?: Record<string, number>,
  normalizeZeroSeven?: boolean
): number {
  const upper = token.trim().toUpperCase();
  let num: number;
  if (aliases && upper in aliases) {
    num = aliases[upper];
  } else {
    if (!/^\d+$/.test(upper)) {
      throw new Error(`Invalid cron token "${token}".`);
    }
    num = Number.parseInt(upper, 10);
  }
  if (normalizeZeroSeven && num === 7) {
    num = 0;
  }
  if (num < min || num > (normalizeZeroSeven ? 7 : max)) {
    throw new Error(`Cron value "${token}" is outside allowed range (${min}-${max}).`);
  }
  return num;
}

function parseCronField(
  raw: string,
  min: number,
  max: number,
  aliases?: Record<string, number>,
  normalizeZeroSeven?: boolean
): ParsedCronField {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Empty cron field.');
  }

  const values = new Set<number>();
  const isWildcard = trimmed === '*';

  for (const part of trimmed.split(',')) {
    const cleanPart = part.trim();
    if (!cleanPart) {
      throw new Error(`Invalid list segment in "${raw}".`);
    }

    const slashParts = cleanPart.split('/');
    if (slashParts.length > 2) {
      throw new Error(`Invalid step syntax in "${cleanPart}".`);
    }

    const base = slashParts[0];
    let step = 1;
    if (slashParts.length === 2) {
      if (!/^\d+$/.test(slashParts[1])) {
        throw new Error(`Invalid step value "${slashParts[1]}".`);
      }
      step = Number.parseInt(slashParts[1], 10);
      if (step <= 0) {
        throw new Error(`Cron step must be >= 1 in "${cleanPart}".`);
      }
    }

    if (base === '*') {
      for (let v = min; v <= max; v += step) {
        values.add(v);
      }
      continue;
    }

    const rangeParts = base.split('-');
    if (rangeParts.length === 1) {
      const start = parseFieldAtom(base, min, max, aliases, normalizeZeroSeven);
      if (slashParts.length === 2) {
        for (let v = start; v <= max; v += step) {
          values.add(v);
        }
      } else {
        values.add(start);
      }
      continue;
    }

    if (rangeParts.length === 2) {
      const start = parseFieldAtom(rangeParts[0], min, max, aliases, normalizeZeroSeven);
      let end = parseFieldAtom(rangeParts[1], min, max, aliases, normalizeZeroSeven);
      if (normalizeZeroSeven && rangeParts[1].trim() === '7') {
        end = 6;
      }
      if (start > end) {
        throw new Error(`Cron range "${base}" has start > end.`);
      }
      for (let v = start; v <= end; v += step) {
        values.add(v);
      }
      continue;
    }

    throw new Error(`Invalid range syntax "${base}".`);
  }

  if (values.size === 0) {
    throw new Error(`Cron field "${raw}" matched no values.`);
  }

  return { values, isWildcard };
}

export function parseCronExpression(rawExpression: string): ParsedCronSpec {
  const trimmed = (rawExpression || '').trim();
  if (!trimmed) {
    throw new Error('Cron expression is required (5 fields: minute hour day month weekday).');
  }

  const macro = CRON_MACROS[trimmed.toLowerCase()];
  const normalized = (macro || trimmed).replace(/\s+/g, ' ');
  const parts = normalized.split(' ');
  if (parts.length !== 5) {
    throw new Error(
      `Expected 5 cron fields (minute hour day-of-month month day-of-week), got ${parts.length}.`
    );
  }

  const minute = parseCronField(parts[0], 0, 59);
  const hour = parseCronField(parts[1], 0, 23);
  const dom = parseCronField(parts[2], 1, 31);
  const month = parseCronField(parts[3], 1, 12, MONTH_ALIASES);
  const dow = parseCronField(parts[4], 0, 6, DOW_ALIASES, true);

  // Guard against impossible calendar combinations such as "0 0 31 2 *" when DOW is unrestricted
  if (!dom.isWildcard && dow.isWildcard) {
    let hasValidCalendarDay = false;
    for (const m of month.values) {
      const maxDays = MAX_MONTH_DAYS[m] || 31;
      for (const d of dom.values) {
        if (d <= maxDays) {
          hasValidCalendarDay = true;
          break;
        }
      }
      if (hasValidCalendarDay) break;
    }
    if (!hasValidCalendarDay) {
      throw new Error('No valid calendar date exists for the specified month and day-of-month.');
    }
  }

  return { normalized, minute, hour, dom, month, dow };
}

export function assertValidTimezone(timezone: string): string {
  const tz = (timezone || 'UTC').trim() || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    throw new Error(`Invalid IANA timezone "${tz}". Example: America/New_York or UTC.`);
  }
}

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function getWallClockFormatter(timezone: string): Intl.DateTimeFormat {
  let fmt = dtfCache.get(timezone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    dtfCache.set(timezone, fmt);
  }
  return fmt;
}

const SHORT_WEEKDAY_TO_NUM: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function getZonedWallParts(
  fmt: Intl.DateTimeFormat,
  date: Date
): { month: number; day: number; hour: number; minute: number; weekday: number } {
  // Format looks like: "Tue, 04/15/2026, 09:30" or "04/15/2026, Tue, 09:30" depending on ICU
  // Using formatToParts only on formatted chunks when needed would be slower; instead inspect parts cleanly
  const formatted = fmt.format(date);
  // Node ICU 'en-US' with weekday:'short', month:'2-digit', day:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit', hourCycle:'h23'
  // produces: "Wed, 11/23/2026, 04:17"
  const match = formatted.match(/^([A-Za-z]{3}),\s*(\d{2})\/(\d{2})\/\d{4},\s*(\d{2}):(\d{2})$/);
  if (match) {
    const weekday = SHORT_WEEKDAY_TO_NUM[match[1]] ?? 0;
    const month = Number.parseInt(match[2], 10);
    const day = Number.parseInt(match[3], 10);
    const rawHour = Number.parseInt(match[4], 10);
    const hour = rawHour === 24 ? 0 : rawHour;
    const minute = Number.parseInt(match[5], 10);
    return { month, day, hour, minute, weekday };
  }

  const parts = fmt.formatToParts(date);
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let weekday = 0;
  for (const p of parts) {
    if (p.type === 'month') month = Number.parseInt(p.value, 10);
    else if (p.type === 'day') day = Number.parseInt(p.value, 10);
    else if (p.type === 'hour') {
      const h = Number.parseInt(p.value, 10);
      hour = h === 24 ? 0 : h;
    } else if (p.type === 'minute') minute = Number.parseInt(p.value, 10);
    else if (p.type === 'weekday') weekday = SHORT_WEEKDAY_TO_NUM[p.value.slice(0, 3)] ?? 0;
  }
  return { month, day, hour, minute, weekday };
}

function matchesCron(
  spec: ParsedCronSpec,
  parts: { month: number; day: number; hour: number; minute: number; weekday: number }
): boolean {
  if (!spec.month.values.has(parts.month)) return false;
  if (!spec.hour.values.has(parts.hour)) return false;
  if (!spec.minute.values.has(parts.minute)) return false;

  const domMatch = spec.dom.values.has(parts.day);
  const dowMatch = spec.dow.values.has(parts.weekday);
  if (!spec.dom.isWildcard && !spec.dow.isWildcard) {
    return domMatch || dowMatch;
  }
  return domMatch && dowMatch;
}

export function findNextCronRuns(
  expression: string,
  timezone = 'UTC',
  count = 3,
  afterDate = new Date()
): string[] {
  const spec = parseCronExpression(expression);
  const tz = assertValidTimezone(timezone);
  const fmt = getWallClockFormatter(tz);

  // Start at the next whole minute boundary strictly after afterDate
  let cursorMs = Math.ceil((afterDate.getTime() + 1) / 60_000) * 60_000;
  const maxMs = cursorMs + 366 * 24 * 60 * 60_000;
  const results: string[] = [];

  while (cursorMs <= maxMs && results.length < count) {
    const parts = getZonedWallParts(fmt, new Date(cursorMs));

    // Coarse skips to keep sparse schedules (e.g. yearly/monthly) near-instant
    if (!spec.month.values.has(parts.month)) {
      cursorMs += 12 * 60 * 60_000;
      continue;
    }
    const dayValid =
      !spec.dom.isWildcard && !spec.dow.isWildcard
        ? spec.dom.values.has(parts.day) || spec.dow.values.has(parts.weekday)
        : spec.dom.values.has(parts.day) && spec.dow.values.has(parts.weekday);
    if (!dayValid) {
      // Advance by 60m unless approaching midnight, preserving DST correctness
      cursorMs += parts.hour < 22 ? 60 * 60_000 : 15 * 60_000;
      continue;
    }

    if (matchesCron(spec, parts)) {
      results.push(new Date(cursorMs).toISOString());
    }
    cursorMs += 60_000;
  }

  return results;
}

export function describeCronExpression(expression: string): string {
  const norm = parseCronExpression(expression).normalized;
  const [m, h, dom, mon, dow] = norm.split(' ');
  if (norm === '* * * * *') return 'Every minute';
  const stepMin = m.match(/^\*\/(\d+)$/);
  if (stepMin && h === '*' && dom === '*' && mon === '*' && dow === '*') {
    return `Every ${stepMin[1]} minutes`;
  }
  const stepHour = h.match(/^\*\/(\d+)$/);
  if (/^\d+$/.test(m) && stepHour && dom === '*' && mon === '*' && dow === '*') {
    return `Every ${stepHour[1]} hours at :${m.padStart(2, '0')}`;
  }
  if (/^\d+$/.test(m) && h === '*' && dom === '*' && mon === '*' && dow === '*') {
    return `Hourly at :${m.padStart(2, '0')}`;
  }
  if (/^\d+$/.test(m) && /^\d+$/.test(h) && dom === '*' && mon === '*') {
    const timeStr = `${h.padStart(2, '0')}:${m.padStart(2, '0')}`;
    if (dow === '*') return `Daily at ${timeStr}`;
    if (dow === '1-5' || dow.toUpperCase() === 'MON-FRI') return `Weekdays at ${timeStr}`;
    if (dow === '0,6' || dow === '6,0') return `Weekends at ${timeStr}`;
    return `At ${timeStr} on weekday (${dow})`;
  }
  if (/^\d+$/.test(m) && /^\d+$/.test(h) && /^\d+$/.test(dom) && mon === '*' && dow === '*') {
    return `Monthly on day ${dom} at ${h.padStart(2, '0')}:${m.padStart(2, '0')}`;
  }
  return `Cron schedule (${norm})`;
}

export function validateCronExpression(
  expression: string,
  timezone = 'UTC',
  previewCount = 3
): CronValidationResult {
  try {
    const spec = parseCronExpression(expression);
    const tz = assertValidTimezone(timezone);
    const nextRuns = findNextCronRuns(spec.normalized, tz, previewCount);
    if (nextRuns.length === 0) {
      return {
        valid: false,
        normalizedExpression: spec.normalized,
        timezone: tz,
        humanSummary: 'No upcoming run within 1 year',
        nextRuns: [],
        error: 'Cron schedule produced no matching timestamps within the next 366 days.',
      };
    }
    return {
      valid: true,
      normalizedExpression: spec.normalized,
      timezone: tz,
      humanSummary: describeCronExpression(spec.normalized),
      nextRuns,
    };
  } catch (err) {
    return {
      valid: false,
      normalizedExpression: (expression || '').trim(),
      timezone: (timezone || 'UTC').trim(),
      humanSummary: 'Invalid cron expression',
      nextRuns: [],
      error: err instanceof Error ? err.message : 'Invalid cron expression.',
    };
  }
}

export function computeNextRunAt(params: {
  scheduleType: 'cron' | 'interval' | 'once';
  cronExpression: string;
  intervalMinutes?: number;
  timezone: string;
  currentNextRunAt?: string;
  afterDate?: Date;
}): string {
  const base = params.afterDate || new Date();
  if (params.scheduleType === 'cron') {
    const runs = findNextCronRuns(params.cronExpression, params.timezone || 'UTC', 1, base);
    return runs[0] || '';
  }
  if (params.scheduleType === 'interval') {
    const mins = Math.min(43200, Math.max(1, Math.round(params.intervalMinutes || 60)));
    return new Date(base.getTime() + mins * 60_000).toISOString();
  }
  return params.currentNextRunAt || '';
}

function getOrCreateUserSchedulerState(ownerUid: string): UserSchedulerState {
  let state = userStates.get(ownerUid);
  if (!state) {
    state = {
      ownerUid,
      tasks: new Map(),
      inFlightTaskIds: new Set(),
      context: {
        defaultProvider: '',
        defaultModel: '',
        vaultLlms: [],
        agents: [],
        memories: [],
        skills: [],
        connectors: [],
        googleWorkspaceConnections: [],
        workflows: [],
      },
      recentLogs: [],
      pendingEvents: [],
    };
    userStates.set(ownerUid, state);
  }
  return state;
}

function resolveLlmConfigFromContext(
  ownerUid: string,
  ctx: SchedulerContextSnapshot,
  desiredProvider?: string,
  desiredModel?: string,
  preferredVaultId?: string
): ProviderRuntimeConfig {
  let provider = (desiredProvider || ctx.defaultProvider || '').trim();
  let model = (desiredModel || ctx.defaultModel || '').trim();

  let chosenEntry: SyncedVaultLlmEntry | undefined;
  if (preferredVaultId) {
    chosenEntry = ctx.vaultLlms.find((v) => v.id === preferredVaultId);
  } else if (ctx.defaultVaultLlmId && (!provider || provider === ctx.defaultProvider)) {
    chosenEntry = ctx.vaultLlms.find((v) => v.id === ctx.defaultVaultLlmId);
  }
  if (!chosenEntry && provider && provider !== 'gemini') {
    chosenEntry = ctx.vaultLlms.find((v) => v.provider === provider);
  }
  if (!chosenEntry && provider !== 'gemini' && ctx.vaultLlms.length > 0) {
    chosenEntry = ctx.vaultLlms[0];
    provider = chosenEntry.provider;
    if (!model) {
      model = chosenEntry.defaultModel;
    }
  }

  if (provider === 'gemini' && !chosenEntry) {
    return {
      provider: 'gemini',
      model: model || 'gemini-4-hydrogen',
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
    ownerUid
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
    model: model || chosenEntry.defaultModel || PROVIDER_DEFAULTS[validProvider].defaultModel,
    apiKey,
    baseUrl: chosenEntry.baseUrl || PROVIDER_DEFAULTS[validProvider].baseUrl,
  };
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

function pushSchedulerLog(state: UserSchedulerState, item: SchedulerActivityLogItem) {
  state.recentLogs.unshift(item);
  if (state.recentLogs.length > 30) {
    state.recentLogs.length = 30;
  }
}

async function executeScheduledTask(
  state: UserSchedulerState,
  task: SyncedScheduledTask,
  trigger: 'schedule' | 'manual'
): Promise<SchedulerActivityLogItem> {
  state.inFlightTaskIds.add(task.id);
  const startedAt = Date.now();
  const executedAtIso = new Date(startedAt).toISOString();

  let status: 'completed' | 'failed' = 'completed';
  let outputText = '';
  let targetLabel = 'Loom Agent';
  let runRecord: SchedulerSyncEvent['run'];

  try {
    const ctx = state.context;
    const activeProject = task.projectId
      ? (ctx.projects || []).find((p) => p.id === task.projectId)
      : undefined;

    if (task.targetType === 'workflow' && task.workflowId) {
      const wf = ctx.workflows.find((w) => w.id === task.workflowId);
      if (!wf) {
        throw new Error(`Scheduled workflow (${task.workflowId}) was not found.`);
      }
      targetLabel = `Workflow: ${wf.name}`;
      let previousOutput = '';
      const stepLogs: AgentTraceStep[] = [];
      const usedSkillIds: string[] = [];

      const scopedMemories = activeProject
        ? [
            ...ctx.memories.filter((m) => m.projectId === activeProject.id),
            ...ctx.memories.filter((m) => !m.projectId),
          ]
        : ctx.memories;

      for (let idx = 0; idx < wf.steps.length; idx++) {
        const step = wf.steps[idx];
        const stepStart = Date.now();
        const stepLlm = resolveLlmConfigFromContext(
          state.ownerUid,
          ctx,
          step.provider,
          step.model,
          step.vaultEntryId
        );
        const rendered = (step.promptTemplate || '{{prev_output}}')
          .replace(/\{\{\s*input\s*\}\}/g, task.prompt || '')
          .replace(/\{\{\s*prev_output\s*\}\}/g, previousOutput || task.prompt || '');

        let stepOutput = '';
        if (step.type === 'skill' && step.skillId) {
          const skill = ctx.skills.find((s) => s.id === step.skillId);
          if (!skill) {
            throw new Error(`Workflow step "${step.title}" references missing skill ${step.skillId}.`);
          }
          usedSkillIds.push(skill.id);
          stepOutput = await executeSkillImplementation({
            skill,
            inputs: { input: task.prompt, prev_output: previousOutput, prompt: rendered },
            llmConfig: stepLlm,
            connectors: ctx.connectors,
            ownerUid: state.ownerUid,
          });
        } else {
          const projectNote = activeProject
            ? `\nActive Project: ${activeProject.name}${activeProject.instructions ? `\nProject Brief: ${activeProject.instructions.slice(0, 1200)}` : ''}`
            : '';
          const memContext =
            scopedMemories.length > 0
              ? `\nRelevant persistent memory:\n${scopedMemories
                  .slice(0, 8)
                  .map((m) => `- ${m.title}: ${m.content.slice(0, 220)}`)
                  .join('\n')}`
              : '';
          const turn = await runLlmTurn({
            config: stepLlm,
            systemInstruction: `You are executing scheduled workflow "${wf.name}", step "${step.title}".${projectNote}${memContext}`,
            messages: [{ role: 'user', content: rendered }],
            tools: [],
          });
          stepOutput = turn.text || '(No output)';
        }

        previousOutput = stepOutput;
        stepLogs.push({
          index: idx + 1,
          kind: step.type === 'skill' ? 'tool_result' : 'reasoning',
          toolName: step.title,
          summary: `Completed workflow step ${idx + 1}: ${step.title}`,
          payload: stepOutput.slice(0, 1200),
          durationMs: Date.now() - stepStart,
        });
      }

      outputText = previousOutput || '(Workflow finished with empty output.)';
      runRecord = {
        title: `Cron: ${task.name}`.slice(0, 140),
        projectId: activeProject?.id,
        agentName: targetLabel,
        prompt: task.prompt.slice(0, 10000),
        response: outputText.slice(0, 40000),
        provider: wf.steps[wf.steps.length - 1]?.provider || ctx.defaultProvider,
        model: wf.steps[wf.steps.length - 1]?.model || ctx.defaultModel,
        steps: stepLogs,
        newMemories: [],
        skillMutations: [],
        usedSkillIds,
        computerMutations: [],
        durationMs: Date.now() - startedAt,
      };
    } else {
      const targetAgent = task.agentId
        ? ctx.agents.find((a) => a.id === task.agentId)
        : undefined;
      targetLabel = targetAgent ? `${targetAgent.name} (@${targetAgent.handle})` : 'Loom Agent';

      const llmConfig = resolveLlmConfigFromContext(
        state.ownerUid,
        ctx,
        targetAgent?.provider,
        targetAgent?.model,
        targetAgent?.vaultEntryId
      );

      const computerFiles =
        targetAgent && targetAgent.computerEnabled ? targetAgent.computerFiles : [];

      const result = await runAgentLoop({
        ownerUid: state.ownerUid,
        prompt: `[Scheduled Task: ${task.name}]\n\n${task.prompt}`.slice(0, 10000),
        conversationHistory: [],
        llmConfig,
        memories: ctx.memories,
        skills: ctx.skills,
        connectors: ctx.connectors,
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
        driveFolderId: activeProject?.driveFolderId || ctx.driveFolderId,
        googleWorkspaceConnections:
          !targetAgent || targetAgent.workspaceEnabled ? ctx.googleWorkspaceConnections : [],
      });

      if (targetAgent && result.computerMutations.length > 0) {
        applyComputerMutationsInMemory(targetAgent, result.computerMutations);
      }

      outputText = result.response || '(Completed with no text output.)';
      runRecord = {
        title: `Cron: ${task.name}`.slice(0, 140),
        projectId: activeProject?.id,
        agentId: targetAgent?.id,
        agentName: targetAgent ? `${targetAgent.name} (@${targetAgent.handle})` : undefined,
        prompt: task.prompt.slice(0, 10000),
        response: outputText.slice(0, 40000),
        provider: llmConfig.provider,
        model: llmConfig.model,
        steps: result.steps,
        newMemories: result.newMemories,
        skillMutations: result.skillMutations,
        usedSkillIds: result.usedSkillIds,
        computerMutations: result.computerMutations,
        durationMs: result.durationMs,
      };
    }
  } catch (err) {
    status = 'failed';
    outputText = err instanceof Error ? err.message : 'Scheduled task execution failed.';
  } finally {
    state.inFlightTaskIds.delete(task.id);
  }

  const finishedAt = new Date();
  const durationMs = finishedAt.getTime() - startedAt;
  const nextRunCount = (task.runCount || 0) + 1;

  // Update in-memory schedule cursor immediately so rapid ticks don't re-fire before Firestore sync catches up
  const nextEnabled = task.scheduleType === 'once' && trigger === 'schedule' ? false : task.enabled;
  const nextRunAt =
    task.scheduleType === 'once'
      ? trigger === 'schedule'
        ? ''
        : task.nextRunAt || ''
      : nextEnabled
        ? computeNextRunAt({
            scheduleType: task.scheduleType,
            cronExpression: task.cronExpression,
            intervalMinutes: task.intervalMinutes,
            timezone: task.timezone,
            currentNextRunAt: task.nextRunAt,
            afterDate: finishedAt,
          })
        : '';

  task.runCount = nextRunCount;
  task.lastStatus = status;
  task.lastRunAt = executedAtIso;
  task.enabled = nextEnabled;
  task.nextRunAt = nextRunAt;

  let telegramNotified = false;
  if (task.notifyTelegram) {
    const header =
      status === 'completed'
        ? `[Scheduled: ${task.name}] (${targetLabel})`
        : `[Scheduled FAILED: ${task.name}] (${targetLabel})`;
    const sent = await sendTelegramNotificationToOwner(
      state.ownerUid,
      `${header}\n\n${outputText.slice(0, 3500)}`
    );
    telegramNotified = sent > 0;
  }

  state.pendingEvents.push({
    id: `sched_evt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    type: 'task_executed',
    taskId: task.id,
    taskName: task.name,
    status,
    executedAt: executedAtIso,
    durationMs,
    output: outputText.slice(0, 20000),
    nextRunAt,
    nextEnabled,
    nextRunCount,
    workflowId: task.targetType === 'workflow' ? task.workflowId : undefined,
    run: runRecord,
  });

  const logEntry: SchedulerActivityLogItem = {
    id: `sched_log_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    taskId: task.id,
    taskName: task.name,
    targetLabel,
    trigger,
    status,
    responsePreview: outputText.slice(0, 180),
    durationMs,
    telegramNotified,
    timestamp: executedAtIso,
  };
  pushSchedulerLog(state, logEntry);
  persistSchedulerStates();
  return logEntry;
}

export function syncUserScheduler(params: {
  ownerUid: string;
  tasks: SyncedScheduledTask[];
  context: SchedulerContextSnapshot;
}): { taskCount: number; enabledCount: number } {
  const state = getOrCreateUserSchedulerState(params.ownerUid);
  state.context = params.context;

  const nextMap = new Map<string, SyncedScheduledTask>();
  for (const incoming of params.tasks) {
    const inFlight = state.inFlightTaskIds.has(incoming.id);
    const existing = state.tasks.get(incoming.id);

    // If task just finished on the server and Firestore hasn't processed the ack yet, keep newer local nextRunAt/runCount
    if (!inFlight && existing && existing.runCount > incoming.runCount) {
      nextMap.set(incoming.id, {
        ...incoming,
        runCount: existing.runCount,
        lastStatus: existing.lastStatus,
        lastRunAt: existing.lastRunAt,
        nextRunAt: existing.nextRunAt,
        enabled: existing.enabled,
      });
      continue;
    }

    let resolvedNextRunAt = incoming.nextRunAt || '';
    if (incoming.enabled && !resolvedNextRunAt && incoming.scheduleType !== 'once') {
      resolvedNextRunAt = computeNextRunAt({
        scheduleType: incoming.scheduleType,
        cronExpression: incoming.cronExpression,
        intervalMinutes: incoming.intervalMinutes,
        timezone: incoming.timezone,
      });
    }

    nextMap.set(incoming.id, {
      ...incoming,
      nextRunAt: resolvedNextRunAt,
    });
  }

  state.tasks = nextMap;
  persistSchedulerStates();
  const enabledCount = Array.from(nextMap.values()).filter((t) => t.enabled).length;
  return { taskCount: nextMap.size, enabledCount };
}

export async function triggerScheduledTaskNow(params: {
  ownerUid: string;
  task: SyncedScheduledTask;
  context?: SchedulerContextSnapshot;
}): Promise<SchedulerActivityLogItem> {
  const state = getOrCreateUserSchedulerState(params.ownerUid);
  if (params.context) {
    state.context = params.context;
  }
  const existing = state.tasks.get(params.task.id) || { ...params.task };
  state.tasks.set(params.task.id, existing);

  if (state.inFlightTaskIds.has(existing.id)) {
    throw new Error(`Scheduled task "${existing.name}" is already running.`);
  }

  return executeScheduledTask(state, existing, 'manual');
}

export function getSchedulerStatus(ownerUid: string) {
  const state = userStates.get(ownerUid);
  if (!state) {
    return {
      activeTaskCount: 0,
      runningTaskIds: [] as string[],
      recentLogs: [] as SchedulerActivityLogItem[],
      pendingEvents: [] as SchedulerSyncEvent[],
    };
  }
  return {
    activeTaskCount: Array.from(state.tasks.values()).filter((t) => t.enabled).length,
    runningTaskIds: Array.from(state.inFlightTaskIds),
    recentLogs: state.recentLogs,
    pendingEvents: state.pendingEvents,
  };
}

export function ackSchedulerEvents(ownerUid: string, eventIds: string[]): void {
  const state = userStates.get(ownerUid);
  if (!state || !eventIds.length) return;
  const ackSet = new Set(eventIds);
  state.pendingEvents = state.pendingEvents.filter((evt) => !ackSet.has(evt.id));
}

function collectDueTasks(): Array<{ state: UserSchedulerState; task: SyncedScheduledTask }> {
  const nowMs = Date.now();
  const due: Array<{ state: UserSchedulerState; task: SyncedScheduledTask }> = [];
  for (const state of userStates.values()) {
    for (const task of state.tasks.values()) {
      if (!task.enabled) continue;
      if (state.inFlightTaskIds.has(task.id)) continue;
      if (!task.nextRunAt) {
        if (task.scheduleType !== 'once') {
          task.nextRunAt = computeNextRunAt({
            scheduleType: task.scheduleType,
            cronExpression: task.cronExpression,
            intervalMinutes: task.intervalMinutes,
            timezone: task.timezone,
          });
        }
        continue;
      }
      const dueMs = Date.parse(task.nextRunAt);
      if (Number.isFinite(dueMs) && dueMs <= nowMs) {
        due.push({ state, task });
      }
    }
  }
  return due;
}

function runSchedulerTick() {
  for (const { state, task } of collectDueTasks()) {
    void executeScheduledTask(state, task, 'schedule');
  }
}

/**
 * Synchronous Cloud Scheduler trigger: evaluates all due tasks and awaits completion
 * before returning so Cloud Run scale-to-zero keeps CPU allocated during execution.
 */
export async function runDueScheduledTasksNow(): Promise<{
  checkedUsers: number;
  executedCount: number;
  executedTasks: Array<{ taskId: string; taskName: string; status: 'completed' | 'failed'; durationMs: number }>;
}> {
  const due = collectDueTasks();
  const executedTasks: Array<{
    taskId: string;
    taskName: string;
    status: 'completed' | 'failed';
    durationMs: number;
  }> = [];

  for (const { state, task } of due) {
    const log = await executeScheduledTask(state, task, 'schedule');
    executedTasks.push({
      taskId: log.taskId,
      taskName: log.taskName,
      status: log.status,
      durationMs: log.durationMs,
    });
  }

  return {
    checkedUsers: userStates.size,
    executedCount: executedTasks.length,
    executedTasks,
  };
}

export function restorePersistedSchedulerStates(): number {
  const records = loadEncryptedRuntimeState<PersistedSchedulerStateRecord[]>(SCHEDULER_STATE_FILE);
  if (!Array.isArray(records) || records.length === 0) {
    return 0;
  }
  let restoredTasks = 0;
  for (const rec of records) {
    if (!rec?.ownerUid || !Array.isArray(rec.tasks)) continue;
    const state = getOrCreateUserSchedulerState(rec.ownerUid);
    state.context = rec.context;
    state.tasks = new Map();
    for (const task of rec.tasks) {
      if (!task?.id || !task?.prompt) continue;
      state.tasks.set(task.id, task);
      if (task.enabled) restoredTasks += 1;
    }
  }
  return restoredTasks;
}

export function startTaskSchedulerTicker(): void {
  if (tickerHandle) return;
  tickerHandle = setInterval(runSchedulerTick, 15_000);
  if (typeof tickerHandle.unref === 'function') {
    tickerHandle.unref();
  }
}

export function stopTaskSchedulerTicker(): void {
  if (!tickerHandle) return;
  clearInterval(tickerHandle);
  tickerHandle = null;
}
