import {
  Bot,
  Check,
  Code2,
  Cpu,
  FileCode2,
  FolderOpen,
  MessageSquare,
  Play,
  Plus,
  Save,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { authenticatedApiFetch } from '../lib/apiClient';
import {
  AGENT_BOT_PRESETS,
  type AgentAccentColor,
  type AgentBotStyle,
  type AgentComputerFile,
  type AgentProfile,
  type ComputerFileMutation,
  type LlmProviderOption,
  sanitizeAgentHandle,
} from '../types/loom';

interface AgentsViewProps {
  agents: AgentProfile[];
  providerOptions: LlmProviderOption[];
  selectedAgentId: string | null;
  activeAgentFiles: AgentComputerFile[];
  onSelectAgent: (agentId: string | null) => void;
  onCreateAgent: (
    input: {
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
    },
    starterFiles?: Array<{ path: string; content: string; mimeType: string; executable?: boolean }>
  ) => Promise<string>;
  onUpdateAgent: (
    agentId: string,
    updates: {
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
    }
  ) => Promise<void>;
  onDeleteAgent: (agent: AgentProfile) => void;
  onUpsertComputerFile: (
    agentId: string,
    input: {
      fileId?: string;
      path: string;
      content: string;
      mimeType?: string;
      executable?: boolean;
    }
  ) => Promise<string>;
  onDeleteComputerFile: (agentId: string, fileId: string) => Promise<void>;
  onApplyComputerMutations: (agentId: string, mutations: ComputerFileMutation[]) => Promise<void>;
  onLaunchAgentInConsole: (agent: AgentProfile) => void;
}

const ACCENT_BADGE_CLASSES: Record<AgentAccentColor, string> = {
  slate: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200',
  blue: 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300',
  emerald: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  amber: 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
  rose: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
  indigo: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
};

interface TerminalLine {
  id: string;
  command: string;
  cwd: string;
  stdout: string;
  stderr: string;
  exitCode: number;
}

export function AgentsView({
  agents,
  providerOptions,
  selectedAgentId,
  activeAgentFiles,
  onSelectAgent,
  onCreateAgent,
  onUpdateAgent,
  onDeleteAgent,
  onUpsertComputerFile,
  onDeleteComputerFile,
  onApplyComputerMutations,
  onLaunchAgentInConsole,
}: AgentsViewProps) {
  const [creating, setCreating] = useState(false);
  const [activeTab, setActiveTab] = useState<'computer' | 'settings'>('computer');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Create form state
  const [newName, setNewName] = useState('Pulse Bot');
  const [newHandle, setNewHandle] = useState('pulse');
  const [newRole, setNewRole] = useState('Candid Real-Time Research & Terminal Bot');
  const [newDescription, setNewDescription] = useState(
    'Sharp, direct, truth-seeking AI bot with live web search and its own persistent computer.'
  );
  const [newBotStyle, setNewBotStyle] = useState<AgentBotStyle>('pulse');
  const [newAccentColor, setNewAccentColor] = useState<AgentAccentColor>('indigo');
  const [newSystemPrompt, setNewSystemPrompt] = useState(AGENT_BOT_PRESETS[0].systemPrompt);
  const defaultVaultOption = useMemo(
    () => providerOptions.find((o) => !o.isBuiltIn) || null,
    [providerOptions]
  );

  const [newOptionId, setNewOptionId] = useState(
    () => providerOptions.find((o) => !o.isBuiltIn)?.id || ''
  );
  const [newModel, setNewModel] = useState(
    () => providerOptions.find((o) => !o.isBuiltIn)?.model || ''
  );
  const [newComputerEnabled, setNewComputerEnabled] = useState(true);
  const [newWebEnabled, setNewWebEnabled] = useState(true);
  const [newMemoryEnabled, setNewMemoryEnabled] = useState(true);
  const [newSelfImproveEnabled, setNewSelfImproveEnabled] = useState(true);
  const [newWorkspaceEnabled, setNewWorkspaceEnabled] = useState(true);
  const [starterFiles, setStarterFiles] = useState(AGENT_BOT_PRESETS[0].starterFiles);

  // Edit active agent form state
  const selectedAgent = useMemo(
    () => agents.find((a) => a.id === selectedAgentId) || agents[0] || null,
    [agents, selectedAgentId]
  );

  const [editName, setEditName] = useState('');
  const [editHandle, setEditHandle] = useState('');
  const [editRole, setEditRole] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editSystemPrompt, setEditSystemPrompt] = useState('');
  const [editBotStyle, setEditBotStyle] = useState<AgentBotStyle>('pulse');
  const [editAccentColor, setEditAccentColor] = useState<AgentAccentColor>('indigo');
  const [editOptionId, setEditOptionId] = useState('');
  const [editModel, setEditModel] = useState('');
  const [editComputerEnabled, setEditComputerEnabled] = useState(true);
  const [editWebEnabled, setEditWebEnabled] = useState(true);
  const [editMemoryEnabled, setEditMemoryEnabled] = useState(true);
  const [editSelfImproveEnabled, setEditSelfImproveEnabled] = useState(true);
  const [editWorkspaceEnabled, setEditWorkspaceEnabled] = useState(true);

  // Computer filesystem & terminal state
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const [newFileOpen, setNewFileOpen] = useState(false);
  const [newFilePath, setNewFilePath] = useState('');
  const [editorContent, setEditorContent] = useState('');
  const [editorDirty, setEditorDirty] = useState(false);
  const [termCommand, setTermCommand] = useState('');
  const [termBusy, setTermBusy] = useState(false);
  const [termHistory, setTermHistory] = useState<TerminalLine[]>([]);

  useEffect(() => {
    if (!selectedAgent) return;
    setEditName(selectedAgent.name);
    setEditHandle(selectedAgent.handle);
    setEditRole(selectedAgent.role);
    setEditDescription(selectedAgent.description);
    setEditSystemPrompt(selectedAgent.systemPrompt);
    setEditBotStyle(
      (['pulse', 'analyst', 'coder', 'assistant'].includes(selectedAgent.botStyle)
        ? selectedAgent.botStyle
        : 'pulse') as AgentBotStyle
    );
    setEditAccentColor(selectedAgent.accentColor);
    const matchingOpt =
      providerOptions.find((o) => o.vaultEntry?.id === selectedAgent.vaultEntryId) ||
      providerOptions.find((o) => o.provider === selectedAgent.provider) ||
      defaultVaultOption;
    setEditOptionId(matchingOpt?.id || '');
    setEditModel(selectedAgent.model || matchingOpt?.model || '');
    setEditComputerEnabled(selectedAgent.computerEnabled);
    setEditWebEnabled(selectedAgent.webEnabled);
    setEditMemoryEnabled(selectedAgent.memoryEnabled);
    setEditSelfImproveEnabled(selectedAgent.selfImproveEnabled);
    setEditWorkspaceEnabled(selectedAgent.workspaceEnabled);
    setTermHistory([]);
    setNotice(null);
    setError(null);
  }, [selectedAgent, providerOptions]);

  const activeFile = useMemo(
    () => activeAgentFiles.find((f) => f.id === selectedFileId) || activeAgentFiles[0] || null,
    [activeAgentFiles, selectedFileId]
  );

  useEffect(() => {
    if (activeFile) {
      setEditorContent(activeFile.content);
      setEditorDirty(false);
    } else {
      setEditorContent('');
      setEditorDirty(false);
    }
  }, [activeFile]);

  function applyPreset(presetId: string) {
    const preset = AGENT_BOT_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setNewName(preset.name);
    setNewHandle(preset.handle);
    setNewRole(preset.role);
    setNewDescription(preset.description);
    setNewBotStyle(preset.botStyle);
    setNewAccentColor(preset.accentColor);
    setNewSystemPrompt(preset.systemPrompt);
    setStarterFiles(preset.starterFiles);
    const preferredOpt = defaultVaultOption || providerOptions[0];
    if (preferredOpt) {
      setNewOptionId(preferredOpt.id);
      setNewModel(preferredOpt.model);
    }
    setCreating(true);
    setError(null);
  }

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const opt = providerOptions.find((o) => o.id === newOptionId) || defaultVaultOption || providerOptions[0];
      const cleanHandle = sanitizeAgentHandle(newHandle || newName);
      const id = await onCreateAgent(
        {
          name: newName.trim(),
          handle: cleanHandle,
          role: newRole.trim() || 'AI Agent Bot',
          description: newDescription.trim(),
          systemPrompt: newSystemPrompt.trim(),
          provider: opt?.provider || 'gemini',
          model: newModel.trim() || opt?.model || 'gemini-4-hydrogen',
          vaultEntryId: opt?.vaultEntry?.id,
          computerEnabled: newComputerEnabled,
          webEnabled: newWebEnabled,
          memoryEnabled: newMemoryEnabled,
          selfImproveEnabled: newSelfImproveEnabled,
          workspaceEnabled: newWorkspaceEnabled,
          botStyle: newBotStyle,
          accentColor: newAccentColor,
        },
        starterFiles
      );
      setCreating(false);
      onSelectAgent(id);
      setActiveTab('computer');
      setNotice(`Created "${newName.trim()}" (@${cleanHandle}) with an isolated computer.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create AI agent.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedAgent || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const opt = providerOptions.find((o) => o.id === editOptionId) || providerOptions[0];
      await onUpdateAgent(selectedAgent.id, {
        name: editName.trim() || selectedAgent.name,
        handle: sanitizeAgentHandle(editHandle || editName),
        role: editRole.trim() || selectedAgent.role,
        description: editDescription.trim(),
        systemPrompt: editSystemPrompt.trim() || selectedAgent.systemPrompt,
        provider: opt?.provider || selectedAgent.provider,
        model: editModel.trim() || opt?.model || selectedAgent.model,
        vaultEntryId: opt?.vaultEntry?.id,
        computerEnabled: editComputerEnabled,
        webEnabled: editWebEnabled,
        memoryEnabled: editMemoryEnabled,
        selfImproveEnabled: editSelfImproveEnabled,
        workspaceEnabled: editWorkspaceEnabled,
        botStyle: editBotStyle,
        accentColor: editAccentColor,
      });
      setNotice(`Saved configuration for "${editName.trim() || selectedAgent.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save agent configuration.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateFile(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedAgent || !newFilePath.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const cleanPath = newFilePath.trim().startsWith('/')
        ? newFilePath.trim()
        : `/home/${selectedAgent.handle}/${newFilePath.trim()}`;
      const newId = await onUpsertComputerFile(selectedAgent.id, {
        path: cleanPath,
        content: cleanPath.endsWith('.js')
          ? `// ${cleanPath}\nconsole.log("Running on @${selectedAgent.handle} computer");\n`
          : `# ${cleanPath.split('/').pop()}\n\n`,
      });
      setSelectedFileId(newId);
      setNewFileOpen(false);
      setNewFilePath('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create file.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveActiveFile() {
    if (!selectedAgent || !activeFile) return;
    setBusy(true);
    setError(null);
    try {
      await onUpsertComputerFile(selectedAgent.id, {
        fileId: activeFile.id,
        path: activeFile.path,
        content: editorContent,
        mimeType: activeFile.mimeType,
        executable: activeFile.executable,
      });
      setEditorDirty(false);
      setNotice(`Saved ${activeFile.path}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save file.');
    } finally {
      setBusy(false);
    }
  }

  async function runTerminal(commandOverride?: string) {
    if (!selectedAgent || termBusy) return;
    const cmd = (commandOverride ?? termCommand).trim();
    if (!cmd) return;

    if (!commandOverride) setTermCommand('');
    setTermBusy(true);
    setError(null);

    try {
      const filesForExec = activeAgentFiles.map((f) => ({
        path: f.path,
        content: activeFile && f.id === activeFile.id && editorDirty ? editorContent : f.content,
        mimeType: f.mimeType,
        executable: f.executable,
      }));

      const res = await authenticatedApiFetch<{
        exitCode: number;
        cwd: string;
        stdout: string;
        stderr: string;
        mutations: ComputerFileMutation[];
      }>('/api/agent/computer/exec', {
        method: 'POST',
        body: {
          handle: selectedAgent.handle,
          files: filesForExec,
          command: cmd,
        },
      });

      if (res.mutations && res.mutations.length > 0) {
        await onApplyComputerMutations(selectedAgent.id, res.mutations);
      }

      setTermHistory((prev) => [
        ...prev,
        {
          id: `term_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          command: cmd,
          cwd: res.cwd,
          stdout: res.stdout,
          stderr: res.stderr,
          exitCode: res.exitCode,
        },
      ]);
    } catch (err) {
      setTermHistory((prev) => [
        ...prev,
        {
          id: `term_${Date.now()}`,
          command: cmd,
          cwd: `/home/${selectedAgent.handle}`,
          stdout: '',
          stderr: err instanceof Error ? err.message : 'Command failed.',
          exitCode: 1,
        },
      ]);
    } finally {
      setTermBusy(false);
    }
  }

  const editActiveOption =
    providerOptions.find((o) => o.id === editOptionId) || providerOptions[0];
  const newActiveOption =
    providerOptions.find((o) => o.id === newOptionId) || providerOptions[0];

  return (
    <div className="space-y-6">
      {/* Header & Quick Presets */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            AI Agents &amp; Dedicated Agent Computers
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Create autonomous bots (like <span className="font-mono">@pulse</span>) with their own isolated computer filesystem, Node/curl terminal, custom system persona, and assigned LLM engine. Invoke any bot directly or mention <span className="font-mono">@handle</span> in the Agent Console.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => applyPreset('pulse_bot')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-950/70 transition-colors whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>New Pulse Bot (@pulse)</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setNewName('Custom AI Agent');
              setNewHandle('agent');
              setNewRole('Autonomous Workspace Specialist');
              setNewDescription('');
              setNewBotStyle('assistant');
              setNewAccentColor('blue');
              setNewSystemPrompt(
                'You are a dedicated AI agent with your own persistent computer and live web access. Execute tasks thoroughly and store reusable outputs in your computer.'
              );
              setStarterFiles([]);
              setCreating((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add AI Agent</span>
          </button>
        </div>
      </div>

      {/* Create AI Agent Form */}
      {creating && (
        <form
          onSubmit={handleCreateSubmit}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
            <div className="space-y-0.5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Create AI Agent &amp; Provision Computer
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Start from a preset or customize persona, handle, LLM engine, and isolated computer capabilities.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {AGENT_BOT_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p.id)}
                  className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  {p.name}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                aria-label="Close agent form"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Agent Name
              </label>
              <input
                type="text"
                required
                maxLength={100}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Pulse Bot"
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Mention Handle (@)
              </label>
              <input
                type="text"
                required
                maxLength={48}
                value={newHandle}
                onChange={(e) => setNewHandle(e.target.value)}
                placeholder="pulse"
                className="w-full h-9 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Role / Specialization
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={newRole}
                onChange={(e) => setNewRole(e.target.value)}
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                LLM Engine
              </label>
              <select
                value={newOptionId}
                onChange={(e) => {
                  const opt = providerOptions.find((o) => o.id === e.target.value);
                  setNewOptionId(e.target.value);
                  if (opt) setNewModel(opt.model);
                }}
                className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {providerOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Model
              </label>
              {newActiveOption && newActiveOption.models.length > 0 ? (
                <select
                  value={newModel}
                  onChange={(e) => setNewModel(e.target.value)}
                  className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {newActiveOption.models.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={newModel}
                  onChange={(e) => setNewModel(e.target.value)}
                  className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              )}
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Bot Style
              </label>
              <select
                value={newBotStyle}
                onChange={(e) => setNewBotStyle(e.target.value as AgentBotStyle)}
                className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="pulse">Pulse (Real-time, direct, candid)</option>
                <option value="coder">Systems Coder (Scripts &amp; engineering)</option>
                <option value="analyst">Deep Analyst (Research &amp; briefings)</option>
                <option value="assistant">Autonomous Assistant</option>
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              System Persona &amp; Bot Instructions
            </label>
            <textarea
              rows={4}
              required
              value={newSystemPrompt}
              onChange={(e) => setNewSystemPrompt(e.target.value)}
              className="w-full p-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs text-slate-700 dark:text-slate-300">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={newComputerEnabled}
                onChange={(e) => setNewComputerEnabled(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Dedicated Computer (FS + Terminal)</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={newWebEnabled}
                onChange={(e) => setNewWebEnabled(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Live Web &amp; Brave Search</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={newMemoryEnabled}
                onChange={(e) => setNewMemoryEnabled(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Shared Memory</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={newSelfImproveEnabled}
                onChange={(e) => setNewSelfImproveEnabled(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Skill Forge</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={newWorkspaceEnabled}
                onChange={(e) => setNewWorkspaceEnabled(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Google Workspace</span>
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {busy ? 'Creating...' : 'Create AI Agent & Computer'}
            </button>
          </div>
        </form>
      )}

      {notice && (
        <div className="px-4 py-2.5 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-xs underline ml-4">
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div className="px-4 py-2.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Main Split Workspace: Agent List + Selected Agent Computer / Settings */}
      {agents.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-4">
          <Bot className="w-8 h-8 text-slate-400 mx-auto" />
          <div className="space-y-1 max-w-md mx-auto">
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              No custom AI agents or agent computers created yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Spin up a Pulse Bot (@pulse) or custom specialist with its own persistent computer, sandboxed Node/curl terminal, and direct @mention support in the Agent Console.
            </p>
          </div>
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => applyPreset('pulse_bot')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Create Pulse Bot (@pulse)</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Pane: AI Agent Roster */}
          <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden divide-y divide-slate-200 dark:divide-slate-800">
            <div className="px-4 py-3 bg-slate-50/70 dark:bg-slate-950/50 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Your AI Agents ({agents.length})
              </span>
              <span className="text-[11px] font-mono text-slate-400">@handle triggers</span>
            </div>
            {agents.map((ag) => {
              const active = selectedAgent?.id === ag.id;
              return (
                <div
                  key={ag.id}
                  className={`p-4 transition-colors ${
                    active ? 'bg-slate-100 dark:bg-slate-800/80' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectAgent(ag.id)}
                      className="text-left flex-1 min-w-0 space-y-1.5"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-2 py-0.5 text-[11px] font-mono rounded-md ${
                            ACCENT_BADGE_CLASSES[ag.accentColor] || ACCENT_BADGE_CLASSES.slate
                          }`}
                        >
                          @{ag.handle}
                        </span>
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {ag.name}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                        {ag.role}
                      </p>
                      <p className="text-[11px] font-mono text-slate-400">
                        {ag.provider}/{ag.model} · {ag.computerEnabled ? 'Computer ON' : 'No computer'} · {ag.runCount} runs
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteAgent(ag)}
                      className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                      aria-label={`Delete ${ag.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Right Pane: Selected Agent Computer & Persona Config */}
          {selectedAgent && (
            <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {selectedAgent.name}
                    </h3>
                    <span className="text-xs font-mono text-slate-500">
                      @{selectedAgent.handle}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Home: <code className="font-mono">/home/{selectedAgent.handle}</code> · Engine:{' '}
                    <span className="font-mono">{selectedAgent.provider}/{selectedAgent.model}</span>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setActiveTab('computer')}
                      className={`px-3 py-1 text-xs font-medium rounded-md inline-flex items-center gap-1.5 ${
                        activeTab === 'computer'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      <Cpu className="w-3.5 h-3.5" />
                      <span>Computer ({activeAgentFiles.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('settings')}
                      className={`px-3 py-1 text-xs font-medium rounded-md inline-flex items-center gap-1.5 ${
                        activeTab === 'settings'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      <Bot className="w-3.5 h-3.5" />
                      <span>Persona &amp; Engine</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => onLaunchAgentInConsole(selectedAgent)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>Chat in Console</span>
                  </button>
                </div>
              </div>

              {activeTab === 'computer' ? (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {/* Top Split: File Tree + File Editor */}
                  <div className="grid grid-cols-1 md:grid-cols-12 min-h-[320px]">
                    {/* Virtual Filesystem Explorer */}
                    <div className="md:col-span-4 border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 flex flex-col">
                      <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/70 dark:bg-slate-950/40">
                        <span className="text-xs font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                          <FolderOpen className="w-3.5 h-3.5 text-slate-500" />
                          <span>Files</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setNewFilePath(`/home/${selectedAgent.handle}/notes.md`);
                            setNewFileOpen((v) => !v);
                          }}
                          className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1"
                        >
                          <Plus className="w-3 h-3" />
                          <span>New</span>
                        </button>
                      </div>

                      {newFileOpen && (
                        <form
                          onSubmit={handleCreateFile}
                          className="p-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-2"
                        >
                          <input
                            type="text"
                            required
                            value={newFilePath}
                            onChange={(e) => setNewFilePath(e.target.value)}
                            placeholder={`/home/${selectedAgent.handle}/script.js`}
                            className="w-full h-8 px-2 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setNewFileOpen(false)}
                              className="px-2 py-1 text-[11px] rounded border border-slate-300 dark:border-slate-700"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              disabled={busy}
                              className="px-2.5 py-1 text-[11px] rounded bg-blue-600 text-white"
                            >
                              Create
                            </button>
                          </div>
                        </form>
                      )}

                      <div className="flex-1 overflow-y-auto max-h-[280px] divide-y divide-slate-100 dark:divide-slate-800/70">
                        {activeAgentFiles.length === 0 ? (
                          <p className="p-4 text-xs text-slate-400">
                            No files yet. Create a file or let @{selectedAgent.handle} write scripts here.
                          </p>
                        ) : (
                          activeAgentFiles.map((f) => {
                            const selected = activeFile?.id === f.id;
                            return (
                              <div
                                key={f.id}
                                className={`px-3 py-2 flex items-center justify-between gap-2 text-xs ${
                                  selected
                                    ? 'bg-blue-50/70 dark:bg-blue-950/30 text-blue-800 dark:text-blue-200'
                                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => setSelectedFileId(f.id)}
                                  className="flex items-center gap-1.5 text-left flex-1 min-w-0 font-mono truncate"
                                  title={f.path}
                                >
                                  <FileCode2 className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                                  <span className="truncate">{f.path}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void onDeleteComputerFile(selectedAgent.id, f.id)}
                                  className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 shrink-0"
                                  aria-label={`Delete ${f.path}`}
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>

                    {/* File Editor */}
                    <div className="md:col-span-8 flex flex-col">
                      {activeFile ? (
                        <>
                          <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-950/40">
                            <span className="text-xs font-mono text-slate-700 dark:text-slate-300 truncate">
                              {activeFile.path}
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                              {activeFile.path.endsWith('.js') && (
                                <button
                                  type="button"
                                  onClick={() => void runTerminal(`node ${activeFile.path}`)}
                                  disabled={termBusy}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/50"
                                >
                                  <Play className="w-3 h-3" />
                                  <span>Run Node</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void handleSaveActiveFile()}
                                disabled={busy || !editorDirty}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 disabled:opacity-40"
                              >
                                <Save className="w-3 h-3" />
                                <span>{editorDirty ? 'Save' : 'Saved'}</span>
                              </button>
                            </div>
                          </div>
                          <textarea
                            value={editorContent}
                            onChange={(e) => {
                              setEditorContent(e.target.value);
                              setEditorDirty(true);
                            }}
                            rows={11}
                            spellCheck={false}
                            className="flex-1 w-full p-4 text-xs font-mono leading-relaxed bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none resize-none"
                          />
                        </>
                      ) : (
                        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-xs text-slate-400 space-y-2">
                          <Code2 className="w-6 h-6" />
                          <span>Select a file on the left or create a new file to inspect or edit.</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Bottom: Sandboxed Agent Computer Terminal */}
                  <div className="bg-slate-950 text-slate-200 p-4 space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono font-semibold text-slate-300 flex items-center gap-1.5">
                        <Terminal className="w-3.5 h-3.5 text-emerald-400" />
                        <span>@{selectedAgent.handle} Computer Terminal (LoomOS Sandbox)</span>
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">
                        ls · cat · grep · node · curl · echo
                      </span>
                    </div>

                    <div className="max-h-52 overflow-y-auto space-y-2 font-mono text-xs">
                      {termHistory.length === 0 ? (
                        <p className="text-slate-500">
                          Try <span className="text-slate-300">ls</span>,{' '}
                          <span className="text-slate-300">node /home/{selectedAgent.handle}/brief.js</span>, or{' '}
                          <span className="text-slate-300">help</span>.
                        </p>
                      ) : (
                        termHistory.map((item) => (
                          <div key={item.id} className="space-y-1">
                            <p className="text-emerald-400">
                              {selectedAgent.handle}@loom:{item.cwd}${' '}
                              <span className="text-slate-100">{item.command}</span>
                            </p>
                            {item.stdout && (
                              <pre className="whitespace-pre-wrap text-slate-300 pl-2">{item.stdout}</pre>
                            )}
                            {item.stderr && (
                              <pre className="whitespace-pre-wrap text-rose-400 pl-2">{item.stderr}</pre>
                            )}
                          </div>
                        ))
                      )}
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void runTerminal();
                      }}
                      className="flex items-center gap-2 pt-1"
                    >
                      <span className="font-mono text-xs text-emerald-400 shrink-0">
                        {selectedAgent.handle}@loom:~$
                      </span>
                      <input
                        type="text"
                        value={termCommand}
                        onChange={(e) => setTermCommand(e.target.value)}
                        placeholder="Enter command (e.g. ls, node brief.js, curl https://api.github.com)"
                        className="flex-1 h-8 px-2.5 text-xs font-mono rounded bg-slate-900 border border-slate-800 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                      />
                      <button
                        type="submit"
                        disabled={termBusy || !termCommand.trim()}
                        className="h-8 px-3 text-xs font-medium rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
                      >
                        {termBusy ? 'Running...' : 'Run'}
                      </button>
                    </form>
                  </div>
                </div>
              ) : (
                /* Settings / Persona Tab */
                <form onSubmit={handleSaveSettings} className="p-5 space-y-4">
                  <div className="grid sm:grid-cols-3 gap-4">
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Agent Name
                      </label>
                      <input
                        type="text"
                        required
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Mention Handle
                      </label>
                      <input
                        type="text"
                        required
                        value={editHandle}
                        onChange={(e) => setEditHandle(e.target.value)}
                        className="w-full h-9 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Role
                      </label>
                      <input
                        type="text"
                        required
                        value={editRole}
                        onChange={(e) => setEditRole(e.target.value)}
                        className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-3 gap-4">
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Assigned LLM Engine
                      </label>
                      <select
                        value={editOptionId}
                        onChange={(e) => {
                          const opt = providerOptions.find((o) => o.id === e.target.value);
                          setEditOptionId(e.target.value);
                          if (opt) setEditModel(opt.model);
                        }}
                        className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        {providerOptions.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Model
                      </label>
                      {editActiveOption && editActiveOption.models.length > 0 ? (
                        <select
                          value={editModel}
                          onChange={(e) => setEditModel(e.target.value)}
                          className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                        >
                          {editActiveOption.models.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          value={editModel}
                          onChange={(e) => setEditModel(e.target.value)}
                          className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                      )}
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Badge Color
                      </label>
                      <select
                        value={editAccentColor}
                        onChange={(e) => setEditAccentColor(e.target.value as AgentAccentColor)}
                        className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="indigo">Indigo</option>
                        <option value="blue">Blue</option>
                        <option value="emerald">Emerald</option>
                        <option value="amber">Amber</option>
                        <option value="rose">Rose</option>
                        <option value="slate">Slate</option>
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Description
                    </label>
                    <input
                      type="text"
                      value={editDescription}
                      onChange={(e) => setEditDescription(e.target.value)}
                      className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      System Prompt &amp; Bot Behavior
                    </label>
                    <textarea
                      rows={5}
                      required
                      value={editSystemPrompt}
                      onChange={(e) => setEditSystemPrompt(e.target.value)}
                      className="w-full p-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-5 text-xs text-slate-700 dark:text-slate-300">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editComputerEnabled}
                        onChange={(e) => setEditComputerEnabled(e.target.checked)}
                        className="rounded border-slate-300 text-blue-600"
                      />
                      <span>Isolated Computer</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editWebEnabled}
                        onChange={(e) => setEditWebEnabled(e.target.checked)}
                        className="rounded border-slate-300 text-blue-600"
                      />
                      <span>Web &amp; Brave Search</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editMemoryEnabled}
                        onChange={(e) => setEditMemoryEnabled(e.target.checked)}
                        className="rounded border-slate-300 text-blue-600"
                      />
                      <span>Memory</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editSelfImproveEnabled}
                        onChange={(e) => setEditSelfImproveEnabled(e.target.checked)}
                        className="rounded border-slate-300 text-blue-600"
                      />
                      <span>Skill Forge</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editWorkspaceEnabled}
                        onChange={(e) => setEditWorkspaceEnabled(e.target.checked)}
                        className="rounded border-slate-300 text-blue-600"
                      />
                      <span>Google Workspace</span>
                    </label>
                  </div>

                  <div className="flex justify-end pt-2">
                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{busy ? 'Saving...' : 'Save Agent Settings'}</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
