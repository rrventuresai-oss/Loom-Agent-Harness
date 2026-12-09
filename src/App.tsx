/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { User } from 'firebase/auth';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AgentConsoleView,
  type ChatThreadGroup,
  type ConsoleMessage,
} from './components/AgentConsoleView';
import { AgentsView } from './components/AgentsView';
import { AuthGate } from './components/AuthGate';
import { ConfirmActionModal, type ConfirmActionRequest } from './components/ConfirmActionModal';
import { DriveStorageView } from './components/DriveStorageView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { MemoryView } from './components/MemoryView';
import { ProjectModal } from './components/ProjectModal';
import { SchedulerView } from './components/SchedulerView';
import { Sidebar } from './components/Sidebar';
import { SkillsView } from './components/SkillsView';
import { VaultView } from './components/VaultView';
import { WorkflowsView } from './components/WorkflowsView';
import { authenticatedApiFetch } from './lib/apiClient';
import {
  deleteDriveWorkspaceFile,
  findOrCreateDriveWorkspaceFolder,
  listDriveWorkspaceFiles,
  readDriveFileContent,
  writeDriveWorkspaceFile,
} from './lib/driveClient';
import {
  SCOPES,
  authorizeAdditionalGoogleWorkspaceAccount,
  logoutUser,
  signInWithGoogleWorkspace,
  subscribeAuthState,
} from './lib/firebase';
import {
  bulkAssignUnassignedRunsToProject,
  createAgentProfile,
  createMemory,
  createProjectWorkspace,
  createScheduledTask,
  createSkill,
  createTelegramBridge,
  createVaultEntry,
  createWorkflow,
  deleteAgentComputerFile,
  deleteAgentProfile,
  deleteMemory,
  deleteProjectWorkspace,
  deleteScheduledTask,
  deleteSkill,
  deleteTelegramBridge,
  deleteThreadRuns,
  deleteVaultEntry,
  deleteWorkflow,
  ensureUserProfile,
  incrementAgentRunCount,
  incrementSkillUsage,
  linkDriveFolderToProfile,
  listAgentComputerFilesOnce,
  moveThreadRunsToProject,
  normalizeComputerPath,
  recordScheduledTaskExecution,
  recordWorkflowRun,
  resetWorkspaceData,
  renameThreadRuns,
  rotateVaultEntrySecret,
  saveCompletedAgentRun,
  subscribeAgentComputerFiles,
  subscribeAgentRuns,
  subscribeAgents,
  subscribeMemories,
  subscribeProjects,
  subscribeScheduledTasks,
  subscribeSkills,
  subscribeTelegramBridges,
  subscribeUserProfile,
  subscribeVaultEntries,
  subscribeWorkflows,
  toggleScheduledTaskEnabled,
  toggleSkillEnabled,
  updateAgentProfile,
  updateMemory,
  updateProjectWorkspace,
  updateScheduledTask,
  updateSkill,
  updateTelegramBridge,
  updateUserProfileSettings,
  updateVaultStatus,
  updateVaultWorkspaceConnection,
  updateWorkflowStructure,
  upsertAgentComputerFile,
} from './lib/firestoreStore';
import {
  createCalendarEvent,
  createGmailDraft,
  getWorkspaceTokenInMemory,
  removeWorkspaceTokenInMemory,
  setWorkspaceTokenInMemory,
} from './lib/workspaceClient';
import {
  type AgentComputerFile,
  type AgentProfile,
  type AgentRun,
  type AgentTraceStep,
  type ComputerFileMutation,
  type ConsoleDocumentAttachment,
  type DriveFileRecord,
  type GoogleWorkspaceRuntimeConnection,
  LLM_PROVIDER_CATALOG,
  type LlmProviderOption,
  type MemoryItem,
  type NavSection,
  type PendingDriveAction,
  type PendingWorkspaceAction,
  type ProjectAccentColor,
  type ProjectWorkspace,
  type ScheduledTask,
  type SchedulerRuntimeStatus,
  type SchedulerSyncEvent,
  type SkillItem,
  type StorageMode,
  type TelegramBridgeConfig,
  type TelegramBridgeMode,
  type TelegramBridgeRuntimeStatus,
  type TelegramSyncEvent,
  type UserProfile,
  type VaultEntry,
  type WorkflowItem,
  deriveRunSubjectTitle,
  generateDocId,
} from './types/loom';

const SECTION_LABELS: Record<NavSection, string> = {
  console: 'Agent Console',
  agents: 'AI Agents & Computers',
  scheduler: 'Task Scheduler & Cron Jobs',
  workflows: 'Modular Workflows',
  skills: 'Skill Forge',
  memory: 'Persistent Memory Bank',
  vault: 'Connector & Login Vault',
  drive: 'Google Drive Storage',
};

function WorkspaceApp() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [driveAccessToken, setDriveAccessToken] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [darkMode, setDarkMode] = useState(false);
  const [activeSection, setActiveSection] = useState<NavSection>('console');

  // Server runtime capabilities
  const [builtInGeminiReady, setBuiltInGeminiReady] = useState(true);
  const [persistentVaultKeyConfigured, setPersistentVaultKeyConfigured] = useState(false);

  // Firestore real-time state
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [projects, setProjects] = useState<ProjectWorkspace[]>([]);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [vaultEntries, setVaultEntries] = useState<VaultEntry[]>([]);
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [agents, setAgents] = useState<AgentProfile[]>([]);
  const [scheduledTasks, setScheduledTasks] = useState<ScheduledTask[]>([]);
  const [schedulerRuntimeStatus, setSchedulerRuntimeStatus] = useState<SchedulerRuntimeStatus | null>(null);
  const [telegramBridges, setTelegramBridges] = useState<TelegramBridgeConfig[]>([]);
  const [telegramRuntimeStatus, setTelegramRuntimeStatus] = useState<TelegramBridgeRuntimeStatus | null>(null);
  const [telegramAutoResumeError, setTelegramAutoResumeError] = useState<string | null>(null);
  const [vaultInitialTab, setVaultInitialTab] = useState<'llm' | 'tool' | 'telegram'>('llm');
  const processedTelegramEventsRef = useRef<Set<string>>(new Set());
  const processedSchedulerEventsRef = useRef<Set<string>>(new Set());
  const telegramAutoStartRef = useRef<{
    bridgeId: string | null;
    inFlight: boolean;
    failures: number;
    lastAttemptAt: number;
  }>({ bridgeId: null, inFlight: false, failures: 0, lastAttemptAt: 0 });

  // Active LLM Selection (never defaults to Google Gemini; prefers connected Vault LLMs)
  const [selectedOptionId, setSelectedOptionId] = useState('');
  const [selectedModel, setSelectedModel] = useState('');
  const userExplicitlySelectedLlmRef = useRef(false);

  // Agent Console, Project Workspaces & Multi-Turn Thread state
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<ProjectWorkspace | null>(null);
  const [selectedConsoleAgentId, setSelectedConsoleAgentId] = useState<string | null>(null);
  const [selectedManageAgentId, setSelectedManageAgentId] = useState<string | null>(null);
  const [manageAgentFiles, setManageAgentFiles] = useState<AgentComputerFile[]>([]);
  const [messages, setMessages] = useState<ConsoleMessage[]>([]);
  const [agentRunning, setAgentRunning] = useState(false);

  // Google Drive & Multi-Account Google Workspace state
  const [driveFolder, setDriveFolder] = useState<{ id: string; name: string } | null>(null);
  const [driveFiles, setDriveFiles] = useState<DriveFileRecord[]>([]);
  const [driveLoading, setDriveLoading] = useState(false);
  const [workspaceTokenVersion, setWorkspaceTokenVersion] = useState(0);
  const [selectedDriveAccountId, setSelectedDriveAccountId] = useState('primary');
  const [accountFolders, setAccountFolders] = useState<Record<string, { id: string; name: string }>>({});

  // Confirmation modal (MANDATORY for all Google Workspace writes/deletes and Vault deletions)
  const [confirmRequest, setConfirmRequest] = useState<ConfirmActionRequest | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 4000);
  }, []);

  // Sync dark mode class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  // Fetch server health capabilities
  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/health');
        if (res.ok) {
          const data = (await res.json()) as {
            builtInGeminiReady?: boolean;
            persistentVaultKeyConfigured?: boolean;
          };
          setBuiltInGeminiReady(Boolean(data.builtInGeminiReady));
          setPersistentVaultKeyConfigured(Boolean(data.persistentVaultKeyConfigured));
        }
      } catch {
        // Ignore transient startup error
      }
    })();
  }, []);

  // Subscribe to Firebase Auth state
  useEffect(() => {
    return subscribeAuthState(({ user: nextUser, driveAccessToken: nextToken, ready }) => {
      setUser(nextUser);
      setDriveAccessToken(nextToken);
      setAuthReady(ready);
      if (!nextUser) {
        setWorkspaceTokenVersion((v) => v + 1);
      }
    });
  }, []);

  // Bootstrap UserProfile & attach owner-scoped Firestore listeners once signed in
  useEffect(() => {
    if (!user) {
      setProfile(null);
      setProjects([]);
      setActiveProjectId(null);
      setActiveThreadId(null);
      setMemories([]);
      setSkills([]);
      setWorkflows([]);
      setVaultEntries([]);
      setRuns([]);
      setAgents([]);
      setScheduledTasks([]);
      setSchedulerRuntimeStatus(null);
      setTelegramBridges([]);
      setTelegramRuntimeStatus(null);
      setTelegramAutoResumeError(null);
      setManageAgentFiles([]);
      setSelectedOptionId('');
      setSelectedModel('');
      userExplicitlySelectedLlmRef.current = false;
      telegramAutoStartRef.current = { bridgeId: null, inFlight: false, failures: 0, lastAttemptAt: 0 };
      return;
    }

    let cancelled = false;
    const unsubs: Array<() => void> = [];

    void (async () => {
      await ensureUserProfile(user.uid, user.displayName || user.email || 'Workspace Owner');
      if (cancelled) return;

      unsubs.push(subscribeUserProfile(user.uid, setProfile));
      unsubs.push(subscribeProjects(user.uid, setProjects));
      unsubs.push(subscribeMemories(user.uid, setMemories));
      unsubs.push(subscribeSkills(user.uid, setSkills));
      unsubs.push(subscribeWorkflows(user.uid, setWorkflows));
      unsubs.push(subscribeVaultEntries(user.uid, setVaultEntries));
      unsubs.push(subscribeAgentRuns(user.uid, setRuns));
      unsubs.push(subscribeAgents(user.uid, setAgents));
      unsubs.push(subscribeScheduledTasks(user.uid, setScheduledTasks));
      unsubs.push(subscribeTelegramBridges(user.uid, setTelegramBridges));
    })();

    return () => {
      cancelled = true;
      for (const unsub of unsubs) unsub();
    };
  }, [user]);

  const effectiveManageAgentId = useMemo(
    () =>
      (selectedManageAgentId && agents.some((a) => a.id === selectedManageAgentId)
        ? selectedManageAgentId
        : agents[0]?.id) || null,
    [agents, selectedManageAgentId]
  );

  // Subscribe to the active managed AI agent's virtual computer files
  useEffect(() => {
    if (!user || !effectiveManageAgentId) {
      setManageAgentFiles([]);
      return;
    }
    return subscribeAgentComputerFiles(user.uid, effectiveManageAgentId, setManageAgentFiles);
  }, [user, effectiveManageAgentId]);

  // Compute all active in-memory Google Workspace connections (primary session + Vault Workspace connections)
  const activeWorkspaceConnections: GoogleWorkspaceRuntimeConnection[] = useMemo(() => {
    void workspaceTokenVersion;
    const list: GoogleWorkspaceRuntimeConnection[] = [];
    if (user && driveAccessToken) {
      list.push({
        id: 'primary',
        label: 'Primary Google Session',
        email: user.email || 'primary-account',
        scopes: [...SCOPES],
        accessToken: driveAccessToken,
        isPrimary: true,
        driveFolderId: accountFolders.primary?.id || profile?.driveFolderId,
        driveFolderName: accountFolders.primary?.name || profile?.driveFolderName,
      });
    }
    for (const entry of vaultEntries) {
      if (entry.provider !== 'google_workspace') continue;
      const mem = getWorkspaceTokenInMemory(entry.id);
      const matchesPrimaryEmail = Boolean(
        user?.email &&
          driveAccessToken &&
          entry.accountHandle &&
          entry.accountHandle.trim().toLowerCase() === user.email.trim().toLowerCase()
      );
      const effectiveToken = mem?.accessToken || (matchesPrimaryEmail ? driveAccessToken : null);
      if (!effectiveToken) continue;
      list.push({
        id: entry.id,
        label: entry.label,
        email: entry.accountHandle || mem?.email || user?.email || 'workspace-user',
        scopes: mem?.scopes || (entry.scopes && entry.scopes.length > 0 ? entry.scopes : [...SCOPES]),
        accessToken: effectiveToken,
        isPrimary: false,
        driveFolderId: accountFolders[entry.id]?.id,
        driveFolderName: accountFolders[entry.id]?.name,
      });
    }
    return list;
  }, [user, driveAccessToken, vaultEntries, workspaceTokenVersion, accountFolders, profile]);

  const driveAccounts = useMemo(
    () => activeWorkspaceConnections.filter((c) => c.scopes.some((s) => s.includes('drive'))),
    [activeWorkspaceConnections]
  );

  const activeDriveConnection = useMemo(
    () => driveAccounts.find((c) => c.id === selectedDriveAccountId) || driveAccounts[0] || null,
    [driveAccounts, selectedDriveAccountId]
  );

  // Initialize Google Drive Workspace folder & file list for active Drive account
  const refreshDriveWorkspace = useCallback(
    async (conn: GoogleWorkspaceRuntimeConnection, uid: string) => {
      setDriveLoading(true);
      try {
        const folder = await findOrCreateDriveWorkspaceFolder(conn.accessToken);
        setAccountFolders((prev) => ({ ...prev, [conn.id]: folder }));
        if (conn.isPrimary) {
          setDriveFolder(folder);
          await linkDriveFolderToProfile(uid, folder.id, folder.name, 'hybrid_drive');
        }
        const files = await listDriveWorkspaceFiles(conn.accessToken, folder.id);
        setDriveFiles(files);
      } catch (err) {
        console.error('Drive sync check failed:', err);
      } finally {
        setDriveLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (user && activeDriveConnection) {
      void refreshDriveWorkspace(activeDriveConnection, user.uid);
    } else if (!activeDriveConnection) {
      setDriveFiles([]);
    }
  }, [user, activeDriveConnection, refreshDriveWorkspace]);

  // Listen for 3P OAuth popup completion via postMessage
  useEffect(() => {
    if (!user) return;
    const handleMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) {
        return;
      }
      if (event.data?.type !== 'OAUTH_AUTH_SUCCESS') return;
      const payload = event.data.payload as {
        ok?: boolean;
        provider?: string;
        claimId?: string;
        error?: string;
      };
      if (!payload?.ok || !payload.claimId) {
        showToast(payload?.error || 'Account sign-in did not complete.');
        return;
      }

      try {
        const claimed = await authenticatedApiFetch<{
          provider: string;
          label: string;
          category: 'llm' | 'tool';
          authMethod: 'oauth_login';
          baseUrl: string;
          defaultModel: string;
          accountHandle: string;
          maskedPreview: string;
          ciphertext: string;
          iv: string;
          authTag: string;
        }>(`/api/oauth/claim/${encodeURIComponent(payload.claimId)}`, { method: 'POST' });

        await createVaultEntry(user.uid, {
          ...claimed,
          status: 'connected',
        });
        showToast(`Connected ${claimed.label} and stored credentials in encrypted Vault.`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to store OAuth credential.');
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [user, showToast]);

  // Build available LLM Provider options (Connected Vault LLM entries first; Google Gemini optional at the bottom)
  const providerOptions: LlmProviderOption[] = useMemo(() => {
    const builtIn: LlmProviderOption = {
      id: 'builtin_gemini',
      provider: 'gemini',
      label: 'Google Gemini (Optional)',
      model: 'gemini-4-hydrogen',
      models: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
      isBuiltIn: true,
    };

    const customLlms: LlmProviderOption[] = vaultEntries
      .filter((v) => v.category === 'llm')
      .map((entry) => {
        const catalogMatch = LLM_PROVIDER_CATALOG.find((c) => c.provider === entry.provider);
        const models = catalogMatch?.models?.length
          ? Array.from(new Set([entry.defaultModel, ...catalogMatch.models].filter(Boolean)))
          : entry.defaultModel
            ? [entry.defaultModel]
            : [];
        return {
          id: entry.id,
          provider: entry.provider,
          label: entry.label,
          model: entry.defaultModel || catalogMatch?.defaultModel || 'default',
          models,
          vaultEntry: entry,
        };
      });

    return [...customLlms, builtIn];
  }, [vaultEntries]);

  const activeProviderOption = useMemo(() => {
    if (!selectedOptionId) return null;
    return providerOptions.find((o) => o.id === selectedOptionId) || null;
  }, [providerOptions, selectedOptionId]);

  const handleSelectProviderOption = useCallback(
    (optId: string, model: string) => {
      userExplicitlySelectedLlmRef.current = true;
      setSelectedOptionId(optId);
      setSelectedModel(model);
      try {
        if (optId) {
          window.localStorage.setItem('loom_default_llm_option_id', optId);
        } else {
          window.localStorage.removeItem('loom_default_llm_option_id');
        }
      } catch {
        // Ignore storage errors
      }
      if (user) {
        const matched = providerOptions.find((o) => o.id === optId);
        void updateUserProfileSettings(user.uid, {
          defaultProvider: matched?.provider || '',
          defaultModel: optId ? model || matched?.model || '' : '',
        }).catch(() => {});
      }
    },
    [user, providerOptions]
  );

  // Hydrate default LLM from connected Vault providers (never auto-select Google Gemini)
  useEffect(() => {
    const customLlms = providerOptions.filter((o) => !o.isBuiltIn);

    // If current selection was removed from Vault, fall back to another Vault LLM or empty
    if (selectedOptionId && !providerOptions.some((o) => o.id === selectedOptionId)) {
      const nextFallback = customLlms[0] || null;
      setSelectedOptionId(nextFallback?.id || '');
      setSelectedModel(nextFallback?.model || '');
      return;
    }

    // Auto-select preferred Vault LLM when nothing is selected yet
    if (!selectedOptionId && !userExplicitlySelectedLlmRef.current && customLlms.length > 0) {
      let savedOptionId = '';
      try {
        savedOptionId = window.localStorage.getItem('loom_default_llm_option_id') || '';
      } catch {
        savedOptionId = '';
      }

      const bySavedId =
        savedOptionId && savedOptionId !== 'builtin_gemini'
          ? customLlms.find((o) => o.id === savedOptionId)
          : undefined;
      const byProfileProvider =
        !bySavedId && profile?.defaultProvider && profile.defaultProvider !== 'gemini'
          ? customLlms.find((o) => o.provider === profile.defaultProvider)
          : undefined;
      const chosen = bySavedId || byProfileProvider || customLlms[0];

      const chosenModel =
        byProfileProvider &&
        chosen.id === byProfileProvider.id &&
        profile?.defaultModel &&
        (chosen.models.length === 0 || chosen.models.includes(profile.defaultModel))
          ? profile.defaultModel
          : chosen.model;

      setSelectedOptionId(chosen.id);
      setSelectedModel(chosenModel);
    }
  }, [providerOptions, profile, selectedOptionId]);

  async function handleSignIn() {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await signInWithGoogleWorkspace();
      setUser(res.user);
      setDriveAccessToken(res.driveAccessToken);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleAddGoogleWorkspaceConnection(params: {
    label: string;
    scopes: string[];
  }) {
    if (!user) return;
    const authRes = await authorizeAdditionalGoogleWorkspaceAccount({
      scopes: params.scopes,
    });

    const encrypted = await authenticatedApiFetch<{
      ciphertext: string;
      iv: string;
      authTag: string;
      maskedPreview: string;
    }>('/api/vault/encrypt', {
      method: 'POST',
      body: {
        secret: 'google_workspace_in_memory_session',
        baseUrl: 'https://www.googleapis.com',
      },
    });

    const entryId = await createVaultEntry(user.uid, {
      label: params.label,
      provider: 'google_workspace',
      category: 'tool',
      authMethod: 'oauth_login',
      baseUrl: 'https://www.googleapis.com',
      defaultModel: '',
      maskedPreview: 'In-memory session',
      ciphertext: encrypted.ciphertext,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
      status: 'connected',
      accountHandle: authRes.email,
      scopes: authRes.scopes,
    });

    setWorkspaceTokenInMemory(entryId, {
      accessToken: authRes.accessToken,
      email: authRes.email,
      scopes: authRes.scopes,
      obtainedAt: Date.now(),
    });
    setWorkspaceTokenVersion((v) => v + 1);
    showToast(`Connected Google Workspace (${authRes.email}).`);
  }

  async function handleReconnectGoogleWorkspaceEntry(entry: VaultEntry) {
    if (!user) return;
    const authRes = await authorizeAdditionalGoogleWorkspaceAccount({
      scopes: entry.scopes && entry.scopes.length > 0 ? entry.scopes : [...SCOPES],
      loginHint: entry.accountHandle,
    });
    setWorkspaceTokenInMemory(entry.id, {
      accessToken: authRes.accessToken,
      email: authRes.email,
      scopes: authRes.scopes,
      obtainedAt: Date.now(),
    });
    if (
      !driveAccessToken &&
      user.email &&
      authRes.email.trim().toLowerCase() === user.email.trim().toLowerCase() &&
      authRes.scopes.some((s) => s.includes('drive'))
    ) {
      setDriveAccessToken(authRes.accessToken);
    }
    await updateVaultWorkspaceConnection(user.uid, entry.id, {
      accountHandle: authRes.email,
      scopes: authRes.scopes,
      status: 'connected',
    });
    setWorkspaceTokenVersion((v) => v + 1);
    showToast(`Refreshed Workspace session for ${authRes.email}.`);
  }

  async function persistComputerMutations(
    uid: string,
    agent: AgentProfile,
    currentFiles: AgentComputerFile[],
    mutations: ComputerFileMutation[]
  ) {
    if (!mutations.length) return;
    const defaultHome = `/home/${agent.handle}`;
    for (const mut of mutations) {
      const normalized = normalizeComputerPath(mut.path, defaultHome);
      const existing = currentFiles.find((f) => f.path === normalized);
      if (mut.action === 'delete') {
        if (existing) {
          await deleteAgentComputerFile(uid, agent.id, existing.id);
        }
      } else {
        await upsertAgentComputerFile(uid, agent.id, {
          fileId: existing?.id,
          path: normalized,
          content: mut.content ?? '',
          mimeType: mut.mimeType,
          executable: mut.executable,
        });
      }
    }
  }

  const activeTelegramBridge = telegramBridges[0] || null;

  const buildTelegramContextSnapshot = useCallback(
    async (defaultAgentOverride?: string) => {
      if (!user) return {};
      const agentsWithFiles = await Promise.all(
        agents.map(async (ag) => {
          const files = ag.computerEnabled ? await listAgentComputerFilesOnce(user.uid, ag.id) : [];
          return {
            id: ag.id,
            name: ag.name,
            handle: ag.handle,
            role: ag.role,
            systemPrompt: ag.systemPrompt,
            botStyle: ag.botStyle,
            computerEnabled: ag.computerEnabled,
            provider: ag.provider,
            model: ag.model,
            vaultEntryId: ag.vaultEntryId,
            webEnabled: ag.webEnabled,
            memoryEnabled: ag.memoryEnabled,
            selfImproveEnabled: ag.selfImproveEnabled,
            workspaceEnabled: ag.workspaceEnabled,
            computerFiles: files.map((f) => ({
              path: f.path,
              content: f.content,
              mimeType: f.mimeType,
              executable: f.executable,
            })),
          };
        })
      );

      return {
        defaultProvider: activeProviderOption?.provider || '',
        defaultModel: activeProviderOption ? selectedModel : '',
        defaultVaultLlmId: activeProviderOption?.vaultEntry?.id,
        vaultLlms: vaultEntries
          .filter((v) => v.category === 'llm')
          .map((v) => ({
            id: v.id,
            provider: v.provider,
            defaultModel: v.defaultModel,
            baseUrl: v.baseUrl,
            ciphertext: v.ciphertext,
            iv: v.iv,
            authTag: v.authTag,
          })),
        defaultAgentId:
          defaultAgentOverride !== undefined
            ? defaultAgentOverride || undefined
            : activeTelegramBridge?.defaultAgentId || undefined,
        agents: agentsWithFiles,
        projects: projects.map((p) => ({
          id: p.id,
          name: p.name,
          slug: p.slug,
          description: p.description,
          instructions: p.instructions,
          driveFolderId: p.driveFolderId,
        })),
        memories: memories.map((m) => ({
          id: m.id,
          title: m.title,
          content: m.content,
          category: m.category,
          importance: m.importance,
          tags: m.tags,
          projectId: m.projectId,
        })),
        skills: skills.map((s) => ({
          id: s.id,
          name: s.name,
          slug: s.slug,
          description: s.description,
          kind: s.kind,
          implementation: s.implementation,
          inputParams: s.inputParams,
          version: s.version,
          enabled: s.enabled,
          connectorId: s.connectorId,
        })),
        connectors: vaultEntries
          .filter(
            (v) =>
              v.category === 'tool' &&
              v.provider !== 'google_workspace' &&
              v.provider !== 'telegram'
          )
          .map((v) => ({
            id: v.id,
            label: v.label,
            provider: v.provider,
            category: v.category,
            authMethod: v.authMethod,
            baseUrl: v.baseUrl,
            accountHandle: v.accountHandle,
            ciphertext: v.ciphertext,
            iv: v.iv,
            authTag: v.authTag,
          })),
        googleWorkspaceConnections: activeWorkspaceConnections.map((c) => ({
          id: c.id,
          label: c.label,
          email: c.email,
          scopes: c.scopes,
          accessToken: c.accessToken,
          isPrimary: c.isPrimary,
          driveFolderId: c.driveFolderId,
        })),
        driveFolderId: activeDriveConnection?.driveFolderId || driveFolder?.id || profile?.driveFolderId,
      };
    },
    [
      user,
      agents,
      projects,
      activeProviderOption,
      selectedModel,
      vaultEntries,
      activeTelegramBridge?.defaultAgentId,
      memories,
      skills,
      activeWorkspaceConnections,
      activeDriveConnection?.driveFolderId,
      driveFolder?.id,
      profile?.driveFolderId,
    ]
  );

  const commitTelegramPendingEvents = useCallback(
    async (events: TelegramSyncEvent[]) => {
      if (!user || !events.length) return;
      const toAck: string[] = [];

      for (const evt of events) {
        if (processedTelegramEventsRef.current.has(evt.id)) {
          toAck.push(evt.id);
          continue;
        }
        processedTelegramEventsRef.current.add(evt.id);

        try {
          if (evt.type === 'chat_paired' && evt.pairedChatId && activeTelegramBridge) {
            if (!activeTelegramBridge.allowedChatIds.includes(evt.pairedChatId)) {
              const nextAllowed = Array.from(
                new Set([...activeTelegramBridge.allowedChatIds, evt.pairedChatId])
              ).slice(0, 20);
              await updateTelegramBridge(user.uid, activeTelegramBridge.id, {
                allowedChatIds: nextAllowed,
              });
              showToast(`Paired Telegram chat: ${evt.pairedSenderLabel || evt.pairedChatId}`);
            }
          } else if (evt.type === 'run_completed' && evt.run) {
            for (const mem of evt.run.newMemories) {
              await createMemory(user.uid, {
                ...mem,
                projectId: mem.projectId || evt.run.projectId,
              });
            }
            for (const sm of evt.run.skillMutations) {
              if (sm.action === 'improve' && sm.existingSkillId) {
                const existing = skills.find((s) => s.id === sm.existingSkillId);
                if (existing) {
                  await updateSkill(user.uid, existing.id, {
                    name: sm.name,
                    slug: sm.slug,
                    description: sm.description,
                    kind: sm.kind,
                    implementation: sm.implementation,
                    inputParams: sm.inputParams,
                    version: existing.version + 1,
                    connectorId: sm.connectorId,
                    improvementNotes: sm.improvementNotes,
                  });
                  continue;
                }
              }
              await createSkill(user.uid, {
                name: sm.name,
                slug: sm.slug,
                description: sm.description,
                kind: sm.kind,
                implementation: sm.implementation,
                inputParams: sm.inputParams,
                createdBy: 'agent',
                connectorId: sm.connectorId,
                improvementNotes: sm.improvementNotes,
              });
            }
            for (const skId of evt.run.usedSkillIds) {
              const sk = skills.find((s) => s.id === skId);
              if (sk) {
                await incrementSkillUsage(user.uid, sk.id, sk.usageCount);
              }
            }
            if (evt.run.agentId) {
              const matchedAgent = agents.find((a) => a.id === evt.run?.agentId);
              if (matchedAgent) {
                if (evt.run.computerMutations.length > 0) {
                  const currentFiles = await listAgentComputerFilesOnce(user.uid, matchedAgent.id);
                  await persistComputerMutations(
                    user.uid,
                    matchedAgent,
                    currentFiles,
                    evt.run.computerMutations
                  );
                }
                await incrementAgentRunCount(user.uid, matchedAgent.id, matchedAgent.runCount);
              }
            }
            await saveCompletedAgentRun(user.uid, {
              title: evt.run.title,
              projectId: evt.run.projectId,
              threadId: evt.run.threadId,
              agentId: evt.run.agentId,
              agentName: evt.run.agentName,
              prompt: evt.run.prompt,
              response: evt.run.response,
              provider: evt.run.provider,
              model: evt.run.model,
              status: 'completed',
              steps: evt.run.steps,
              memoriesCreated: evt.run.newMemories.length,
              skillsCreated: evt.run.skillMutations.length,
              durationMs: evt.run.durationMs,
            });
          }
          toAck.push(evt.id);
        } catch (err) {
          console.error('Failed to commit Telegram sync event:', err);
          processedTelegramEventsRef.current.delete(evt.id);
        }
      }

      if (toAck.length > 0) {
        await authenticatedApiFetch('/api/telegram/bridge/ack', {
          method: 'POST',
          body: { eventIds: toAck },
        }).catch(() => {});
      }
    },
    [user, activeTelegramBridge, skills, agents, showToast]
  );

  const refreshTelegramStatus = useCallback(async () => {
    if (!user) return;
    try {
      const status = await authenticatedApiFetch<TelegramBridgeRuntimeStatus>(
        '/api/telegram/bridge/status',
        { method: 'GET' }
      );
      setTelegramRuntimeStatus(status);
      if (status.pendingEvents?.length > 0) {
        await commitTelegramPendingEvents(status.pendingEvents);
      }
    } catch {
      // Ignore transient poll errors
    }
  }, [user, commitTelegramPendingEvents]);

  const handleStartTelegramBridge = useCallback(
    async (bridge: TelegramBridgeConfig, explicitToken?: string) => {
      if (!user) return;
      const vaultEntry = vaultEntries.find((v) => v.id === bridge.vaultEntryId);
      if (!explicitToken && !vaultEntry) {
        throw new Error('Encrypted Telegram Bot Token was not found in Vault.');
      }
      const context = await buildTelegramContextSnapshot(bridge.defaultAgentId || '');
      await authenticatedApiFetch('/api/telegram/bridge/start', {
        method: 'POST',
        body: {
          bridgeId: bridge.id,
          botToken: explicitToken,
          vaultCredential: vaultEntry
            ? {
                ciphertext: vaultEntry.ciphertext,
                iv: vaultEntry.iv,
                authTag: vaultEntry.authTag,
              }
            : undefined,
          mode: bridge.mode,
          webhookOrigin: bridge.mode === 'webhook' ? window.location.origin : undefined,
          allowedChatIds: bridge.allowedChatIds,
          context,
        },
      });
      await updateTelegramBridge(user.uid, bridge.id, { enabled: true });
      setTelegramAutoResumeError(null);
      telegramAutoStartRef.current = {
        bridgeId: bridge.id,
        inFlight: false,
        failures: 0,
        lastAttemptAt: Date.now(),
      };
      await refreshTelegramStatus();
    },
    [user, vaultEntries, buildTelegramContextSnapshot, refreshTelegramStatus]
  );

  // Auto-resume active Telegram Bridge on sign-in / reload AND recover automatically if server restarts
  useEffect(() => {
    if (!user || !activeTelegramBridge?.enabled) return;
    const vaultEntry = vaultEntries.find((v) => v.id === activeTelegramBridge.vaultEntryId);
    if (!vaultEntry) return;

    // If the bridge is already running for this config, clear any prior error/failure counters
    if (telegramRuntimeStatus?.running && telegramRuntimeStatus.bridgeId === activeTelegramBridge.id) {
      setTelegramAutoResumeError(null);
      telegramAutoStartRef.current.bridgeId = activeTelegramBridge.id;
      telegramAutoStartRef.current.failures = 0;
      return;
    }

    const tracker = telegramAutoStartRef.current;
    if (tracker.bridgeId !== activeTelegramBridge.id) {
      tracker.bridgeId = activeTelegramBridge.id;
      tracker.inFlight = false;
      tracker.failures = 0;
      tracker.lastAttemptAt = 0;
    }

    if (tracker.inFlight || tracker.failures >= 2) return;
    if (Date.now() - tracker.lastAttemptAt < 4000) return;

    tracker.inFlight = true;
    tracker.lastAttemptAt = Date.now();

    void (async () => {
      try {
        const status = await authenticatedApiFetch<TelegramBridgeRuntimeStatus>(
          '/api/telegram/bridge/status',
          { method: 'GET' }
        );
        if (!status.running || status.bridgeId !== activeTelegramBridge.id) {
          await handleStartTelegramBridge(activeTelegramBridge);
        } else {
          setTelegramRuntimeStatus(status);
          setTelegramAutoResumeError(null);
          tracker.failures = 0;
        }
      } catch (err) {
        tracker.failures += 1;
        const raw = err instanceof Error ? err.message : 'Unable to auto-resume Telegram bot.';
        const friendly = /decrypt|vault/i.test(raw)
          ? 'Your saved Telegram bot token was encrypted before persistent vault storage was enabled. Click "Update Bot Token" once to save it persistently (your paired chats will be preserved).'
          : raw;
        setTelegramAutoResumeError(friendly);
        if (tracker.failures === 1) {
          showToast(friendly);
        }
      } finally {
        tracker.inFlight = false;
      }
    })();
  }, [
    user,
    activeTelegramBridge,
    vaultEntries,
    telegramRuntimeStatus?.running,
    telegramRuntimeStatus?.bridgeId,
    handleStartTelegramBridge,
    showToast,
  ]);

  // Sync updated context whenever Workspace state changes while Telegram Bridge is running
  useEffect(() => {
    if (!user || !activeTelegramBridge || !telegramRuntimeStatus?.running) return;
    let cancelled = false;
    void (async () => {
      try {
        const context = await buildTelegramContextSnapshot(activeTelegramBridge.defaultAgentId || '');
        if (cancelled) return;
        await authenticatedApiFetch('/api/telegram/bridge/sync', {
          method: 'POST',
          body: {
            bridgeId: activeTelegramBridge.id,
            allowedChatIds: activeTelegramBridge.allowedChatIds,
            context,
          },
        });
      } catch {
        // Ignore transient sync failures
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, activeTelegramBridge, telegramRuntimeStatus?.running, buildTelegramContextSnapshot]);

  // Poll Telegram bridge status & incoming remote events while signed in
  useEffect(() => {
    if (!user || !activeTelegramBridge) return;
    void refreshTelegramStatus();
    const timer = setInterval(() => {
      void refreshTelegramStatus();
    }, 3000);
    return () => clearInterval(timer);
  }, [user, activeTelegramBridge, refreshTelegramStatus]);

  const buildSchedulerContextSnapshot = useCallback(async () => {
    const base = await buildTelegramContextSnapshot();
    return {
      ...base,
      workflows: workflows.map((w) => ({
        id: w.id,
        name: w.name,
        description: w.description,
        steps: w.steps,
        runCount: w.runCount,
      })),
    };
  }, [buildTelegramContextSnapshot, workflows]);

  const commitSchedulerPendingEvents = useCallback(
    async (events: SchedulerSyncEvent[]) => {
      if (!user || !events.length) return;
      const toAck: string[] = [];

      for (const evt of events) {
        if (processedSchedulerEventsRef.current.has(evt.id)) {
          toAck.push(evt.id);
          continue;
        }
        processedSchedulerEventsRef.current.add(evt.id);

        try {
          await recordScheduledTaskExecution(user.uid, evt.taskId, {
            runCount: evt.nextRunCount,
            lastStatus: evt.status,
            lastRunAt: evt.executedAt,
            lastOutput: evt.output,
            nextRunAt: evt.nextRunAt,
            enabled: evt.nextEnabled,
          });

          if (evt.workflowId && evt.status === 'completed') {
            const wf = workflows.find((w) => w.id === evt.workflowId);
            if (wf) {
              await recordWorkflowRun(user.uid, wf.id, wf.runCount + 1, evt.output);
            }
          }

          if (evt.run) {
            for (const mem of evt.run.newMemories) {
              await createMemory(user.uid, {
                ...mem,
                projectId: mem.projectId || evt.run.projectId,
              });
            }
            for (const sm of evt.run.skillMutations) {
              if (sm.action === 'improve' && sm.existingSkillId) {
                const existing = skills.find((s) => s.id === sm.existingSkillId);
                if (existing) {
                  await updateSkill(user.uid, existing.id, {
                    name: sm.name,
                    slug: sm.slug,
                    description: sm.description,
                    kind: sm.kind,
                    implementation: sm.implementation,
                    inputParams: sm.inputParams,
                    version: existing.version + 1,
                    connectorId: sm.connectorId,
                    improvementNotes: sm.improvementNotes,
                  });
                  continue;
                }
              }
              await createSkill(user.uid, {
                name: sm.name,
                slug: sm.slug,
                description: sm.description,
                kind: sm.kind,
                implementation: sm.implementation,
                inputParams: sm.inputParams,
                createdBy: 'agent',
                connectorId: sm.connectorId,
                improvementNotes: sm.improvementNotes,
              });
            }
            for (const skId of evt.run.usedSkillIds) {
              const sk = skills.find((s) => s.id === skId);
              if (sk) {
                await incrementSkillUsage(user.uid, sk.id, sk.usageCount);
              }
            }
            if (evt.run.agentId) {
              const matchedAgent = agents.find((a) => a.id === evt.run?.agentId);
              if (matchedAgent) {
                if (evt.run.computerMutations.length > 0) {
                  const currentFiles = await listAgentComputerFilesOnce(user.uid, matchedAgent.id);
                  await persistComputerMutations(
                    user.uid,
                    matchedAgent,
                    currentFiles,
                    evt.run.computerMutations
                  );
                }
                await incrementAgentRunCount(user.uid, matchedAgent.id, matchedAgent.runCount);
              }
            }
            await saveCompletedAgentRun(user.uid, {
              title: evt.run.title,
              projectId: evt.run.projectId,
              agentId: evt.run.agentId,
              agentName: evt.run.agentName,
              prompt: evt.run.prompt,
              response: evt.run.response,
              provider: evt.run.provider,
              model: evt.run.model,
              status: evt.status === 'failed' ? 'failed' : 'completed',
              steps: evt.run.steps,
              memoriesCreated: evt.run.newMemories.length,
              skillsCreated: evt.run.skillMutations.length,
              durationMs: evt.run.durationMs,
            });
          }

          toAck.push(evt.id);
        } catch (err) {
          console.error('Failed to commit scheduled task event:', err);
          processedSchedulerEventsRef.current.delete(evt.id);
        }
      }

      if (toAck.length > 0) {
        await authenticatedApiFetch('/api/scheduler/ack', {
          method: 'POST',
          body: { eventIds: toAck },
        }).catch(() => {});
      }
    },
    [user, workflows, skills, agents]
  );

  const refreshSchedulerStatus = useCallback(async () => {
    if (!user) return;
    try {
      const status = await authenticatedApiFetch<SchedulerRuntimeStatus>(
        '/api/scheduler/status',
        { method: 'GET' }
      );
      setSchedulerRuntimeStatus(status);
      if (status.pendingEvents?.length > 0) {
        await commitSchedulerPendingEvents(status.pendingEvents);
      }
    } catch {
      // Ignore transient poll errors
    }
  }, [user, commitSchedulerPendingEvents]);

  // Sync scheduledTasks + workspace context to backend cron ticker
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void (async () => {
      try {
        const context = await buildSchedulerContextSnapshot();
        if (cancelled) return;
        await authenticatedApiFetch('/api/scheduler/sync', {
          method: 'POST',
          body: {
            tasks: scheduledTasks,
            context,
          },
        });
      } catch {
        // Ignore transient sync error
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, scheduledTasks, buildSchedulerContextSnapshot]);

  // Poll scheduler status & commit completed background cron events to Firestore
  useEffect(() => {
    if (!user || (scheduledTasks.length === 0 && activeSection !== 'scheduler')) return;
    void refreshSchedulerStatus();
    const timer = setInterval(() => {
      void refreshSchedulerStatus();
    }, 3000);
    return () => clearInterval(timer);
  }, [user, scheduledTasks.length, activeSection, refreshSchedulerStatus]);

  async function handleLinkTelegramBot(params: {
    botToken: string;
    botUsername: string;
    botName: string;
    mode: TelegramBridgeMode;
    defaultAgentId?: string;
    allowedChatIds: string[];
  }) {
    if (!user) return;
    const encrypted = await authenticatedApiFetch<{
      ciphertext: string;
      iv: string;
      authTag: string;
      maskedPreview: string;
    }>('/api/vault/encrypt', {
      method: 'POST',
      body: {
        secret: params.botToken,
        baseUrl: 'https://api.telegram.org',
      },
    });

    const vaultEntryId = await createVaultEntry(user.uid, {
      label: `Telegram Bot (@${params.botUsername})`,
      provider: 'telegram',
      category: 'tool',
      authMethod: 'session_token',
      baseUrl: 'https://api.telegram.org',
      defaultModel: '',
      maskedPreview: encrypted.maskedPreview,
      ciphertext: encrypted.ciphertext,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
      status: 'connected',
      accountHandle: `@${params.botUsername}`,
    });

    const bridgeId = generateDocId('tg');
    const webhookUrl =
      params.mode === 'webhook'
        ? `${window.location.origin}/api/telegram/webhook/${bridgeId}`
        : undefined;

    await createTelegramBridge(user.uid, {
      id: bridgeId,
      label: `${params.botName} (@${params.botUsername})`,
      vaultEntryId,
      botUsername: params.botUsername,
      botName: params.botName,
      mode: params.mode,
      webhookUrl,
      defaultAgentId: params.defaultAgentId,
      allowedChatIds: params.allowedChatIds,
      enabled: true,
    });

    const newBridge: TelegramBridgeConfig = {
      id: bridgeId,
      ownerId: user.uid,
      label: `${params.botName} (@${params.botUsername})`,
      vaultEntryId,
      botUsername: params.botUsername,
      botName: params.botName,
      mode: params.mode,
      webhookUrl,
      defaultAgentId: params.defaultAgentId,
      allowedChatIds: params.allowedChatIds,
      enabled: true,
    };
    telegramAutoStartRef.current = {
      bridgeId,
      inFlight: false,
      failures: 0,
      lastAttemptAt: Date.now(),
    };
    setTelegramAutoResumeError(null);
    await handleStartTelegramBridge(newBridge, params.botToken);
    showToast(`Linked Telegram bot @${params.botUsername}.`);
  }

  async function handleUpdateTelegramBotToken(bridge: TelegramBridgeConfig, newToken: string) {
    if (!user) return;
    const encrypted = await authenticatedApiFetch<{
      ciphertext: string;
      iv: string;
      authTag: string;
      maskedPreview: string;
    }>('/api/vault/encrypt', {
      method: 'POST',
      body: {
        secret: newToken,
        baseUrl: 'https://api.telegram.org',
      },
    });
    await rotateVaultEntrySecret(user.uid, bridge.vaultEntryId, {
      maskedPreview: encrypted.maskedPreview,
      ciphertext: encrypted.ciphertext,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
      status: 'connected',
    });
    telegramAutoStartRef.current = {
      bridgeId: bridge.id,
      inFlight: false,
      failures: 0,
      lastAttemptAt: Date.now(),
    };
    setTelegramAutoResumeError(null);
    await handleStartTelegramBridge(bridge, newToken);
    showToast(`Updated persistent Telegram token for @${bridge.botUsername}.`);
  }

  async function handleRotateVaultEntrySecret(entry: VaultEntry, newSecret: string) {
    if (!user) return;
    const encrypted = await authenticatedApiFetch<{
      ciphertext: string;
      iv: string;
      authTag: string;
      maskedPreview: string;
    }>('/api/vault/encrypt', {
      method: 'POST',
      body: {
        secret: newSecret,
        baseUrl: entry.baseUrl || undefined,
      },
    });
    await rotateVaultEntrySecret(user.uid, entry.id, {
      maskedPreview: encrypted.maskedPreview,
      ciphertext: encrypted.ciphertext,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
      status: 'connected',
    });
    showToast(`Updated persistent credential for "${entry.label}".`);
  }

  async function handleRotateVaultEntryEmailLogin(
    entry: VaultEntry,
    emailLogin: {
      email: string;
      password: string;
      authMode: 'basic' | 'json_login' | 'saved_only' | 'imap_smtp';
      loginUrl?: string;
      imapHost?: string;
      imapPort?: number;
      smtpHost?: string;
      smtpPort?: number;
      secure?: boolean;
    }
  ) {
    if (!user) return;
    const encrypted = await authenticatedApiFetch<{
      ciphertext: string;
      iv: string;
      authTag: string;
      maskedPreview: string;
      normalizedBaseUrl?: string;
      accountHandle?: string;
    }>('/api/vault/encrypt', {
      method: 'POST',
      body: {
        baseUrl: entry.baseUrl || undefined,
        emailLogin,
      },
    });
    await rotateVaultEntrySecret(user.uid, entry.id, {
      maskedPreview: encrypted.maskedPreview,
      ciphertext: encrypted.ciphertext,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
      accountHandle: encrypted.accountHandle || emailLogin.email.trim(),
      baseUrl: encrypted.normalizedBaseUrl || entry.baseUrl,
      authMethod: 'email_password',
      status: 'connected',
    });
    showToast(`Updated saved email login for "${entry.label}".`);
  }

  async function handleStopTelegramBridge(bridge: TelegramBridgeConfig) {
    if (!user) return;
    await authenticatedApiFetch('/api/telegram/bridge/stop', { method: 'POST' });
    await updateTelegramBridge(user.uid, bridge.id, { enabled: false });
    await refreshTelegramStatus();
  }

  async function handleRotateTelegramPairingCode() {
    await authenticatedApiFetch('/api/telegram/bridge/rotate-pairing', { method: 'POST' });
    await refreshTelegramStatus();
    showToast('Generated new 1-time Telegram pairing code.');
  }

  const activeProject = useMemo(
    () => (activeProjectId ? projects.find((p) => p.id === activeProjectId) || null : null),
    [projects, activeProjectId]
  );

  function handleSelectProject(nextProjectId: string | null) {
    if (nextProjectId === activeProjectId) return;
    setActiveProjectId(nextProjectId);
    if (messages.length > 0 || activeThreadId) {
      setMessages([]);
      setActiveThreadId(null);
    }
    if (nextProjectId) {
      const proj = projects.find((p) => p.id === nextProjectId);
      if (proj?.defaultAgentId && agents.some((a) => a.id === proj.defaultAgentId)) {
        setSelectedConsoleAgentId(proj.defaultAgentId);
      }
    }
  }

  function handleStartNewThread(projectId?: string | null) {
    if (projectId !== undefined) {
      setActiveProjectId(projectId);
      if (projectId) {
        const proj = projects.find((p) => p.id === projectId);
        if (proj?.defaultAgentId && agents.some((a) => a.id === proj.defaultAgentId)) {
          setSelectedConsoleAgentId(proj.defaultAgentId);
        }
      }
    }
    setActiveThreadId(null);
    setMessages([]);
  }

  function handleLoadThread(thread: ChatThreadGroup) {
    setActiveThreadId(thread.threadId);
    setActiveProjectId(thread.projectId);
    const loadedMessages: ConsoleMessage[] = [];
    for (const run of thread.runs) {
      loadedMessages.push({
        id: `u_${run.id}`,
        role: 'user',
        content: run.prompt,
      });
      loadedMessages.push({
        id: `a_${run.id}`,
        role: 'assistant',
        content: run.response,
        agentId: run.agentId,
        agentName: run.agentName,
        provider: run.provider,
        model: run.model,
        steps: run.steps,
        memoriesCreated: run.memoriesCreated,
        skillsCreated: run.skillsCreated,
        durationMs: run.durationMs,
      });
    }
    setMessages(loadedMessages);
  }

  async function handleSaveProject(input: {
    name: string;
    slug: string;
    description: string;
    instructions: string;
    color: ProjectAccentColor;
    defaultAgentId?: string;
    driveFolderId?: string;
    driveFolderName?: string;
  }) {
    if (!user) return;
    if (editingProject) {
      await updateProjectWorkspace(user.uid, editingProject.id, input);
      showToast(`Updated project "${input.name}".`);
    } else {
      const newId = await createProjectWorkspace(user.uid, input);
      setActiveProjectId(newId);
      setActiveThreadId(null);
      setMessages([]);
      if (input.defaultAgentId && agents.some((a) => a.id === input.defaultAgentId)) {
        setSelectedConsoleAgentId(input.defaultAgentId);
      }
      showToast(`Created project workspace "${input.name}".`);
    }
  }

  function handleRequestDeleteProject(project: ProjectWorkspace) {
    if (!user) return;
    setConfirmRequest({
      title: `Delete project "${project.name}"?`,
      description:
        'Your existing chats, memories, and scheduled tasks will NOT be deleted — they will simply move back to General / Unassigned.',
      details: [
        `Project: ${project.name} (${project.slug})`,
        `Chats in project: ${runs.filter((r) => r.projectId === project.id).length}`,
      ],
      confirmLabel: 'Delete Project',
      tone: 'danger',
      onConfirm: async () => {
        await deleteProjectWorkspace(user.uid, project.id);
        if (activeProjectId === project.id) {
          setActiveProjectId(null);
        }
        showToast(`Deleted project "${project.name}". Chats remain available in General.`);
      },
    });
  }

  async function handleRunAgent(params: {
    prompt: string;
    documents?: ConsoleDocumentAttachment[];
    enableMemory: boolean;
    enableSelfImprove: boolean;
    enableWebConnector: boolean;
  }) {
    if (!user) return;
    setAgentRunning(true);

    const threadId = activeThreadId || generateDocId('thr');
    if (!activeThreadId) {
      setActiveThreadId(threadId);
    }
    const existingThreadRun = runs.find((r) => (r.threadId || r.id) === threadId);

    const rawTrimmed = params.prompt.trim();
    const displayPrompt =
      rawTrimmed || 'Review the attached document(s) and suggest or prepare updates.';

    // Detect @handle mention at start of message to invoke a custom bot directly (e.g. "@pulse ...")
    const mentionMatch = rawTrimmed.match(/^@([a-zA-Z0-9_]+)\b[:,]?\s*/);
    const mentionedAgent = mentionMatch
      ? agents.find((a) => a.handle.toLowerCase() === mentionMatch[1].toLowerCase()) || null
      : null;

    const targetAgent =
      mentionedAgent ||
      (selectedConsoleAgentId ? agents.find((a) => a.id === selectedConsoleAgentId) || null : null);

    if (mentionedAgent && mentionedAgent.id !== selectedConsoleAgentId) {
      setSelectedConsoleAgentId(mentionedAgent.id);
    }

    const userMsg: ConsoleMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: displayPrompt,
      attachments: params.documents?.map(({ id, name, mimeType, size, source, driveFileId }) => ({
        id,
        name,
        mimeType,
        size,
        source,
        driveFileId,
      })),
    };
    const nextThread = [...messages, userMsg];
    setMessages(nextThread);

    try {
      const history = messages.slice(-8).map((m) => ({ role: m.role, content: m.content }));

      // Resolve LLM provider/model for either custom agent or active console selection
      let resolvedOption = activeProviderOption;
      let resolvedModel = selectedModel;
      if (targetAgent) {
        const agentOpt =
          (targetAgent.vaultEntryId
            ? providerOptions.find((o) => o.vaultEntry?.id === targetAgent.vaultEntryId)
            : undefined) ||
          (targetAgent.provider
            ? providerOptions.find((o) => o.provider === targetAgent.provider)
            : undefined) ||
          activeProviderOption;
        resolvedOption = agentOpt || null;
        resolvedModel =
          agentOpt && agentOpt.provider === targetAgent.provider && targetAgent.model
            ? targetAgent.model
            : agentOpt?.model || '';
      }

      if (!resolvedOption) {
        throw new Error(
          'No LLM provider is selected. Connect an LLM provider in Vault (e.g., OpenRouter, OpenAI, Anthropic, or DeepSeek) or pick one from the toolbar.'
        );
      }

      const vaultLlm = resolvedOption.vaultEntry
        ? {
            baseUrl: resolvedOption.vaultEntry.baseUrl,
            ciphertext: resolvedOption.vaultEntry.ciphertext,
            iv: resolvedOption.vaultEntry.iv,
            authTag: resolvedOption.vaultEntry.authTag,
          }
        : undefined;

      // Materialize target agent's persistent computer files if computer is enabled
      const currentComputerFiles =
        targetAgent && targetAgent.computerEnabled
          ? await listAgentComputerFilesOnce(user.uid, targetAgent.id)
          : [];

      const effectiveEnableMemory = targetAgent ? targetAgent.memoryEnabled && params.enableMemory : params.enableMemory;
      const effectiveEnableSelfImprove = targetAgent
        ? targetAgent.selfImproveEnabled && params.enableSelfImprove
        : params.enableSelfImprove;
      const effectiveEnableWeb = targetAgent ? targetAgent.webEnabled && params.enableWebConnector : params.enableWebConnector;

      const result = await authenticatedApiFetch<{
        response: string;
        steps: AgentTraceStep[];
        newMemories: Array<{
          title: string;
          content: string;
          category: 'fact' | 'preference' | 'procedure' | 'project' | 'reflection';
          importance: number;
          tags: string[];
          projectId?: string;
          source: 'agent' | 'workflow';
        }>;
        skillMutations: Array<{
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
        }>;
        computerMutations?: ComputerFileMutation[];
        pendingDriveActions: PendingDriveAction[];
        pendingWorkspaceActions?: PendingWorkspaceAction[];
        usedSkillIds: string[];
        durationMs: number;
      }>('/api/agent/run', {
        method: 'POST',
        includeDriveToken: true,
        body: {
          prompt: displayPrompt,
          conversationHistory: history,
          provider: resolvedOption.provider,
          model: resolvedModel,
          vaultLlm,
          projectContext: activeProject
            ? {
                id: activeProject.id,
                name: activeProject.name,
                slug: activeProject.slug,
                description: activeProject.description,
                instructions: activeProject.instructions,
                driveFolderId: activeProject.driveFolderId,
              }
            : undefined,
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
          computerFiles: currentComputerFiles.map((f) => ({
            path: f.path,
            content: f.content,
            mimeType: f.mimeType,
            executable: f.executable,
          })),
          memories: memories.map((m) => ({
            id: m.id,
            title: m.title,
            content: m.content,
            category: m.category,
            importance: m.importance,
            tags: m.tags,
            projectId: m.projectId,
          })),
          skills: skills.map((s) => ({
            id: s.id,
            name: s.name,
            slug: s.slug,
            description: s.description,
            kind: s.kind,
            implementation: s.implementation,
            inputParams: s.inputParams,
            version: s.version,
            enabled: s.enabled,
            connectorId: s.connectorId,
          })),
          connectors: vaultEntries
            .filter(
              (v) =>
                v.category === 'tool' &&
                v.provider !== 'google_workspace' &&
                v.provider !== 'telegram'
            )
            .map((v) => ({
              id: v.id,
              label: v.label,
              provider: v.provider,
              category: v.category,
              authMethod: v.authMethod,
              baseUrl: v.baseUrl,
              accountHandle: v.accountHandle,
              ciphertext: v.ciphertext,
              iv: v.iv,
              authTag: v.authTag,
            })),
          documents: params.documents?.map(
            ({ name, mimeType, size, source, driveFileId, textContent, base64Data }) => ({
              name,
              mimeType,
              size,
              source,
              driveFileId,
              textContent,
              base64Data,
            })
          ),
          enableMemory: effectiveEnableMemory,
          enableSelfImprove: effectiveEnableSelfImprove,
          enableWebConnector: effectiveEnableWeb,
          driveFolderId:
            activeProject?.driveFolderId ||
            activeDriveConnection?.driveFolderId ||
            driveFolder?.id ||
            profile?.driveFolderId,
          googleWorkspaceConnections:
            !targetAgent || targetAgent.workspaceEnabled
              ? activeWorkspaceConnections.map((c) => ({
                  id: c.id,
                  label: c.label,
                  email: c.email,
                  scopes: c.scopes,
                  accessToken: c.accessToken,
                  isPrimary: c.isPrimary,
                  driveFolderId: c.driveFolderId,
                }))
              : [],
        },
      });

      // Persist agent-created memories in Firestore (auto-tagged with active project if set)
      for (const mem of result.newMemories) {
        await createMemory(user.uid, {
          ...mem,
          projectId: mem.projectId || activeProject?.id,
        });
      }

      // Persist agent-created or self-improved skills in Firestore
      for (const sm of result.skillMutations) {
        if (sm.action === 'improve' && sm.existingSkillId) {
          const existing = skills.find((s) => s.id === sm.existingSkillId);
          if (existing) {
            await updateSkill(user.uid, existing.id, {
              name: sm.name,
              slug: sm.slug,
              description: sm.description,
              kind: sm.kind,
              implementation: sm.implementation,
              inputParams: sm.inputParams,
              version: existing.version + 1,
              connectorId: sm.connectorId,
              improvementNotes: sm.improvementNotes,
            });
            continue;
          }
        }
        await createSkill(user.uid, {
          name: sm.name,
          slug: sm.slug,
          description: sm.description,
          kind: sm.kind,
          implementation: sm.implementation,
          inputParams: sm.inputParams,
          createdBy: 'agent',
          connectorId: sm.connectorId,
          improvementNotes: sm.improvementNotes,
        });
      }

      // Increment usage counts on invoked skills
      for (const skId of result.usedSkillIds) {
        const sk = skills.find((s) => s.id === skId);
        if (sk) {
          await incrementSkillUsage(user.uid, sk.id, sk.usageCount);
        }
      }

      // Persist computer file mutations back to Firebase & increment bot run count
      const computerMutations = result.computerMutations || [];
      if (targetAgent) {
        if (computerMutations.length > 0) {
          await persistComputerMutations(
            user.uid,
            targetAgent,
            currentComputerFiles,
            computerMutations
          );
        }
        await incrementAgentRunCount(user.uid, targetAgent.id, targetAgent.runCount);
      }

      // Auto-name run based on the thread's original subject (preserving custom thread title if continuing)
      const originalSubjectPrompt = nextThread.find((m) => m.role === 'user')?.content || displayPrompt;
      const autoTitle =
        existingThreadRun?.title ||
        deriveRunSubjectTitle(
          originalSubjectPrompt,
          params.documents?.map((d) => d.name)
        );

      // Persist immutable AgentRun trace (with threadId, projectId, and auto-derived editable title)
      const attachmentSummary = params.documents?.length
        ? `\n\n[Attached: ${params.documents.map((d) => d.name).join(', ')}]`
        : '';
      await saveCompletedAgentRun(user.uid, {
        title: autoTitle,
        projectId: activeProject?.id,
        threadId,
        agentId: targetAgent?.id,
        agentName: targetAgent ? `${targetAgent.name} (@${targetAgent.handle})` : undefined,
        prompt: `${displayPrompt}${attachmentSummary}`.slice(0, 10000),
        response: result.response,
        provider: resolvedOption.provider,
        model: resolvedModel,
        status: 'completed',
        steps: result.steps,
        memoriesCreated: result.newMemories.length,
        skillsCreated: result.skillMutations.length,
        durationMs: result.durationMs,
      });

      const assistantMsg: ConsoleMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        content: result.response,
        agentId: targetAgent?.id,
        agentName: targetAgent?.name,
        agentHandle: targetAgent?.handle,
        computerChanges: computerMutations.length,
        provider: resolvedOption.provider,
        model: resolvedModel,
        steps: result.steps,
        memoriesCreated: result.newMemories.length,
        skillsCreated: result.skillMutations.length,
        durationMs: result.durationMs,
        pendingDriveActions: result.pendingDriveActions,
        pendingWorkspaceActions: result.pendingWorkspaceActions,
      };
      setMessages((prev) => [...prev, assistantMsg]);

      if (result.newMemories.length > 0 || result.skillMutations.length > 0 || computerMutations.length > 0) {
        const parts: string[] = [];
        if (result.newMemories.length > 0) {
          parts.push(`${result.newMemories.length} memor${result.newMemories.length === 1 ? 'y' : 'ies'}`);
        }
        if (result.skillMutations.length > 0) {
          parts.push(`${result.skillMutations.length} skill update${result.skillMutations.length === 1 ? '' : 's'}`);
        }
        if (computerMutations.length > 0) {
          parts.push(`${computerMutations.length} computer file${computerMutations.length === 1 ? '' : 's'}`);
        }
        showToast(`Saved ${parts.join(', ')} to Firebase.`);
      }
    } finally {
      setAgentRunning(false);
    }
  }

  // Confirmed Drive Write Helper (always gated by ConfirmActionModal)
  function requestDriveWriteConfirmation(params: {
    fileName: string;
    content: string;
    mimeType: string;
    existingFileId?: string;
    targetAccountEmail?: string;
    reason: string;
  }) {
    const targetConn =
      (params.targetAccountEmail
        ? driveAccounts.find((c) => c.email.toLowerCase() === params.targetAccountEmail?.toLowerCase())
        : undefined) || activeDriveConnection;

    if (!targetConn || !user) {
      showToast('Connect a Google Workspace account with Drive access to authorize Drive writes.');
      return;
    }

    setConfirmRequest({
      title: params.existingFileId
        ? `Update "${params.fileName}" in Google Drive?`
        : `Save "${params.fileName}" to Google Drive?`,
      description: params.reason,
      details: [
        `Account: ${targetConn.email}`,
        `Folder: ${targetConn.driveFolderName || 'Loom Agent Workspace'}`,
        `File: ${params.fileName} (${params.mimeType})`,
      ],
      previewCode: params.content,
      confirmLabel: params.existingFileId ? 'Confirm Update' : 'Confirm Save to Drive',
      tone: 'primary',
      onConfirm: async () => {
        const folder =
          (targetConn.driveFolderId ? { id: targetConn.driveFolderId, name: targetConn.driveFolderName || 'Loom Agent Workspace' } : null) ||
          (await findOrCreateDriveWorkspaceFolder(targetConn.accessToken));
        await writeDriveWorkspaceFile({
          accessToken: targetConn.accessToken,
          folderId: folder.id,
          fileName: params.fileName,
          content: params.content,
          mimeType: params.mimeType,
          existingFileId: params.existingFileId,
        });
        await refreshDriveWorkspace(targetConn, user.uid);
        showToast(`Saved "${params.fileName}" to Google Drive (${targetConn.email}).`);
      },
    });
  }

  function requestWorkspaceActionConfirmation(act: PendingWorkspaceAction) {
    const targetConn =
      activeWorkspaceConnections.find(
        (c) => c.email.toLowerCase() === act.targetAccountEmail.toLowerCase()
      ) || activeWorkspaceConnections[0];

    if (!targetConn) {
      showToast(`Reconnect "${act.targetAccountEmail}" in Connector Vault to complete this action.`);
      return;
    }

    setConfirmRequest({
      title: act.title,
      description: `Confirm executing this Google Workspace action on ${targetConn.email}.`,
      details: [`Service: ${act.service.toUpperCase()}`, `Account: ${targetConn.email}`, act.summary],
      previewCode: act.payloadJson,
      confirmLabel: act.service === 'gmail' ? 'Confirm Save Draft' : 'Confirm Create Event',
      tone: 'primary',
      onConfirm: async () => {
        const parsed = JSON.parse(act.payloadJson) as Record<string, unknown>;
        if (act.action === 'create_gmail_draft') {
          await createGmailDraft({
            accessToken: targetConn.accessToken,
            to: String(parsed.to || ''),
            subject: String(parsed.subject || ''),
            body: String(parsed.body || ''),
          });
          showToast(`Created Gmail draft in ${targetConn.email}.`);
        } else if (act.action === 'create_calendar_event') {
          await createCalendarEvent({
            accessToken: targetConn.accessToken,
            summary: String(parsed.summary || 'New Event'),
            startIso: String(parsed.startIso || ''),
            endIso: String(parsed.endIso || ''),
            description: typeof parsed.description === 'string' ? parsed.description : undefined,
            location: typeof parsed.location === 'string' ? parsed.location : undefined,
            attendees: Array.isArray(parsed.attendees)
              ? parsed.attendees.map((a) => String(a))
              : undefined,
          });
          showToast(`Created Calendar event on ${targetConn.email}.`);
        }
      },
    });
  }

  function requestSyncWorkspaceSnapshot() {
    const snapshot = JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        workspace: 'Loom Agent Harness',
        memories: memories.map(({ title, content, category, importance, tags, source }) => ({
          title,
          content,
          category,
          importance,
          tags,
          source,
        })),
        skills: skills.map(({ name, slug, description, kind, implementation, inputParams, version }) => ({
          name,
          slug,
          description,
          kind,
          implementation,
          inputParams,
          version,
        })),
        workflows: workflows.map(({ name, description, steps, runCount }) => ({
          name,
          description,
          steps,
          runCount,
        })),
      },
      null,
      2
    );

    const existing = driveFiles.find((f) => f.name === 'loom-workspace-snapshot.json');
    requestDriveWriteConfirmation({
      fileName: 'loom-workspace-snapshot.json',
      content: snapshot,
      mimeType: 'application/json',
      existingFileId: existing?.id,
      targetAccountEmail: activeDriveConnection?.email,
      reason: `This will ${existing ? 'update' : 'create'} loom-workspace-snapshot.json in your Google Drive containing ${memories.length} memories, ${skills.length} skills, and ${workflows.length} workflows. Encrypted Vault credentials are excluded for safety.`,
    });
  }

  function requestDeleteDriveFile(file: DriveFileRecord) {
    if (!activeDriveConnection || !user) return;
    const targetConn = activeDriveConnection;
    setConfirmRequest({
      title: `Delete "${file.name}" from Google Drive?`,
      description: 'This permanently removes the file from your Google Drive workspace folder and cannot be undone.',
      details: [`Account: ${targetConn.email}`, `File: ${file.name}`, `Drive ID: ${file.id}`],
      confirmLabel: 'Delete File',
      tone: 'danger',
      onConfirm: async () => {
        await deleteDriveWorkspaceFile(targetConn.accessToken, file.id);
        await refreshDriveWorkspace(targetConn, user.uid);
        showToast(`Deleted "${file.name}" from Google Drive (${targetConn.email}).`);
      },
    });
  }

  function requestResetWorkspace() {
    if (!user) return;
    const uid = user.uid;
    setConfirmRequest({
      title: 'Reset workspace?',
      description:
        'This permanently deletes your working data and cannot be undone. Your agents, connector vault, Telegram bridges and account are kept.',
      details: [
        `${runs.length} chat runs`,
        `${projects.length} projects`,
        `${memories.length} memories`,
        `${skills.length} skills`,
        `${workflows.length} workflows`,
        `${scheduledTasks.length} scheduled tasks`,
        'All agent computer files',
      ],
      confirmLabel: 'Reset workspace',
      tone: 'danger',
      onConfirm: async () => {
        await resetWorkspaceData(uid);
        setMessages([]);
        setActiveThreadId(null);
        setActiveProjectId(null);
        showToast('Workspace reset.');
      },
    });
  }

  async function executeConfirmation() {
    if (!confirmRequest || confirmBusy) return;
    setConfirmBusy(true);
    try {
      await confirmRequest.onConfirm();
      setConfirmRequest(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setConfirmBusy(false);
    }
  }

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-sm text-slate-500">
        Loading workspace...
      </div>
    );
  }

  if (!user) {
    return <AuthGate onSignIn={() => void handleSignIn()} busy={authBusy} error={authError} />;
  }

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <Sidebar
        activeSection={activeSection}
        onSelect={setActiveSection}
        counts={{
          agents: agents.length,
          scheduler: scheduledTasks.filter((t) => t.enabled).length,
          workflows: workflows.length,
          skills: skills.length,
          memories: memories.length,
          vault: vaultEntries.length,
        }}
        userName={user.displayName || 'Workspace Owner'}
        userEmail={user.email || ''}
        driveConnected={Boolean(driveAccessToken)}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode((d) => !d)}
        onSignOut={() => void logoutUser()}
        onResetWorkspace={requestResetWorkspace}
      />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract: Contextual Breadcrumb on left, Primary Action on right */}
        <header className="h-14 px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-8 shrink-0">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">Workspace</span>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
              /
            </span>
            <h1 className="font-display font-semibold text-slate-900 dark:text-slate-100 truncate">
              {SECTION_LABELS[activeSection]}
            </h1>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden md:inline text-xs font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
              {activeProviderOption ? `${activeProviderOption.provider} / ${selectedModel}` : 'No default LLM'}
            </span>
            <button
              type="button"
              onClick={() => {
                setVaultInitialTab('telegram');
                setActiveSection('vault');
              }}
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                telegramRuntimeStatus?.running && activeTelegramBridge
                  ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/80 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  telegramRuntimeStatus?.running ? 'bg-emerald-500' : 'bg-slate-400'
                }`}
              />
              <span>
                {telegramRuntimeStatus?.running && activeTelegramBridge
                  ? `TG @${activeTelegramBridge.botUsername}`
                  : 'Telegram Bot'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setVaultInitialTab('llm');
                setActiveSection(activeSection === 'vault' ? 'console' : 'vault');
              }}
              className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white transition-colors whitespace-nowrap shrink-0"
            >
              {activeSection === 'vault' ? 'Open Agent Console' : 'Connect LLM / Tool'}
            </button>
          </div>
        </header>

        {toastMessage && (
          <div className="mx-6 mt-4 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200 flex items-center justify-between shrink-0">
            <span>{toastMessage}</span>
            <button
              type="button"
              onClick={() => setToastMessage(null)}
              className="text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 ml-4"
            >
              Dismiss
            </button>
          </div>
        )}

        <main
          className={`flex-1 p-6 max-w-[1440px] w-full mx-auto ${
            activeSection === 'console' ? 'xl:overflow-hidden' : ''
          }`}
        >
          {activeSection === 'console' && (
            <AgentConsoleView
              providerOptions={providerOptions}
              selectedOptionId={selectedOptionId}
              selectedModel={selectedModel}
              onSelectProviderOption={handleSelectProviderOption}
              projects={projects}
              activeProjectId={activeProjectId}
              activeThreadId={activeThreadId}
              onSelectProject={handleSelectProject}
              onOpenNewProject={() => {
                setEditingProject(null);
                setProjectModalOpen(true);
              }}
              onOpenEditProject={(proj) => {
                setEditingProject(proj);
                setProjectModalOpen(true);
              }}
              onStartNewThread={handleStartNewThread}
              onLoadThread={handleLoadThread}
              onMoveThreadToProject={async (thread, targetProjectId) => {
                const runIds = thread.runs.map((r) => r.id);
                await moveThreadRunsToProject(user.uid, runIds, targetProjectId || '');
                if (activeThreadId === thread.threadId) {
                  setActiveProjectId(targetProjectId);
                }
                const targetName = targetProjectId
                  ? projects.find((p) => p.id === targetProjectId)?.name || 'project'
                  : 'General / Unassigned';
                showToast(`Moved "${thread.title}" to ${targetName}.`);
              }}
              onBulkMoveUnassignedToProject={async (targetProjectId) => {
                const validProjectIds = projects.map((p) => p.id);
                const movedCount = await bulkAssignUnassignedRunsToProject(
                  user.uid,
                  targetProjectId,
                  validProjectIds
                );
                if (activeThreadId && !activeProjectId) {
                  setActiveProjectId(targetProjectId);
                }
                const targetName =
                  projects.find((p) => p.id === targetProjectId)?.name || 'project';
                showToast(
                  movedCount > 0
                    ? `Assigned ${movedCount} existing chat${movedCount === 1 ? '' : 's'} to ${targetName}.`
                    : `No unassigned chats left to move.`
                );
                return movedCount;
              }}
              onRenameThread={async (thread, title) => {
                const runIds = thread.runs.map((r) => r.id);
                await renameThreadRuns(user.uid, runIds, title);
                showToast(`Renamed chat to "${title}".`);
              }}
              onDeleteThread={(thread) => {
                const runIds = thread.runs.map((r) => r.id);
                if (activeThreadId === thread.threadId) {
                  setActiveThreadId(null);
                  setMessages([]);
                }
                void deleteThreadRuns(user.uid, runIds);
              }}
              agents={agents}
              selectedAgentId={selectedConsoleAgentId}
              onSelectAgent={setSelectedConsoleAgentId}
              onOpenAgents={() => setActiveSection('agents')}
              memories={memories}
              skills={skills}
              vaultEntries={vaultEntries}
              runs={runs}
              driveConnected={Boolean(activeDriveConnection)}
              driveFiles={driveFiles}
              workspaceAccountsCount={activeWorkspaceConnections.length}
              running={agentRunning}
              messages={messages}
              onRunAgent={handleRunAgent}
              onReadDriveFile={async (file) => {
                if (!activeDriveConnection) throw new Error('Google Drive is not connected.');
                return readDriveFileContent(activeDriveConnection.accessToken, file.id);
              }}
              onConfirmDriveAction={(act) =>
                requestDriveWriteConfirmation({
                  fileName: act.fileName,
                  content: act.content,
                  mimeType: act.mimeType,
                  existingFileId: act.existingFileId,
                  targetAccountEmail: act.targetAccountEmail,
                  reason: act.reason,
                })
              }
              onConfirmWorkspaceAction={requestWorkspaceActionConfirmation}
              onOpenVault={() => setActiveSection('vault')}
            />
          )}

          {activeSection === 'agents' && (
            <AgentsView
              agents={agents}
              providerOptions={providerOptions}
              selectedAgentId={effectiveManageAgentId}
              activeAgentFiles={manageAgentFiles}
              onSelectAgent={setSelectedManageAgentId}
              onCreateAgent={async (input, starterFiles) => {
                const newId = await createAgentProfile(user.uid, input, starterFiles);
                setSelectedManageAgentId(newId);
                return newId;
              }}
              onUpdateAgent={(agentId, updates) => updateAgentProfile(user.uid, agentId, updates)}
              onDeleteAgent={(agent) =>
                setConfirmRequest({
                  title: `Delete "${agent.name}" (@${agent.handle})?`,
                  description:
                    'This permanently removes the AI agent profile and all files stored on its isolated virtual computer.',
                  details: [
                    `Agent: ${agent.name} (@${agent.handle})`,
                    `Engine: ${agent.provider} / ${agent.model}`,
                  ],
                  confirmLabel: 'Delete Agent & Computer',
                  tone: 'danger',
                  onConfirm: async () => {
                    await deleteAgentProfile(user.uid, agent.id);
                    if (selectedConsoleAgentId === agent.id) setSelectedConsoleAgentId(null);
                    if (selectedManageAgentId === agent.id) setSelectedManageAgentId(null);
                    showToast(`Deleted AI agent "${agent.name}".`);
                  },
                })
              }
              onUpsertComputerFile={(agentId, input) => upsertAgentComputerFile(user.uid, agentId, input)}
              onDeleteComputerFile={(agentId, fileId) => deleteAgentComputerFile(user.uid, agentId, fileId)}
              onApplyComputerMutations={async (agentId, mutations) => {
                const targetAgent = agents.find((a) => a.id === agentId);
                if (!targetAgent) return;
                await persistComputerMutations(user.uid, targetAgent, manageAgentFiles, mutations);
              }}
              onLaunchAgentInConsole={(agent) => {
                setSelectedConsoleAgentId(agent.id);
                setActiveSection('console');
              }}
            />
          )}

          {activeSection === 'scheduler' && (
            <SchedulerView
              tasks={scheduledTasks}
              projects={projects}
              agents={agents}
              workflows={workflows}
              runtimeStatus={schedulerRuntimeStatus}
              telegramBridge={activeTelegramBridge}
              onCreateTask={async (input) => {
                const newId = await createScheduledTask(user.uid, input);
                showToast(`Created scheduled task "${input.name}".`);
                return newId;
              }}
              onUpdateTask={async (taskId, updates) => {
                await updateScheduledTask(user.uid, taskId, updates);
                showToast(`Updated scheduled task "${updates.name}".`);
              }}
              onToggleTaskEnabled={async (task, nextEnabled, nextRunAt) => {
                await toggleScheduledTaskEnabled(user.uid, task.id, nextEnabled, nextRunAt);
                showToast(`${nextEnabled ? 'Enabled' : 'Paused'} "${task.name}".`);
              }}
              onRunTaskNow={async (task) => {
                const context = await buildSchedulerContextSnapshot();
                const log = await authenticatedApiFetch<{ status: 'completed' | 'failed' }>(
                  '/api/scheduler/run-now',
                  {
                    method: 'POST',
                    body: { task, context },
                  }
                );
                await refreshSchedulerStatus();
                showToast(
                  log.status === 'failed'
                    ? `Scheduled task "${task.name}" failed.`
                    : `Executed "${task.name}".`
                );
              }}
              onRequestDeleteTask={(task) =>
                setConfirmRequest({
                  title: `Delete scheduled task "${task.name}"?`,
                  description:
                    'This permanently removes the recurring schedule configuration from Firestore.',
                  details: [
                    `Schedule: ${
                      task.scheduleType === 'cron'
                        ? `${task.cronExpression} (${task.timezone})`
                        : task.scheduleType === 'interval'
                          ? `Every ${task.intervalMinutes || 60}m`
                          : 'One-time'
                    }`,
                    `Total Runs: ${task.runCount}`,
                  ],
                  confirmLabel: 'Delete Task',
                  tone: 'danger',
                  onConfirm: async () => {
                    await deleteScheduledTask(user.uid, task.id);
                    showToast(`Deleted scheduled task "${task.name}".`);
                  },
                })
              }
              onOpenTelegramVault={() => {
                setVaultInitialTab('telegram');
                setActiveSection('vault');
              }}
            />
          )}

          {activeSection === 'workflows' && (
            <WorkflowsView
              workflows={workflows}
              providerOptions={providerOptions}
              skills={skills}
              memories={memories}
              vaultEntries={vaultEntries}
              driveConnected={Boolean(activeDriveConnection)}
              onCreateWorkflow={(input) => createWorkflow(user.uid, input)}
              onUpdateWorkflow={(wfId, input) => updateWorkflowStructure(user.uid, wfId, input)}
              onRecordRun={(wfId, nextCount, output) =>
                recordWorkflowRun(user.uid, wfId, nextCount, output)
              }
              onDeleteWorkflow={(wfId) => deleteWorkflow(user.uid, wfId)}
              onSaveOutputToMemory={async (title, content) => {
                await createMemory(user.uid, {
                  title,
                  content,
                  category: 'project',
                  importance: 3,
                  source: 'workflow',
                  tags: ['workflow'],
                });
                showToast('Workflow output saved to Persistent Memory.');
              }}
              onRequestDriveExport={(wf, outputText) =>
                requestDriveWriteConfirmation({
                  fileName: `${wf.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`,
                  content: `# ${wf.name}\n\n${outputText}`,
                  mimeType: 'text/markdown',
                  reason: `Save the latest output from workflow "${wf.name}" to your Google Drive workspace.`,
                })
              }
            />
          )}

          {activeSection === 'skills' && (
            <SkillsView
              skills={skills}
              vaultEntries={vaultEntries}
              activeProviderOption={activeProviderOption}
              selectedModel={selectedModel}
              onCreateSkill={(input) => createSkill(user.uid, input)}
              onUpdateSkill={(skId, updates) => updateSkill(user.uid, skId, updates)}
              onToggleEnabled={(skId, enabled) => toggleSkillEnabled(user.uid, skId, enabled)}
              onDeleteSkill={(skId) => deleteSkill(user.uid, skId)}
            />
          )}

          {activeSection === 'memory' && (
            <MemoryView
              memories={memories}
              projects={projects}
              driveConnected={Boolean(activeDriveConnection)}
              onCreateMemory={(input) => createMemory(user.uid, input)}
              onUpdateMemory={(memId, updates) => updateMemory(user.uid, memId, updates)}
              onDeleteMemory={(memId) => deleteMemory(user.uid, memId)}
              onRequestSyncMemoriesToDrive={requestSyncWorkspaceSnapshot}
            />
          )}

          {activeSection === 'vault' && (
            <VaultView
              vaultEntries={vaultEntries}
              builtInGeminiReady={builtInGeminiReady}
              persistentVaultKeyConfigured={persistentVaultKeyConfigured}
              primaryEmail={user.email || ''}
              driveConnected={Boolean(driveAccessToken)}
              activeWorkspaceConnections={activeWorkspaceConnections}
              agents={agents}
              telegramBridge={activeTelegramBridge}
              telegramRuntimeStatus={telegramRuntimeStatus}
              telegramAutoResumeError={telegramAutoResumeError}
              initialTab={vaultInitialTab}
              defaultLlmOptionId={selectedOptionId}
              onSetDefaultLlm={(optId, model) => {
                handleSelectProviderOption(optId, model);
                const label = providerOptions.find((o) => o.id === optId)?.label || 'provider';
                showToast(`Set "${label}" as default LLM provider.`);
              }}
              onReconnectDrive={() => void handleSignIn()}
              onAddGoogleWorkspaceConnection={handleAddGoogleWorkspaceConnection}
              onReconnectGoogleWorkspaceEntry={handleReconnectGoogleWorkspaceEntry}
              onCreateVaultEntry={async (input) => {
                const newId = await createVaultEntry(user.uid, input);
                if (
                  input.category === 'llm' &&
                  (!selectedOptionId || selectedOptionId === 'builtin_gemini')
                ) {
                  const catalogMatch = LLM_PROVIDER_CATALOG.find(
                    (c) => c.provider === input.provider
                  );
                  const nextModel =
                    input.defaultModel || catalogMatch?.defaultModel || 'default';
                  setSelectedOptionId(newId);
                  setSelectedModel(nextModel);
                  try {
                    window.localStorage.setItem('loom_default_llm_option_id', newId);
                  } catch {
                    // Ignore storage errors
                  }
                  void updateUserProfileSettings(user.uid, {
                    defaultProvider: input.provider,
                    defaultModel: nextModel,
                  }).catch(() => {});
                }
                return newId;
              }}
              onRotateVaultEntrySecret={handleRotateVaultEntrySecret}
              onRotateVaultEntryEmailLogin={handleRotateVaultEntryEmailLogin}
              onUpdateVaultStatus={(entryId, status) => updateVaultStatus(user.uid, entryId, status)}
              onRequestDeleteVaultEntry={(entry) =>
                setConfirmRequest({
                  title: `Remove "${entry.label}" from Vault?`,
                  description:
                    'This permanently deletes the saved connection from your Firebase vault. Workflows or skills referencing it will need a new connection.',
                  details: [
                    `Provider: ${entry.provider}`,
                    entry.accountHandle ? `Account: ${entry.accountHandle}` : `Preview: ${entry.maskedPreview}`,
                  ],
                  confirmLabel: 'Remove Connection',
                  tone: 'danger',
                  onConfirm: async () => {
                    await deleteVaultEntry(user.uid, entry.id);
                    if (entry.provider === 'google_workspace') {
                      removeWorkspaceTokenInMemory(entry.id);
                      setWorkspaceTokenVersion((v) => v + 1);
                    }
                    if (selectedOptionId === entry.id) {
                      const nextVaultLlm = providerOptions.find(
                        (o) => !o.isBuiltIn && o.id !== entry.id
                      );
                      handleSelectProviderOption(
                        nextVaultLlm?.id || '',
                        nextVaultLlm?.model || ''
                      );
                    }
                    showToast(`Removed "${entry.label}" from Connector Vault.`);
                  },
                })
              }
              onLinkTelegramBot={handleLinkTelegramBot}
              onUpdateTelegramBotToken={handleUpdateTelegramBotToken}
              onStartTelegramBridge={(bridge) => handleStartTelegramBridge(bridge)}
              onStopTelegramBridge={handleStopTelegramBridge}
              onUpdateTelegramBridge={(bridgeId, updates) =>
                updateTelegramBridge(user.uid, bridgeId, updates)
              }
              onRotateTelegramPairingCode={handleRotateTelegramPairingCode}
              onRequestUnlinkTelegramBridge={(bridge) =>
                setConfirmRequest({
                  title: `Unlink Telegram Bot @${bridge.botUsername}?`,
                  description:
                    'This stops the remote Telegram listener and removes both the bridge configuration and encrypted bot token from Vault.',
                  details: [
                    `Bot: ${bridge.botName} (@${bridge.botUsername})`,
                    `Authorized Chats: ${bridge.allowedChatIds.length}`,
                  ],
                  confirmLabel: 'Unlink Bot',
                  tone: 'danger',
                  onConfirm: async () => {
                    await authenticatedApiFetch('/api/telegram/bridge/stop', { method: 'POST' }).catch(
                      () => {}
                    );
                    await deleteTelegramBridge(user.uid, bridge.id);
                    if (bridge.vaultEntryId) {
                      await deleteVaultEntry(user.uid, bridge.vaultEntryId).catch(() => {});
                    }
                    telegramAutoStartRef.current = {
                      bridgeId: null,
                      inFlight: false,
                      failures: 0,
                      lastAttemptAt: 0,
                    };
                    setTelegramAutoResumeError(null);
                    setTelegramRuntimeStatus(null);
                    showToast(`Unlinked Telegram bot @${bridge.botUsername}.`);
                  },
                })
              }
            />
          )}

          {activeSection === 'drive' && (
            <DriveStorageView
              driveConnected={Boolean(activeDriveConnection)}
              driveAccounts={driveAccounts}
              selectedDriveAccountId={activeDriveConnection?.id || 'primary'}
              onSelectDriveAccount={(id) => setSelectedDriveAccountId(id)}
              onManageWorkspaceAccounts={() => setActiveSection('vault')}
              storageMode={(profile?.storageMode as StorageMode) || 'firebase'}
              folderName={
                activeDriveConnection?.driveFolderName ||
                driveFolder?.name ||
                profile?.driveFolderName ||
                'Loom Agent Workspace'
              }
              files={driveFiles}
              loading={driveLoading}
              onReconnectDrive={() => void handleSignIn()}
              onChangeStorageMode={(mode) => {
                void updateUserProfileSettings(user.uid, { storageMode: mode });
                showToast(`Storage mode switched to ${mode === 'hybrid_drive' ? 'Firebase + Google Drive' : 'Firebase Primary'}.`);
              }}
              onRefreshFiles={() => {
                if (activeDriveConnection) void refreshDriveWorkspace(activeDriveConnection, user.uid);
              }}
              onPreviewFile={async (file) => {
                if (!activeDriveConnection) throw new Error('Google Drive is not connected.');
                return readDriveFileContent(activeDriveConnection.accessToken, file.id);
              }}
              onRequestSyncWorkspaceSnapshot={requestSyncWorkspaceSnapshot}
              onRequestCreateNote={(name, content) =>
                requestDriveWriteConfirmation({
                  fileName: name,
                  content,
                  mimeType: name.endsWith('.json') ? 'application/json' : 'text/markdown',
                  targetAccountEmail: activeDriveConnection?.email,
                  reason: `Create "${name}" inside your Google Drive workspace folder.`,
                })
              }
              onRequestDeleteFile={requestDeleteDriveFile}
            />
          )}
        </main>
      </div>

      <ProjectModal
        open={projectModalOpen}
        editingProject={editingProject}
        agents={agents}
        onClose={() => {
          setProjectModalOpen(false);
          setEditingProject(null);
        }}
        onSave={handleSaveProject}
        onDelete={handleRequestDeleteProject}
      />

      <ConfirmActionModal
        request={confirmRequest}
        busy={confirmBusy}
        onClose={() => {
          if (!confirmBusy) setConfirmRequest(null);
        }}
        onConfirm={() => void executeConfirmation()}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <WorkspaceApp />
    </ErrorBoundary>
  );
}
