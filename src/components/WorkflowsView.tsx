import { ArrowDown, ArrowUp, FolderUp, Play, Plus, Save, Trash2 } from 'lucide-react';
import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import type {
  LlmProviderOption,
  MemoryItem,
  SkillItem,
  VaultEntry,
  WorkflowItem,
  WorkflowStep,
} from '../types/loom';
import { generateDocId } from '../types/loom';
import { authenticatedApiFetch } from '../lib/apiClient';

interface WorkflowsViewProps {
  workflows: WorkflowItem[];
  providerOptions: LlmProviderOption[];
  skills: SkillItem[];
  memories: MemoryItem[];
  vaultEntries: VaultEntry[];
  driveConnected: boolean;
  onCreateWorkflow: (input: { name: string; description: string; steps: WorkflowStep[] }) => Promise<string>;
  onUpdateWorkflow: (
    workflowId: string,
    input: { name: string; description: string; steps: WorkflowStep[] }
  ) => Promise<void>;
  onRecordRun: (workflowId: string, nextRunCount: number, output: string) => Promise<void>;
  onDeleteWorkflow: (workflowId: string) => Promise<void>;
  onSaveOutputToMemory: (title: string, content: string) => Promise<void>;
  onRequestDriveExport: (workflow: WorkflowItem, outputText: string) => void;
}

const WORKFLOW_TEMPLATES: Array<{ name: string; description: string; steps: Omit<WorkflowStep, 'id'>[] }> = [
  {
    name: 'Research -> Critique -> Action Brief',
    description: 'Drafts a structured analysis, challenges weak assumptions in a second step, and outputs an executive checklist.',
    steps: [
      {
        title: 'Initial Synthesis',
        type: 'llm',
        provider: 'gemini',
        model: 'gemini-4-hydrogen',
        promptTemplate: 'Analyze the following topic in depth with key trade-offs and technical options:\n\n{{input}}',
      },
      {
        title: 'Adversarial Critique & Refinement',
        type: 'llm',
        provider: 'gemini',
        model: 'gemini-4-hydrogen',
        promptTemplate:
          'Critique the following draft for blind spots, security risks, and missing metrics, then produce a crisp final action plan:\n\n{{prev_output}}',
      },
    ],
  },
  {
    name: 'Meeting Notes -> Structured Decision Log',
    description: 'Extracts decisions, owners, and open risks from raw notes into clean reusable documentation.',
    steps: [
      {
        title: 'Extract Structured Items',
        type: 'llm',
        provider: 'gemini',
        model: 'gemini-4-hydrogen',
        promptTemplate:
          'Extract Decisions, Action Items (with owner), and Risks from these raw notes:\n\n{{input}}',
      },
      {
        title: 'Executive Summary & Next Steps',
        type: 'llm',
        provider: 'gemini',
        model: 'gemini-4-hydrogen',
        promptTemplate:
          'Turn this extracted breakdown into a concise shareable engineering update with clear priorities:\n\n{{prev_output}}',
      },
    ],
  },
];

export function WorkflowsView({
  workflows,
  providerOptions,
  skills,
  memories,
  vaultEntries,
  driveConnected,
  onCreateWorkflow,
  onUpdateWorkflow,
  onRecordRun,
  onDeleteWorkflow,
  onSaveOutputToMemory,
  onRequestDriveExport,
}: WorkflowsViewProps) {
  const [selectedId, setSelectedId] = useState<string | null>(workflows[0]?.id ?? null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [steps, setSteps] = useState<WorkflowStep[]>([]);

  const [runInput, setRunInput] = useState('');
  const [running, setRunning] = useState(false);
  const [stepOutputs, setStepOutputs] = useState<Array<{ title: string; output: string; durationMs: number }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const selectedWorkflow = workflows.find((w) => w.id === selectedId) ?? workflows[0] ?? null;

  const defaultStepOption =
    providerOptions.find((o) => !o.isBuiltIn) || providerOptions[0];

  function startNewWorkflow() {
    setSelectedId(null);
    setName('New Modular Pipeline');
    setDescription('Chain multiple LLMs or skills together.');
    setSteps([
      {
        id: generateDocId('st'),
        title: 'Step 1: Analyze Input',
        type: 'llm',
        provider: defaultStepOption?.provider || '',
        model: defaultStepOption?.model || '',
        vaultEntryId: defaultStepOption?.vaultEntry?.id,
        promptTemplate: 'Analyze and structure the following request:\n\n{{input}}',
      },
    ]);
    setEditing(true);
    setStepOutputs([]);
    setError(null);
  }

  function startEditExisting(wf: WorkflowItem) {
    setSelectedId(wf.id);
    setName(wf.name);
    setDescription(wf.description);
    setSteps(wf.steps.map((s) => ({ ...s })));
    setEditing(true);
    setError(null);
  }

  async function handleImportTemplate(tpl: (typeof WORKFLOW_TEMPLATES)[number]) {
    setError(null);
    try {
      const id = await onCreateWorkflow({
        name: tpl.name,
        description: tpl.description,
        steps: tpl.steps.map((s) => ({
          ...s,
          id: generateDocId('st'),
          provider: defaultStepOption?.provider || s.provider,
          model: defaultStepOption?.model || s.model,
          vaultEntryId: defaultStepOption?.vaultEntry?.id,
        })),
      });
      setSelectedId(id);
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create template workflow.');
    }
  }

  async function handleSaveWorkflow(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || steps.length === 0) return;
    setError(null);
    try {
      if (selectedId && workflows.some((w) => w.id === selectedId)) {
        await onUpdateWorkflow(selectedId, { name, description, steps });
      } else {
        const newId = await onCreateWorkflow({ name, description, steps });
        setSelectedId(newId);
      }
      setEditing(false);
      setStatusMessage('Workflow saved to Firebase.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save workflow.');
    }
  }

  function addStep() {
    if (steps.length >= 12) return;
    setSteps((prev) => [
      ...prev,
      {
        id: generateDocId('st'),
        title: `Step ${prev.length + 1}`,
        type: 'llm',
        provider: defaultStepOption?.provider || '',
        model: defaultStepOption?.model || '',
        vaultEntryId: defaultStepOption?.vaultEntry?.id,
        promptTemplate: 'Build on the previous step output:\n\n{{prev_output}}',
      },
    ]);
  }

  function moveStep(index: number, dir: -1 | 1) {
    const target = index + dir;
    if (target < 0 || target >= steps.length) return;
    const copy = [...steps];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    setSteps(copy);
  }

  async function handleRunWorkflow() {
    if (!selectedWorkflow || !runInput.trim() || running) return;
    setRunning(true);
    setError(null);
    setStatusMessage(null);
    setStepOutputs([]);

    try {
      let prevOutput = '';
      const collected: Array<{ title: string; output: string; durationMs: number }> = [];

      for (const step of selectedWorkflow.steps) {
        const vaultEntry = step.vaultEntryId
          ? vaultEntries.find((v) => v.id === step.vaultEntryId)
          : vaultEntries.find((v) => v.category === 'llm' && v.provider === step.provider);

        const skillObj = step.type === 'skill' && step.skillId
          ? skills.find((s) => s.id === step.skillId)
          : undefined;

        const res = await authenticatedApiFetch<{ output: string; durationMs: number }>(
          '/api/workflows/run-step',
          {
            method: 'POST',
            body: {
              step,
              inputText: runInput,
              previousOutput: prevOutput,
              vaultLlm: vaultEntry
                ? {
                    baseUrl: vaultEntry.baseUrl,
                    ciphertext: vaultEntry.ciphertext,
                    iv: vaultEntry.iv,
                    authTag: vaultEntry.authTag,
                  }
                : undefined,
              skill: skillObj,
              connectors: vaultEntries.filter((v) => v.category === 'tool'),
              memories: memories.slice(0, 8),
            },
          }
        );

        prevOutput = res.output;
        collected.push({ title: step.title, output: res.output, durationMs: res.durationMs });
        setStepOutputs([...collected]);
      }

      await onRecordRun(selectedWorkflow.id, selectedWorkflow.runCount + 1, prevOutput);
      setStatusMessage(`Completed ${selectedWorkflow.steps.length} modular steps.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Workflow execution failed.');
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
      {/* Left List */}
      <div className="xl:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Modular Workflows
          </h2>
          <button
            type="button"
            onClick={startNewWorkflow}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Workflow</span>
          </button>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {workflows.length === 0 ? (
            <div className="p-5 space-y-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No workflows saved yet. Start from a template below or build a custom multi-LLM chain.
              </p>
              <div className="space-y-2">
                {WORKFLOW_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.name}
                    type="button"
                    onClick={() => void handleImportTemplate(tpl)}
                    className="w-full text-left p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors space-y-1"
                  >
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      + {tpl.name}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {tpl.description}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            workflows.map((wf) => {
              const active = !editing && selectedWorkflow?.id === wf.id;
              return (
                <div
                  key={wf.id}
                  className={`px-5 py-3.5 flex items-start justify-between gap-2 transition-colors ${
                    active ? 'bg-slate-100 dark:bg-slate-800/80' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedId(wf.id);
                      setEditing(false);
                      setStepOutputs([]);
                    }}
                    className="text-left flex-1 min-w-0 space-y-1"
                  >
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {wf.name}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {wf.steps.length} steps · {wf.runCount} runs
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDeleteWorkflow(wf.id)}
                    className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                    aria-label="Delete workflow"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {workflows.length > 0 && (
          <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-2">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Starter Templates
            </p>
            <div className="space-y-1.5">
              {WORKFLOW_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.name}
                  type="button"
                  onClick={() => void handleImportTemplate(tpl)}
                  className="w-full text-left text-xs text-blue-600 dark:text-blue-400 hover:underline"
                >
                  + Import {tpl.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Right Builder / Runner */}
      <div className="xl:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
        {editing ? (
          <form onSubmit={handleSaveWorkflow} className="space-y-5">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {selectedId ? 'Edit Modular Workflow' : 'Create Modular Workflow'}
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Workflow</span>
                </button>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Workflow Name
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Description
                </label>
                <input
                  type="text"
                  maxLength={600}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Pipeline Steps ({steps.length}/12)
                </p>
                <button
                  type="button"
                  onClick={addStep}
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Step</span>
                </button>
              </div>

              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {steps.map((step, idx) => (
                  <div key={step.id} className="p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-mono font-semibold text-slate-500">
                        Step {idx + 1}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveStep(idx, -1)}
                          disabled={idx === 0}
                          className="p-1 text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 disabled:opacity-30"
                          aria-label="Move step up"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveStep(idx, 1)}
                          disabled={idx === steps.length - 1}
                          className="p-1 text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 disabled:opacity-30"
                          aria-label="Move step down"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        {steps.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setSteps((prev) => prev.filter((_, i) => i !== idx))}
                            className="p-1 text-slate-400 hover:text-red-600"
                            aria-label="Remove step"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid sm:grid-cols-3 gap-3">
                      <input
                        type="text"
                        value={step.title}
                        onChange={(e) =>
                          setSteps((prev) =>
                            prev.map((s, i) => (i === idx ? { ...s, title: e.target.value } : s))
                          )
                        }
                        placeholder="Step title"
                        className="h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />

                      <select
                        value={step.type}
                        onChange={(e) =>
                          setSteps((prev) =>
                            prev.map((s, i) =>
                              i === idx ? { ...s, type: e.target.value as 'llm' | 'skill' } : s
                            )
                          )
                        }
                        className="h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="llm">LLM Prompt Step</option>
                        <option value="skill">Execute Saved Skill</option>
                      </select>

                      {step.type === 'skill' ? (
                        <select
                          value={step.skillId || ''}
                          onChange={(e) =>
                            setSteps((prev) =>
                              prev.map((s, i) => (i === idx ? { ...s, skillId: e.target.value } : s))
                            )
                          }
                          className="h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                        >
                          <option value="">Choose a skill...</option>
                          {skills.map((sk) => (
                            <option key={sk.id} value={sk.id}>
                              {sk.name} (v{sk.version})
                            </option>
                          ))}
                        </select>
                      ) : (
                        <select
                          value={step.vaultEntryId || step.provider}
                          onChange={(e) => {
                            const opt = providerOptions.find(
                              (o) => o.id === e.target.value || o.provider === e.target.value
                            );
                            if (opt) {
                              setSteps((prev) =>
                                prev.map((s, i) =>
                                  i === idx
                                    ? {
                                        ...s,
                                        provider: opt.provider,
                                        model: opt.model,
                                        vaultEntryId: opt.vaultEntry?.id,
                                      }
                                    : s
                                )
                              );
                            }
                          }}
                          className="h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                        >
                          {providerOptions.map((opt) => (
                            <option key={opt.id} value={opt.vaultEntry?.id || opt.provider}>
                              {opt.label} ({opt.model})
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <textarea
                      rows={3}
                      value={step.promptTemplate}
                      onChange={(e) =>
                        setSteps((prev) =>
                          prev.map((s, i) =>
                            i === idx ? { ...s, promptTemplate: e.target.value } : s
                          )
                        )
                      }
                      placeholder="Use {{input}} for initial input and {{prev_output}} for previous step output..."
                      className="w-full p-2.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                ))}
              </div>
            </div>
          </form>
        ) : selectedWorkflow ? (
          <div className="space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div className="space-y-1">
                <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {selectedWorkflow.name}
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  {selectedWorkflow.description}
                </p>
              </div>
              <button
                type="button"
                onClick={() => startEditExisting(selectedWorkflow)}
                className="px-3.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Edit Pipeline
              </button>
            </div>

            {/* Pipeline Summary */}
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
              {selectedWorkflow.steps.map((step, idx) => (
                <div key={step.id} className="px-4 py-3 flex items-center justify-between gap-4 text-xs">
                  <div>
                    <span className="font-mono text-slate-400 mr-2">0{idx + 1}.</span>
                    <span className="font-medium text-slate-900 dark:text-slate-100">{step.title}</span>
                  </div>
                  <span className="font-mono text-slate-500 dark:text-slate-400">
                    {step.type === 'skill' ? 'Skill Execution' : `${step.provider} / ${step.model}`}
                  </span>
                </div>
              ))}
            </div>

            {/* Runner Input */}
            <div className="space-y-3">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Workflow Input
              </label>
              <textarea
                rows={3}
                value={runInput}
                onChange={(e) => setRunInput(e.target.value)}
                placeholder="Paste source notes, topic brief, or task input to pass into {{input}}..."
                className="w-full p-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => void handleRunWorkflow()}
                  disabled={running || !runInput.trim()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{running ? 'Running pipeline...' : 'Run Workflow'}</span>
                </button>

                {stepOutputs.length > 0 && (
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        void onSaveOutputToMemory(
                          `Workflow: ${selectedWorkflow.name}`,
                          stepOutputs[stepOutputs.length - 1].output
                        )
                      }
                      className="text-xs font-medium text-slate-700 dark:text-slate-300 hover:underline"
                    >
                      Save output to Memory
                    </button>
                    {driveConnected && (
                      <button
                        type="button"
                        onClick={() =>
                          onRequestDriveExport(
                            selectedWorkflow,
                            stepOutputs[stepOutputs.length - 1].output
                          )
                        }
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        <FolderUp className="w-3.5 h-3.5" />
                        <span>Export to Google Drive</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {statusMessage && (
              <p className="text-xs text-emerald-700 dark:text-emerald-400">{statusMessage}</p>
            )}
            {error && (
              <div className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            {/* Step Outputs */}
            {stepOutputs.length > 0 && (
              <div className="space-y-4 pt-2">
                {stepOutputs.map((res, idx) => (
                  <div
                    key={idx}
                    className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden"
                  >
                    <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        Step {idx + 1}: {res.title}
                      </span>
                      <span className="font-mono tabular-nums text-slate-500">
                        {(res.durationMs / 1000).toFixed(2)}s
                      </span>
                    </div>
                    <div className="p-4 loom-markdown text-sm text-slate-800 dark:text-slate-200">
                      <ReactMarkdown>{res.output}</ReactMarkdown>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="py-12 text-center space-y-3">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Compose Modular Multi-LLM Workflows
            </h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Chain Gemini, DeepSeek, ChatGPT, Claude, and your self-created skills into repeatable pipelines persisted in Firebase and exportable to Google Drive.
            </p>
            <button
              type="button"
              onClick={startNewWorkflow}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950"
            >
              Create First Workflow
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
