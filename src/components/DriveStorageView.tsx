import { Eye, FilePlus, FolderSync, RefreshCw, Trash2, Users, X } from 'lucide-react';
import { useState } from 'react';
import type { DriveFileRecord, GoogleWorkspaceRuntimeConnection, StorageMode } from '../types/loom';

interface DriveStorageViewProps {
  driveConnected: boolean;
  driveAccounts: GoogleWorkspaceRuntimeConnection[];
  selectedDriveAccountId: string;
  onSelectDriveAccount: (accountId: string) => void;
  onManageWorkspaceAccounts: () => void;
  storageMode: StorageMode;
  folderName: string;
  files: DriveFileRecord[];
  loading: boolean;
  onReconnectDrive: () => void;
  onChangeStorageMode: (mode: StorageMode) => void;
  onRefreshFiles: () => void;
  onPreviewFile: (file: DriveFileRecord) => Promise<string>;
  onRequestSyncWorkspaceSnapshot: () => void;
  onRequestCreateNote: (fileName: string, content: string) => void;
  onRequestDeleteFile: (file: DriveFileRecord) => void;
}

function formatBytes(raw?: string): string {
  const num = Number(raw || 0);
  if (!num || Number.isNaN(num)) return '—';
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

export function DriveStorageView({
  driveConnected,
  driveAccounts,
  selectedDriveAccountId,
  onSelectDriveAccount,
  onManageWorkspaceAccounts,
  storageMode,
  folderName,
  files,
  loading,
  onReconnectDrive,
  onChangeStorageMode,
  onRefreshFiles,
  onPreviewFile,
  onRequestSyncWorkspaceSnapshot,
  onRequestCreateNote,
  onRequestDeleteFile,
}: DriveStorageViewProps) {
  const [newFileOpen, setNewFileOpen] = useState(false);
  const [fileName, setFileName] = useState('agent-notes.md');
  const [fileContent, setFileContent] = useState('');
  const [preview, setPreview] = useState<{ name: string; content: string } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleInspectFile(file: DriveFileRecord) {
    setPreviewLoading(true);
    setError(null);
    try {
      const content = await onPreviewFile(file);
      setPreview({ name: file.name, content });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read Drive file.');
    } finally {
      setPreviewLoading(false);
    }
  }

  function handleProposeCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!fileName.trim() || !fileContent.trim()) return;
    onRequestCreateNote(fileName.trim(), fileContent);
    setNewFileOpen(false);
    setFileName('agent-notes.md');
    setFileContent('');
  }

  return (
    <div className="space-y-6">
      {/* Storage Backend Selection */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Persistent Storage &amp; Google Drive Sync
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-2xl leading-relaxed">
              Your workspace persists in real time to Firebase Firestore and can also sync snapshots, workflows, and agent artifacts directly into your Google Drive folder (<span className="font-mono">{folderName}</span>).
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-lg">
            <button
              type="button"
              onClick={() => onChangeStorageMode('firebase')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                storageMode === 'firebase'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Firebase Primary
            </button>
            <button
              type="button"
              onClick={() => onChangeStorageMode('hybrid_drive')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                storageMode === 'hybrid_drive'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Firebase + Google Drive
            </button>
          </div>
        </div>

        {/* Connected Google Workspace Account Selector */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100 dark:border-slate-800/80">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Active Drive Account:
            </span>
            {driveAccounts.length > 0 ? (
              <select
                aria-label="Select Google Drive account"
                value={selectedDriveAccountId}
                onChange={(e) => onSelectDriveAccount(e.target.value)}
                className="h-8 px-2.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                {driveAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.label} ({acc.email})
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-xs text-slate-500">None active</span>
            )}
          </div>

          <button
            type="button"
            onClick={onManageWorkspaceAccounts}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Users className="w-3.5 h-3.5" />
            <span>Add / Manage Google Accounts</span>
          </button>
        </div>

        {!driveConnected ? (
          <div className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Google Drive session needs authorization
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                For security, Google Workspace access tokens are kept only in memory and clear on page reload. Sign in with Google again to browse or sync your Drive workspace.
              </p>
            </div>
            <button
              type="button"
              onClick={onReconnectDrive}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap"
            >
              Authorize Google Workspace
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onRequestSyncWorkspaceSnapshot}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white whitespace-nowrap"
            >
              <FolderSync className="w-3.5 h-3.5" />
              <span>Sync Full Workspace Snapshot to Drive</span>
            </button>
            <button
              type="button"
              onClick={() => setNewFileOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <FilePlus className="w-3.5 h-3.5" />
              <span>Save New File to Drive</span>
            </button>
            <button
              type="button"
              onClick={onRefreshFiles}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        )}
      </div>

      {newFileOpen && driveConnected && (
        <form
          onSubmit={handleProposeCreate}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Create Workspace File in Google Drive
            </h3>
            <button
              type="button"
              onClick={() => setNewFileOpen(false)}
              className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <input
            type="text"
            required
            value={fileName}
            onChange={(e) => setFileName(e.target.value)}
            placeholder="notes.md"
            className="w-full h-9 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <textarea
            rows={5}
            required
            value={fileContent}
            onChange={(e) => setFileContent(e.target.value)}
            placeholder="Write markdown, JSON, or agent specifications to store in Google Drive..."
            className="w-full p-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setNewFileOpen(false)}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700"
            >
              Review &amp; Save to Drive
            </button>
          </div>
        </form>
      )}

      {error && (
        <div className="p-3.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Drive Workspace Files Table */}
      {driveConnected && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Files in {folderName}
            </h3>
            <span className="text-xs font-mono tabular-nums text-slate-500">{files.length} files</span>
          </div>

          {files.length === 0 ? (
            <div className="p-8 text-center space-y-1.5">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                No files saved in {folderName} yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Sync a workspace snapshot above or ask Loom in Agent Console to write an artifact to Drive.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                    <th className="py-2.5 px-5 font-medium">File Name</th>
                    <th className="py-2.5 px-4 font-medium">Type</th>
                    <th className="py-2.5 px-4 font-medium text-right">Size</th>
                    <th className="py-2.5 px-4 font-medium">Modified</th>
                    <th className="py-2.5 px-5 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {files.map((file) => (
                    <tr key={file.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-5 font-medium text-slate-900 dark:text-slate-100">
                        {file.name}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-500">{file.mimeType}</td>
                      <td className="py-3 px-4 font-mono tabular-nums text-right text-slate-600 dark:text-slate-300">
                        {formatBytes(file.size)}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-500">
                        {file.modifiedTime ? new Date(file.modifiedTime).toLocaleString() : '—'}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          onClick={() => void handleInspectFile(file)}
                          disabled={previewLoading}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Eye className="w-3 h-3" />
                          <span>Inspect</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onRequestDeleteFile(file)}
                          className="inline-flex items-center p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                          aria-label="Delete Drive file"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* File Content Preview */}
      {preview && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <span className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100">
              {preview.name}
            </span>
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <pre className="p-5 text-xs font-mono text-slate-800 dark:text-slate-200 overflow-auto max-h-80 whitespace-pre-wrap">
            {preview.content}
          </pre>
        </div>
      )}
    </div>
  );
}
