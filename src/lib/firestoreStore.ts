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
} from 'firebase/firestore';
import {
  type AgentRun,
  BLUEPRINT_LIMITS,
  type MemoryCategory,
  type MemoryItem,
  type MemorySource,
  type SkillItem,
  type SkillKind,
  type StorageMode,
  type UserProfile,
  type VaultAuthMethod,
  type VaultCategory,
  type VaultEntry,
  type VaultStatus,
  type WorkflowItem,
  type WorkflowStep,
  generateDocId,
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
      defaultProvider: 'gemini',
      defaultModel: 'gemini-4-hydrogen',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    return {
      uid,
      displayName: cleanName,
      storageMode: 'firebase',
      defaultProvider: 'gemini',
      defaultModel: 'gemini-4-hydrogen',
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
  }
): Promise<string> {
  const id = generateDocId('mem');
  const path = `users/${uid}/memories/${id}`;
  const cleanTags = input.tags
    .map((t) => t.trim().slice(0, BLUEPRINT_LIMITS.memoryTagLenMax))
    .filter(Boolean)
    .slice(0, BLUEPRINT_LIMITS.memoryTagsMax);

  try {
    await setDoc(doc(db, 'users', uid, 'memories', id), {
      ownerId: uid,
      title: (input.title.trim() || 'Untitled memory').slice(0, BLUEPRINT_LIMITS.memoryTitleMax),
      content: (input.content.trim() || 'Empty').slice(0, BLUEPRINT_LIMITS.memoryContentMax),
      category: input.category,
      importance: Math.min(5, Math.max(1, Math.round(input.importance || 3))),
      source: input.source,
      tags: cleanTags,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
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
  }
): Promise<void> {
  const path = `users/${uid}/memories/${memoryId}`;
  const cleanTags = updates.tags
    .map((t) => t.trim().slice(0, BLUEPRINT_LIMITS.memoryTagLenMax))
    .filter(Boolean)
    .slice(0, BLUEPRINT_LIMITS.memoryTagsMax);
  try {
    await updateDoc(doc(db, 'users', uid, 'memories', memoryId), {
      title: (updates.title.trim() || 'Untitled memory').slice(0, BLUEPRINT_LIMITS.memoryTitleMax),
      content: (updates.content.trim() || 'Empty').slice(0, BLUEPRINT_LIMITS.memoryContentMax),
      category: updates.category,
      importance: Math.min(5, Math.max(1, Math.round(updates.importance || 3))),
      tags: cleanTags,
      updatedAt: serverTimestamp(),
    });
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

export async function deleteVaultEntry(uid: string, entryId: string): Promise<void> {
  const path = `users/${uid}/vault/${entryId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'vault', entryId));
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
      cb(items.slice(0, 40));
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
  try {
    await setDoc(doc(db, 'users', uid, 'runs', id), {
      ownerId: uid,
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
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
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
