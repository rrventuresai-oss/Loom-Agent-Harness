import { Edit3, FolderUp, Plus, Save, Search, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import {
  type MemoryCategory,
  type MemoryItem,
  PROJECT_COLOR_STYLES,
  type ProjectWorkspace,
} from '../types/loom';

interface MemoryViewProps {
  memories: MemoryItem[];
  projects: ProjectWorkspace[];
  driveConnected: boolean;
  onCreateMemory: (input: {
    title: string;
    content: string;
    category: MemoryCategory;
    importance: number;
    source: 'user';
    tags: string[];
    projectId?: string;
  }) => Promise<string>;
  onUpdateMemory: (
    memoryId: string,
    updates: {
      title: string;
      content: string;
      category: MemoryCategory;
      importance: number;
      tags: string[];
      projectId?: string;
    }
  ) => Promise<void>;
  onDeleteMemory: (memoryId: string) => Promise<void>;
  onRequestSyncMemoriesToDrive: () => void;
}

const CATEGORIES: Array<{ id: 'all' | MemoryCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'fact', label: 'Facts' },
  { id: 'preference', label: 'Preferences' },
  { id: 'procedure', label: 'Procedures' },
  { id: 'project', label: 'Projects' },
  { id: 'reflection', label: 'Reflections' },
];

export function MemoryView({
  memories,
  projects,
  driveConnected,
  onCreateMemory,
  onUpdateMemory,
  onDeleteMemory,
  onRequestSyncMemoriesToDrive,
}: MemoryViewProps) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | MemoryCategory>('all');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [category, setCategory] = useState<MemoryCategory>('fact');
  const [importance, setImportance] = useState(3);
  const [tagsText, setTagsText] = useState('');
  const [projectId, setProjectId] = useState('');
  const [error, setError] = useState<string | null>(null);

  const projectMap = new Map(projects.map((p) => [p.id, p]));

  const filtered = memories.filter((m) => {
    if (categoryFilter !== 'all' && m.category !== categoryFilter) return false;
    if (projectFilter === 'global' && m.projectId && projectMap.has(m.projectId)) return false;
    if (projectFilter !== 'all' && projectFilter !== 'global' && m.projectId !== projectFilter) {
      return false;
    }
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      m.title.toLowerCase().includes(q) ||
      m.content.toLowerCase().includes(q) ||
      m.tags.some((t) => t.toLowerCase().includes(q))
    );
  });

  function openNew() {
    setEditingId(null);
    setTitle('');
    setContent('');
    setCategory('fact');
    setImportance(3);
    setTagsText('');
    setProjectId(projectFilter !== 'all' && projectFilter !== 'global' ? projectFilter : '');
    setError(null);
    setFormOpen(true);
  }

  function openEdit(mem: MemoryItem) {
    setEditingId(mem.id);
    setTitle(mem.title);
    setContent(mem.content);
    setCategory(mem.category);
    setImportance(mem.importance);
    setTagsText(mem.tags.join(', '));
    setProjectId(mem.projectId && projectMap.has(mem.projectId) ? mem.projectId : '');
    setError(null);
    setFormOpen(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    setError(null);
    const tags = tagsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 10);
    try {
      if (editingId) {
        await onUpdateMemory(editingId, { title, content, category, importance, tags, projectId });
      } else {
        await onCreateMemory({
          title,
          content,
          category,
          importance,
          source: 'user',
          tags,
          projectId: projectId || undefined,
        });
      }
      setFormOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save memory.');
    }
  }

  return (
    <div className="space-y-6">
      {/* Header Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-0.5">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Persistent Memory Bank
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Stored privately in Firebase Firestore and recalled automatically during agent and workflow runs.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            {driveConnected && memories.length > 0 && (
              <button
                type="button"
                onClick={onRequestSyncMemoriesToDrive}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <FolderUp className="w-3.5 h-3.5" />
                <span>Backup to Google Drive</span>
              </button>
            )}
            <button
              type="button"
              onClick={openNew}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Memory</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[220px]">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search titles, contents, or tags..."
                className="w-full h-9 pl-8 pr-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>

            {projects.length > 0 && (
              <select
                aria-label="Filter memories by project"
                value={projectFilter}
                onChange={(e) => setProjectFilter(e.target.value)}
                className="h-9 px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200"
              >
                <option value="all">All Projects &amp; Global</option>
                <option value="global">Global Only (Shared)</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    Project: {p.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-lg overflow-x-auto">
            {CATEGORIES.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCategoryFilter(c.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  categoryFilter === c.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Create / Edit Memory Form */}
      {formOpen && (
        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {editingId ? 'Edit Memory Entry' : 'New Persistent Memory'}
            </h3>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
              aria-label="Close form"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2 space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Title</label>
              <input
                type="text"
                required
                maxLength={140}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Primary Cloud Architecture Stack"
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as MemoryCategory)}
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="fact">Fact</option>
                <option value="preference">Preference</option>
                <option value="procedure">Procedure</option>
                <option value="project">Project</option>
                <option value="reflection">Reflection</option>
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Memory Content
            </label>
            <textarea
              rows={4}
              required
              maxLength={8000}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Write facts, decisions, coding style rules, or domain context the agent should always remember..."
              className="w-full p-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Project Scope
              </label>
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">Global (Shared across all projects)</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} (Isolated)
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Tags (comma-separated, up to 10)
              </label>
              <input
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="architecture, preferences, backend"
                className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Priority Weight (1–5): <span className="font-mono tabular-nums">{importance}</span>
              </label>
              <input
                type="range"
                min={1}
                max={5}
                value={importance}
                onChange={(e) => setImportance(Number(e.target.value))}
                className="w-full mt-2 accent-blue-600"
              />
            </div>
          </div>

          {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{editingId ? 'Save Changes' : 'Persist Memory'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Memory Table / List */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
              No persistent memories stored yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Add facts or preferences manually, or chat with Loom in Agent Console — it saves key context automatically using its save_memory tool.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {filtered.map((mem) => {
              const proj = mem.projectId ? projectMap.get(mem.projectId) : undefined;
              const projStyle = proj ? PROJECT_COLOR_STYLES[proj.color || 'blue'] : null;
              return (
              <div key={mem.id} className="px-6 py-4 flex items-start justify-between gap-4">
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {mem.title}
                    </h3>
                    {proj && projStyle ? (
                      <span
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-medium rounded border ${projStyle.badge}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${projStyle.dot}`} />
                        {proj.name}
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400">
                        Global
                      </span>
                    )}
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {mem.category} · Priority{' '}
                      <span className="font-mono tabular-nums">{mem.importance}/5</span> ·{' '}
                      {mem.source === 'agent' ? 'Learned by Agent' : 'User entry'}
                    </span>
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                    {mem.content}
                  </p>
                  {mem.tags.length > 0 && (
                    <p className="text-xs font-mono text-slate-400 dark:text-slate-500">
                      {mem.tags.join(' · ')}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEdit(mem)}
                    className="p-2 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
                    aria-label="Edit memory"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDeleteMemory(mem.id)}
                    className="p-2 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                    aria-label="Delete memory"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
