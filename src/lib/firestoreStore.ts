import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  getDocs,
  writeBatch,
} from 'firebase/firestore';
import {
  type AgentAccentColor,
  type AgentBotStyle,
  type AgentComputerFile,
  type AgentProfile,
  type AgentRun,
  BLUEPRINT_LIMITS,
  type MemoryCategory,
  type MemoryItem,
  type MemorySource,
  type ProjectAccentColor,
  type ProjectWorkspace,
  type ScheduledTask,
  type ScheduledTaskLastStatus,
  type ScheduledTaskScheduleType,
  type ScheduledTaskTargetType,
  type SkillItem,
  type SkillKind,
  type StorageMode,
  type TelegramBridgeConfig,
  type TelegramBridgeMode,
  type UserProfile,
  type VaultAuthMethod,
  type VaultCategory,
  type VaultEntry,
  type VaultStatus,
  type WorkflowItem,
  type WorkflowStep,
  deriveRunSubjectTitle,
  generateDocId,
  sanitizeAgentHandle,
  sanitizeProjectSlug,
  sanitizeSlug,
} from '../types/loom';
import { OperationType, db, handleFirestoreError } from './firebase';

export async function ensureUserProfile(
  uid: string,
  displayName: string
): Promise<UserProfile> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as UserProfile;
    }
    const cleanName = (displayName || 'Workspace Owner').slice(0, BLUEPRINT_LIMITS.displayNameMax);
    const payload = {
      uid,
      displayName: cleanName,
      storageMode: 'firebase' as StorageMode,
      defaultProvider: '',
      defaultModel: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    return {
      uid,
      displayName: cleanName,
      storageMode: 'firebase',
      defaultProvider: '',
      defaultModel: '',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserProfileSettings(
  uid: string,
  updates: Partial<Pick<UserProfile, 'displayName' | 'storageMode' | 'defaultProvider' | 'defaultModel'>>
): Promise<void> {
  const path = `users/${uid}`;
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.displayName !== undefined) {
      clean.displayName = updates.displayName.slice(0, BLUEPRINT_LIMITS.displayNameMax);
    }
    if (updates.storageMode !== undefined) clean.storageMode = updates.storageMode;
    if (updates.defaultProvider !== undefined) clean.defaultProvider = updates.defaultProvider.slice(0, 40);
    if (updates.defaultModel !== undefined) clean.defaultModel = updates.defaultModel.slice(0, 80);
    await updateDoc(doc(db, 'users', uid), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function linkDriveFolderToProfile(
  uid: string,
  driveFolderId: string,
  driveFolderName: string,
  storageMode: StorageMode = 'hybrid_drive'
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      storageMode,
      driveFolderId: driveFolderId.slice(0, 128),
      driveFolderName: driveFolderName.slice(0, 120),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeUserProfile(uid: string, cb: (profile: UserProfile | null) => void) {
  const path = `users/${uid}`;
  return onSnapshot(
    doc(db, 'users', uid),
    (snap) => cb(snap.exists() ? (snap.data() as UserProfile) : null),
    (err) => handleFirestoreError(err, OperationType.GET, path)
  );
}

// ---------------- PROJECT WORKSPACES ----------------
export function subscribeProjects(uid: string, cb: (items: ProjectWorkspace[]) => void) {
  const path = `users/${uid}/projects`;
  const q = query(
    collection(db, 'users', uid, 'projects'),
    where('ownerId', '==', uid),
    orderBy('updatedAt', 'desc')
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ProjectWorkspace, 'id'>),
      }));
      cb(items);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function createProjectWorkspace(
  uid: string,
  input: {
    name: string;
    slug?: string;
    description: string;
    instructions: string;
    color: ProjectAccentColor;
    defaultAgentId?: string;
    driveFolderId?: string;
    driveFolderName?: string;
  }
): Promise<string> {
  const id = generateDocId('prj');
  const path = `users/${uid}/projects/${id}`;
  const cleanName = (input.name.trim() || 'Untitled Project').slice(0, BLUEPRINT_LIMITS.projectNameMax);
  const payload: Record<string, unknown> = {
    ownerId: uid,
    name: cleanName,
    slug: sanitizeProjectSlug(input.slug || cleanName),
    description: input.description.trim().slice(0, BLUEPRINT_LIMITS.projectDescMax),
    instructions: input.instructions.trim().slice(0, BLUEPRINT_LIMITS.projectInstructionsMax),
    color: input.color,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.defaultAgentId) payload.defaultAgentId = input.defaultAgentId.trim().slice(0, 128);
  if (input.driveFolderId) payload.driveFolderId = input.driveFolderId.trim().slice(0, 128);
  if (input.driveFolderName) payload.driveFolderName = input.driveFolderName.trim().slice(0, 120);

  try {
    await setDoc(doc(db, 'users', uid, 'projects', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateProjectWorkspace(
  uid: string,
  projectId: string,
  updates: {
    name: string;
    slug: string;
    description: string;
    instructions: string;
    color: ProjectAccentColor;
    defaultAgentId?: string;
    driveFolderId?: string;
    driveFolderName?: string;
  }
): Promise<void> {
  const path = `users/${uid}/projects/${projectId}`;
  const cleanName = (updates.name.trim() || 'Untitled Project').slice(0, BLUEPRINT_LIMITS.projectNameMax);
  const payload: Record<string, unknown> = {
    name: cleanName,
    slug: sanitizeProjectSlug(updates.slug || cleanName),
    description: updates.description.trim().slice(0, BLUEPRINT_LIMITS.projectDescMax),
    instructions: updates.instructions.trim().slice(0, BLUEPRINT_LIMITS.projectInstructionsMax),
    color: updates.color,
    defaultAgentId: (updates.defaultAgentId || '').trim().slice(0, 128),
    driveFolderId: (updates.driveFolderId || '').trim().slice(0, 128),
    driveFolderName: (updates.driveFolderName || '').trim().slice(0, 120),
    updatedAt: serverTimestamp(),
  };
  try {
    await updateDoc(doc(db, 'users', uid, 'projects', projectId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteProjectWorkspace(uid: string, projectId: string): Promise<void> {
  const path = `users/${uid}/projects/${projectId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'projects', projectId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------- MEMORIES ----------------
export function subscribeMemories(uid: string, cb: (items: MemoryItem[]) => void) {
  const path = `users/${uid}/memories`;
  const q = query(
    collection(db, 'users', uid, 'memories'),
    where('ownerId', '==', uid),
    orderBy('updatedAt', 'desc')
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MemoryItem, 'id'>) }));
      cb(items);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function createMemory(
  uid: string,
  input: {
    title: string;
    content: string;
    category: MemoryCategory;
    importance: number;
    source: MemorySource;
    tags: string[];
    projectId?: string;
  }
): Promise<string> {
  const id = generateDocId('mem');
  const path = `users/${uid}/memories/${id}`;
  const cleanTags = input.tags
    .map((t) => t.trim().slice(0, BLUEPRINT_LIMITS.memoryTagLenMax))
    .filter(Boolean)
    .slice(0, BLUEPRINT_LIMITS.memoryTagsMax);

  const payload: Record<string, unknown> = {
    ownerId: uid,
    title: (input.title.trim() || 'Untitled memory').slice(0, BLUEPRINT_LIMITS.memoryTitleMax),
    content: (input.content.trim() || 'Empty').slice(0, BLUEPRINT_LIMITS.memoryContentMax),
    category: input.category,
    importance: Math.min(5, Math.max(1, Math.round(input.importance || 3))),
    source: input.source,
    tags: cleanTags,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.projectId && input.projectId.trim()) {
    payload.projectId = input.projectId.trim().slice(0, 128);
  }

  try {
    await setDoc(doc(db, 'users', uid, 'memories', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateMemory(
  uid: string,
  memoryId: string,
  updates: {
    title: string;
    content: string;
    category: MemoryCategory;
    importance: number;
    tags: string[];
    projectId?: string;
  }
): Promise<void> {
  const path = `users/${uid}/memories/${memoryId}`;
  const cleanTags = updates.tags
    .map((t) => t.trim().slice(0, BLUEPRINT_LIMITS.memoryTagLenMax))
    .filter(Boolean)
    .slice(0, BLUEPRINT_LIMITS.memoryTagsMax);
  const payload: Record<string, unknown> = {
    title: (updates.title.trim() || 'Untitled memory').slice(0, BLUEPRINT_LIMITS.memoryTitleMax),
    content: (updates.content.trim() || 'Empty').slice(0, BLUEPRINT_LIMITS.memoryContentMax),
    category: updates.category,
    importance: Math.min(5, Math.max(1, Math.round(updates.importance || 3))),
    tags: cleanTags,
    updatedAt: serverTimestamp(),
  };
  if (updates.projectId !== undefined) {
    payload.projectId = updates.projectId.trim().slice(0, 128);
  }
  try {
    await updateDoc(doc(db, 'users', uid, 'memories', memoryId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteMemory(uid: string, memoryId: string): Promise<void> {
  const path = `users/${uid}/memories/${memoryId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'memories', memoryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------- SKILLS ----------------
export function subscribeSkills(uid: string, cb: (items: SkillItem[]) => void) {
  const path = `users/${uid}/skills`;
  const q = query(
    collection(db, 'users', uid, 'skills'),
    where('ownerId', '==', uid),
    orderBy('updatedAt', 'desc')
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SkillItem, 'id'>) }));
      cb(items);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function createSkill(
  uid: string,
  input: {
    name: string;
    slug?: string;
    description: string;
    kind: SkillKind;
    implementation: string;
    inputParams: string[];
    createdBy: 'agent' | 'user';
    connectorId?: string;
    improvementNotes?: string;
  }
): Promise<string> {
  const id = generateDocId('sk');
  const path = `users/${uid}/skills/${id}`;
  const cleanParams = input.inputParams
    .map((p) => p.trim().slice(0, BLUEPRINT_LIMITS.skillParamLenMax))
    .filter(Boolean)
    .slice(0, BLUEPRINT_LIMITS.skillParamsMax);

  const payload: Record<string, unknown> = {
    ownerId: uid,
    name: (input.name.trim() || 'New Skill').slice(0, BLUEPRINT_LIMITS.skillNameMax),
    slug: sanitizeSlug(input.slug || input.name),
    description: (input.description.trim() || 'Reusable agent skill').slice(0, BLUEPRINT_LIMITS.skillDescMax),
    kind: input.kind,
    implementation: (input.implementation.trim() || 'Process {{input}}').slice(0, BLUEPRINT_LIMITS.skillImplMax),
    inputParams: cleanParams,
    version: 1,
    usageCount: 0,
    enabled: true,
    createdBy: input.createdBy,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (input.connectorId) payload.connectorId = input.connectorId.slice(0, 128);
  if (input.improvementNotes) {
    payload.improvementNotes = input.improvementNotes.slice(0, BLUEPRINT_LIMITS.skillNotesMax);
  }

  try {
    await setDoc(doc(db, 'users', uid, 'skills', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateSkill(
  uid: string,
  skillId: string,
  updates: {
    name: string;
    slug: string;
    description: string;
    kind: SkillKind;
    implementation: string;
    inputParams: string[];
    version: number;
    connectorId?: string;
    improvementNotes?: string;
  }
): Promise<void> {
  const path = `users/${uid}/skills/${skillId}`;
  const cleanParams = updates.inputParams
    .map((p) => p.trim().slice(0, BLUEPRINT_LIMITS.skillParamLenMax))
    .filter(Boolean)
    .slice(0, BLUEPRINT_LIMITS.skillParamsMax);

  const payload: Record<string, unknown> = {
    name: updates.name.trim().slice(0, BLUEPRINT_LIMITS.skillNameMax),
    slug: sanitizeSlug(updates.slug || updates.name),
    description: updates.description.trim().slice(0, BLUEPRINT_LIMITS.skillDescMax),
    kind: updates.kind,
    implementation: updates.implementation.trim().slice(0, BLUEPRINT_LIMITS.skillImplMax),
    inputParams: cleanParams,
    version: Math.min(1000, Math.max(1, Math.round(updates.version))),
    updatedAt: serverTimestamp(),
  };
  if (updates.connectorId !== undefined) payload.connectorId = updates.connectorId.slice(0, 128);
  if (updates.improvementNotes !== undefined) {
    payload.improvementNotes = updates.improvementNotes.slice(0, BLUEPRINT_LIMITS.skillNotesMax);
  }

  try {
    await updateDoc(doc(db, 'users', uid, 'skills', skillId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleSkillEnabled(uid: string, skillId: string, enabled: boolean): Promise<void> {
  const path = `users/${uid}/skills/${skillId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'skills', skillId), {
      enabled,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function incrementSkillUsage(uid: string, skillId: string, currentCount: number): Promise<void> {
  const path = `users/${uid}/skills/${skillId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'skills', skillId), {
      usageCount: currentCount + 1,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSkill(uid: string, skillId: string): Promise<void> {
  const path = `users/${uid}/skills/${skillId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'skills', skillId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------- WORKFLOWS ----------------
export function subscribeWorkflows(uid: string, cb: (items: WorkflowItem[]) => void) {
  const path = `users/${uid}/workflows`;
  const q = query(
    collection(db, 'users', uid, 'workflows'),
    where('ownerId', '==', uid),
    orderBy('updatedAt', 'desc')
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkflowItem, 'id'>) }));
      cb(items);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function createWorkflow(
  uid: string,
  input: { name: string; description: string; steps: WorkflowStep[] }
): Promise<string> {
  const id = generateDocId('wf');
  const path = `users/${uid}/workflows/${id}`;
  const cleanSteps = input.steps.slice(0, BLUEPRINT_LIMITS.workflowStepsMax);
  try {
    await setDoc(doc(db, 'users', uid, 'workflows', id), {
      ownerId: uid,
      name: (input.name.trim() || 'Untitled Workflow').slice(0, BLUEPRINT_LIMITS.workflowNameMax),
      description: input.description.trim().slice(0, BLUEPRINT_LIMITS.workflowDescMax),
      steps: cleanSteps,
      runCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateWorkflowStructure(
  uid: string,
  workflowId: string,
  input: { name: string; description: string; steps: WorkflowStep[] }
): Promise<void> {
  const path = `users/${uid}/workflows/${workflowId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'workflows', workflowId), {
      name: (input.name.trim() || 'Untitled Workflow').slice(0, BLUEPRINT_LIMITS.workflowNameMax),
      description: input.description.trim().slice(0, BLUEPRINT_LIMITS.workflowDescMax),
      steps: input.steps.slice(0, BLUEPRINT_LIMITS.workflowStepsMax),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function recordWorkflowRun(
  uid: string,
  workflowId: string,
  nextRunCount: number,
  output: string
): Promise<void> {
  const path = `users/${uid}/workflows/${workflowId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'workflows', workflowId), {
      runCount: nextRunCount,
      lastRunOutput: output.slice(0, BLUEPRINT_LIMITS.workflowOutputMax),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteWorkflow(uid: string, workflowId: string): Promise<void> {
  const path = `users/${uid}/workflows/${workflowId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'workflows', workflowId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------- VAULT ----------------
export function subscribeVaultEntries(uid: string, cb: (items: VaultEntry[]) => void) {
  const path = `users/${uid}/vault`;
  const q = query(
    collection(db, 'users', uid, 'vault'),
    where('ownerId', '==', uid),
    orderBy('updatedAt', 'desc')
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<VaultEntry, 'id'>) }));
      cb(items);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function createVaultEntry(
  uid: string,
  input: {
    label: string;
    provider: string;
    category: VaultCategory;
    authMethod: VaultAuthMethod;
    baseUrl: string;
    defaultModel: string;
    maskedPreview: string;
    ciphertext: string;
    iv: string;
    authTag: string;
    status: VaultStatus;
    accountHandle?: string;
    scopes?: string[];
  }
): Promise<string> {
  const id = generateDocId('vt');
  const path = `users/${uid}/vault/${id}`;
  const payload: Record<string, unknown> = {
    ownerId: uid,
    label: input.label.trim().slice(0, BLUEPRINT_LIMITS.vaultLabelMax),
    provider: input.provider.trim().slice(0, BLUEPRINT_LIMITS.vaultProviderMax),
    category: input.category,
    authMethod: input.authMethod,
    baseUrl: input.baseUrl.trim().slice(0, BLUEPRINT_LIMITS.vaultUrlMax),
    defaultModel: input.defaultModel.trim().slice(0, BLUEPRINT_LIMITS.vaultModelMax),
    maskedPreview: input.maskedPreview.slice(0, 64),
    ciphertext: input.ciphertext.slice(0, 8000),
    iv: input.iv.slice(0, 64),
    authTag: input.authTag.slice(0, 64),
    status: input.status,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.accountHandle) payload.accountHandle = input.accountHandle.slice(0, 120);
  if (input.scopes && input.scopes.length > 0) {
    payload.scopes = input.scopes.map((s) => s.slice(0, 120)).slice(0, 15);
  }
  try {
    await setDoc(doc(db, 'users', uid, 'vault', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateVaultStatus(uid: string, entryId: string, status: VaultStatus): Promise<void> {
  const path = `users/${uid}/vault/${entryId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'vault', entryId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateVaultWorkspaceConnection(
  uid: string,
  entryId: string,
  updates: {
    label?: string;
    accountHandle?: string;
    scopes?: string[];
    status?: VaultStatus;
  }
): Promise<void> {
  const path = `users/${uid}/vault/${entryId}`;
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (updates.label !== undefined) {
    payload.label = updates.label.trim().slice(0, BLUEPRINT_LIMITS.vaultLabelMax);
  }
  if (updates.accountHandle !== undefined) {
    payload.accountHandle = updates.accountHandle.trim().slice(0, 120);
  }
  if (updates.scopes !== undefined) {
    payload.scopes = updates.scopes.map((s) => s.slice(0, 120)).slice(0, 15);
  }
  if (updates.status !== undefined) {
    payload.status = updates.status;
  }
  try {
    await updateDoc(doc(db, 'users', uid, 'vault', entryId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function rotateVaultEntrySecret(
  uid: string,
  entryId: string,
  updates: {
    maskedPreview: string;
    ciphertext: string;
    iv: string;
    authTag: string;
    status?: VaultStatus;
    accountHandle?: string;
    baseUrl?: string;
    authMethod?: VaultAuthMethod;
  }
): Promise<void> {
  const path = `users/${uid}/vault/${entryId}`;
  const payload: Record<string, unknown> = {
    maskedPreview: updates.maskedPreview.slice(0, 64),
    ciphertext: updates.ciphertext.slice(0, 8000),
    iv: updates.iv.slice(0, 64),
    authTag: updates.authTag.slice(0, 64),
    status: updates.status ?? 'connected',
    updatedAt: serverTimestamp(),
  };
  if (updates.accountHandle !== undefined) {
    payload.accountHandle = updates.accountHandle.trim().slice(0, 120);
  }
  if (updates.baseUrl !== undefined) {
    payload.baseUrl = updates.baseUrl.trim().slice(0, BLUEPRINT_LIMITS.vaultUrlMax);
  }
  if (updates.authMethod !== undefined) {
    payload.authMethod = updates.authMethod;
  }
  try {
    await updateDoc(doc(db, 'users', uid, 'vault', entryId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteVaultEntry(uid: string, entryId: string): Promise<void> {
  const path = `users/${uid}/vault/${entryId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'vault', entryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------- AI AGENTS & VIRTUAL COMPUTERS ----------------
export function normalizeComputerPath(rawPath: string, defaultHome = '/home/agent'): string {
  const clean = (rawPath || '').replace(/\\/g, '/').trim();
  if (!clean) return `${defaultHome}/untitled.txt`;
  const withRoot = clean.startsWith('/') ? clean : `${defaultHome}/${clean}`;
  const segments = withRoot.split('/').filter((seg) => seg && seg !== '.' && seg !== '..');
  return (`/${segments.join('/')}`).slice(0, BLUEPRINT_LIMITS.computerPathMax) || `${defaultHome}/untitled.txt`;
}

export function subscribeAgents(uid: string, cb: (items: AgentProfile[]) => void) {
  const path = `users/${uid}/agents`;
  const q = query(
    collection(db, 'users', uid, 'agents'),
    where('ownerId', '==', uid),
    orderBy('updatedAt', 'desc')
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AgentProfile, 'id'>) }));
      cb(items);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function createAgentProfile(
  uid: string,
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
): Promise<string> {
  const id = generateDocId('ag');
  const path = `users/${uid}/agents/${id}`;
  const cleanHandle = sanitizeAgentHandle(input.handle || input.name);

  const payload: Record<string, unknown> = {
    ownerId: uid,
    name: (input.name.trim() || 'AI Agent').slice(0, BLUEPRINT_LIMITS.agentNameMax),
    handle: cleanHandle,
    role: (input.role.trim() || 'Autonomous AI Agent').slice(0, BLUEPRINT_LIMITS.agentRoleMax),
    description: input.description.trim().slice(0, BLUEPRINT_LIMITS.agentDescMax),
    systemPrompt: (input.systemPrompt.trim() || 'You are a helpful AI agent with your own computer.').slice(
      0,
      BLUEPRINT_LIMITS.agentPromptMax
    ),
    provider: input.provider.trim().slice(0, 48),
    model: input.model.trim().slice(0, 100),
    computerEnabled: Boolean(input.computerEnabled),
    webEnabled: Boolean(input.webEnabled),
    memoryEnabled: Boolean(input.memoryEnabled),
    selfImproveEnabled: Boolean(input.selfImproveEnabled),
    workspaceEnabled: Boolean(input.workspaceEnabled),
    botStyle: input.botStyle,
    accentColor: input.accentColor,
    runCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (input.vaultEntryId) {
    payload.vaultEntryId = input.vaultEntryId.slice(0, 128);
  }

  try {
    await setDoc(doc(db, 'users', uid, 'agents', id), payload);
    const filesToSeed =
      starterFiles && starterFiles.length > 0
        ? starterFiles
        : [
            {
              path: `/home/${cleanHandle}/README.md`,
              mimeType: 'text/markdown',
              executable: false,
              content: `# ${payload.name} (@${cleanHandle})\n\nPersistent computer workspace initialized.\n`,
            },
          ];

    for (const file of filesToSeed) {
      await upsertAgentComputerFile(uid, id, {
        path: normalizeComputerPath(file.path, `/home/${cleanHandle}`),
        content: file.content,
        mimeType: file.mimeType,
        executable: Boolean(file.executable),
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateAgentProfile(
  uid: string,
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
): Promise<void> {
  const path = `users/${uid}/agents/${agentId}`;
  const payload: Record<string, unknown> = {
    name: (updates.name.trim() || 'AI Agent').slice(0, BLUEPRINT_LIMITS.agentNameMax),
    handle: sanitizeAgentHandle(updates.handle || updates.name),
    role: (updates.role.trim() || 'Autonomous AI Agent').slice(0, BLUEPRINT_LIMITS.agentRoleMax),
    description: updates.description.trim().slice(0, BLUEPRINT_LIMITS.agentDescMax),
    systemPrompt: (updates.systemPrompt.trim() || 'You are a helpful AI agent.').slice(
      0,
      BLUEPRINT_LIMITS.agentPromptMax
    ),
    provider: updates.provider.trim().slice(0, 48),
    model: updates.model.trim().slice(0, 100),
    computerEnabled: Boolean(updates.computerEnabled),
    webEnabled: Boolean(updates.webEnabled),
    memoryEnabled: Boolean(updates.memoryEnabled),
    selfImproveEnabled: Boolean(updates.selfImproveEnabled),
    workspaceEnabled: Boolean(updates.workspaceEnabled),
    botStyle: updates.botStyle,
    accentColor: updates.accentColor,
    updatedAt: serverTimestamp(),
  };
  if (updates.vaultEntryId) {
    payload.vaultEntryId = updates.vaultEntryId.slice(0, 128);
  }
  try {
    await updateDoc(doc(db, 'users', uid, 'agents', agentId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function incrementAgentRunCount(
  uid: string,
  agentId: string,
  currentCount: number
): Promise<void> {
  const path = `users/${uid}/agents/${agentId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'agents', agentId), {
      runCount: currentCount + 1,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteAgentProfile(uid: string, agentId: string): Promise<void> {
  const path = `users/${uid}/agents/${agentId}`;
  try {
    const filesSnap = await getDocs(
      query(collection(db, 'users', uid, 'agents', agentId, 'files'), where('ownerId', '==', uid))
    );
    for (const fDoc of filesSnap.docs) {
      await deleteDoc(fDoc.ref);
    }
    await deleteDoc(doc(db, 'users', uid, 'agents', agentId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeAgentComputerFiles(
  uid: string,
  agentId: string,
  cb: (items: AgentComputerFile[]) => void
) {
  const path = `users/${uid}/agents/${agentId}/files`;
  const q = query(
    collection(db, 'users', uid, 'agents', agentId, 'files'),
    where('ownerId', '==', uid),
    orderBy('path', 'asc')
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<AgentComputerFile, 'id'>),
      }));
      cb(items);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function listAgentComputerFilesOnce(
  uid: string,
  agentId: string
): Promise<AgentComputerFile[]> {
  const path = `users/${uid}/agents/${agentId}/files`;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'users', uid, 'agents', agentId, 'files'),
        where('ownerId', '==', uid),
        orderBy('path', 'asc')
      )
    );
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AgentComputerFile, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function upsertAgentComputerFile(
  uid: string,
  agentId: string,
  input: {
    fileId?: string;
    path: string;
    content: string;
    mimeType?: string;
    executable?: boolean;
  }
): Promise<string> {
  const normalizedPath = normalizeComputerPath(input.path);
  let targetId = input.fileId;

  if (!targetId) {
    const existingSnap = await getDocs(
      query(
        collection(db, 'users', uid, 'agents', agentId, 'files'),
        where('ownerId', '==', uid),
        where('path', '==', normalizedPath)
      )
    );
    if (!existingSnap.empty) {
      targetId = existingSnap.docs[0].id;
    }
  }

  const content = (input.content ?? '').slice(0, BLUEPRINT_LIMITS.computerContentMax);
  const mimeType = (input.mimeType || 'text/plain').slice(0, 80);
  const executable = Boolean(input.executable || normalizedPath.endsWith('.js'));

  if (targetId) {
    const docPath = `users/${uid}/agents/${agentId}/files/${targetId}`;
    try {
      await updateDoc(doc(db, 'users', uid, 'agents', agentId, 'files', targetId), {
        path: normalizedPath,
        content,
        mimeType,
        executable,
        updatedAt: serverTimestamp(),
      });
      return targetId;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath);
    }
  }

  const newId = generateDocId('acf');
  const docPath = `users/${uid}/agents/${agentId}/files/${newId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'agents', agentId, 'files', newId), {
      ownerId: uid,
      agentId,
      path: normalizedPath,
      content,
      mimeType,
      executable,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return newId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export async function deleteAgentComputerFile(
  uid: string,
  agentId: string,
  fileId: string
): Promise<void> {
  const path = `users/${uid}/agents/${agentId}/files/${fileId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'agents', agentId, 'files', fileId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------- AGENT RUNS ----------------
export function subscribeAgentRuns(uid: string, cb: (items: AgentRun[]) => void) {
  const path = `users/${uid}/runs`;
  const q = query(
    collection(db, 'users', uid, 'runs'),
    where('ownerId', '==', uid),
    orderBy('createdAt', 'desc')
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AgentRun, 'id'>) }));
      cb(items.slice(0, 120));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function saveCompletedAgentRun(
  uid: string,
  input: Omit<AgentRun, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = generateDocId('run');
  const path = `users/${uid}/runs/${id}`;
  const cleanTitle = (input.title?.trim() || deriveRunSubjectTitle(input.prompt)).slice(
    0,
    BLUEPRINT_LIMITS.runTitleMax
  );
  const payload: Record<string, unknown> = {
    ownerId: uid,
    title: cleanTitle || 'Agent Run',
    prompt: input.prompt.slice(0, BLUEPRINT_LIMITS.runPromptMax),
    response: input.response.slice(0, BLUEPRINT_LIMITS.runResponseMax),
    provider: input.provider.slice(0, 48),
    model: input.model.slice(0, 100),
    status: input.status,
    steps: input.steps.slice(0, BLUEPRINT_LIMITS.runStepsMax),
    memoriesCreated: Math.min(50, Math.max(0, Math.round(input.memoriesCreated))),
    skillsCreated: Math.min(20, Math.max(0, Math.round(input.skillsCreated))),
    durationMs: Math.min(600000, Math.max(0, Math.round(input.durationMs))),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.projectId && input.projectId.trim()) {
    payload.projectId = input.projectId.trim().slice(0, 128);
  }
  if (input.threadId && input.threadId.trim()) {
    payload.threadId = input.threadId.trim().slice(0, 128);
  }
  if (input.agentId) payload.agentId = input.agentId.slice(0, 128);
  if (input.agentName) payload.agentName = input.agentName.slice(0, 100);

  try {
    await setDoc(doc(db, 'users', uid, 'runs', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function renameAgentRun(uid: string, runId: string, title: string): Promise<void> {
  const path = `users/${uid}/runs/${runId}`;
  const cleanTitle = title.trim().slice(0, BLUEPRINT_LIMITS.runTitleMax);
  if (!cleanTitle) {
    throw new Error('Run name cannot be empty.');
  }
  try {
    await updateDoc(doc(db, 'users', uid, 'runs', runId), {
      title: cleanTitle,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function assignAgentRunProject(
  uid: string,
  runId: string,
  projectId: string
): Promise<void> {
  const path = `users/${uid}/runs/${runId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'runs', runId), {
      projectId: (projectId || '').trim().slice(0, 128),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function moveThreadRunsToProject(
  uid: string,
  runIds: string[],
  projectId: string
): Promise<void> {
  for (const runId of runIds) {
    await assignAgentRunProject(uid, runId, projectId);
  }
}

export async function bulkAssignUnassignedRunsToProject(
  uid: string,
  targetProjectId: string,
  validProjectIds: string[]
): Promise<number> {
  const cleanProjectId = targetProjectId.trim().slice(0, 128);
  if (!cleanProjectId) {
    throw new Error('Please choose a target project workspace.');
  }
  const path = `users/${uid}/runs`;
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'runs'), where('ownerId', '==', uid))
    );
    const validSet = new Set(validProjectIds);
    const toUpdate = snap.docs.filter((d) => {
      const data = d.data() as Partial<AgentRun>;
      const current = typeof data.projectId === 'string' ? data.projectId.trim() : '';
      return !current || !validSet.has(current);
    });

    const BATCH_LIMIT = 400;
    for (let i = 0; i < toUpdate.length; i += BATCH_LIMIT) {
      const batch = writeBatch(db);
      const chunk = toUpdate.slice(i, i + BATCH_LIMIT);
      for (const docSnap of chunk) {
        batch.update(docSnap.ref, {
          projectId: cleanProjectId,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return toUpdate.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function renameThreadRuns(
  uid: string,
  runIds: string[],
  title: string
): Promise<void> {
  for (const runId of runIds) {
    await renameAgentRun(uid, runId, title);
  }
}

export async function deleteAgentRun(uid: string, runId: string): Promise<void> {
  const path = `users/${uid}/runs/${runId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'runs', runId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteThreadRuns(uid: string, runIds: string[]): Promise<void> {
  for (const runId of runIds) {
    await deleteAgentRun(uid, runId);
  }
}

// ---------------- RESET WORKSPACE ----------------
/**
 * Deletes the user's working data: chat history, projects, memories, skills,
 * workflows, scheduled tasks and every agent's computer files. Agent profiles,
 * the connector vault, Telegram bridges and the profile itself are kept.
 */
export async function resetWorkspaceData(uid: string): Promise<void> {
  const path = `users/${uid}`;
  try {
    const refs = [];
    for (const name of ['runs', 'projects', 'memories', 'skills', 'workflows', 'scheduledTasks']) {
      const snap = await getDocs(query(collection(db, 'users', uid, name), where('ownerId', '==', uid)));
      refs.push(...snap.docs.map((d) => d.ref));
    }
    const agentsSnap = await getDocs(query(collection(db, 'users', uid, 'agents'), where('ownerId', '==', uid)));
    for (const agent of agentsSnap.docs) {
      const files = await getDocs(
        query(collection(db, 'users', uid, 'agents', agent.id, 'files'), where('ownerId', '==', uid))
      );
      refs.push(...files.docs.map((d) => d.ref));
    }
    for (let i = 0; i < refs.length; i += 400) {
      const batch = writeBatch(db);
      refs.slice(i, i + 400).forEach((r) => batch.delete(r));
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------- TELEGRAM REMOTE BRIDGES ----------------
export function subscribeTelegramBridges(
  uid: string,
  cb: (items: TelegramBridgeConfig[]) => void
) {
  const path = `users/${uid}/telegramBridges`;
  const q = query(
    collection(db, 'users', uid, 'telegramBridges'),
    where('ownerId', '==', uid),
    orderBy('updatedAt', 'desc')
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<TelegramBridgeConfig, 'id'>),
      }));
      cb(items);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function createTelegramBridge(
  uid: string,
  input: {
    id?: string;
    label: string;
    vaultEntryId: string;
    botUsername: string;
    botName: string;
    mode: TelegramBridgeMode;
    webhookUrl?: string;
    defaultAgentId?: string;
    allowedChatIds: string[];
    enabled: boolean;
  }
): Promise<string> {
  const id = input.id && BLUEPRINT_LIMITS.idPattern.test(input.id) ? input.id : generateDocId('tg');
  const path = `users/${uid}/telegramBridges/${id}`;
  const cleanChatIds = Array.from(
    new Set(input.allowedChatIds.map((c) => c.trim().slice(0, 64)).filter(Boolean))
  ).slice(0, 20);

  const payload: Record<string, unknown> = {
    ownerId: uid,
    label: (input.label.trim() || 'Telegram Bot').slice(0, 100),
    vaultEntryId: input.vaultEntryId.slice(0, 128),
    botUsername: input.botUsername.replace(/^@/, '').trim().slice(0, 64),
    botName: (input.botName.trim() || input.botUsername).slice(0, 100),
    mode: input.mode,
    allowedChatIds: cleanChatIds,
    enabled: Boolean(input.enabled),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (input.webhookUrl) payload.webhookUrl = input.webhookUrl.trim().slice(0, 300);
  if (input.defaultAgentId) payload.defaultAgentId = input.defaultAgentId.trim().slice(0, 128);

  try {
    await setDoc(doc(db, 'users', uid, 'telegramBridges', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateTelegramBridge(
  uid: string,
  bridgeId: string,
  updates: {
    label?: string;
    botUsername?: string;
    botName?: string;
    mode?: TelegramBridgeMode;
    webhookUrl?: string;
    defaultAgentId?: string;
    allowedChatIds?: string[];
    enabled?: boolean;
  }
): Promise<void> {
  const path = `users/${uid}/telegramBridges/${bridgeId}`;
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (updates.label !== undefined) {
    payload.label = (updates.label.trim() || 'Telegram Bot').slice(0, 100);
  }
  if (updates.botUsername !== undefined) {
    payload.botUsername = updates.botUsername.replace(/^@/, '').trim().slice(0, 64);
  }
  if (updates.botName !== undefined) {
    payload.botName = (updates.botName.trim() || 'Telegram Bot').slice(0, 100);
  }
  if (updates.mode !== undefined) payload.mode = updates.mode;
  if (updates.webhookUrl !== undefined) payload.webhookUrl = updates.webhookUrl.trim().slice(0, 300);
  if (updates.defaultAgentId !== undefined) payload.defaultAgentId = updates.defaultAgentId.trim().slice(0, 128);
  if (updates.allowedChatIds !== undefined) {
    payload.allowedChatIds = Array.from(
      new Set(updates.allowedChatIds.map((c) => c.trim().slice(0, 64)).filter(Boolean))
    ).slice(0, 20);
  }
  if (updates.enabled !== undefined) payload.enabled = Boolean(updates.enabled);

  try {
    await updateDoc(doc(db, 'users', uid, 'telegramBridges', bridgeId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteTelegramBridge(uid: string, bridgeId: string): Promise<void> {
  const path = `users/${uid}/telegramBridges/${bridgeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'telegramBridges', bridgeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------- SCHEDULED TASKS & CRON JOBS ----------------
export function subscribeScheduledTasks(uid: string, cb: (items: ScheduledTask[]) => void) {
  const path = `users/${uid}/scheduledTasks`;
  const q = query(
    collection(db, 'users', uid, 'scheduledTasks'),
    where('ownerId', '==', uid),
    orderBy('updatedAt', 'desc')
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ScheduledTask, 'id'>),
      }));
      cb(items);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function createScheduledTask(
  uid: string,
  input: {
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
): Promise<string> {
  const id = generateDocId('cron');
  const path = `users/${uid}/scheduledTasks/${id}`;
  const payload: Record<string, unknown> = {
    ownerId: uid,
    name: (input.name.trim() || 'Scheduled Task').slice(0, BLUEPRINT_LIMITS.taskNameMax),
    description: input.description.trim().slice(0, BLUEPRINT_LIMITS.taskDescMax),
    scheduleType: input.scheduleType,
    cronExpression: input.cronExpression.trim().slice(0, BLUEPRINT_LIMITS.taskCronMax),
    timezone: (input.timezone.trim() || 'UTC').slice(0, 64),
    targetType: input.targetType,
    prompt: (input.prompt.trim() || 'Run scheduled check').slice(0, BLUEPRINT_LIMITS.taskPromptMax),
    notifyTelegram: Boolean(input.notifyTelegram),
    enabled: Boolean(input.enabled),
    runCount: 0,
    lastStatus: 'idle' as ScheduledTaskLastStatus,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (input.scheduleType === 'interval' && input.intervalMinutes !== undefined) {
    payload.intervalMinutes = Math.min(43200, Math.max(1, Math.round(input.intervalMinutes)));
  }
  if (input.projectId && input.projectId.trim()) {
    payload.projectId = input.projectId.trim().slice(0, 128);
  }
  if (input.agentId) payload.agentId = input.agentId.trim().slice(0, 128);
  if (input.workflowId) payload.workflowId = input.workflowId.trim().slice(0, 128);
  if (input.nextRunAt) payload.nextRunAt = input.nextRunAt.slice(0, 64);

  try {
    await setDoc(doc(db, 'users', uid, 'scheduledTasks', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateScheduledTask(
  uid: string,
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
): Promise<void> {
  const path = `users/${uid}/scheduledTasks/${taskId}`;
  const payload: Record<string, unknown> = {
    name: (updates.name.trim() || 'Scheduled Task').slice(0, BLUEPRINT_LIMITS.taskNameMax),
    description: updates.description.trim().slice(0, BLUEPRINT_LIMITS.taskDescMax),
    scheduleType: updates.scheduleType,
    cronExpression: updates.cronExpression.trim().slice(0, BLUEPRINT_LIMITS.taskCronMax),
    timezone: (updates.timezone.trim() || 'UTC').slice(0, 64),
    targetType: updates.targetType,
    projectId: (updates.projectId || '').trim().slice(0, 128),
    agentId: (updates.agentId || '').trim().slice(0, 128),
    workflowId: (updates.workflowId || '').trim().slice(0, 128),
    prompt: (updates.prompt.trim() || 'Run scheduled check').slice(0, BLUEPRINT_LIMITS.taskPromptMax),
    notifyTelegram: Boolean(updates.notifyTelegram),
    enabled: Boolean(updates.enabled),
    nextRunAt: (updates.nextRunAt || '').slice(0, 64),
    updatedAt: serverTimestamp(),
  };

  if (updates.scheduleType === 'interval') {
    payload.intervalMinutes = Math.min(43200, Math.max(1, Math.round(updates.intervalMinutes || 60)));
  }

  try {
    await updateDoc(doc(db, 'users', uid, 'scheduledTasks', taskId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleScheduledTaskEnabled(
  uid: string,
  taskId: string,
  enabled: boolean,
  nextRunAt: string
): Promise<void> {
  const path = `users/${uid}/scheduledTasks/${taskId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'scheduledTasks', taskId), {
      enabled,
      nextRunAt: nextRunAt.slice(0, 64),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function recordScheduledTaskExecution(
  uid: string,
  taskId: string,
  outcome: {
    runCount: number;
    lastStatus: ScheduledTaskLastStatus;
    lastRunAt: string;
    lastOutput: string;
    nextRunAt: string;
    enabled: boolean;
  }
): Promise<void> {
  const path = `users/${uid}/scheduledTasks/${taskId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'scheduledTasks', taskId), {
      runCount: Math.min(1000000, Math.max(0, Math.round(outcome.runCount))),
      lastStatus: outcome.lastStatus,
      lastRunAt: outcome.lastRunAt.slice(0, 64),
      lastOutput: outcome.lastOutput.slice(0, BLUEPRINT_LIMITS.taskOutputMax),
      nextRunAt: outcome.nextRunAt.slice(0, 64),
      enabled: Boolean(outcome.enabled),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteScheduledTask(uid: string, taskId: string): Promise<void> {
  const path = `users/${uid}/scheduledTasks/${taskId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'scheduledTasks', taskId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

