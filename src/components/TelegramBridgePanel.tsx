import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Lock,
  MessageSquare,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Square,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { authenticatedApiFetch } from '../lib/apiClient';
import type {
  AgentProfile,
  TelegramBridgeConfig,
  TelegramBridgeMode,
  TelegramBridgeRuntimeStatus,
  VaultEntry,
} from '../types/loom';

interface TelegramBridgePanelProps {
  bridge: TelegramBridgeConfig | null;
  vaultEntry: VaultEntry | null;
  runtimeStatus: TelegramBridgeRuntimeStatus | null;
  autoResumeError?: string | null;
  agents: AgentProfile[];
  onLinkNewBot: (params: {
    botToken: string;
    botUsername: string;
    botName: string;
    mode: TelegramBridgeMode;
    defaultAgentId?: string;
    allowedChatIds: string[];
  }) => Promise<void>;
  onUpdateBotToken: (bridge: TelegramBridgeConfig, newToken: string) => Promise<void>;
  onStartBridge: (bridge: TelegramBridgeConfig) => Promise<void>;
  onStopBridge: (bridge: TelegramBridgeConfig) => Promise<void>;
  onUpdateBridgeSettings: (
    bridgeId: string,
    updates: {
      mode?: TelegramBridgeMode;
      defaultAgentId?: string;
      allowedChatIds?: string[];
      enabled?: boolean;
      webhookUrl?: string;
    }
  ) => Promise<void>;
  onRotatePairingCode: () => Promise<void>;
  onRequestUnlinkBridge: (bridge: TelegramBridgeConfig) => void;
}

export function TelegramBridgePanel({
  bridge,
  vaultEntry,
  runtimeStatus,
  autoResumeError,
  agents,
  onLinkNewBot,
  onUpdateBotToken,
  onStartBridge,
  onStopBridge,
  onUpdateBridgeSettings,
  onRotatePairingCode,
  onRequestUnlinkBridge,
}: TelegramBridgePanelProps) {
  const [botToken, setBotToken] = useState('');
  const [modeInput, setModeInput] = useState<TelegramBridgeMode>(bridge?.mode || 'polling');
  const [defaultAgentInput, setDefaultAgentInput] = useState(bridge?.defaultAgentId || '');
  const [initialChatIdInput, setInitialChatIdInput] = useState('');
  const [manualChatIdInput, setManualChatIdInput] = useState('');
  const [updatingTokenOpen, setUpdatingTokenOpen] = useState(false);
  const [replacementToken, setReplacementToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isRunning = Boolean(runtimeStatus?.running && runtimeStatus?.bridgeId === bridge?.id);
  const pairingCode = runtimeStatus?.pairingCode || null;

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      // Ignore clipboard error
    }
  }

  async function handleVerifyAndLink(e: React.FormEvent) {
    e.preventDefault();
    const cleanToken = botToken.trim();
    if (!cleanToken || busy) return;
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const verified = await authenticatedApiFetch<{
        ok: boolean;
        bot: { id: number; username: string; firstName: string };
      }>('/api/telegram/bridge/test', {
        method: 'POST',
        body: { botToken: cleanToken },
      });

      const initialAllowed = initialChatIdInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      await onLinkNewBot({
        botToken: cleanToken,
        botUsername: verified.bot.username,
        botName: verified.bot.firstName,
        mode: modeInput,
        defaultAgentId: defaultAgentInput || undefined,
        allowedChatIds: initialAllowed,
      });

      setBotToken('');
      setInitialChatIdInput('');
      setStatusMessage(
        `Linked @${verified.bot.username} and started listening in ${
          modeInput === 'polling' ? 'Long Polling' : 'Webhook'
        } mode.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to verify and link Telegram bot.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveReplacementToken(e: React.FormEvent) {
    e.preventDefault();
    const cleanToken = replacementToken.trim();
    if (!bridge || !cleanToken || busy) return;
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      await authenticatedApiFetch<{
        ok: boolean;
        bot: { id: number; username: string; firstName: string };
      }>('/api/telegram/bridge/test', {
        method: 'POST',
        body: { botToken: cleanToken },
      });
      await onUpdateBotToken(bridge, cleanToken);
      setReplacementToken('');
      setUpdatingTokenOpen(false);
      setStatusMessage(
        `Saved persistent token for @${bridge.botUsername} and started listening. All paired chats were preserved.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify and update Telegram bot token.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleRun() {
    if (!bridge || busy) return;
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      if (isRunning) {
        await onStopBridge(bridge);
        setStatusMessage(`Paused Telegram listener for @${bridge.botUsername}.`);
      } else {
        await onStartBridge(bridge);
        setStatusMessage(`Started Telegram listener for @${bridge.botUsername}.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to change Telegram bridge state.');
    } finally {
      setBusy(false);
    }
  }

  async function handleModeSwitch(nextMode: TelegramBridgeMode) {
    if (!bridge || busy || nextMode === bridge.mode) return;
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const webhookUrl =
        nextMode === 'webhook'
          ? `${window.location.origin}/api/telegram/webhook/${bridge.id}`
          : '';
      await onUpdateBridgeSettings(bridge.id, {
        mode: nextMode,
        webhookUrl,
      });
      if (bridge.enabled) {
        await onStartBridge({ ...bridge, mode: nextMode, webhookUrl });
      }
      setStatusMessage(
        nextMode === 'polling'
          ? 'Switched to Long Polling mode (works immediately in preview and local dev).'
          : 'Switched to HTTPS Webhook mode.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to switch Telegram mode.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddAllowedChatId(e: React.FormEvent) {
    e.preventDefault();
    if (!bridge) return;
    const cleanId = manualChatIdInput.trim();
    if (!cleanId) return;
    const next = Array.from(new Set([...bridge.allowedChatIds, cleanId])).slice(0, 20);
    setBusy(true);
    setError(null);
    try {
      await onUpdateBridgeSettings(bridge.id, { allowedChatIds: next });
      setManualChatIdInput('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add Chat ID.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveAllowedChatId(chatId: string) {
    if (!bridge) return;
    const next = bridge.allowedChatIds.filter((id) => id !== chatId);
    setBusy(true);
    setError(null);
    try {
      await onUpdateBridgeSettings(bridge.id, { allowedChatIds: next });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove Chat ID.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRotate() {
    setRotating(true);
    setError(null);
    try {
      await onRotatePairingCode();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rotate pairing code.');
    } finally {
      setRotating(false);
    }
  }

  const resolvedDefaultAgent = bridge?.defaultAgentId
    ? agents.find((a) => a.id === bridge.defaultAgentId)
    : undefined;

  return (
    <div className="space-y-6">
      {/* Header & Overview */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>Telegram Remote Prompting Bridge</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-2xl leading-relaxed">
              Prompt your Loom agents and isolated bot computers remotely from Telegram. Every incoming chat is gated by a cryptographic 1-time pairing code and explicit Chat ID allowlist, and your @BotFather token is encrypted with AES-256-GCM in Vault.
            </p>
          </div>

          {bridge && (
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border ${
                  isRunning
                    ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isRunning ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                  }`}
                />
                <span>{isRunning ? `Listening (${bridge.mode})` : 'Paused'}</span>
              </span>
            </div>
          )}
        </div>

        {runtimeStatus?.lastError && (
          <div className="px-3.5 py-2.5 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-300">
            Bridge notice: {runtimeStatus.lastError}
          </div>
        )}

        {autoResumeError && !isRunning && bridge && (
          <div className="px-3.5 py-2.5 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
            <span>{autoResumeError}</span>
            <button
              type="button"
              onClick={() => setUpdatingTokenOpen(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-600 text-white hover:bg-amber-700 font-medium whitespace-nowrap"
            >
              <KeyRound className="w-3 h-3" />
              <span>Update Bot Token</span>
            </button>
          </div>
        )}

        {statusMessage && (
          <div className="px-3.5 py-2.5 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-800 dark:text-emerald-300">
            {statusMessage}
          </div>
        )}

        {error && (
          <div className="px-3.5 py-2.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}
      </div>

      {/* Either Linked Control Center OR Setup Form */}
      {!bridge ? (
        <form
          onSubmit={handleVerifyAndLink}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
        >
          <div className="space-y-1">
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Link a Telegram Bot via @BotFather
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              1. Open <span className="font-mono">@BotFather</span> in Telegram and run{' '}
              <span className="font-mono">/newbot</span>. 2. Copy the HTTP API token and paste it below. 3. Send{' '}
              <span className="font-mono">/pair &lt;code&gt;</span> from your Telegram account to authorize your chat.
            </p>
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Telegram Bot Token (encrypted AES-256-GCM)
              </label>
              <input
                type="password"
                required
                autoComplete="off"
                value={botToken}
                onChange={(e) => setBotToken(e.target.value)}
                placeholder="123456789:ABCdefGHIjklMNOpqrsTUVwxyz..."
                className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Default Target Agent
              </label>
              <select
                value={defaultAgentInput}
                onChange={(e) => setDefaultAgentInput(e.target.value)}
                className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">Loom Agent (Workspace Default)</option>
                {agents.map((ag) => (
                  <option key={ag.id} value={ag.id}>
                    {ag.name} (@{ag.handle}) · {ag.model}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Delivery Mode
              </label>
              <select
                value={modeInput}
                onChange={(e) => setModeInput(e.target.value as TelegramBridgeMode)}
                className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="polling">Long Polling (Best for Local Dev &amp; Always-On VPS)</option>
                <option value="webhook">HTTPS Webhook (Best for Google Cloud Run Scale-to-Zero)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Pre-Authorized Telegram Chat IDs (optional)
              </label>
              <input
                type="text"
                value={initialChatIdInput}
                onChange={(e) => setInitialChatIdInput(e.target.value)}
                placeholder="e.g. 582910442 (or leave blank to use 1-time /pair code)"
                className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="submit"
              disabled={busy || !botToken.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>{busy ? 'Verifying & Linking...' : 'Verify, Encrypt & Start Bot'}</span>
            </button>
          </div>
        </form>
      ) : (
        <div className="grid lg:grid-cols-12 gap-6">
          {/* Left: Bot Status, Mode & Default Agent */}
          <div className="lg:col-span-6 space-y-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {bridge.botName}
                    </h4>
                    <a
                      href={`https://t.me/${bridge.botUsername}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-mono text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      <span>@{bridge.botUsername}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Token stored in Vault ({vaultEntry?.maskedPreview || 'AES-256-GCM'})
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleToggleRun()}
                    disabled={busy}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                      isRunning
                        ? 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                        : 'bg-emerald-600 text-white hover:bg-emerald-700'
                    }`}
                  >
                    {isRunning ? (
                      <>
                        <Square className="w-3 h-3" />
                        <span>Pause</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3 h-3" />
                        <span>Start Listening</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setUpdatingTokenOpen((v) => !v)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                    title="Re-save or rotate @BotFather token without losing paired chats"
                  >
                    <KeyRound className="w-3 h-3" />
                    <span>Update Token</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRequestUnlinkBridge(bridge)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                    title="Unlink Telegram Bot"
                    aria-label="Unlink Telegram Bot"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {updatingTokenOpen && (
                <form
                  onSubmit={handleSaveReplacementToken}
                  className="p-3.5 rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/60 dark:bg-blue-950/30 space-y-2.5"
                >
                  <div className="space-y-0.5">
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Update Persistent Bot Token for @{bridge.botUsername}
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Paste your @BotFather HTTP API token to re-encrypt it with persistent server storage while keeping your paired Chat IDs and agent settings intact.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="password"
                      required
                      autoComplete="off"
                      value={replacementToken}
                      onChange={(e) => setReplacementToken(e.target.value)}
                      placeholder="123456789:ABCdefGHIjklMNOpqrsTUVwxyz..."
                      className="flex-1 min-w-[220px] h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <button
                      type="submit"
                      disabled={busy || !replacementToken.trim()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      <Lock className="w-3 h-3" />
                      <span>{busy ? 'Saving...' : 'Save & Start'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUpdatingTokenOpen(false);
                        setReplacementToken('');
                      }}
                      className="px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              <div className="grid sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Connection Mode
                  </label>
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-slate-950">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleModeSwitch('polling')}
                      className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                        bridge.mode === 'polling'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Long Polling
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleModeSwitch('webhook')}
                      className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                        bridge.mode === 'webhook'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Webhook
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Default Remote Agent
                  </label>
                  <select
                    value={bridge.defaultAgentId || ''}
                    disabled={busy}
                    onChange={(e) =>
                      void onUpdateBridgeSettings(bridge.id, {
                        defaultAgentId: e.target.value,
                      })
                    }
                    className="w-full h-9 px-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="">Loom Agent (Workspace Default)</option>
                    {agents.map((ag) => (
                      <option key={ag.id} value={ag.id}>
                        {ag.name} (@{ag.handle})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {bridge.mode === 'webhook' && (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Active Webhook Endpoint (protected by X-Telegram-Bot-Api-Secret-Token)
                  </p>
                  <p className="text-[11px] font-mono text-slate-800 dark:text-slate-200 break-all">
                    {bridge.webhookUrl || `${window.location.origin}/api/telegram/webhook/${bridge.id}`}
                  </p>
                </div>
              )}

              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  Remote Telegram Commands
                </p>
                <p>
                  • Prompt directly (routes to{' '}
                  <span className="font-mono font-medium">
                    {resolvedDefaultAgent ? `@${resolvedDefaultAgent.handle}` : 'Loom Agent'}
                  </span>
                  ) or prefix with <span className="font-mono">@handle &lt;prompt&gt;</span> (e.g.{' '}
                  <span className="font-mono">@pulse summarize today&apos;s AI news</span>)
                </p>
                <p>
                  • <span className="font-mono">/agents</span> list bots ·{' '}
                  <span className="font-mono">/use &lt;handle&gt;</span> switch chat bot ·{' '}
                  <span className="font-mono">/new</span> reset thread
                </p>
              </div>
            </div>
          </div>

          {/* Right: 1-Time Pairing Code & Chat ID Allowlist */}
          <div className="lg:col-span-6 space-y-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Authorized Chats &amp; 1-Time Pairing
                  </h4>
                </div>
                <span className="text-xs font-mono text-slate-500">
                  {bridge.allowedChatIds.length} allowed
                </span>
              </div>

              {isRunning && pairingCode ? (
                <div className="p-3.5 rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-blue-900 dark:text-blue-200">
                      Send this command to @{bridge.botUsername} in Telegram to pair your chat:
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRotate()}
                      disabled={rotating}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:underline"
                    >
                      <RefreshCw className={`w-3 h-3 ${rotating ? 'animate-spin' : ''}`} />
                      <span>Rotate</span>
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2 bg-white dark:bg-slate-900 px-3 py-2 rounded-lg border border-blue-200 dark:border-blue-800">
                    <code className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100">
                      /pair {pairingCode}
                    </code>
                    <button
                      type="button"
                      onClick={() => void copyText('pair', `/pair ${pairingCode}`)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      {copiedKey === 'pair' ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-600" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                  <p className="text-[11px] text-blue-800/80 dark:text-blue-300/80">
                    Code rotates automatically right after pairing. Unlisted chats cannot invoke prompts or view workspace data.
                  </p>
                </div>
              ) : (
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-600 dark:text-slate-400">
                  Start listening to generate a live 1-time <code className="font-mono">/pair</code> command, or add your Telegram Chat ID manually below.
                </div>
              )}

              {/* Allowlist list */}
              <div className="space-y-2">
                {bridge.allowedChatIds.length === 0 ? (
                  <p className="text-xs text-amber-700 dark:text-amber-400">
                    No chats paired yet — send <span className="font-mono">/pair ...</span> or <span className="font-mono">/id</span> to @{bridge.botUsername} in Telegram.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {bridge.allowedChatIds.map((chatId) => (
                      <div
                        key={chatId}
                        className="flex items-center justify-between px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60"
                      >
                        <div className="flex items-center gap-2 text-xs">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          <span className="font-mono text-slate-900 dark:text-slate-100">
                            Chat ID: {chatId}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleRemoveAllowedChatId(chatId)}
                          className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                          title="Revoke chat access"
                          aria-label={`Revoke access for Chat ID ${chatId}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <form onSubmit={handleAddAllowedChatId} className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={manualChatIdInput}
                    onChange={(e) => setManualChatIdInput(e.target.value)}
                    placeholder="Add Chat ID manually (e.g. 582910442)"
                    className="flex-1 h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <button
                    type="submit"
                    disabled={!manualChatIdInput.trim() || busy}
                    className="inline-flex items-center gap-1 px-3 h-9 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Allow ID</span>
                  </button>
                </form>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Recent Remote Telegram Activity */}
      {bridge && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-slate-500" />
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Recent Remote Telegram Activity
              </h4>
            </div>
            <span className="text-xs font-mono text-slate-500">
              {runtimeStatus?.recentLogs?.length || 0} events
            </span>
          </div>

          {!runtimeStatus?.recentLogs || runtimeStatus.recentLogs.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No Telegram prompts processed in this session yet. Message @{bridge.botUsername} on Telegram to run your first remote prompt.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                    <th className="py-2.5 px-4 font-medium">Sender / Chat</th>
                    <th className="py-2.5 px-4 font-medium">Prompt</th>
                    <th className="py-2.5 px-4 font-medium">Agent</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {runtimeStatus.recentLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <p className="font-medium text-slate-900 dark:text-slate-100">
                          {log.senderLabel}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500">{log.chatId}</p>
                      </td>
                      <td className="py-2.5 px-4 max-w-md">
                        <p className="text-slate-900 dark:text-slate-100 truncate">{log.prompt}</p>
                        <p className="text-[11px] text-slate-500 truncate">{log.responsePreview}</p>
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap text-slate-700 dark:text-slate-300">
                        {log.agentLabel}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={`font-medium ${
                            log.status === 'completed' || log.status === 'paired'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : log.status === 'rejected'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {log.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap font-mono text-slate-500">
                        {log.durationMs > 0 ? `${(log.durationMs / 1000).toFixed(1)}s` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
