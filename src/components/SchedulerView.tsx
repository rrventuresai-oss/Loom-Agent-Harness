import {
  Bell,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Edit3,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { authenticatedApiFetch } from '../lib/apiClient';
import {
  type AgentProfile,
  CRON_PRESETS,
  type CronValidationResult,
  PROJECT_COLOR_STYLES,
  type ProjectWorkspace,
  type ScheduledTask,
  type ScheduledTaskScheduleType,
  type ScheduledTaskTargetType,
  type SchedulerRuntimeStatus,
  type TelegramBridgeConfig,
  type WorkflowItem,
} from '../types/loom';

interface SchedulerViewProps {
  tasks: ScheduledTask[];
  projects: ProjectWorkspace[];
  agents: AgentProfile[];
  workflows: WorkflowItem[];
  runtimeStatus: SchedulerRuntimeStatus | null;
  telegramBridge: TelegramBridgeConfig | null;
  onCreateTask: (input: {
    name: string;
    description: string;
    scheduleType: ScheduledTaskScheduleType;
    cronExpression: string;
    intervalMinutes?: number;
    timezone: string;
    targetType: ScheduledTaskTargetType;
    projectId?: string;
    agentId?: string;
    workflowId?: string;
    prompt: string;
    notifyTelegram: boolean;
    enabled: boolean;
    nextRunAt?: string;
  }) => Promise<string>;
  onUpdateTask: (
    taskId: string,
    updates: {
      name: string;
      description: string;
      scheduleType: ScheduledTaskScheduleType;
      cronExpression: string;
      intervalMinutes?: number;
      timezone: string;
      targetType: ScheduledTaskTargetType;
      projectId?: string;
      agentId?: string;
      workflowId?: string;
      prompt: string;
      notifyTelegram: boolean;
      enabled: boolean;
      nextRunAt?: string;
    }
  ) => Promise<void>;
  onToggleTaskEnabled: (task: ScheduledTask, enabled: boolean, nextRunAt: string) => Promise<void>;
  onRunTaskNow: (task: ScheduledTask) => Promise<void>;
  onRequestDeleteTask: (task: ScheduledTask) => void;
  onOpenTelegramVault: () => void;
}

const COMMON_TIMEZONES = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Tokyo',
  'Asia/Singapore',
  'Australia/Sydney',
];

function getDefaultBrowserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function toDatetimeLocalValue(iso?: string): string {
  const date = iso && Number.isFinite(Date.parse(iso)) ? new Date(iso) : new Date(Date.now() + 15 * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function formatReadableTimestamp(iso?: string): string {
  if (!iso) return 'Not scheduled';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function SchedulerView({
  tasks,
  projects,
  agents,
  workflows,
  runtimeStatus,
  telegramBridge,
  onCreateTask,
  onUpdateTask,
  onToggleTaskEnabled,
  onRunTaskNow,
  onRequestDeleteTask,
  onOpenTelegramVault,
}: SchedulerViewProps) {
  const browserTz = useMemo(() => getDefaultBrowserTimezone(), []);
  const timezoneOptions = useMemo(
    () => Array.from(new Set([browserTz, ...COMMON_TIMEZONES])),
    [browserTz]
  );

  const [showEditor, setShowEditor] = useState(tasks.length === 0);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [scheduleType, setScheduleType] = useState<ScheduledTaskScheduleType>('cron');
  const [cronExpression, setCronExpression] = useState('0 9 * * 1-5');
  const [intervalMinutes, setIntervalMinutes] = useState('60');
  const [onceDatetime, setOnceDatetime] = useState(() => toDatetimeLocalValue());
  const [timezone, setTimezone] = useState(browserTz);
  const [targetType, setTargetType] = useState<ScheduledTaskTargetType>('agent_prompt');
  const [projectId, setProjectId] = useState('');
  const [agentId, setAgentId] = useState('');
  const [workflowId, setWorkflowId] = useState(workflows[0]?.id || '');
  const [prompt, setPrompt] = useState('');
  const [notifyTelegram, setNotifyTelegram] = useState(Boolean(telegramBridge?.allowedChatIds?.length));
  const [enabled, setEnabled] = useState(true);

  const [cronPreview, setCronPreview] = useState<CronValidationResult | null>(null);
  const [validatingCron, setValidatingCron] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [manualRunningId, setManualRunningId] = useState<string | null>(null);
  const [expandedOutputId, setExpandedOutputId] = useState<string | null>(null);

  // Live debounced validation of cron expression + timezone
  useEffect(() => {
    if (!showEditor || scheduleType !== 'cron') {
      setCronPreview(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        setValidatingCron(true);
        try {
          const result = await authenticatedApiFetch<CronValidationResult>(
            '/api/scheduler/validate-cron',
            {
              method: 'POST',
              body: {
                cronExpression,
                timezone,
                count: 3,
              },
            }
          );
          if (!cancelled) setCronPreview(result);
        } catch (err) {
          if (!cancelled) {
            setCronPreview({
              valid: false,
              normalizedExpression: cronExpression,
              timezone,
              humanSummary: 'Validation failed',
              nextRuns: [],
              error: err instanceof Error ? err.message : 'Unable to validate cron expression.',
            });
          }
        } finally {
          if (!cancelled) setValidatingCron(false);
        }
      })();
    }, 260);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [showEditor, scheduleType, cronExpression, timezone]);

  function resetFormForNew() {
    setEditingTaskId(null);
    setName('');
    setDescription('');
    setScheduleType('cron');
    setCronExpression('0 9 * * 1-5');
    setIntervalMinutes('60');
    setOnceDatetime(toDatetimeLocalValue());
    setTimezone(browserTz);
    setTargetType('agent_prompt');
    setProjectId('');
    setAgentId('');
    setWorkflowId(workflows[0]?.id || '');
    setPrompt('');
    setNotifyTelegram(Boolean(telegramBridge?.allowedChatIds?.length));
    setEnabled(true);
    setFormError(null);
    setShowEditor(true);
  }

  function openEditTask(task: ScheduledTask) {
    setEditingTaskId(task.id);
    setName(task.name);
    setDescription(task.description || '');
    setScheduleType(task.scheduleType);
    setCronExpression(task.cronExpression || '0 9 * * *');
    setIntervalMinutes(String(task.intervalMinutes || 60));
    setOnceDatetime(toDatetimeLocalValue(task.nextRunAt));
    setTimezone(task.timezone || browserTz);
    setTargetType(task.targetType);
    setProjectId(task.projectId || '');
    setAgentId(task.agentId || '');
    setWorkflowId(task.workflowId || workflows[0]?.id || '');
    setPrompt(task.prompt);
    setNotifyTelegram(Boolean(task.notifyTelegram));
    setEnabled(Boolean(task.enabled));
    setFormError(null);
    setShowEditor(true);
  }

  async function handleSubmitTask(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setFormError(null);

    const cleanName = name.trim();
    const cleanPrompt = prompt.trim();
    if (!cleanName) {
      setFormError('Task name is required.');
      return;
    }
    if (!cleanPrompt) {
      setFormError('Prompt / input instruction is required.');
      return;
    }
    if (targetType === 'workflow' && !workflowId) {
      setFormError('Select a workflow or switch target type to AI Agent Prompt.');
      return;
    }

    let computedNextRunAt = '';
    let normalizedCron = cronExpression.trim();
    let cleanInterval: number | undefined;

    if (scheduleType === 'cron') {
      const check = await authenticatedApiFetch<CronValidationResult>(
        '/api/scheduler/validate-cron',
        {
          method: 'POST',
          body: { cronExpression, timezone, count: 1 },
        }
      );
      if (!check.valid || !check.nextRuns[0]) {
        setFormError(check.error || 'Invalid cron expression or timezone.');
        return;
      }
      normalizedCron = check.normalizedExpression;
      computedNextRunAt = enabled ? check.nextRuns[0] : '';
    } else if (scheduleType === 'interval') {
      const parsedMins = Number.parseInt(intervalMinutes, 10);
      if (!Number.isFinite(parsedMins) || parsedMins < 1 || parsedMins > 43200) {
        setFormError('Interval must be between 1 and 43,200 minutes (30 days).');
        return;
      }
      cleanInterval = parsedMins;
      normalizedCron = `every ${parsedMins}m`;
      computedNextRunAt = enabled ? new Date(Date.now() + parsedMins * 60_000).toISOString() : '';
    } else {
      const parsedOnce = Date.parse(onceDatetime);
      if (!Number.isFinite(parsedOnce)) {
        setFormError('Provide a valid date and time for a one-time scheduled task.');
        return;
      }
      normalizedCron = 'once';
      computedNextRunAt = enabled ? new Date(parsedOnce).toISOString() : '';
    }

    setSaving(true);
    try {
      const payload = {
        name: cleanName,
        description: description.trim(),
        scheduleType,
        cronExpression: normalizedCron,
        intervalMinutes: cleanInterval,
        timezone: timezone.trim() || 'UTC',
        targetType,
        projectId: projectId || undefined,
        agentId: targetType === 'agent_prompt' ? agentId || undefined : undefined,
        workflowId: targetType === 'workflow' ? workflowId || undefined : undefined,
        prompt: cleanPrompt,
        notifyTelegram,
        enabled,
        nextRunAt: computedNextRunAt,
      };

      if (editingTaskId) {
        await onUpdateTask(editingTaskId, payload);
      } else {
        await onCreateTask(payload);
      }
      setShowEditor(false);
      setEditingTaskId(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save scheduled task.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggle(task: ScheduledTask) {
    const nextEnabled = !task.enabled;
    let nextRunAt = '';
    if (nextEnabled) {
      if (task.scheduleType === 'cron') {
        const res = await authenticatedApiFetch<CronValidationResult>(
          '/api/scheduler/validate-cron',
          {
            method: 'POST',
            body: { cronExpression: task.cronExpression, timezone: task.timezone, count: 1 },
          }
        ).catch(() => null);
        nextRunAt = res?.nextRuns?.[0] || '';
      } else if (task.scheduleType === 'interval') {
        const mins = Math.max(1, task.intervalMinutes || 60);
        nextRunAt = new Date(Date.now() + mins * 60_000).toISOString();
      } else {
        nextRunAt =
          task.nextRunAt && Number.isFinite(Date.parse(task.nextRunAt))
            ? task.nextRunAt
            : new Date(Date.now() + 60_000).toISOString();
      }
    }
    await onToggleTaskEnabled(task, nextEnabled, nextRunAt);
  }

  async function handleRunNow(task: ScheduledTask) {
    if (manualRunningId) return;
    setManualRunningId(task.id);
    try {
      await onRunTaskNow(task);
    } finally {
      setManualRunningId(null);
    }
  }

  const activeTasks = tasks.filter((t) => t.enabled);
  const soonestTask = useMemo(() => {
    const upcoming = activeTasks
      .filter((t) => t.nextRunAt && Number.isFinite(Date.parse(t.nextRunAt)))
      .sort((a, b) => Date.parse(a.nextRunAt!) - Date.parse(b.nextRunAt!));
    return upcoming[0] || null;
  }, [activeTasks]);

  const telegramReady = Boolean(telegramBridge && telegramBridge.allowedChatIds.length > 0);

  return (
    <div className="space-y-6">
      {/* Header & Summary Strip */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
            Task Scheduler & Cron Jobs
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Schedule recurring cron expressions, fixed intervals, or one-time tasks across Loom AI Agents and Workflows.
          </p>
        </div>

        <button
          type="button"
          onClick={() => (showEditor ? setShowEditor(false) : resetFormForNew())}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white transition-colors shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{showEditor ? 'Close Editor' : 'New Cron Task'}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Active Schedules</p>
          <p className="text-2xl font-display font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            {activeTasks.length}{' '}
            <span className="text-sm font-normal text-slate-400">/ {tasks.length}</span>
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Checked every 15 seconds while server is online
          </p>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Next Scheduled Fire</p>
          <p className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100 mt-1.5 truncate">
            {soonestTask ? formatReadableTimestamp(soonestTask.nextRunAt) : 'No active jobs'}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">
            {soonestTask ? soonestTask.name : 'Enable or create a cron job below'}
          </p>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Telegram Alerts</p>
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-1.5">
              {telegramReady
                ? `Connected (@${telegramBridge?.botUsername})`
                : 'Not paired yet'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {telegramReady
                ? `${telegramBridge?.allowedChatIds.length} authorized chat(s)`
                : 'Pair a bot to push cron results'}
            </p>
          </div>
          {!telegramReady && (
            <button
              type="button"
              onClick={onOpenTelegramVault}
              className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
            >
              Setup
            </button>
          )}
        </div>
      </div>

      {/* Create / Edit Cron Task Form */}
      {showEditor && (
        <form
          onSubmit={(e) => void handleSubmitTask(e)}
          className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-5"
        >
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {editingTaskId ? 'Edit Scheduled Task' : 'Create Scheduled Task / Cron Job'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Standard 5-field cron (minute hour day month weekday), interval timer, or single run.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowEditor(false);
                setEditingTaskId(null);
              }}
              className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
            >
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Task Name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Daily Morning Market & Tech Brief"
                maxLength={120}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Description (optional)
              </label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Searches Brave News and posts summary to Telegram"
                maxLength={500}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {/* Schedule Type & Timing */}
          <div className="space-y-3 p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
                {(
                  [
                    { id: 'cron', label: 'Cron Expression' },
                    { id: 'interval', label: 'Fixed Interval' },
                    { id: 'once', label: 'One-Time' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setScheduleType(tab.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                      scheduleType === tab.id
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-400">Timezone</label>
                <select
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  {timezoneOptions.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {scheduleType === 'cron' && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      5-Field Cron Expression{' '}
                      <span className="font-mono text-slate-400 font-normal">
                        (min hr dom mon dow)
                      </span>
                    </label>
                    <input
                      type="text"
                      value={cronExpression}
                      onChange={(e) => setCronExpression(e.target.value)}
                      placeholder="0 9 * * 1-5"
                      maxLength={64}
                      className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {CRON_PRESETS.map((preset) => (
                        <button
                          key={preset.expression}
                          type="button"
                          onClick={() => setCronExpression(preset.expression)}
                          title={preset.hint}
                          className={`px-2 py-1 text-[11px] font-medium rounded border transition-colors ${
                            cronExpression.trim() === preset.expression
                              ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-950'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        Schedule Preview
                      </span>
                      {validatingCron && <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />}
                    </div>
                    {cronPreview ? (
                      cronPreview.valid ? (
                        <>
                          <p className="text-emerald-700 dark:text-emerald-400 font-medium flex items-center gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>{cronPreview.humanSummary}</span>
                          </p>
                          <div className="space-y-0.5 text-slate-500 dark:text-slate-400 font-mono text-[11px] pt-1">
                            {cronPreview.nextRuns.map((iso, i) => (
                              <div key={iso}>
                                #{i + 1}: {formatReadableTimestamp(iso)}
                              </div>
                            ))}
                          </div>
                        </>
                      ) : (
                        <p className="text-rose-600 dark:text-rose-400 flex items-start gap-1.5">
                          <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>{cronPreview.error || 'Invalid cron syntax.'}</span>
                        </p>
                      )
                    ) : (
                      <p className="text-slate-400">Enter a cron expression to preview next fire times.</p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {scheduleType === 'interval' && (
              <div className="flex flex-wrap items-center gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Run every (minutes)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={43200}
                    value={intervalMinutes}
                    onChange={(e) => setIntervalMinutes(e.target.value)}
                    className="w-36 px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5 pt-5">
                  {[
                    { label: '5m', val: '5' },
                    { label: '15m', val: '15' },
                    { label: '30m', val: '30' },
                    { label: '1h', val: '60' },
                    { label: '6h', val: '360' },
                    { label: '24h', val: '1440' },
                  ].map((opt) => (
                    <button
                      key={opt.val}
                      type="button"
                      onClick={() => setIntervalMinutes(opt.val)}
                      className="px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {scheduleType === 'once' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Run once at (local browser time)
                </label>
                <input
                  type="datetime-local"
                  value={onceDatetime}
                  onChange={(e) => setOnceDatetime(e.target.value)}
                  className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>
            )}
          </div>

          {/* Target Action */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Project Workspace (optional)
              </label>
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                <option value="">General (No Project)</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Target Execution Type
              </label>
              <select
                value={targetType}
                onChange={(e) => setTargetType(e.target.value as ScheduledTaskTargetType)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                <option value="agent_prompt">Autonomous AI Agent Prompt</option>
                <option value="workflow">Modular Workflow Pipeline</option>
              </select>
            </div>

            {targetType === 'agent_prompt' ? (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  AI Agent / Bot
                </label>
                <select
                  value={agentId}
                  onChange={(e) => setAgentId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  <option value="">Main Loom Agent (Workspace Default)</option>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} (@{a.handle}) · {a.provider}/{a.model}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Modular Workflow
                </label>
                <select
                  value={workflowId}
                  onChange={(e) => setWorkflowId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {workflows.length === 0 && <option value="">No workflows created yet</option>}
                  {workflows.map((wf) => (
                    <option key={wf.id} value={wf.id}>
                      {wf.name} ({wf.steps.length} steps)
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              {targetType === 'workflow' ? 'Workflow Initial Input ({{input}})' : 'Scheduled Agent Prompt'}
            </label>
            <textarea
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              maxLength={8000}
              placeholder={
                targetType === 'workflow'
                  ? 'Provide the initial topic or instructions passed into {{input}} of Step 1...'
                  : 'Use Brave Search to summarize top AI engineering releases from the past 24 hours and check my calendar for today...'
              }
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
            <div className="flex flex-wrap items-center gap-5">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600"
                />
                <span>Enable schedule immediately</span>
              </label>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifyTelegram}
                  onChange={(e) => setNotifyTelegram(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600"
                />
                <span>Send output to paired Telegram chat</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{editingTaskId ? 'Save Changes' : 'Create Scheduled Task'}</span>
            </button>
          </div>

          {formError && (
            <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 rounded-lg px-3 py-2">
              {formError}
            </p>
          )}
        </form>
      )}

      {/* Tasks List */}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Configured Cron Jobs & Scheduled Tasks ({tasks.length})
        </h3>

        {tasks.length === 0 ? (
          <div className="p-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-center space-y-2">
            <CalendarClock className="w-7 h-7 text-slate-400 mx-auto" />
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
              No scheduled tasks configured yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Create recurring cron jobs to run autonomous AI research briefings, inspect Gmail/Calendar on a schedule, or trigger multi-step workflows automatically.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {tasks.map((task) => {
              const targetAgent = task.agentId ? agents.find((a) => a.id === task.agentId) : null;
              const targetWorkflow = task.workflowId ? workflows.find((w) => w.id === task.workflowId) : null;
              const targetProject = task.projectId ? projects.find((p) => p.id === task.projectId) : null;
              const targetProjectStyle = targetProject
                ? PROJECT_COLOR_STYLES[targetProject.color || 'blue']
                : null;
              const targetLabel =
                task.targetType === 'workflow'
                  ? `Workflow: ${targetWorkflow?.name || 'Missing workflow'}`
                  : targetAgent
                    ? `${targetAgent.name} (@${targetAgent.handle})`
                    : 'Main Loom Agent';
              const isRunning =
                manualRunningId === task.id || Boolean(runtimeStatus?.runningTaskIds.includes(task.id));
              const outputExpanded = expandedOutputId === task.id;

              return (
                <div
                  key={task.id}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3"
                >
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`w-2 h-2 rounded-full ${
                            isRunning
                              ? 'bg-amber-500 animate-pulse'
                              : task.enabled
                                ? 'bg-emerald-500'
                                : 'bg-slate-400'
                          }`}
                        />
                        <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {task.name}
                        </h4>
                        {targetProject && targetProjectStyle && (
                          <span
                            className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded border ${targetProjectStyle.badge}`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${targetProjectStyle.dot}`} />
                            {targetProject.name}
                          </span>
                        )}
                        <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                          {task.scheduleType === 'cron'
                            ? `${task.cronExpression} · ${task.timezone}`
                            : task.scheduleType === 'interval'
                              ? `Every ${task.intervalMinutes || 60}m`
                              : `One-time (${task.timezone})`}
                        </span>
                        <span className="text-[11px] px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                          {targetLabel}
                        </span>
                        {task.notifyTelegram && (
                          <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-900">
                            <Bell className="w-3 h-3" />
                            Telegram
                          </span>
                        )}
                      </div>

                      {task.description && (
                        <p className="text-xs text-slate-500 dark:text-slate-400">{task.description}</p>
                      )}

                      <p className="text-xs text-slate-700 dark:text-slate-300 line-clamp-2 pt-0.5">
                        {task.prompt}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isRunning || Boolean(manualRunningId)}
                        onClick={() => void handleRunNow(task)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                      >
                        {isRunning ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        <span>{isRunning ? 'Running...' : 'Run Now'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleToggle(task)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                          task.enabled
                            ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/50'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {task.enabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                        <span>{task.enabled ? 'Pause' : 'Enable'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => openEditTask(task)}
                        title="Edit scheduled task"
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => onRequestDeleteTask(task)}
                        title="Delete scheduled task"
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                    <div className="flex flex-wrap items-center gap-4">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" />
                        Next:{' '}
                        <strong className="font-mono font-medium text-slate-700 dark:text-slate-200">
                          {task.enabled ? formatReadableTimestamp(task.nextRunAt) : 'Paused'}
                        </strong>
                      </span>
                      <span>
                        Last run:{' '}
                        <span className="font-mono">
                          {task.lastRunAt ? formatReadableTimestamp(task.lastRunAt) : 'Never'}
                        </span>
                      </span>
                      <span>
                        Runs: <strong className="tabular-nums">{task.runCount}</strong>
                      </span>
                      {task.lastStatus !== 'idle' && (
                        <span
                          className={
                            task.lastStatus === 'failed'
                              ? 'text-rose-600 dark:text-rose-400 font-medium'
                              : 'text-emerald-600 dark:text-emerald-400 font-medium'
                          }
                        >
                          Last: {task.lastStatus}
                        </span>
                      )}
                    </div>

                    {task.lastOutput && (
                      <button
                        type="button"
                        onClick={() => setExpandedOutputId(outputExpanded ? null : task.id)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:underline"
                      >
                        <span>{outputExpanded ? 'Hide Output' : 'View Last Output'}</span>
                        {outputExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                  </div>

                  {outputExpanded && task.lastOutput && (
                    <pre className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap max-h-64 overflow-y-auto font-mono">
                      {task.lastOutput}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Recent Execution Feed */}
      {runtimeStatus && runtimeStatus.recentLogs.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Recent Scheduled Runs
          </h3>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
            {runtimeStatus.recentLogs.slice(0, 10).map((log) => (
              <div key={log.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`font-medium ${
                        log.status === 'failed'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {log.status === 'failed' ? 'FAILED' : 'OK'}
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {log.taskName}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-600 dark:text-slate-300">{log.targetLabel}</span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px] text-slate-600 dark:text-slate-300">
                      {log.trigger}
                    </span>
                    {log.telegramNotified && (
                      <span className="px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 text-[10px]">
                        TG Sent
                      </span>
                    )}
                  </div>
                  <p className="text-slate-500 dark:text-slate-400 truncate">{log.responsePreview}</p>
                </div>
                <div className="text-slate-400 font-mono shrink-0 text-[11px]">
                  {formatReadableTimestamp(log.timestamp)} ({Math.round(log.durationMs / 100) / 10}s)
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
