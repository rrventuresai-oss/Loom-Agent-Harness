import { Brain, FolderSync, GitBranch, KeyRound, ShieldCheck, Wrench } from 'lucide-react';
import { GoogleSignInButton } from './GoogleSignInButton';

interface AuthGateProps {
  onSignIn: () => void;
  busy: boolean;
  error: string | null;
}

const CAPABILITIES = [
  {
    icon: GitBranch,
    title: 'Multi-LLM Routing',
    detail: 'Bring your own API keys for OpenRouter, OpenAI, Anthropic Claude, DeepSeek, Groq, xAI, or optional Gemini from one unified workspace.',
  },
  {
    icon: Brain,
    title: 'Project Workspaces & Memory',
    detail: 'Isolate chats, standing briefs, and long-term memories by client or project with automatic recall on every turn.',
  },
  {
    icon: Wrench,
    title: 'Self-Improving Skill Forge',
    detail: 'Build, test, and refine reusable prompt templates, sandboxed JavaScript transforms, and API actions on demand.',
  },
  {
    icon: KeyRound,
    title: 'Encrypted Connector Vault',
    detail: 'Connect external LLM and tool credentials encrypted server-side with AES-256-GCM bound to your account.',
  },
  {
    icon: FolderSync,
    title: 'Autonomous Bots, Cron & Telegram',
    detail: 'Create custom bots with dedicated virtual filesystems, recurring scheduled jobs, and remote Telegram control.',
  },
  {
    icon: ShieldCheck,
    title: 'Verified Account Isolation',
    detail: 'Every vault secret, project, memory, skill, and workflow is strictly scoped to your signed-in account.',
  },
];

export function AuthGate({ onSignIn, busy, error }: AuthGateProps) {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="h-16 px-8 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-8">
        <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
          Loom
        </span>
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-400">
          <span>Project Workspaces</span>
          <span>Multi-LLM Harness</span>
          <span>Skill Forge</span>
          <span>Connector Vault</span>
        </nav>
        <div className="shrink-0">
          <GoogleSignInButton onClick={onSignIn} disabled={busy} label={busy ? 'Signing in...' : 'Sign in with Google'} />
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-8 py-16 grid lg:grid-cols-12 gap-12 items-center">
        <div className="lg:col-span-6 space-y-6">
          <h1
            className="font-display font-bold tracking-tight text-slate-900 dark:text-slate-50 leading-[1.12]"
            style={{ fontSize: 'clamp(2.1rem, 3.6vw, 3.2rem)', textWrap: 'balance' }}
          >
            One modular agent harness across every LLM and tool.
          </h1>
          <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
            Connect OpenRouter, OpenAI, Anthropic, DeepSeek, Groq, or xAI. Organize work into isolated Project Workspaces with persistent memory, custom AI bots, recurring cron schedules, and an encrypted connector vault.
          </p>

          <div className="pt-2 space-y-3">
            <GoogleSignInButton
              onClick={onSignIn}
              disabled={busy}
              label={busy ? 'Connecting workspace...' : 'Sign in with Google to Launch Workspace'}
            />
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Signs into your private Firebase database and grants optional access to files Loom creates in Google Drive.
            </p>
          </div>

          {error && (
            <div className="p-3.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-sm text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
        </div>

        <div className="lg:col-span-6 grid sm:grid-cols-2 gap-px bg-slate-200 dark:bg-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {CAPABILITIES.map((cap) => {
            const Icon = cap.icon;
            return (
              <div key={cap.title} className="bg-white dark:bg-slate-900 p-5 space-y-2">
                <Icon className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {cap.title}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {cap.detail}
                </p>
              </div>
            );
          })}
        </div>
      </main>
    </div>
  );
}
