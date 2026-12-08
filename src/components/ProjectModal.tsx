import { FolderKanban, Save, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  type AgentProfile,
  PROJECT_COLOR_STYLES,
  type ProjectAccentColor,
  type ProjectWorkspace,
  sanitizeProjectSlug,
} from '../types/loom';

interface ProjectModalProps {
  open: boolean;
  editingProject: ProjectWorkspace | null;
  agents: AgentProfile[];
  onClose: () => void;
  onSave: (input: {
    name: string;
    slug: string;
    description: string;
    instructions: string;
    color: ProjectAccentColor;
    defaultAgentId?: string;
    driveFolderId?: string;
    driveFolderName?: string;
  }) => Promise<void>;
  onDelete?: (project: ProjectWorkspace) => void;
}

const COLOR_KEYS: ProjectAccentColor[] = ['blue', 'emerald', 'amber', 'rose', 'indigo', 'slate'];

export function ProjectModal({
  open,
  editingProject,
  agents,
  onClose,
  onSave,
  onDelete,
}: ProjectModalProps) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [color, setColor] = useState<ProjectAccentColor>('blue');
  const [defaultAgentId, setDefaultAgentId] = useState('');
  const [driveFolderId, setDriveFolderId] = useState('');
  const [driveFolderName, setDriveFolderName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (editingProject) {
      setName(editingProject.name);
      setSlug(editingProject.slug);
      setSlugTouched(true);
      setDescription(editingProject.description || '');
      setInstructions(editingProject.instructions || '');
      setColor(editingProject.color || 'blue');
      setDefaultAgentId(editingProject.defaultAgentId || '');
      setDriveFolderId(editingProject.driveFolderId || '');
      setDriveFolderName(editingProject.driveFolderName || '');
    } else {
      setName('');
      setSlug('');
      setSlugTouched(false);
      setDescription('');
      setInstructions('');
      setColor('blue');
      setDefaultAgentId('');
      setDriveFolderId('');
      setDriveFolderName('');
    }
    setError(null);
    setSaving(false);
  }, [open, editingProject]);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const cleanName = name.trim();
    if (!cleanName) {
      setError('Project name is required (for example: Client Alpha or Marketing Ops).');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onSave({
        name: cleanName,
        slug: sanitizeProjectSlug(slug.trim() || cleanName),
        description: description.trim(),
        instructions: instructions.trim(),
        color,
        defaultAgentId: defaultAgentId || undefined,
        driveFolderId: driveFolderId.trim() || undefined,
        driveFolderName: driveFolderName.trim() || undefined,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save project.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-modal-title"
    >
      <div className="w-full max-w-xl max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200">
              <FolderKanban className="w-4 h-4" />
            </div>
            <div>
              <h2
                id="project-modal-title"
                className="text-sm font-semibold text-slate-900 dark:text-slate-100"
              >
                {editingProject ? `Edit Project: ${editingProject.name}` : 'Create Project Workspace'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Group related chats, isolate project memories, and inject a standing project brief.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Project Name
              </label>
              <input
                type="text"
                required
                maxLength={100}
                value={name}
                onChange={(e) => {
                  const val = e.target.value;
                  setName(val);
                  if (!slugTouched) {
                    setSlug(sanitizeProjectSlug(val));
                  }
                }}
                placeholder="e.g., Client Alpha"
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Telegram / Short Slug
              </label>
              <input
                type="text"
                maxLength={64}
                value={slug}
                onChange={(e) => {
                  setSlugTouched(true);
                  setSlug(e.target.value);
                }}
                placeholder="client-alpha"
                className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <p className="text-[11px] text-slate-400">
                Switch in Telegram with <span className="font-mono">/project {slug || 'slug'}</span>
              </p>
            </div>
          </div>

          {/* Color Accent Picker */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Folder Color Accent
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {COLOR_KEYS.map((key) => {
                const style = PROJECT_COLOR_STYLES[key];
                const selected = color === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setColor(key)}
                    className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                      selected
                        ? 'border-slate-900 dark:border-slate-100 bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className={`w-2.5 h-2.5 rounded-full ${style.dot}`} />
                    <span>{style.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Short Description (optional)
            </label>
            <input
              type="text"
              maxLength={500}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g., Real estate lead gen brand, SEO site, and outreach campaigns"
              className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Project Brief &amp; Standing Instructions
            </label>
            <textarea
              rows={5}
              maxLength={8000}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="Add background context, brand voice, target audience, website URLs, key rules, or goals. Automatically injected into every chat and cron job inside this project..."
              className="w-full p-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Default AI Bot (optional)
              </label>
              <select
                value={defaultAgentId}
                onChange={(e) => setDefaultAgentId(e.target.value)}
                className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                <option value="">Keep current / Default Loom Agent</option>
                {agents.map((ag) => (
                  <option key={ag.id} value={ag.id}>
                    @{ag.handle} — {ag.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Pinned Drive Folder ID (optional)
              </label>
              <input
                type="text"
                maxLength={128}
                value={driveFolderId}
                onChange={(e) => setDriveFolderId(e.target.value)}
                placeholder="Optional Google Drive folder ID"
                className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
              />
            </div>
          </div>

          {error && (
            <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          {/* Footer Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
            <div>
              {editingProject && onDelete && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onDelete(editingProject);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Project</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'Saving...' : editingProject ? 'Save Project' : 'Create Project'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
