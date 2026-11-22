/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { User } from 'firebase/auth';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AgentConsoleView, type ConsoleMessage } from './components/AgentConsoleView';
import { AuthGate } from './components/AuthGate';
import { ConfirmActionModal, type ConfirmActionRequest } from './components/ConfirmActionModal';
import { DriveStorageView } from './components/DriveStorageView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { MemoryView } from './components/MemoryView';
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
  logoutUser,
  signInWithGoogleWorkspace,
  subscribeAuthState,
} from './lib/firebase';
import {
  createMemory,
  createSkill,
  createVaultEntry,
  createWorkflow,
  deleteAgentRun,
  deleteMemory,
  deleteSkill,
  deleteVaultEntry,
  deleteWorkflow,
  ensureUserProfile,
  incrementSkillUsage,
  linkDriveFolderToProfile,
  recordWorkflowRun,
  saveCompletedAgentRun,
  subscribeAgentRuns,
  subscribeMemories,
  subscribeSkills,
  subscribeUserProfile,
  subscribeVaultEntries,
  subscribeWorkflows,
  toggleSkillEnabled,
  updateMemory,
  updateSkill,
  updateUserProfileSettings,
  updateVaultStatus,
  updateWorkflowStructure,
} from './lib/firestoreStore';
import {
  type AgentRun,
  type AgentTraceStep,
  type DriveFileRecord,
  LLM_PROVIDER_CATALOG,
  type LlmProviderOption,
  type MemoryItem,
  type NavSection,
  type PendingDriveAction,
  type SkillItem,
  type StorageMode,
  type UserProfile,
  type VaultEntry,
  type WorkflowItem,
} from './types/loom';

const SECTION_LABELS: Record<NavSection, string> = {
  console: 'Agent Console',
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
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [vaultEntries, setVaultEntries] = useState<VaultEntry[]>([]);
  const [runs, setRuns] = useState<AgentRun[]>([]);

  // Active LLM Selection
  const [selectedOptionId, setSelectedOptionId] = useState('builtin_gemini');
  const [selectedModel, setSelectedModel] = useState('gemini-4-hydrogen');

  // Agent Console state
  const [messages, setMessages] = useState<ConsoleMessage[]>([]);
  const [agentRunning, setAgentRunning] = useState(false);

  // Google Drive files state
  const [driveFolder, setDriveFolder] = useState<{ id: string; name: string } | null>(null);
  const [driveFiles, setDriveFiles] = useState<DriveFileRecord[]>([]);
  const [driveLoading, setDriveLoading] = useState(false);

  // Confirmation modal (MANDATORY for all Google Drive writes/deletes and Vault deletions)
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
    });
  }, []);

  // Bootstrap UserProfile & attach owner-scoped Firestore listeners once signed in
  useEffect(() => {
    if (!user) {
      setProfile(null);
      setMemories([]);
      setSkills([]);
      setWorkflows([]);
      setVaultEntries([]);
      setRuns([]);
      return;
    }

    let cancelled = false;
    const unsubs: Array<() => void> = [];

    void (async () => {
      await ensureUserProfile(user.uid, user.displayName || user.email || 'Workspace Owner');
      if (cancelled) return;

      unsubs.push(subscribeUserProfile(user.uid, setProfile));
      unsubs.push(subscribeMemories(user.uid, setMemories));
      unsubs.push(subscribeSkills(user.uid, setSkills));
      unsubs.push(subscribeWorkflows(user.uid, setWorkflows));
      unsubs.push(subscribeVaultEntries(user.uid, setVaultEntries));
      unsubs.push(subscribeAgentRuns(user.uid, setRuns));
    })();

    return () => {
      cancelled = true;
      for (const unsub of unsubs) unsub();
    };
  }, [user]);

  // Initialize Google Drive Workspace folder & file list when Drive token is present
  const refreshDriveWorkspace = useCallback(
    async (token: string, uid: string) => {
      setDriveLoading(true);
      try {
        const folder = await findOrCreateDriveWorkspaceFolder(token);
        setDriveFolder(folder);
        const files = await listDriveWorkspaceFiles(token, folder.id);
        setDriveFiles(files);
        await linkDriveFolderToProfile(uid, folder.id, folder.name, 'hybrid_drive');
      } catch (err) {
        console.error('Drive sync check failed:', err);
      } finally {
        setDriveLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (user && driveAccessToken) {
      void refreshDriveWorkspace(driveAccessToken, user.uid);
    }
  }, [user, driveAccessToken, refreshDriveWorkspace]);

  // Listen for 3P OAuth popup completion via postMessage
  useEffect(() => {
    if (!user) return;
    const handleMessage = async (event: MessageEvent) => {
      const origin = event.origin;
      if (!origin.endsWith('.run.app') && !origin.includes('localhost')) {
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

  // Build available LLM Provider options (Built-in Gemini + all connected Vault LLM entries)
  const providerOptions: LlmProviderOption[] = useMemo(() => {
    const builtIn: LlmProviderOption = {
      id: 'builtin_gemini',
      provider: 'gemini',
      label: 'Google Gemini (Built-in)',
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

    return [builtIn, ...customLlms];
  }, [vaultEntries]);

  const activeProviderOption = useMemo(() => {
    return providerOptions.find((o) => o.id === selectedOptionId) || providerOptions[0];
  }, [providerOptions, selectedOptionId]);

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

  async function handleRunAgent(params: {
    prompt: string;
    enableMemory: boolean;
    enableSelfImprove: boolean;
  }) {
    if (!user) return;
    setAgentRunning(true);

    const userMsg: ConsoleMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: params.prompt,
    };
    setMessages((prev) => [...prev, userMsg]);

    try {
      const history = messages.slice(-8).map((m) => ({ role: m.role, content: m.content }));
      const vaultLlm = activeProviderOption.vaultEntry
        ? {
            baseUrl: activeProviderOption.vaultEntry.baseUrl,
            ciphertext: activeProviderOption.vaultEntry.ciphertext,
            iv: activeProviderOption.vaultEntry.iv,
            authTag: activeProviderOption.vaultEntry.authTag,
          }
        : undefined;

      const result = await authenticatedApiFetch<{
        response: string;
        steps: AgentTraceStep[];
        newMemories: Array<{
          title: string;
          content: string;
          category: 'fact' | 'preference' | 'procedure' | 'project' | 'reflection';
          importance: number;
          tags: string[];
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
        pendingDriveActions: PendingDriveAction[];
        usedSkillIds: string[];
        durationMs: number;
      }>('/api/agent/run', {
        method: 'POST',
        includeDriveToken: true,
        body: {
          prompt: params.prompt,
          conversationHistory: history,
          provider: activeProviderOption.provider,
          model: selectedModel,
          vaultLlm,
          memories: memories.map((m) => ({
            id: m.id,
            title: m.title,
            content: m.content,
            category: m.category,
            importance: m.importance,
            tags: m.tags,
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
            .filter((v) => v.category === 'tool')
            .map((v) => ({
              id: v.id,
              label: v.label,
              provider: v.provider,
              category: v.category,
              authMethod: v.authMethod,
              baseUrl: v.baseUrl,
              ciphertext: v.ciphertext,
              iv: v.iv,
              authTag: v.authTag,
            })),
          enableMemory: params.enableMemory,
          enableSelfImprove: params.enableSelfImprove,
          driveFolderId: driveFolder?.id || profile?.driveFolderId,
        },
      });

      // Persist agent-created memories in Firestore
      for (const mem of result.newMemories) {
        await createMemory(user.uid, mem);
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

      // Persist immutable AgentRun trace
      await saveCompletedAgentRun(user.uid, {
        prompt: params.prompt,
        response: result.response,
        provider: activeProviderOption.provider,
        model: selectedModel,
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
        provider: activeProviderOption.provider,
        model: selectedModel,
        steps: result.steps,
        memoriesCreated: result.newMemories.length,
        skillsCreated: result.skillMutations.length,
        durationMs: result.durationMs,
        pendingDriveActions: result.pendingDriveActions,
      };
      setMessages((prev) => [...prev, assistantMsg]);

      if (result.newMemories.length > 0 || result.skillMutations.length > 0) {
        showToast(
          `Saved ${result.newMemories.length} memor${result.newMemories.length === 1 ? 'y' : 'ies'} and ${result.skillMutations.length} skill update${result.skillMutations.length === 1 ? '' : 's'} to Firebase.`
        );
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
    reason: string;
  }) {
    if (!driveAccessToken || !user) {
      showToast('Sign in with Google to authorize Drive writes.');
      return;
    }

    setConfirmRequest({
      title: params.existingFileId
        ? `Update "${params.fileName}" in Google Drive?`
        : `Save "${params.fileName}" to Google Drive?`,
      description: params.reason,
      details: [
        `Folder: ${driveFolder?.name || 'Loom Agent Workspace'}`,
        `File: ${params.fileName} (${params.mimeType})`,
      ],
      previewCode: params.content,
      confirmLabel: params.existingFileId ? 'Confirm Update' : 'Confirm Save to Drive',
      tone: 'primary',
      onConfirm: async () => {
        const folder = driveFolder || (await findOrCreateDriveWorkspaceFolder(driveAccessToken));
        setDriveFolder(folder);
        await writeDriveWorkspaceFile({
          accessToken: driveAccessToken,
          folderId: folder.id,
          fileName: params.fileName,
          content: params.content,
          mimeType: params.mimeType,
          existingFileId: params.existingFileId,
        });
        await refreshDriveWorkspace(driveAccessToken, user.uid);
        showToast(`Saved "${params.fileName}" to Google Drive.`);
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
      reason: `This will ${existing ? 'update' : 'create'} loom-workspace-snapshot.json in your Google Drive containing ${memories.length} memories, ${skills.length} skills, and ${workflows.length} workflows. Encrypted Vault credentials are excluded for safety.`,
    });
  }

  function requestDeleteDriveFile(file: DriveFileRecord) {
    if (!driveAccessToken || !user) return;
    setConfirmRequest({
      title: `Delete "${file.name}" from Google Drive?`,
      description: 'This permanently removes the file from your Google Drive workspace folder and cannot be undone.',
      details: [`File: ${file.name}`, `Drive ID: ${file.id}`],
      confirmLabel: 'Delete File',
      tone: 'danger',
      onConfirm: async () => {
        await deleteDriveWorkspaceFile(driveAccessToken, file.id);
        await refreshDriveWorkspace(driveAccessToken, user.uid);
        showToast(`Deleted "${file.name}" from Google Drive.`);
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

          <div className="flex items-center gap-4 shrink-0">
            <span className="hidden md:inline text-xs font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
              {activeProviderOption.provider} / {selectedModel}
            </span>
            <button
              type="button"
              onClick={() => setActiveSection(activeSection === 'vault' ? 'console' : 'vault')}
              className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white transition-colors whitespace-nowrap shrink-0"
            >
              {activeSection === 'vault' ? 'Open Agent Console' : 'Connect LLM / Tool'}
            </button>
          </div>
        </header>

        {toastMessage && (
          <div className="mx-6 mt-4 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200 flex items-center justify-between">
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

        <main className="flex-1 p-6 max-w-[1440px] w-full mx-auto">
          {activeSection === 'console' && (
            <AgentConsoleView
              providerOptions={providerOptions}
              selectedOptionId={selectedOptionId}
              selectedModel={selectedModel}
              onSelectProviderOption={(optId, model) => {
                setSelectedOptionId(optId);
                setSelectedModel(model);
              }}
              memories={memories}
              skills={skills}
              vaultEntries={vaultEntries}
              runs={runs}
              driveConnected={Boolean(driveAccessToken)}
              running={agentRunning}
              messages={messages}
              onRunAgent={handleRunAgent}
              onClearConversation={() => setMessages([])}
              onConfirmDriveAction={(act) =>
                requestDriveWriteConfirmation({
                  fileName: act.fileName,
                  content: act.content,
                  mimeType: act.mimeType,
                  existingFileId: act.existingFileId,
                  reason: act.reason,
                })
              }
              onDeleteRun={(runId) => void deleteAgentRun(user.uid, runId)}
              onOpenVault={() => setActiveSection('vault')}
            />
          )}

          {activeSection === 'workflows' && (
            <WorkflowsView
              workflows={workflows}
              providerOptions={providerOptions}
              skills={skills}
              memories={memories}
              vaultEntries={vaultEntries}
              driveConnected={Boolean(driveAccessToken)}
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
              driveConnected={Boolean(driveAccessToken)}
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
              driveConnected={Boolean(driveAccessToken)}
              onReconnectDrive={() => void handleSignIn()}
              onCreateVaultEntry={(input) => createVaultEntry(user.uid, input)}
              onUpdateVaultStatus={(entryId, status) => updateVaultStatus(user.uid, entryId, status)}
              onRequestDeleteVaultEntry={(entry) =>
                setConfirmRequest({
                  title: `Remove "${entry.label}" from Vault?`,
                  description:
                    'This permanently deletes the encrypted credential from your Firebase vault. Workflows or skills referencing it will need a new connection.',
                  details: [`Provider: ${entry.provider}`, `Preview: ${entry.maskedPreview}`],
                  confirmLabel: 'Remove Credential',
                  tone: 'danger',
                  onConfirm: async () => {
                    await deleteVaultEntry(user.uid, entry.id);
                    if (selectedOptionId === entry.id) {
                      setSelectedOptionId('builtin_gemini');
                      setSelectedModel('gemini-4-hydrogen');
                    }
                    showToast(`Removed "${entry.label}" from Connector Vault.`);
                  },
                })
              }
            />
          )}

          {activeSection === 'drive' && (
            <DriveStorageView
              driveConnected={Boolean(driveAccessToken)}
              storageMode={(profile?.storageMode as StorageMode) || 'firebase'}
              folderName={driveFolder?.name || profile?.driveFolderName || 'Loom Agent Workspace'}
              files={driveFiles}
              loading={driveLoading}
              onReconnectDrive={() => void handleSignIn()}
              onChangeStorageMode={(mode) => {
                void updateUserProfileSettings(user.uid, { storageMode: mode });
                showToast(`Storage mode switched to ${mode === 'hybrid_drive' ? 'Firebase + Google Drive' : 'Firebase Primary'}.`);
              }}
              onRefreshFiles={() => {
                if (driveAccessToken) void refreshDriveWorkspace(driveAccessToken, user.uid);
              }}
              onPreviewFile={async (file) => {
                if (!driveAccessToken) throw new Error('Google Drive is not connected.');
                return readDriveFileContent(driveAccessToken, file.id);
              }}
              onRequestSyncWorkspaceSnapshot={requestSyncWorkspaceSnapshot}
              onRequestCreateNote={(name, content) =>
                requestDriveWriteConfirmation({
                  fileName: name,
                  content,
                  mimeType: name.endsWith('.json') ? 'application/json' : 'text/markdown',
                  reason: `Create "${name}" inside your Google Drive workspace folder.`,
                })
              }
              onRequestDeleteFile={requestDeleteDriveFile}
            />
          )}
        </main>
      </div>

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
