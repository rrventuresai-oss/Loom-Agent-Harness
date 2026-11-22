import {
  ChevronDown,
  ChevronRight,
  Clock,
  FolderUp,
  History,
  Play,
  Send,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import type {
  AgentRun,
  AgentTraceStep,
  LlmProviderOption,
  MemoryItem,
  PendingDriveAction,
  SkillItem,
  VaultEntry,
} from '../types/loom';

export interface ConsoleMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  provider?: string;
  model?: string;
  steps?: AgentTraceStep[];
  memoriesCreated?: number;
  skillsCreated?: number;
  durationMs?: number;
  pendingDriveActions?: PendingDriveAction[];
}

interface AgentConsoleViewProps {
  providerOptions: LlmProviderOption[];
  selectedOptionId: string;
  selectedModel: string;
  onSelectProviderOption: (optionId: string, model: string) => void;
  memories: MemoryItem[];
  skills: SkillItem[];
  vaultEntries: VaultEntry[];
  runs: AgentRun[];
  driveConnected: boolean;
  running: boolean;
  messages: ConsoleMessage[];
  onRunAgent: (params: {
    prompt: string;
    enableMemory: boolean;
    enableSelfImprove: boolean;
  }) => Promise<void>;
  onClearConversation: () => void;
  onConfirmDriveAction: (action: PendingDriveAction) => void;
  onDeleteRun: (runId: string) => void;
  onOpenVault: () => void;
}

const STARTER_PROMPTS = [
  'Remember that I prefer concise TypeScript architecture notes, then create a reusable skill called tech_spec_brief that turns any feature idea into a structured spec and test it.',
  'Create a js_transform skill named extract_action_items that parses bullet lines starting with TODO or ACTION into a clean JSON list, then run it on sample meeting notes.',
  'Review my current persistent memories and active skills, and suggest one new high-leverage skill you should build for my workflow.',
];

export function AgentConsoleView({
  providerOptions,
  selectedOptionId,
  selectedModel,
  onSelectProviderOption,
  memories,
  skills,
  vaultEntries,
  runs,
  driveConnected,
  running,
  messages,
  onRunAgent,
  onClearConversation,
  onConfirmDriveAction,
  onDeleteRun,
  onOpenVault,
}: AgentConsoleViewProps) {
  const [prompt, setPrompt] = useState('');
  const [enableMemory, setEnableMemory] = useState(true);
  const [enableSelfImprove, setEnableSelfImprove] = useState(true);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const [selectedHistoryRun, setSelectedHistoryRun] = useState<AgentRun | null>(null);
  const [error, setError] = useState<string | null>(null);

  const activeOption =
    providerOptions.find((o) => o.id === selectedOptionId) || providerOptions[0];
  const activeSkillsCount = skills.filter((s) => s.enabled).length;
  const activeToolConnectors = vaultEntries.filter((v) => v.category === 'tool').length;

  async function handleSubmit(e?: React.FormEvent) {
    if (e) e.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed || running) return;
    setError(null);
    setPrompt('');
    setSelectedHistoryRun(null);
    try {
      await onRunAgent({ prompt: trimmed, enableMemory, enableSelfImprove });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Agent run failed.');
    }
  }

  function toggleTrace(id: string) {
    setExpandedTraces((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 h-full">
      {/* Main Agent Execution Pane */}
      <div className="xl:col-span-8 flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden min-h-[680px]">
        {/* Toolbar */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Select LLM provider"
              value={selectedOptionId}
              onChange={(e) => {
                const opt = providerOptions.find((o) => o.id === e.target.value);
                if (opt) onSelectProviderOption(opt.id, opt.model);
              }}
              className="h-9 px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {providerOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>

            {activeOption && activeOption.models.length > 0 ? (
              <select
                aria-label="Select model"
                value={selectedModel}
                onChange={(e) => onSelectProviderOption(activeOption.id, e.target.value)}
                className="h-9 px-3 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {activeOption.models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                aria-label="Model identifier"
                value={selectedModel}
                onChange={(e) => onSelectProviderOption(selectedOptionId, e.target.value)}
                placeholder="Model name"
                className="h-9 w-48 px-3 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200"
              />
            )}

            <button
              type="button"
              onClick={onOpenVault}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              Add LLM
            </button>
          </div>

          <div className="flex items-center gap-4 text-xs text-slate-600 dark:text-slate-400">
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={enableMemory}
                onChange={(e) => setEnableMemory(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Memory ({memories.length})</span>
            </label>

            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={enableSelfImprove}
                onChange={(e) => setEnableSelfImprove(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Self-Improve ({activeSkillsCount})</span>
            </label>

            {messages.length > 0 && (
              <button
                type="button"
                onClick={onClearConversation}
                className="text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap"
              >
                New thread
              </button>
            )}
          </div>
        </div>

        {/* Context Summary Strip */}
        <div className="px-5 py-2 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-950/50 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
          <span>Active context:</span>
          <span className="tabular-nums text-slate-700 dark:text-slate-300">{memories.length} memories</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums text-slate-700 dark:text-slate-300">{activeSkillsCount} enabled skills</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums text-slate-700 dark:text-slate-300">{activeToolConnectors} external tools</span>
          <span aria-hidden="true">·</span>
          <span className="text-slate-700 dark:text-slate-300">
            {driveConnected ? 'Google Drive linked' : 'Firestore storage'}
          </span>
        </div>

        {/* Conversation / History Display */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {selectedHistoryRun ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Saved Execution Trace
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                    {selectedHistoryRun.provider} / {selectedHistoryRun.model} ·{' '}
                    <span className="tabular-nums">{selectedHistoryRun.durationMs} ms</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedHistoryRun(null)}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Back to Live Console
                </button>
              </div>

              <div className="space-y-1">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Prompt</p>
                <p className="text-sm text-slate-900 dark:text-slate-100 whitespace-pre-wrap">
                  {selectedHistoryRun.prompt}
                </p>
              </div>

              {selectedHistoryRun.steps.length > 0 && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800">
                  {selectedHistoryRun.steps.map((step) => (
                    <div key={step.index} className="px-3.5 py-2.5 text-xs space-y-1">
                      <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                        <span className="font-mono font-medium text-slate-700 dark:text-slate-300">
                          {step.index}. {step.toolName || step.kind}
                        </span>
                        <span className="font-mono tabular-nums">{step.durationMs} ms</span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300 break-words">{step.summary}</p>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-1 pt-2">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Response</p>
                <div className="loom-markdown text-sm text-slate-800 dark:text-slate-200">
                  <ReactMarkdown>{selectedHistoryRun.response}</ReactMarkdown>
                </div>
              </div>
            </div>
          ) : messages.length === 0 ? (
            <div className="py-10 max-w-2xl mx-auto space-y-6">
              <div className="space-y-2">
                <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
                  Autonomous Agent Workspace
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  Give Loom a multi-step objective. It can recall long-term memories, persist new lessons, author and execute its own reusable skills, invoke connected external tools, and propose files to save in Google Drive.
                </p>
              </div>

              <div className="space-y-2.5">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Try an agentic workflow
                </p>
                <div className="space-y-2">
                  {STARTER_PROMPTS.map((sample, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setPrompt(sample)}
                      className="w-full text-left px-4 py-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-sm text-slate-700 dark:text-slate-300 transition-colors flex items-start justify-between gap-3"
                    >
                      <span className="leading-relaxed">{sample}</span>
                      <Play className="w-3.5 h-3.5 mt-1 shrink-0 text-slate-400" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === 'user';
              const traceOpen = Boolean(expandedTraces[msg.id]);
              return (
                <div key={msg.id} className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-medium text-slate-800 dark:text-slate-200">
                      {isUser ? 'You' : 'Loom Agent'}
                    </span>
                    {!isUser && (
                      <div className="flex items-center gap-2 font-mono tabular-nums">
                        {msg.provider && <span>{msg.provider}/{msg.model}</span>}
                        {msg.durationMs !== undefined && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{(msg.durationMs / 1000).toFixed(2)}s</span>
                          </>
                        )}
                        {Boolean(msg.memoriesCreated) && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-emerald-700 dark:text-emerald-400">
                              +{msg.memoriesCreated} memory
                            </span>
                          </>
                        )}
                        {Boolean(msg.skillsCreated) && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-blue-700 dark:text-blue-400">
                              +{msg.skillsCreated} skill
                            </span>
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  {!isUser && msg.steps && msg.steps.length > 0 && (
                    <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                      <button
                        type="button"
                        onClick={() => toggleTrace(msg.id)}
                        className="w-full px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-950/70 flex items-center justify-between hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
                      >
                        <span className="flex items-center gap-1.5">
                          {traceOpen ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                          <span>Execution trace</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums font-mono">{msg.steps.length} steps</span>
                        </span>
                        <span className="text-slate-400">
                          {traceOpen ? 'Hide' : 'Inspect'}
                        </span>
                      </button>

                      {traceOpen && (
                        <div className="divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-slate-900">
                          {msg.steps.map((step) => (
                            <div key={step.index} className="px-3.5 py-2.5 text-xs space-y-1">
                              <div className="flex items-center justify-between">
                                <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                                  {step.index}. {step.toolName ? `${step.kind}: ${step.toolName}` : step.kind}
                                </span>
                                <span className="font-mono tabular-nums text-slate-400">
                                  {step.durationMs} ms
                                </span>
                              </div>
                              <p className="text-slate-600 dark:text-slate-400 break-words">
                                {step.summary}
                              </p>
                              {step.payload && (
                                <pre className="mt-1 p-2 rounded bg-slate-950 text-slate-300 font-mono text-[11px] overflow-x-auto">
                                  {step.payload}
                                </pre>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div
                    className={`text-sm leading-relaxed ${
                      isUser
                        ? 'bg-slate-100 dark:bg-slate-800/80 text-slate-900 dark:text-slate-100 rounded-lg px-4 py-3 whitespace-pre-wrap'
                        : 'loom-markdown text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {isUser ? msg.content : <ReactMarkdown>{msg.content}</ReactMarkdown>}
                  </div>

                  {!isUser && msg.pendingDriveActions && msg.pendingDriveActions.length > 0 && (
                    <div className="pt-1 space-y-2">
                      {msg.pendingDriveActions.map((act) => (
                        <div
                          key={act.id}
                          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-lg border border-blue-200 dark:border-blue-900 bg-blue-50/70 dark:bg-blue-950/30"
                        >
                          <div className="space-y-0.5">
                            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                              <FolderUp className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                              <span>Pending Google Drive Save: {act.fileName}</span>
                            </p>
                            <p className="text-xs text-slate-600 dark:text-slate-400">{act.reason}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => onConfirmDriveAction(act)}
                            className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
                          >
                            Review &amp; Confirm Save
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}

          {running && (
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 py-2">
              <Clock className="w-3.5 h-3.5 animate-spin" />
              <span>Agent is reasoning, checking memory, and invoking tools...</span>
            </div>
          )}

          {error && (
            <div className="p-3.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
        </div>

        {/* Prompt Input */}
        <form
          onSubmit={handleSubmit}
          className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50"
        >
          <div className="flex items-end gap-3">
            <textarea
              rows={2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              placeholder="Ask Loom to solve a task, remember context, create a skill, or call a connected tool..."
              className="flex-1 resize-none rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <button
              type="submit"
              disabled={running || !prompt.trim()}
              className="h-10 px-4 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 text-sm font-medium hover:bg-slate-800 dark:hover:bg-white transition-colors disabled:opacity-50 inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Run</span>
            </button>
          </div>
        </form>
      </div>

      {/* Right Column: Recent Execution History */}
      <div className="xl:col-span-4 flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-slate-500" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Recent Runs
            </h3>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">{runs.length}</span>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 max-h-[640px]">
          {runs.length === 0 ? (
            <div className="p-6 text-center space-y-1.5">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                No agent runs yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Completed runs and tool traces persist automatically in Firebase.
              </p>
            </div>
          ) : (
            runs.map((run) => {
              const selected = selectedHistoryRun?.id === run.id;
              return (
                <div
                  key={run.id}
                  className={`px-4 py-3.5 transition-colors ${
                    selected
                      ? 'bg-slate-100 dark:bg-slate-800/80'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedHistoryRun(run)}
                      className="text-left flex-1 min-w-0 space-y-1"
                    >
                      <p className="text-xs font-medium text-slate-900 dark:text-slate-100 line-clamp-2">
                        {run.prompt}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        {run.provider} · {run.steps.length} steps · {(run.durationMs / 1000).toFixed(1)}s
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (selected) setSelectedHistoryRun(null);
                        onDeleteRun(run.id);
                      }}
                      className="p-1.5 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                      aria-label="Delete run record"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
