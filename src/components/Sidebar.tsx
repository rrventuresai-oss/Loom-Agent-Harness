import {
  Bot,
  Brain,
  CalendarClock,
  FolderSync,
  GitBranch,
  KeyRound,
  LogOut,
  RotateCcw,
  Moon,
  Sun,
  Terminal,
  Wrench,
} from 'lucide-react';
import type { NavSection } from '../types/loom';

interface SidebarProps {
  activeSection: NavSection;
  onSelect: (section: NavSection) => void;
  counts: {
    agents: number;
    scheduler: number;
    workflows: number;
    skills: number;
    memories: number;
    vault: number;
  };
  userName: string;
  userEmail: string;
  driveConnected: boolean;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onSignOut: () => void;
  onResetWorkspace: () => void;
}

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: typeof Terminal;
}> = [
  { id: 'console', label: 'Agent Console', icon: Terminal },
  { id: 'agents', label: 'AI Agents', icon: Bot },
  { id: 'scheduler', label: 'Task Scheduler', icon: CalendarClock },
  { id: 'workflows', label: 'Workflows', icon: GitBranch },
  { id: 'skills', label: 'Skill Forge', icon: Wrench },
  { id: 'memory', label: 'Memory Bank', icon: Brain },
  { id: 'vault', label: 'Connector Vault', icon: KeyRound },
  { id: 'drive', label: 'Drive Storage', icon: FolderSync },
];

export function Sidebar({
  activeSection,
  onSelect,
  counts,
  userName,
  userEmail,
  driveConnected,
  darkMode,
  onToggleDarkMode,
  onSignOut,
  onResetWorkspace,
}: SidebarProps) {
  function getCount(id: NavSection): number | null {
    if (id === 'agents') return counts.agents;
    if (id === 'scheduler') return counts.scheduler;
    if (id === 'workflows') return counts.workflows;
    if (id === 'skills') return counts.skills;
    if (id === 'memory') return counts.memories;
    if (id === 'vault') return counts.vault;
    return null;
  }

  return (
    <aside className="w-64 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between min-h-screen">
      <div>
        <div className="h-14 px-5 flex items-center border-b border-slate-200 dark:border-slate-800">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            Loom
          </span>
        </div>

        <nav className="p-3 space-y-1" aria-label="Workspace navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            const count = getCount(item.id);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item.id)}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5 whitespace-nowrap">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {count !== null && (
                  <span
                    className={`text-xs font-mono tabular-nums ${
                      active ? 'text-slate-300 dark:text-slate-600' : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
        <div className="space-y-0.5">
          <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
            {userName}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
            {userEmail}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 pt-1">
            Storage: Firestore {driveConnected ? '· Google Drive' : ''}
          </p>
        </div>

        <button
          type="button"
          onClick={onResetWorkspace}
          className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset workspace</span>
        </button>

        <div className="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={onToggleDarkMode}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{darkMode ? 'Light' : 'Dark'}</span>
          </button>

          <button
            type="button"
            onClick={onSignOut}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign out</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
