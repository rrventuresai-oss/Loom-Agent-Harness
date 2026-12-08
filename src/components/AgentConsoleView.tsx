import {
  Bot,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Cpu,
  FileText,
  FolderInput,
  FolderKanban,
  FolderOpen,
  FolderPlus,
  FolderUp,
  Image as ImageIcon,
  Mail,
  MessageSquarePlus,
  Paperclip,
  Pencil,
  Play,
  Plus,
  Search,
  Send,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  type AgentProfile,
  type AgentRun,
  type AgentTraceStep,
  type ConsoleDocumentAttachment,
  type DriveFileRecord,
  type LlmProviderOption,
  type MemoryItem,
  PROJECT_COLOR_STYLES,
  type PendingDriveAction,
  type PendingWorkspaceAction,
  type ProjectWorkspace,
  type SkillItem,
  type VaultEntry,
  deriveRunSubjectTitle,
} from '../types/loom';

export interface ConsoleMessageAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  source: 'upload' | 'drive';
  driveFileId?: string;
}

export interface ConsoleMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  attachments?: ConsoleMessageAttachment[];
  agentId?: string;
  agentName?: string;
  agentHandle?: string;
  computerChanges?: number;
  provider?: string;
  model?: string;
  steps?: AgentTraceStep[];
  memoriesCreated?: number;
  skillsCreated?: number;
  durationMs?: number;
  pendingDriveActions?: PendingDriveAction[];
  pendingWorkspaceActions?: PendingWorkspaceAction[];
}

export interface ChatThreadGroup {
  threadId: string;
  title: string;
  projectId: string | null;
  runs: AgentRun[];
  latestRun: AgentRun;
  turnCount: number;
  totalSteps: number;
  totalDurationMs: number;
}

interface AgentConsoleViewProps {
  providerOptions: LlmProviderOption[];
  selectedOptionId: string;
  selectedModel: string;
  onSelectProviderOption: (optionId: string, model: string) => void;
  projects: ProjectWorkspace[];
  activeProjectId: string | null;
  activeThreadId: string | null;
  onSelectProject: (projectId: string | null) => void;
  onOpenNewProject: () => void;
  onOpenEditProject: (project: ProjectWorkspace) => void;
  onStartNewThread: (projectId?: string | null) => void;
  onLoadThread: (thread: ChatThreadGroup) => void;
  onMoveThreadToProject: (thread: ChatThreadGroup, targetProjectId: string | null) => Promise<void>;
  onBulkMoveUnassignedToProject: (targetProjectId: string) => Promise<number>;
  onRenameThread: (thread: ChatThreadGroup, title: string) => Promise<void>;
  onDeleteThread: (thread: ChatThreadGroup) => void;
  agents: AgentProfile[];
  selectedAgentId: string | null;
  onSelectAgent: (agentId: string | null) => void;
  onOpenAgents: () => void;
  memories: MemoryItem[];
  skills: SkillItem[];
  vaultEntries: VaultEntry[];
  runs: AgentRun[];
  driveConnected: boolean;
  driveFiles: DriveFileRecord[];
  workspaceAccountsCount: number;
  running: boolean;
  messages: ConsoleMessage[];
  onRunAgent: (params: {
    prompt: string;
    documents?: ConsoleDocumentAttachment[];
    enableMemory: boolean;
    enableSelfImprove: boolean;
    enableWebConnector: boolean;
  }) => Promise<void>;
  onReadDriveFile: (file: DriveFileRecord) => Promise<string>;
  onConfirmDriveAction: (action: PendingDriveAction) => void;
  onConfirmWorkspaceAction: (action: PendingWorkspaceAction) => void;
  onOpenVault: () => void;
}

const STARTER_PROMPTS = [
  'Remember that I prefer concise TypeScript architecture notes, then create a reusable skill called tech_spec_brief that turns any feature idea into a structured spec and test it.',
  'Create a js_transform skill named extract_action_items that parses bullet lines starting with TODO or ACTION into a clean JSON list, then run it on sample meeting notes.',
  'Review my current persistent memories and active skills, and suggest one new high-leverage skill you should build for my workflow.',
];

const MAX_ATTACHMENTS = 5;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'yaml', 'yml', 'xml', 'html', 'htm',
  'css', 'js', 'jsx', 'ts', 'tsx', 'py', 'go', 'rs', 'java', 'sql', 'sh', 'log', 'ini', 'toml',
]);
const BINARY_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

function formatAttachmentSize(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = res.indexOf(',');
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(new Error(`Failed to read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

export function AgentConsoleView({
  providerOptions,
  selectedOptionId,
  selectedModel,
  onSelectProviderOption,
  projects,
  activeProjectId,
  activeThreadId,
  onSelectProject,
  onOpenNewProject,
  onOpenEditProject,
  onStartNewThread,
  onLoadThread,
  onMoveThreadToProject,
  onBulkMoveUnassignedToProject,
  onRenameThread,
  onDeleteThread,
  agents,
  selectedAgentId,
  onSelectAgent,
  onOpenAgents,
  memories,
  skills,
  vaultEntries,
  runs,
  driveConnected,
  driveFiles,
  workspaceAccountsCount,
  running,
  messages,
  onRunAgent,
  onReadDriveFile,
  onConfirmDriveAction,
  onConfirmWorkspaceAction,
  onOpenVault,
}: AgentConsoleViewProps) {
  const [prompt, setPrompt] = useState('');
  const [attachments, setAttachments] = useState<ConsoleDocumentAttachment[]>([]);
  const [drivePickerOpen, setDrivePickerOpen] = useState(false);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const [enableMemory, setEnableMemory] = useState(true);
  const [enableSelfImprove, setEnableSelfImprove] = useState(true);
  const [enableWebConnector, setEnableWebConnector] = useState(true);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const [showBriefPreview, setShowBriefPreview] = useState(false);
  const [chatSearch, setChatSearch] = useState('');
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [editingThreadId, setEditingThreadId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [savingRename, setSavingRename] = useState(false);
  const [movingThreadId, setMovingThreadId] = useState<string | null>(null);
  const [savingMove, setSavingMove] = useState(false);
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);
  const [bulkTargetProjectId, setBulkTargetProjectId] = useState('');
  const [savingBulkMove, setSavingBulkMove] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const activeProject = useMemo(
    () => (activeProjectId ? projectMap.get(activeProjectId) || null : null),
    [projectMap, activeProjectId]
  );

  const activeAgent = useMemo(
    () => (selectedAgentId ? agents.find((a) => a.id === selectedAgentId) || null : null),
    [agents, selectedAgentId]
  );

  // Group individual AgentRun turn documents into multi-turn ChatThreadGroups
  const threadGroups = useMemo<ChatThreadGroup[]>(() => {
    const map = new Map<string, AgentRun[]>();
    const order: string[] = [];
    for (const run of runs) {
      const key = run.threadId?.trim() || run.id;
      if (!map.has(key)) {
        map.set(key, []);
        order.push(key);
      }
      map.get(key)!.push(run);
    }

    return order.map((threadId) => {
      const descRuns = map.get(threadId)!;
      const latestRun = descRuns[0];
      const chronologicalRuns = [...descRuns].reverse();
      const rawProjectId = latestRun.projectId?.trim() || null;
      const validProjectId = rawProjectId && projectMap.has(rawProjectId) ? rawProjectId : null;
      const title =
        latestRun.title?.trim() ||
        deriveRunSubjectTitle(chronologicalRuns[0]?.prompt || latestRun.prompt);
      const totalSteps = chronologicalRuns.reduce((sum, r) => sum + (r.steps?.length || 0), 0);
      const totalDurationMs = chronologicalRuns.reduce((sum, r) => sum + (r.durationMs || 0), 0);

      return {
        threadId,
        title,
        projectId: validProjectId,
        runs: chronologicalRuns,
        latestRun,
        turnCount: chronologicalRuns.length,
        totalSteps,
        totalDurationMs,
      };
    });
  }, [runs, projectMap]);

  const filteredThreads = useMemo(() => {
    const q = chatSearch.trim().toLowerCase();
    if (!q) return threadGroups;
    return threadGroups.filter((t) => {
      const projName = t.projectId ? projectMap.get(t.projectId)?.name.toLowerCase() || '' : 'general unassigned';
      return (
        t.title.toLowerCase().includes(q) ||
        projName.includes(q) ||
        t.runs.some((r) => r.prompt.toLowerCase().includes(q))
      );
    });
  }, [threadGroups, chatSearch, projectMap]);

  const threadsByFolder = useMemo(() => {
    const map = new Map<string, ChatThreadGroup[]>();
    for (const p of projects) {
      map.set(p.id, []);
    }
    map.set('__unassigned__', []);
    for (const t of filteredThreads) {
      const bucket = t.projectId && map.has(t.projectId) ? t.projectId : '__unassigned__';
      map.get(bucket)!.push(t);
    }
    return map;
  }, [projects, filteredThreads]);

  const scopedMemoryStats = useMemo(() => {
    const globalCount = memories.filter((m) => !m.projectId || !projectMap.has(m.projectId)).length;
    if (!activeProject) {
      return { activeCount: memories.length, projectCount: 0, globalCount };
    }
    const projectCount = memories.filter((m) => m.projectId === activeProject.id).length;
    return { activeCount: projectCount + globalCount, projectCount, globalCount };
  }, [memories, activeProject, projectMap]);

  // Sync console toggles when switching custom AI agent
  useEffect(() => {
    if (!activeAgent) return;
    setEnableMemory(activeAgent.memoryEnabled);
    setEnableSelfImprove(activeAgent.selfImproveEnabled);
    setEnableWebConnector(activeAgent.webEnabled);
  }, [activeAgent]);

  // Collapse brief popover when switching projects
  useEffect(() => {
    setShowBriefPreview(false);
  }, [activeProjectId]);

  // Smoothly keep chat scroll pane at latest message when live thread grows
  useEffect(() => {
    if (messages.length > 0 || running) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, running]);

  const activeOption =
    providerOptions.find((o) => o.id === selectedOptionId) || null;
  const activeSkillsCount = skills.filter((s) => s.enabled).length;
  const activeToolConnectors = vaultEntries.filter(
    (v) => v.category === 'tool' && v.provider !== 'google_workspace'
  ).length;

  async function handleFilesSelected(fileList: FileList | File[]) {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    setError(null);
    setLoadingDoc(true);
    try {
      const next: ConsoleDocumentAttachment[] = [];
      const remainingSlots = MAX_ATTACHMENTS - attachments.length;
      if (remainingSlots <= 0) {
        throw new Error(`You can attach up to ${MAX_ATTACHMENTS} documents per message.`);
      }

      for (const file of incoming.slice(0, remainingSlots)) {
        if (file.size > MAX_FILE_BYTES) {
          throw new Error(`"${file.name}" exceeds the 4 MB per-document limit.`);
        }

        const ext = file.name.split('.').pop()?.toLowerCase() || '';
        const isText =
          file.type.startsWith('text/') ||
          file.type === 'application/json' ||
          file.type === 'application/xml' ||
          file.type === 'application/javascript' ||
          file.type === 'application/typescript' ||
          TEXT_EXTENSIONS.has(ext);

        if (isText) {
          const textContent = (await file.text()).slice(0, 80000);
          next.push({
            id: `doc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            name: file.name,
            mimeType: file.type || 'text/plain',
            size: file.size,
            source: 'upload',
            textContent,
          });
        } else if (BINARY_MIME_TYPES.has(file.type) || ext === 'pdf') {
          const mimeType = file.type || (ext === 'pdf' ? 'application/pdf' : 'application/octet-stream');
          const base64Data = await readFileAsBase64(file);
          next.push({
            id: `doc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            name: file.name,
            mimeType,
            size: file.size,
            source: 'upload',
            base64Data,
          });
        } else {
          throw new Error(
            `"${file.name}" format is not supported. Supported formats: Text, Markdown, JSON, CSV, Code, PDF, PNG, JPG, WEBP, GIF.`
          );
        }
      }

      setAttachments((prev) => [...prev, ...next]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to attach document.');
    } finally {
      setLoadingDoc(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  }

  async function handleAttachDriveFile(file: DriveFileRecord) {
    if (attachments.length >= MAX_ATTACHMENTS) {
      setError(`You can attach up to ${MAX_ATTACHMENTS} documents per message.`);
      return;
    }
    if (attachments.some((a) => a.driveFileId === file.id)) {
      setDrivePickerOpen(false);
      return;
    }

    setError(null);
    setLoadingDoc(true);
    setDrivePickerOpen(false);
    try {
      const content = await onReadDriveFile(file);
      setAttachments((prev) => [
        ...prev,
        {
          id: `drv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          mimeType: file.mimeType || 'text/plain',
          size: Number(file.size || content.length),
          source: 'drive',
          driveFileId: file.id,
          textContent: content.slice(0, 80000),
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Unable to load "${file.name}" from Google Drive.`);
    } finally {
      setLoadingDoc(false);
    }
  }

  function removeAttachment(id: string) {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  }

  function startRenameThread(thread: ChatThreadGroup) {
    setEditingThreadId(thread.threadId);
    setEditingTitle(thread.title);
    setMovingThreadId(null);
    setError(null);
  }

  async function commitRenameThread(thread: ChatThreadGroup) {
    const trimmed = editingTitle.trim();
    if (!trimmed || savingRename) return;
    setSavingRename(true);
    setError(null);
    try {
      await onRenameThread(thread, trimmed);
      setEditingThreadId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rename chat.');
    } finally {
      setSavingRename(false);
    }
  }

  async function handleMoveThread(thread: ChatThreadGroup, targetProjectId: string | null) {
    if (savingMove) return;
    setSavingMove(true);
    setError(null);
    try {
      await onMoveThreadToProject(thread, targetProjectId);
      setMovingThreadId(null);
      if (targetProjectId) {
        setCollapsedFolders((prev) => ({ ...prev, [targetProjectId]: false }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to move chat to project.');
    } finally {
      setSavingMove(false);
    }
  }

  function openBulkMovePicker() {
    if (bulkMoveOpen) {
      setBulkMoveOpen(false);
      return;
    }
    const defaultTarget =
      (activeProjectId && projectMap.has(activeProjectId) ? activeProjectId : '') ||
      projects[0]?.id ||
      '';
    setBulkTargetProjectId(defaultTarget);
    setBulkMoveOpen(true);
    setCollapsedFolders((prev) => ({ ...prev, __unassigned__: false }));
  }

  async function handleBulkMoveUnassigned() {
    if (!bulkTargetProjectId || savingBulkMove) return;
    setSavingBulkMove(true);
    setError(null);
    try {
      await onBulkMoveUnassignedToProject(bulkTargetProjectId);
      setBulkMoveOpen(false);
      setCollapsedFolders((prev) => ({ ...prev, [bulkTargetProjectId]: false }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to bulk-assign chats to project.');
    } finally {
      setSavingBulkMove(false);
    }
  }

  function toggleFolder(folderKey: string) {
    setCollapsedFolders((prev) => ({ ...prev, [folderKey]: !prev[folderKey] }));
  }

  async function handleSubmit(e?: React.FormEvent) {
    if (e) e.preventDefault();
    const trimmed = prompt.trim();
    if ((!trimmed && attachments.length === 0) || running || loadingDoc) return;
    const docsToSend = [...attachments];
    setError(null);
    setPrompt('');
    setAttachments([]);
    setDrivePickerOpen(false);
    try {
      await onRunAgent({
        prompt: trimmed,
        documents: docsToSend.length > 0 ? docsToSend : undefined,
        enableMemory,
        enableSelfImprove,
        enableWebConnector,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Agent run failed.');
    }
  }

  function toggleTrace(id: string) {
    setExpandedTraces((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  return (
    <div className="flex flex-col xl:grid xl:grid-cols-12 gap-6 xl:h-[calc(100vh-7rem)] xl:min-h-[540px]">
      {/* Main Agent Execution Pane (Pinned Toolbar & Input, Dedicated Chat Scroll Base) */}
      <div className="xl:col-span-8 flex flex-col min-h-0 h-[72vh] xl:h-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {/* Toolbar (Pinned) */}
        <div className="shrink-0 px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Active Project Workspace Selector */}
            <div className="flex items-center gap-1.5">
              <div className="relative flex items-center">
                {activeProject && (
                  <span
                    className={`w-2 h-2 rounded-full absolute left-2.5 pointer-events-none ${
                      PROJECT_COLOR_STYLES[activeProject.color || 'blue'].dot
                    }`}
                  />
                )}
                <select
                  aria-label="Select project workspace"
                  value={activeProjectId || ''}
                  onChange={(e) => onSelectProject(e.target.value || null)}
                  className={`h-9 ${
                    activeProject ? 'pl-6 pr-3' : 'px-3'
                  } text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500`}
                >
                  <option value="">General (No Project)</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      Project: {p.name}
                    </option>
                  ))}
                </select>
              </div>

              {activeProject && (
                <button
                  type="button"
                  onClick={() => onOpenEditProject(activeProject)}
                  className="h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title={`Edit ${activeProject.name} settings & brief`}
                  aria-label={`Edit project ${activeProject.name}`}
                >
                  <Settings2 className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={onOpenNewProject}
                className="h-9 px-2.5 inline-flex items-center gap-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                title="Create a new project workspace"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Project</span>
              </button>
            </div>

            {/* Active Bot / Agent Selector */}
            <div className="flex items-center gap-1.5">
              <select
                aria-label="Select AI agent bot"
                value={selectedAgentId || 'default'}
                onChange={(e) => onSelectAgent(e.target.value === 'default' ? null : e.target.value)}
                className="h-9 px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="default">Default: Loom Agent</option>
                {agents.map((ag) => (
                  <option key={ag.id} value={ag.id}>
                    @{ag.handle} — {ag.name}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={onOpenAgents}
                className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap"
                title="Create AI agents & bots with their own computer"
              >
                Bots ({agents.length})
              </button>
            </div>

            {!activeAgent && (
              <>
                <select
                  aria-label="Select LLM provider"
                  value={selectedOptionId}
                  onChange={(e) => {
                    if (!e.target.value) {
                      onSelectProviderOption('', '');
                      return;
                    }
                    const opt = providerOptions.find((o) => o.id === e.target.value);
                    if (opt) onSelectProviderOption(opt.id, opt.model);
                  }}
                  className={`h-9 px-3 text-xs font-medium rounded-lg border bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                    selectedOptionId
                      ? 'border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100'
                      : 'border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  <option value="">Select LLM provider...</option>
                  {providerOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                {activeOption &&
                  (activeOption.models.length > 0 ? (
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
                      className="h-9 w-44 px-3 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                    />
                  ))}
              </>
            )}

            <button
              type="button"
              onClick={onOpenVault}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              Add LLM
            </button>
          </div>

          <div className="flex items-center gap-3.5 text-xs text-slate-600 dark:text-slate-400">
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={enableMemory}
                onChange={(e) => setEnableMemory(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Memory ({scopedMemoryStats.activeCount})</span>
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

            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={enableWebConnector}
                onChange={(e) => setEnableWebConnector(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Web / HTTP</span>
            </label>

            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => onStartNewThread(activeProjectId)}
                className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 font-medium whitespace-nowrap"
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
                <span>New Chat</span>
              </button>
            )}
          </div>
        </div>

        {/* Context Summary Strip (Pinned) */}
        <div className="shrink-0 px-5 py-2 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-950/50 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {activeProject && (
                <>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-medium rounded border ${
                      PROJECT_COLOR_STYLES[activeProject.color || 'blue'].badge
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        PROJECT_COLOR_STYLES[activeProject.color || 'blue'].dot
                      }`}
                    />
                    {activeProject.name}
                  </span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              {activeAgent ? (
                <>
                  <span className="inline-flex items-center gap-1 font-medium text-indigo-700 dark:text-indigo-300">
                    <Bot className="w-3.5 h-3.5" />
                    <span>
                      {activeAgent.name} (@{activeAgent.handle})
                    </span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-700 dark:text-slate-300">
                    {activeAgent.provider}/{activeAgent.model}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-300">
                    <Cpu className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                    <span>
                      {activeAgent.computerEnabled
                        ? `Computer /home/${activeAgent.handle} ready`
                        : 'Computer disabled'}
                    </span>
                  </span>
                  <span aria-hidden="true">·</span>
                </>
              ) : !activeOption ? (
                <>
                  <span className="font-medium text-amber-700 dark:text-amber-400">
                    No default LLM selected
                  </span>
                  <button
                    type="button"
                    onClick={onOpenVault}
                    className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
                  >
                    Connect LLM in Vault
                  </button>
                  <span aria-hidden="true">·</span>
                </>
              ) : (
                !activeProject && <span>Active context:</span>
              )}
              <span className="tabular-nums text-slate-700 dark:text-slate-300">
                {activeProject
                  ? `${scopedMemoryStats.projectCount} project + ${scopedMemoryStats.globalCount} global memories`
                  : `${memories.length} memories`}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums text-slate-700 dark:text-slate-300">{activeSkillsCount} skills</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums text-slate-700 dark:text-slate-300">{activeToolConnectors} connectors</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums text-slate-700 dark:text-slate-300">
                {workspaceAccountsCount > 0
                  ? `${workspaceAccountsCount} Google Workspace${workspaceAccountsCount === 1 ? '' : 's'} active`
                  : 'Firestore storage'}
              </span>
            </div>

            {activeProject && activeProject.instructions && (
              <button
                type="button"
                onClick={() => setShowBriefPreview((v) => !v)}
                className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                {showBriefPreview ? 'Hide Project Brief' : 'Project Brief Active'}
              </button>
            )}
          </div>

          {activeProject && showBriefPreview && activeProject.instructions && (
            <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-600 dark:text-slate-300 flex items-start justify-between gap-3">
              <p className="whitespace-pre-wrap leading-relaxed line-clamp-4 flex-1">
                {activeProject.instructions}
              </p>
              <button
                type="button"
                onClick={() => onOpenEditProject(activeProject)}
                className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline shrink-0"
              >
                Edit Brief
              </button>
            </div>
          )}
        </div>

        {/* Dedicated Independent Scroll Base for Chat Conversation */}
        <div
          ref={chatScrollRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 space-y-6"
        >
          {messages.length === 0 ? (
            <div className="py-6 max-w-2xl mx-auto space-y-5">
              <div className="space-y-2">
                {activeProject ? (
                  <>
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`w-3 h-3 rounded-full ${
                            PROJECT_COLOR_STYLES[activeProject.color || 'blue'].dot
                          }`}
                        />
                        <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
                          {activeProject.name}
                        </h2>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenEditProject(activeProject)}
                        className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 inline-flex items-center gap-1"
                      >
                        <Settings2 className="w-3.5 h-3.5" />
                        <span>Edit Project</span>
                      </button>
                    </div>
                    <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      {activeProject.description ||
                        `Chats and agent-learned memories started here stay grouped under ${activeProject.name} and isolated from other projects.`}
                    </p>
                    {activeProject.instructions ? (
                      <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          Standing Project Brief (auto-injected)
                        </p>
                        <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap line-clamp-4">
                          {activeProject.instructions}
                        </p>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onOpenEditProject(activeProject)}
                        className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        + Add a standing project brief (brand voice, URLs, goals)
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
                      {activeAgent
                        ? `${activeAgent.name} (@${activeAgent.handle})`
                        : 'Autonomous Agent Workspace'}
                    </h2>
                    <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      {activeAgent
                        ? activeAgent.description ||
                          `${activeAgent.role}. Has direct access to its own sandboxed computer (/home/${activeAgent.handle}), live web search, and workspace tools.`
                        : 'Give Loom a multi-step objective, attach documents to inspect or update, or select a Project Workspace above to keep chats and memories neatly organized.'}
                    </p>
                  </>
                )}
              </div>

              {projects.length === 0 && (
                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Organize chats into Project Workspaces
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Create dedicated folders (e.g., Client Alpha, Marketing Ops) with isolated memories and project briefs.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenNewProject}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white shrink-0"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span>Create Project</span>
                  </button>
                </div>
              )}

              {agents.length > 0 && !activeAgent && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-slate-500 dark:text-slate-400">Quick bot mention:</span>
                  {agents.map((ag) => (
                    <button
                      key={ag.id}
                      type="button"
                      onClick={() => onSelectAgent(ag.id)}
                      className="px-2.5 py-1 text-xs font-mono rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-950/70"
                    >
                      @{ag.handle} · {ag.name}
                    </button>
                  ))}
                </div>
              )}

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
                    <span className="font-medium text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5">
                      {!isUser && msg.agentName && <Bot className="w-3.5 h-3.5 text-indigo-500" />}
                      <span>
                        {isUser
                          ? 'You'
                          : msg.agentName
                            ? `${msg.agentName}${msg.agentHandle ? ` (@${msg.agentHandle})` : ''}`
                            : 'Loom Agent'}
                      </span>
                    </span>
                    {!isUser && (
                      <div className="flex items-center gap-2 font-mono tabular-nums flex-wrap justify-end">
                        {msg.provider && <span>{msg.provider}/{msg.model}</span>}
                        {msg.durationMs !== undefined && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{(msg.durationMs / 1000).toFixed(2)}s</span>
                          </>
                        )}
                        {Boolean(msg.computerChanges) && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-indigo-700 dark:text-indigo-400">
                              {msg.computerChanges} file{msg.computerChanges === 1 ? '' : 's'} updated
                            </span>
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
                        ? 'bg-slate-100 dark:bg-slate-800/80 text-slate-900 dark:text-slate-100 rounded-lg px-4 py-3 space-y-2'
                        : 'loom-markdown text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {isUser ? (
                      <>
                        {msg.attachments && msg.attachments.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pb-1">
                            {msg.attachments.map((att) => (
                              <span
                                key={att.id}
                                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-slate-700 dark:text-slate-300"
                              >
                                <FileText className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
                                <span className="truncate max-w-[200px]">{att.name}</span>
                                <span className="text-[10px] text-slate-400">
                                  {att.source === 'drive' ? 'Drive' : formatAttachmentSize(att.size)}
                                </span>
                              </span>
                            ))}
                          </div>
                        )}
                        <div className="whitespace-pre-wrap">{msg.content}</div>
                      </>
                    ) : (
                      <ReactMarkdown>{msg.content}</ReactMarkdown>
                    )}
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
                              <span>
                                Pending Google Drive Save: {act.fileName}
                                {act.targetAccountEmail ? ` (${act.targetAccountEmail})` : ''}
                              </span>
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

                  {!isUser && msg.pendingWorkspaceActions && msg.pendingWorkspaceActions.length > 0 && (
                    <div className="pt-1 space-y-2">
                      {msg.pendingWorkspaceActions.map((act) => (
                        <div
                          key={act.id}
                          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-lg border border-blue-200 dark:border-blue-900 bg-blue-50/70 dark:bg-blue-950/30"
                        >
                          <div className="space-y-0.5">
                            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                              {act.service === 'gmail' ? (
                                <Mail className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                              ) : (
                                <CalendarPlus className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                              )}
                              <span>
                                {act.title} ({act.targetAccountEmail})
                              </span>
                            </p>
                            <p className="text-xs text-slate-600 dark:text-slate-400">{act.summary}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => onConfirmWorkspaceAction(act)}
                            className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
                          >
                            Review &amp; Confirm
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
              <span>
                {activeAgent
                  ? `${activeAgent.name} is reasoning and operating its computer...`
                  : 'Agent is reasoning, checking memory, and invoking tools...'}
              </span>
            </div>
          )}

          {error && (
            <div className="p-3.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-xs text-red-700 dark:text-red-300 flex flex-wrap items-center justify-between gap-2">
              <span>{error}</span>
              {/refresh the page|failed to fetch|session expired|reach the loom server/i.test(error) && (
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="px-2.5 py-1 rounded-md bg-red-600 text-white hover:bg-red-700 font-medium whitespace-nowrap"
                >
                  Refresh Page
                </button>
              )}
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Prompt Input & Document Bar (Pinned Bottom) */}
        <form
          onSubmit={handleSubmit}
          onDragOver={(e) => {
            e.preventDefault();
            if (!isDragging) setIsDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              setIsDragging(false);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            if (e.dataTransfer.files?.length) {
              void handleFilesSelected(e.dataTransfer.files);
            }
          }}
          className={`shrink-0 relative p-4 border-t border-slate-200 dark:border-slate-800 transition-colors space-y-2.5 ${
            isDragging
              ? 'bg-blue-50/70 dark:bg-blue-950/30 border-t-blue-500'
              : 'bg-slate-50/60 dark:bg-slate-950/50'
          }`}
        >
          {/* Google Drive Document Picker Popover */}
          {drivePickerOpen && driveConnected && (
            <div className="absolute bottom-full left-4 mb-2 w-80 max-w-[calc(100%-2rem)] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg overflow-hidden z-20">
              <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Attach Drive Document to Review / Update
                </span>
                <button
                  type="button"
                  onClick={() => setDrivePickerOpen(false)}
                  className="p-0.5 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                  aria-label="Close Drive picker"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {driveFiles.length === 0 ? (
                  <p className="p-4 text-xs text-slate-500 dark:text-slate-400">
                    No files found in your Loom Agent Workspace Drive folder yet.
                  </p>
                ) : (
                  driveFiles.map((file) => (
                    <button
                      key={file.id}
                      type="button"
                      onClick={() => void handleAttachDriveFile(file)}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                        {file.name}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400 shrink-0">
                        {formatAttachmentSize(Number(file.size || 0))}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Attached Documents Strip */}
          {attachments.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {attachments.map((att) => {
                const isImage = att.mimeType.startsWith('image/');
                const matchingDrive =
                  att.source === 'upload'
                    ? driveFiles.find((f) => f.name.toLowerCase() === att.name.toLowerCase())
                    : undefined;
                return (
                  <div
                    key={att.id}
                    className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    {isImage ? (
                      <ImageIcon className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                    ) : (
                      <FileText className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                    )}
                    <span className="font-medium text-slate-800 dark:text-slate-200 truncate max-w-[180px]">
                      {att.name}
                    </span>
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                      {formatAttachmentSize(att.size)}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px] text-slate-600 dark:text-slate-300">
                      {att.source === 'drive' ? 'Drive' : 'File'}
                    </span>
                    {driveConnected && att.source === 'upload' && att.textContent && (
                      <button
                        type="button"
                        onClick={() =>
                          onConfirmDriveAction({
                            id: `upload_drv_${att.id}`,
                            action: matchingDrive ? 'update_file' : 'create_file',
                            fileName: att.name,
                            mimeType: att.mimeType || 'text/plain',
                            content: att.textContent || '',
                            existingFileId: matchingDrive?.id,
                            reason: matchingDrive
                              ? `Update existing "${att.name}" in Google Drive with this uploaded document.`
                              : `Save uploaded document "${att.name}" to your Google Drive workspace.`,
                          })
                        }
                        className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                      >
                        {matchingDrive ? 'Update in Drive' : 'Save to Drive'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => removeAttachment(att.id)}
                      className="p-0.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                      aria-label={`Remove ${att.name}`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".txt,.md,.markdown,.csv,.tsv,.json,.yaml,.yml,.xml,.html,.htm,.css,.js,.jsx,.ts,.tsx,.py,.go,.rs,.java,.sql,.sh,.log,.ini,.toml,.pdf,image/png,image/jpeg,image/webp,image/gif"
            onChange={(e) => {
              if (e.target.files) void handleFilesSelected(e.target.files);
            }}
            className="hidden"
          />

          <div className="flex items-end gap-2.5">
            <div className="flex items-center gap-1.5 pb-0.5 shrink-0">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={running || loadingDoc}
                title="Upload documents (or drag & drop)"
                aria-label="Upload document"
                className="h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50 inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap"
              >
                <Paperclip className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{loadingDoc ? 'Loading...' : 'Upload'}</span>
              </button>

              {driveConnected && (
                <button
                  type="button"
                  onClick={() => setDrivePickerOpen((v) => !v)}
                  disabled={running || loadingDoc}
                  title="Attach a Google Drive document to review or update"
                  aria-label="Attach Google Drive document"
                  className="h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50 inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Drive</span>
                </button>
              )}
            </div>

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
              placeholder={
                isDragging
                  ? 'Drop document(s) here to attach...'
                  : activeProject
                    ? `Message inside ${activeProject.name}${activeAgent ? ` with @${activeAgent.handle}` : ''} or attach documents...`
                    : activeAgent
                      ? `Message @${activeAgent.handle} (${activeAgent.name}) or attach documents...`
                      : 'Ask Loom, attach documents, or start with @pulse / @handle to summon an AI bot...'
              }
              className="flex-1 resize-none rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <button
              type="submit"
              disabled={running || loadingDoc || (!prompt.trim() && attachments.length === 0)}
              className="h-10 px-4 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 text-sm font-medium hover:bg-slate-800 dark:hover:bg-white transition-colors disabled:opacity-50 inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Run</span>
            </button>
          </div>
        </form>
      </div>

      {/* Right Column: Projects & Chats Organizer (Collapsible Project Folders + Multi-Turn Threads) */}
      <div className="xl:col-span-4 flex flex-col min-h-0 max-h-[520px] xl:max-h-none xl:h-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {/* Header */}
        <div className="shrink-0 px-4 py-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <FolderKanban className="w-4 h-4 text-slate-500 shrink-0" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                Projects &amp; Chats
              </h3>
              <span className="text-xs font-mono tabular-nums text-slate-400">
                {threadGroups.length}
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenNewProject}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Project</span>
            </button>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={chatSearch}
              onChange={(e) => setChatSearch(e.target.value)}
              placeholder="Search projects or chats..."
              className="w-full h-8 pl-8 pr-7 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            {chatSearch && (
              <button
                type="button"
                onClick={() => setChatSearch('')}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 absolute right-1.5 top-1/2 -translate-y-1/2"
                aria-label="Clear search"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Folder Tree */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain divide-y divide-slate-200 dark:divide-slate-800">
          {projects.map((proj) => {
            const folderThreads = threadsByFolder.get(proj.id) || [];
            const isSearching = Boolean(chatSearch.trim());
            const matchesProjectName =
              isSearching && proj.name.toLowerCase().includes(chatSearch.trim().toLowerCase());
            if (isSearching && folderThreads.length === 0 && !matchesProjectName) {
              return null;
            }
            const isCollapsed = !isSearching && Boolean(collapsedFolders[proj.id]);
            const style = PROJECT_COLOR_STYLES[proj.color || 'blue'];
            const isActiveProject = activeProjectId === proj.id;

            return (
              <div key={proj.id} className="bg-white dark:bg-slate-900">
                {/* Project Folder Header */}
                <div
                  className={`px-3.5 py-2.5 flex items-center justify-between gap-2 transition-colors ${
                    isActiveProject
                      ? 'bg-slate-100/90 dark:bg-slate-800/70'
                      : 'bg-slate-50/70 dark:bg-slate-950/40 hover:bg-slate-100/60 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleFolder(proj.id)}
                    className="flex items-center gap-2 min-w-0 flex-1 text-left"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    )}
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${style.dot}`} />
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {proj.name}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                      {folderThreads.length}
                    </span>
                  </button>

                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setCollapsedFolders((prev) => ({ ...prev, [proj.id]: false }));
                        onStartNewThread(proj.id);
                      }}
                      className="p-1 rounded text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-white dark:hover:bg-slate-800"
                      title={`New chat in ${proj.name}`}
                      aria-label={`Start new chat in ${proj.name}`}
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenEditProject(proj)}
                      className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-white dark:hover:bg-slate-800"
                      title={`Edit ${proj.name} settings & brief`}
                      aria-label={`Edit ${proj.name}`}
                    >
                      <Settings2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Folder Threads */}
                {!isCollapsed && (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {folderThreads.length === 0 ? (
                      <div className="px-5 py-3 flex items-center justify-between gap-2 text-xs text-slate-400 dark:text-slate-500">
                        <span>No chats yet</span>
                        <button
                          type="button"
                          onClick={() => onStartNewThread(proj.id)}
                          className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
                        >
                          Start chat
                        </button>
                      </div>
                    ) : (
                      folderThreads.map((thread) => {
                        const isSelected = activeThreadId === thread.threadId;
                        const isEditing = editingThreadId === thread.threadId;
                        const isMoving = movingThreadId === thread.threadId;

                        return (
                          <div
                            key={thread.threadId}
                            className={`pl-5 pr-3.5 py-2.5 border-l-2 transition-colors ${
                              isSelected
                                ? `${style.border} bg-slate-100/80 dark:bg-slate-800/80`
                                : 'border-l-transparent hover:bg-slate-50 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            {isEditing ? (
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="text"
                                  value={editingTitle}
                                  maxLength={140}
                                  autoFocus
                                  onChange={(e) => setEditingTitle(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      void commitRenameThread(thread);
                                    } else if (e.key === 'Escape') {
                                      setEditingThreadId(null);
                                    }
                                  }}
                                  className="h-7 flex-1 min-w-0 px-2 text-xs font-medium rounded border border-blue-400 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                                />
                                <button
                                  type="button"
                                  disabled={savingRename || !editingTitle.trim()}
                                  onClick={() => void commitRenameThread(thread)}
                                  className="p-1 rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
                                  aria-label="Save chat title"
                                >
                                  <Check className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingThreadId(null)}
                                  className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-500"
                                  aria-label="Cancel rename"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ) : (
                              <div className="space-y-1.5">
                                <div className="flex items-start justify-between gap-2">
                                  <button
                                    type="button"
                                    onClick={() => onLoadThread(thread)}
                                    className="text-left flex-1 min-w-0 space-y-0.5"
                                  >
                                    <p className="text-xs font-medium text-slate-900 dark:text-slate-100 line-clamp-2">
                                      {thread.title}
                                    </p>
                                    <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums truncate">
                                      {thread.turnCount > 1 ? `${thread.turnCount} turns · ` : ''}
                                      {thread.latestRun.agentName ? `${thread.latestRun.agentName} · ` : ''}
                                      {thread.latestRun.provider} · {(thread.latestRun.durationMs / 1000).toFixed(1)}s
                                    </p>
                                  </button>

                                  <div className="flex items-center gap-0.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setMovingThreadId(isMoving ? null : thread.threadId)
                                      }
                                      className={`p-1 rounded transition-colors ${
                                        isMoving
                                          ? 'text-blue-600 bg-blue-50 dark:bg-blue-950/50'
                                          : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                                      }`}
                                      title="Move chat to another project"
                                      aria-label={`Move ${thread.title} to another project`}
                                    >
                                      <FolderInput className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => startRenameThread(thread)}
                                      className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                                      title="Rename chat"
                                      aria-label={`Rename ${thread.title}`}
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onDeleteThread(thread)}
                                      className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                                      title="Delete chat"
                                      aria-label={`Delete ${thread.title}`}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>

                                {isMoving && (
                                  <div className="flex items-center gap-1.5 pt-1">
                                    <select
                                      aria-label="Move chat to project"
                                      disabled={savingMove}
                                      value={thread.projectId || ''}
                                      onChange={(e) =>
                                        void handleMoveThread(thread, e.target.value || null)
                                      }
                                      className="h-7 flex-1 min-w-0 px-2 text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                                    >
                                      <option value="">General / Unassigned</option>
                                      {projects.map((opt) => (
                                        <option key={opt.id} value={opt.id}>
                                          {opt.name}
                                        </option>
                                      ))}
                                    </select>
                                    <button
                                      type="button"
                                      onClick={() => setMovingThreadId(null)}
                                      className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                                      aria-label="Close move picker"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {/* General / Unassigned Folder */}
          {(() => {
            const generalThreads = threadsByFolder.get('__unassigned__') || [];
            const isSearching = Boolean(chatSearch.trim());
            const isCollapsed = !isSearching && Boolean(collapsedFolders.__unassigned__);

            return (
              <div className="bg-white dark:bg-slate-900">
                <div
                  className={`px-3.5 py-2.5 flex items-center justify-between gap-2 transition-colors ${
                    activeProjectId === null
                      ? 'bg-slate-100/90 dark:bg-slate-800/70'
                      : 'bg-slate-50/70 dark:bg-slate-950/40 hover:bg-slate-100/60 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleFolder('__unassigned__')}
                    className="flex items-center gap-2 min-w-0 flex-1 text-left"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    )}
                    <span className="w-2.5 h-2.5 rounded-full shrink-0 bg-slate-400" />
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 truncate">
                      General / Unassigned
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                      {generalThreads.length}
                    </span>
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    {projects.length > 0 && generalThreads.length > 0 && (
                      <button
                        type="button"
                        onClick={openBulkMovePicker}
                        className={`px-1.5 py-0.5 inline-flex items-center gap-1 text-[11px] font-medium rounded border transition-colors ${
                          bulkMoveOpen
                            ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-blue-300 hover:text-blue-600 dark:hover:text-blue-400'
                        }`}
                        title="Assign all unassigned chats to a project"
                      >
                        <FolderInput className="w-3 h-3" />
                        <span>Move all</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setCollapsedFolders((prev) => ({ ...prev, __unassigned__: false }));
                        onStartNewThread(null);
                      }}
                      className="p-1 rounded text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-white dark:hover:bg-slate-800 shrink-0"
                      title="New general chat"
                      aria-label="Start new general chat"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {bulkMoveOpen && projects.length > 0 && generalThreads.length > 0 && (
                  <div className="px-3.5 py-2.5 bg-blue-50/70 dark:bg-blue-950/30 border-y border-blue-100 dark:border-blue-900/60 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-medium text-blue-900 dark:text-blue-200">
                        Assign all unassigned chats to:
                      </p>
                      <button
                        type="button"
                        onClick={() => setBulkMoveOpen(false)}
                        className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                        aria-label="Cancel bulk move"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label="Target project for all unassigned chats"
                        disabled={savingBulkMove}
                        value={bulkTargetProjectId}
                        onChange={(e) => setBulkTargetProjectId(e.target.value)}
                        className="h-7 flex-1 min-w-0 px-2 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      >
                        {projects.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!bulkTargetProjectId || savingBulkMove}
                        onClick={() => void handleBulkMoveUnassigned()}
                        className="h-7 px-2.5 text-xs font-medium rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                      >
                        {savingBulkMove ? 'Moving...' : 'Assign All'}
                      </button>
                    </div>
                  </div>
                )}

                {!isCollapsed && (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {generalThreads.length === 0 ? (
                      <div className="px-5 py-5 text-center space-y-1">
                        <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                          {isSearching ? 'No matching chats found' : 'No unassigned chats'}
                        </p>
                        {!isSearching && (
                          <p className="text-[11px] text-slate-400 dark:text-slate-500">
                            Completed chats are grouped here or inside your active Project Workspace.
                          </p>
                        )}
                      </div>
                    ) : (
                      generalThreads.map((thread) => {
                        const isSelected = activeThreadId === thread.threadId;
                        const isEditing = editingThreadId === thread.threadId;
                        const isMoving = movingThreadId === thread.threadId;

                        return (
                          <div
                            key={thread.threadId}
                            className={`pl-5 pr-3.5 py-2.5 border-l-2 transition-colors ${
                              isSelected
                                ? 'border-l-slate-600 dark:border-l-slate-300 bg-slate-100/80 dark:bg-slate-800/80'
                                : 'border-l-transparent hover:bg-slate-50 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            {isEditing ? (
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="text"
                                  value={editingTitle}
                                  maxLength={140}
                                  autoFocus
                                  onChange={(e) => setEditingTitle(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      void commitRenameThread(thread);
                                    } else if (e.key === 'Escape') {
                                      setEditingThreadId(null);
                                    }
                                  }}
                                  className="h-7 flex-1 min-w-0 px-2 text-xs font-medium rounded border border-blue-400 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                                />
                                <button
                                  type="button"
                                  disabled={savingRename || !editingTitle.trim()}
                                  onClick={() => void commitRenameThread(thread)}
                                  className="p-1 rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
                                  aria-label="Save chat title"
                                >
                                  <Check className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingThreadId(null)}
                                  className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-500"
                                  aria-label="Cancel rename"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ) : (
                              <div className="space-y-1.5">
                                <div className="flex items-start justify-between gap-2">
                                  <button
                                    type="button"
                                    onClick={() => onLoadThread(thread)}
                                    className="text-left flex-1 min-w-0 space-y-0.5"
                                  >
                                    <p className="text-xs font-medium text-slate-900 dark:text-slate-100 line-clamp-2">
                                      {thread.title}
                                    </p>
                                    <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums truncate">
                                      {thread.turnCount > 1 ? `${thread.turnCount} turns · ` : ''}
                                      {thread.latestRun.agentName ? `${thread.latestRun.agentName} · ` : ''}
                                      {thread.latestRun.provider} · {(thread.latestRun.durationMs / 1000).toFixed(1)}s
                                    </p>
                                  </button>

                                  <div className="flex items-center gap-0.5 shrink-0">
                                    {projects.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setMovingThreadId(isMoving ? null : thread.threadId)
                                        }
                                        className={`p-1 rounded transition-colors ${
                                          isMoving
                                            ? 'text-blue-600 bg-blue-50 dark:bg-blue-950/50'
                                            : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                                        }`}
                                        title="Assign chat to a project"
                                        aria-label={`Assign ${thread.title} to a project`}
                                      >
                                        <FolderInput className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => startRenameThread(thread)}
                                      className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                                      title="Rename chat"
                                      aria-label={`Rename ${thread.title}`}
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onDeleteThread(thread)}
                                      className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                                      title="Delete chat"
                                      aria-label={`Delete ${thread.title}`}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>

                                {isMoving && (
                                  <div className="flex items-center gap-1.5 pt-1">
                                    <select
                                      aria-label="Move chat to project"
                                      disabled={savingMove}
                                      value=""
                                      onChange={(e) => {
                                        if (e.target.value) {
                                          void handleMoveThread(thread, e.target.value);
                                        }
                                      }}
                                      className="h-7 flex-1 min-w-0 px-2 text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                                    >
                                      <option value="">Move to project...</option>
                                      {projects.map((opt) => (
                                        <option key={opt.id} value={opt.id}>
                                          {opt.name}
                                        </option>
                                      ))}
                                    </select>
                                    <button
                                      type="button"
                                      onClick={() => setMovingThreadId(null)}
                                      className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                                      aria-label="Close move picker"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      </div>
    </div>
  );
}
