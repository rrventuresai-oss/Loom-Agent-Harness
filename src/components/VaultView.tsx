import {
  CheckCircle2,
  ExternalLink,
  Globe,
  KeyRound,
  Lock,
  Mail,
  MessageSquare,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { authenticatedApiFetch } from '../lib/apiClient';
import {
  type AgentProfile,
  EMAIL_PROVIDER_PRESETS,
  type EmailLoginAuthMode,
  GOOGLE_WORKSPACE_SERVICE_OPTIONS,
  type GoogleWorkspaceRuntimeConnection,
  type GoogleWorkspaceServiceId,
  LLM_PROVIDER_CATALOG,
  TOOL_CONNECTOR_CATALOG,
  type TelegramBridgeConfig,
  type TelegramBridgeMode,
  type TelegramBridgeRuntimeStatus,
  type VaultAuthMethod,
  type VaultCategory,
  type VaultEntry,
  type VaultStatus,
} from '../types/loom';
import { TelegramBridgePanel } from './TelegramBridgePanel';

interface VaultViewProps {
  vaultEntries: VaultEntry[];
  builtInGeminiReady: boolean;
  persistentVaultKeyConfigured: boolean;
  primaryEmail: string;
  driveConnected: boolean;
  activeWorkspaceConnections: GoogleWorkspaceRuntimeConnection[];
  agents: AgentProfile[];
  telegramBridge: TelegramBridgeConfig | null;
  telegramRuntimeStatus: TelegramBridgeRuntimeStatus | null;
  telegramAutoResumeError?: string | null;
  initialTab?: 'llm' | 'tool' | 'telegram';
  defaultLlmOptionId: string;
  onSetDefaultLlm: (optionId: string, model: string) => void;
  onReconnectDrive: () => void;
  onAddGoogleWorkspaceConnection: (params: {
    label: string;
    scopes: string[];
  }) => Promise<void>;
  onReconnectGoogleWorkspaceEntry: (entry: VaultEntry) => Promise<void>;
  onCreateVaultEntry: (input: {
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
  }) => Promise<string>;
  onRotateVaultEntrySecret: (entry: VaultEntry, newSecret: string) => Promise<void>;
  onRotateVaultEntryEmailLogin: (
    entry: VaultEntry,
    emailLogin: {
      email: string;
      password: string;
      authMode: EmailLoginAuthMode;
      loginUrl?: string;
      imapHost?: string;
      imapPort?: number;
      smtpHost?: string;
      smtpPort?: number;
      secure?: boolean;
    }
  ) => Promise<void>;
  onUpdateVaultStatus: (entryId: string, status: VaultStatus) => Promise<void>;
  onRequestDeleteVaultEntry: (entry: VaultEntry) => void;
  onLinkTelegramBot: (params: {
    botToken: string;
    botUsername: string;
    botName: string;
    mode: TelegramBridgeMode;
    defaultAgentId?: string;
    allowedChatIds: string[];
  }) => Promise<void>;
  onUpdateTelegramBotToken: (bridge: TelegramBridgeConfig, newToken: string) => Promise<void>;
  onStartTelegramBridge: (bridge: TelegramBridgeConfig) => Promise<void>;
  onStopTelegramBridge: (bridge: TelegramBridgeConfig) => Promise<void>;
  onUpdateTelegramBridge: (
    bridgeId: string,
    updates: {
      mode?: TelegramBridgeMode;
      defaultAgentId?: string;
      allowedChatIds?: string[];
      enabled?: boolean;
      webhookUrl?: string;
    }
  ) => Promise<void>;
  onRotateTelegramPairingCode: () => Promise<void>;
  onRequestUnlinkTelegramBridge: (bridge: TelegramBridgeConfig) => void;
}

interface OAuthProviderMeta {
  oauthReady: boolean;
  mode?: string;
  callbackUrl?: string;
  note?: string;
}

function summarizeWorkspaceScopes(scopes?: string[]): string {
  if (!scopes || scopes.length === 0) return 'Drive';
  const labels: string[] = [];
  if (scopes.some((s) => s.includes('drive'))) labels.push('Drive');
  if (scopes.some((s) => s.includes('gmail'))) labels.push('Gmail');
  if (scopes.some((s) => s.includes('calendar'))) labels.push('Calendar');
  if (scopes.some((s) => s.includes('documents'))) labels.push('Docs');
  if (scopes.some((s) => s.includes('spreadsheets'))) labels.push('Sheets');
  return labels.length > 0 ? labels.join(' · ') : `${scopes.length} services`;
}

export function VaultView({
  vaultEntries,
  builtInGeminiReady,
  persistentVaultKeyConfigured,
  primaryEmail,
  driveConnected,
  activeWorkspaceConnections,
  agents,
  telegramBridge,
  telegramRuntimeStatus,
  telegramAutoResumeError,
  initialTab,
  defaultLlmOptionId,
  onSetDefaultLlm,
  onReconnectDrive,
  onAddGoogleWorkspaceConnection,
  onReconnectGoogleWorkspaceEntry,
  onCreateVaultEntry,
  onRotateVaultEntrySecret,
  onRotateVaultEntryEmailLogin,
  onUpdateVaultStatus,
  onRequestDeleteVaultEntry,
  onLinkTelegramBot,
  onUpdateTelegramBotToken,
  onStartTelegramBridge,
  onStopTelegramBridge,
  onUpdateTelegramBridge,
  onRotateTelegramPairingCode,
  onRequestUnlinkTelegramBridge,
}: VaultViewProps) {
  const [tab, setTab] = useState<'llm' | 'tool' | 'telegram'>(initialTab || 'llm');
  const [oauthProviders, setOauthProviders] = useState<Record<string, OAuthProviderMeta>>({});
  const [rotatingEntryId, setRotatingEntryId] = useState<string | null>(null);
  const [rotatingSecretInput, setRotatingSecretInput] = useState('');
  const [rotatingEmailInput, setRotatingEmailInput] = useState('');
  const [rotatingPasswordInput, setRotatingPasswordInput] = useState('');
  const [rotatingEmailMode, setRotatingEmailMode] = useState<EmailLoginAuthMode>('saved_only');
  const [rotatingImapHost, setRotatingImapHost] = useState('imap.gmail.com');
  const [rotatingImapPort, setRotatingImapPort] = useState('993');
  const [rotatingSmtpHost, setRotatingSmtpHost] = useState('smtp.gmail.com');
  const [rotatingSmtpPort, setRotatingSmtpPort] = useState('465');
  const [rotatingBusy, setRotatingBusy] = useState(false);

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);
  const [callbackBaseUrl, setCallbackBaseUrl] = useState('');

  // Add Google Workspace connection drawer
  const [wsFormOpen, setWsFormOpen] = useState(false);
  const [wsLabel, setWsLabel] = useState('Work Google Workspace');
  const [wsServices, setWsServices] = useState<Record<GoogleWorkspaceServiceId, boolean>>({
    drive: true,
    gmail: true,
    calendar: true,
    docs: true,
    sheets: true,
  });
  const [wsBusy, setWsBusy] = useState(false);

  // Manual connect modal / drawer
  const [connectingSpec, setConnectingSpec] = useState<{
    provider: string;
    name: string;
    category: VaultCategory;
    baseUrl: string;
    defaultModel: string;
    helperText: string;
  } | null>(null);

  const [label, setLabel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [defaultModel, setDefaultModel] = useState('');
  const [authMethod, setAuthMethod] = useState<VaultAuthMethod>('api_key');
  const [publicNoAuth, setPublicNoAuth] = useState(false);
  const [secretValue, setSecretValue] = useState('');
  const [accountHandle, setAccountHandle] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [emailAuthMode, setEmailAuthMode] = useState<EmailLoginAuthMode>('saved_only');
  const [emailLoginUrl, setEmailLoginUrl] = useState('');
  const [emailPresetId, setEmailPresetId] = useState('gmail');
  const [imapHost, setImapHost] = useState('imap.gmail.com');
  const [imapPort, setImapPort] = useState('993');
  const [smtpHost, setSmtpHost] = useState('smtp.gmail.com');
  const [smtpPort, setSmtpPort] = useState('465');
  const [smtpSecure, setSmtpSecure] = useState(true);
  const [saving, setSaving] = useState(false);

  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; message: string; latencyMs: number }>>({});
  const [oauthStatus, setOauthStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const info = await authenticatedApiFetch<{
          callbackBaseUrl: string;
          providers: Record<string, OAuthProviderMeta>;
        }>('/api/oauth/providers', { method: 'GET' });
        setOauthProviders(info.providers);
        setCallbackBaseUrl(info.callbackBaseUrl);
      } catch {
        // Non-blocking
      }
    })();
  }, []);

  const workspaceEntries = vaultEntries.filter((e) => e.provider === 'google_workspace');
  const otherVaultEntries = vaultEntries.filter((e) => e.provider !== 'google_workspace');

  function toggleWsService(id: GoogleWorkspaceServiceId) {
    setWsServices((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  async function handleConnectNewWorkspaceAccount(e: React.FormEvent) {
    e.preventDefault();
    const chosenScopes = GOOGLE_WORKSPACE_SERVICE_OPTIONS.filter((opt) => wsServices[opt.id]).flatMap(
      (opt) => opt.scopes
    );
    if (chosenScopes.length === 0) {
      setError('Select at least one Google Workspace service to authorize.');
      return;
    }

    setWsBusy(true);
    setError(null);
    try {
      await onAddGoogleWorkspaceConnection({
        label: wsLabel.trim() || 'Google Workspace Account',
        scopes: chosenScopes,
      });
      setWsFormOpen(false);
      setWsLabel('Google Workspace Account');
      setOauthStatus('Connected Google Workspace account (session token held strictly in memory).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to connect Google Workspace account.');
    } finally {
      setWsBusy(false);
    }
  }

  async function handleReconnectEntry(entry: VaultEntry) {
    setTestingId(entry.id);
    setError(null);
    try {
      await onReconnectGoogleWorkspaceEntry(entry);
      setOauthStatus(`Refreshed in-memory Workspace session for "${entry.label}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to refresh Workspace session.');
    } finally {
      setTestingId(null);
    }
  }

  function applyEmailPreset(presetId: string) {
    setEmailPresetId(presetId);
    const preset = EMAIL_PROVIDER_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    if (preset.imapHost) setImapHost(preset.imapHost);
    setImapPort(String(preset.imapPort));
    if (preset.smtpHost) setSmtpHost(preset.smtpHost);
    setSmtpPort(String(preset.smtpPort));
    setSmtpSecure(preset.secure);
  }

  function openManualConnect(spec: {
    provider: string;
    name: string;
    category: VaultCategory;
    baseUrl: string;
    defaultModel?: string;
    helperText: string;
    initialAuthMethod?: VaultAuthMethod;
  }) {
    setConnectingSpec({
      provider: spec.provider,
      name: spec.name,
      category: spec.category,
      baseUrl: spec.baseUrl,
      defaultModel: spec.defaultModel || '',
      helperText: spec.helperText,
    });
    const nextAuth: VaultAuthMethod =
      spec.initialAuthMethod ||
      (spec.provider === 'email_account' || spec.provider === 'app_login' ? 'email_password' : 'api_key');
    setLabel(spec.name);
    setBaseUrl(spec.baseUrl);
    setDefaultModel(spec.defaultModel || '');
    setAuthMethod(nextAuth);
    setPublicNoAuth(false);
    setSecretValue('');
    setAccountHandle('');
    setLoginEmail('');
    setLoginPassword('');
    setEmailLoginUrl('');
    if (spec.provider === 'email_account') {
      setEmailAuthMode('imap_smtp');
      applyEmailPreset('gmail');
    } else if (spec.provider === 'web_http' || spec.provider === 'custom_api') {
      setEmailAuthMode('basic');
    } else {
      setEmailAuthMode('saved_only');
    }
    setError(null);
  }

  async function handleOAuthPopupLogin(provider: string) {
    setError(null);
    setOauthStatus(`Opening ${provider} sign-in window...`);
    try {
      const { url } = await authenticatedApiFetch<{ url: string }>(`/api/oauth/${provider}/url`, {
        method: 'GET',
      });
      const popup = window.open(url, `loom_oauth_${provider}`, 'width=600,height=720');
      if (!popup) {
        setOauthStatus(null);
        setError('Popups were blocked by your browser. Allow popups for this site to sign in.');
      }
    } catch (err) {
      setOauthStatus(null);
      setError(err instanceof Error ? err.message : `Unable to start ${provider} sign-in.`);
    }
  }

  async function handleSaveCredential(e: React.FormEvent) {
    e.preventDefault();
    if (!connectingSpec || saving) return;

    const isEmailLogin = authMethod === 'email_password' || connectingSpec.provider === 'email_account';
    const isImapEmail = connectingSpec.provider === 'email_account';

    if (isEmailLogin) {
      if (!loginEmail.trim() || !loginPassword.trim()) {
        setError('Please enter both your login email address and password.');
        return;
      }
    } else {
      const effectiveSecret =
        connectingSpec.provider === 'web_http' && publicNoAuth ? '__NO_AUTH_PUBLIC__' : secretValue.trim();
      if (!effectiveSecret) return;
    }

    setSaving(true);
    setError(null);
    try {
      if (isEmailLogin) {
        const effectiveMode: EmailLoginAuthMode = isImapEmail ? 'imap_smtp' : emailAuthMode;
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
            baseUrl: isImapEmail ? undefined : baseUrl.trim(),
            emailLogin: {
              email: loginEmail.trim(),
              password: loginPassword,
              authMode: effectiveMode,
              loginUrl: effectiveMode === 'json_login' && emailLoginUrl.trim() ? emailLoginUrl.trim() : undefined,
              imapHost: isImapEmail ? imapHost.trim() : undefined,
              imapPort: isImapEmail ? Number(imapPort) || 993 : undefined,
              smtpHost: isImapEmail ? smtpHost.trim() : undefined,
              smtpPort: isImapEmail ? Number(smtpPort) || 465 : undefined,
              secure: isImapEmail ? smtpSecure : undefined,
            },
          },
        });

        await onCreateVaultEntry({
          label: label.trim() || connectingSpec.name,
          provider: connectingSpec.provider,
          category: connectingSpec.category,
          authMethod: 'email_password',
          baseUrl: encrypted.normalizedBaseUrl || baseUrl.trim(),
          defaultModel: defaultModel.trim(),
          maskedPreview: encrypted.maskedPreview,
          ciphertext: encrypted.ciphertext,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          status: 'connected',
          accountHandle: encrypted.accountHandle || loginEmail.trim(),
        });

        setLoginEmail('');
        setLoginPassword('');
        setEmailLoginUrl('');
        setConnectingSpec(null);
        setOauthStatus(
          `Saved "${label.trim() || connectingSpec.name}" (${loginEmail.trim()}) encrypted in Vault for future access.`
        );
        return;
      }

      const effectiveSecret =
        connectingSpec.provider === 'web_http' && publicNoAuth ? '__NO_AUTH_PUBLIC__' : secretValue.trim();

      const encrypted = await authenticatedApiFetch<{
        ciphertext: string;
        iv: string;
        authTag: string;
        maskedPreview: string;
      }>('/api/vault/encrypt', {
        method: 'POST',
        body: {
          secret: effectiveSecret,
          baseUrl: baseUrl.trim(),
        },
      });

      await onCreateVaultEntry({
        label: label.trim() || connectingSpec.name,
        provider: connectingSpec.provider,
        category: connectingSpec.category,
        authMethod,
        baseUrl: baseUrl.trim(),
        defaultModel: defaultModel.trim(),
        maskedPreview: publicNoAuth ? 'Public endpoint (no auth)' : encrypted.maskedPreview,
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        authTag: encrypted.authTag,
        status: 'connected',
        accountHandle: accountHandle.trim() || undefined,
      });

      setSecretValue('');
      setConnectingSpec(null);
      setOauthStatus(`Saved "${label.trim() || connectingSpec.name}" encrypted in Vault.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to encrypt and save credential.');
    } finally {
      setSaving(false);
    }
  }

  async function handleTestVaultEntry(entry: VaultEntry) {
    setTestingId(entry.id);
    setError(null);
    try {
      if (entry.provider === 'google_workspace') {
        const active = activeWorkspaceConnections.find((c) => c.id === entry.id);
        if (!active?.accessToken) {
          setTestResults((prev) => ({
            ...prev,
            [entry.id]: {
              ok: false,
              latencyMs: 0,
              message: 'No active session token in memory — click Reconnect above.',
            },
          }));
          await onUpdateVaultStatus(entry.id, 'needs_reauth');
          return;
        }
        const start = Date.now();
        const checkRes = await fetch(
          `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(active.accessToken)}`
        );
        const latencyMs = Date.now() - start;
        const ok = checkRes.ok;
        setTestResults((prev) => ({
          ...prev,
          [entry.id]: {
            ok,
            latencyMs,
            message: ok ? `Session active for ${active.email}` : 'Session expired — click Reconnect.',
          },
        }));
        await onUpdateVaultStatus(entry.id, ok ? 'connected' : 'needs_reauth');
        return;
      }

      const res = await authenticatedApiFetch<{ ok: boolean; latencyMs: number; message: string }>(
        '/api/vault/test',
        {
          method: 'POST',
          body: {
            provider: entry.provider,
            category: entry.category,
            authMethod: entry.authMethod,
            baseUrl: entry.baseUrl,
            defaultModel: entry.defaultModel,
            ciphertext: entry.ciphertext,
            iv: entry.iv,
            authTag: entry.authTag,
          },
        }
      );
      setTestResults((prev) => ({ ...prev, [entry.id]: res }));
      await onUpdateVaultStatus(entry.id, res.ok ? 'connected' : 'error');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Connection test failed.';
      setTestResults((prev) => ({ ...prev, [entry.id]: { ok: false, latencyMs: 0, message: msg } }));
      await onUpdateVaultStatus(entry.id, 'error');
    } finally {
      setTestingId(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Security & Built-in Connectors Summary */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Connector &amp; Login Vault
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-2xl leading-relaxed">
              Connect LLMs, persistent Email Accounts (IMAP/SMTP), saved Email &amp; Password app logins, Google Workspace accounts, and external API tools. Vault secrets and saved passwords are encrypted server-side with AES-256-GCM bound to your account for future access.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('llm')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'llm'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              LLM Providers
            </button>
            <button
              type="button"
              onClick={() => setTab('tool')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'tool'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              External Tools &amp; Web
            </button>
            <button
              type="button"
              onClick={() => setTab('telegram')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'telegram'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Telegram Remote</span>
              {telegramRuntimeStatus?.running && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              )}
            </button>
          </div>
        </div>

        {!persistentVaultKeyConfigured && (
          <div className="px-4 py-2.5 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>
              Vault is using a session encryption key. Add <code className="font-mono">VAULT_ENCRYPTION_KEY</code> in Settings &gt; Secrets to keep encrypted credentials decryptable across server restarts.
            </span>
          </div>
        )}

        {/* Built-in Native Capabilities */}
        <div className="grid md:grid-cols-2 gap-4 pt-1">
          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Google Gemini (Optional Built-in)
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                {defaultLlmOptionId === 'builtin_gemini'
                  ? 'Currently selected manually · Not default'
                  : builtInGeminiReady
                    ? 'Optional fallback · Only used if manually selected'
                    : 'Optional · Not active'}
              </p>
            </div>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 whitespace-nowrap">
              <span>Optional</span>
            </span>
          </div>

          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <Globe className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>Web Browser &amp; HTTP Connector</span>
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                web_browse · http_request (installed)
              </p>
            </div>
            <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 whitespace-nowrap">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Installed</span>
            </span>
          </div>
        </div>
      </div>

      {/* Multi-Account Google Workspace Connections */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Google Workspace Connections
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Connect multiple Google accounts across Drive, Gmail, Calendar, Docs, and Sheets. Access tokens remain strictly in memory for your active session.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setWsFormOpen((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Add Google Workspace Connection</span>
          </button>
        </div>

        {wsFormOpen && (
          <form
            onSubmit={handleConnectNewWorkspaceAccount}
            className="p-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-4"
          >
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Authorize Another Google Workspace Account
              </p>
              <button
                type="button"
                onClick={() => setWsFormOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                aria-label="Close Workspace connection form"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Connection Label
              </label>
              <input
                type="text"
                required
                maxLength={100}
                value={wsLabel}
                onChange={(e) => setWsLabel(e.target.value)}
                placeholder="e.g. Work Google Workspace, Team Drive, Client Account"
                className="w-full max-w-md h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Workspace Services to Grant
              </p>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {GOOGLE_WORKSPACE_SERVICE_OPTIONS.map((svc) => (
                  <label
                    key={svc.id}
                    className="flex items-start gap-2.5 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={wsServices[svc.id]}
                      onChange={() => toggleWsService(svc.id)}
                      className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span className="space-y-0.5">
                      <span className="block text-xs font-medium text-slate-900 dark:text-slate-100">
                        {svc.label}
                      </span>
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                        {svc.description}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setWsFormOpen(false)}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={wsBusy}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>{wsBusy ? 'Authorizing...' : 'Choose Google Account & Connect'}</span>
              </button>
            </div>
          </form>
        )}

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {/* Primary Signed-In Google Account */}
          <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Primary Google Session ({primaryEmail || 'Owner'})
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {driveConnected
                  ? 'Active in memory · Drive, Gmail, Calendar, Docs, Sheets'
                  : 'Primary session token cleared on reload — click Connect to re-authorize'}
              </p>
            </div>
            {driveConnected ? (
              <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 whitespace-nowrap">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Session active</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={onReconnectDrive}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Connect Primary Workspace
              </button>
            )}
          </div>

          {/* Additional Saved Google Workspace Connections */}
          {workspaceEntries.map((entry) => {
            const liveConn = activeWorkspaceConnections.find((c) => c.id === entry.id);
            const isActiveInMemory = Boolean(liveConn?.accessToken);
            const testRes = testResults[entry.id];
            return (
              <div
                key={entry.id}
                className="px-5 py-4 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="space-y-0.5">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {entry.label}{' '}
                    {entry.accountHandle && (
                      <span className="font-mono text-xs font-normal text-slate-500 dark:text-slate-400">
                        ({entry.accountHandle})
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {summarizeWorkspaceScopes(entry.scopes)} ·{' '}
                    <span
                      className={
                        isActiveInMemory
                          ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                          : 'text-amber-700 dark:text-amber-400 font-medium'
                      }
                    >
                      {isActiveInMemory
                        ? 'Active in memory (~1h Google session)'
                        : 'Saved · Click Reconnect after browser reload'}
                    </span>
                  </p>
                  {testRes && (
                    <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {testRes.message} {testRes.latencyMs > 0 ? `(${testRes.latencyMs} ms)` : ''}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleReconnectEntry(entry)}
                    disabled={testingId === entry.id}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3 h-3 ${testingId === entry.id ? 'animate-spin' : ''}`} />
                    <span>{isActiveInMemory ? 'Refresh' : 'Reconnect'}</span>
                  </button>
                  {isActiveInMemory && (
                    <button
                      type="button"
                      onClick={() => void handleTestVaultEntry(entry)}
                      disabled={testingId === entry.id}
                      className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      Verify
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onRequestDeleteVaultEntry(entry)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                    aria-label={`Remove ${entry.label}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {oauthStatus && (
        <div className="px-4 py-3 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-800 dark:text-emerald-300">
          {oauthStatus}
        </div>
      )}

      {error && (
        <div className="px-4 py-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Manual / Token / Email Login Credential Form */}
      {connectingSpec && (
        <form
          onSubmit={handleSaveCredential}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Connect {connectingSpec.name}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {connectingSpec.helperText}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setConnectingSpec(null)}
              className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
              aria-label="Close connector form"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Connection Label
              </label>
              <input
                type="text"
                required
                maxLength={100}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder={
                  connectingSpec.provider === 'email_account'
                    ? 'e.g. Work Email, Sales Inbox'
                    : 'e.g. CRM Portal, Staging App'
                }
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Credential Type
              </label>
              <select
                value={connectingSpec.provider === 'email_account' ? 'email_password' : authMethod}
                disabled={connectingSpec.provider === 'email_account'}
                onChange={(e) => setAuthMethod(e.target.value as VaultAuthMethod)}
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-70"
              >
                {connectingSpec.category === 'tool' && (
                  <option value="email_password">Email &amp; Password Login (Saved)</option>
                )}
                <option value="api_key">API Key / Personal Access Token</option>
                <option value="session_token">Account Session / Bearer Token</option>
                <option value="webhook">Webhook Secret / Token</option>
              </select>
            </div>
          </div>

          {connectingSpec.provider === 'email_account' ? (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Email Provider Preset
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {EMAIL_PROVIDER_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyEmailPreset(preset.id)}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                        emailPresetId === preset.id
                          ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-500'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                {(() => {
                  const activePreset = EMAIL_PROVIDER_PRESETS.find((p) => p.id === emailPresetId);
                  return activePreset ? (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {activePreset.hint}
                    </p>
                  ) : null;
                })()}
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Email Address
                  </label>
                  <input
                    type="email"
                    required
                    maxLength={120}
                    autoComplete="username"
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Password / App Password (Encrypted AES-256-GCM)
                  </label>
                  <input
                    type="password"
                    required
                    autoComplete="new-password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Enter email password or 16-char app password"
                    className="w-full h-9 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-4 gap-3">
                <div className="sm:col-span-3 space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    IMAP Server Host (for reading &amp; searching inbox)
                  </label>
                  <input
                    type="text"
                    required
                    value={imapHost}
                    onChange={(e) => setImapHost(e.target.value)}
                    placeholder="imap.gmail.com"
                    className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    IMAP Port
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={imapPort}
                    onChange={(e) => setImapPort(e.target.value)}
                    className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-4 gap-3">
                <div className="sm:col-span-3 space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    SMTP Server Host (optional, for sending emails)
                  </label>
                  <input
                    type="text"
                    value={smtpHost}
                    onChange={(e) => setSmtpHost(e.target.value)}
                    placeholder="smtp.gmail.com"
                    className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    SMTP Port
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={smtpPort}
                    onChange={(e) => {
                      setSmtpPort(e.target.value);
                      setSmtpSecure(Number(e.target.value) === 465);
                    }}
                    className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>
            </>
          ) : authMethod === 'email_password' ? (
            <>
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    App / Service HTTPS URL
                  </label>
                  <input
                    type="url"
                    required
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="https://app.example.com"
                    className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    How Loom Uses This Login
                  </label>
                  <select
                    value={emailAuthMode}
                    onChange={(e) => setEmailAuthMode(e.target.value as EmailLoginAuthMode)}
                    className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="saved_only">Saved Login Credentials (for future access)</option>
                    <option value="basic">HTTP Basic Auth (email:password header)</option>
                    <option value="json_login">JSON Login Endpoint (POST email &amp; password)</option>
                  </select>
                </div>
              </div>

              {emailAuthMode === 'json_login' && (
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Login API Endpoint (same HTTPS domain, optional if same as URL above)
                  </label>
                  <input
                    type="url"
                    value={emailLoginUrl}
                    onChange={(e) => setEmailLoginUrl(e.target.value)}
                    placeholder="https://app.example.com/api/auth/login"
                    className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Login Email Address
                  </label>
                  <input
                    type="email"
                    required
                    maxLength={120}
                    autoComplete="username"
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Password (Encrypted server-side with AES-256-GCM)
                  </label>
                  <input
                    type="password"
                    required
                    autoComplete="new-password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Enter account password..."
                    className="w-full h-9 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    HTTPS Base Endpoint
                  </label>
                  <input
                    type="url"
                    required
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="https://api.example.com/v1"
                    className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>

                {connectingSpec.category === 'llm' ? (
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Default Model
                    </label>
                    <input
                      type="text"
                      required
                      value={defaultModel}
                      onChange={(e) => setDefaultModel(e.target.value)}
                      placeholder="deepseek-chat"
                      className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                ) : (
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Account Email / Handle (optional)
                    </label>
                    <input
                      type="text"
                      value={accountHandle}
                      onChange={(e) => setAccountHandle(e.target.value)}
                      placeholder="you@company.com or @org"
                      className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                )}
              </div>

              {connectingSpec.provider === 'web_http' && (
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={publicNoAuth}
                    onChange={(e) => setPublicNoAuth(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Public HTTPS endpoint (no authentication token required)</span>
                </label>
              )}

              {!publicNoAuth && (
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    {connectingSpec.provider === 'brave_search'
                      ? 'Brave Search Subscription Token (sent as X-Subscription-Token, encrypted AES-256-GCM)'
                      : 'API Key or Token (Encrypted server-side with AES-256-GCM)'}
                  </label>
                  <input
                    type="password"
                    required={!publicNoAuth}
                    autoComplete="off"
                    value={secretValue}
                    onChange={(e) => setSecretValue(e.target.value)}
                    placeholder={
                      connectingSpec.provider === 'brave_search'
                        ? 'Paste your Brave Search X-Subscription-Token...'
                        : 'Paste key or bearer token...'
                    }
                    className="w-full h-9 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              )}
            </>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setConnectingSpec(null)}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>
                {saving
                  ? 'Encrypting...'
                  : authMethod === 'email_password' || connectingSpec.provider === 'email_account'
                    ? 'Save Encrypted Email Login'
                    : 'Encrypt & Save to Vault'}
              </span>
            </button>
          </div>
        </form>
      )}

      {tab === 'telegram' ? (
        <TelegramBridgePanel
          bridge={telegramBridge}
          vaultEntry={
            telegramBridge
              ? vaultEntries.find((v) => v.id === telegramBridge.vaultEntryId) || null
              : null
          }
          runtimeStatus={telegramRuntimeStatus}
          autoResumeError={telegramAutoResumeError}
          agents={agents}
          onLinkNewBot={onLinkTelegramBot}
          onUpdateBotToken={onUpdateTelegramBotToken}
          onStartBridge={onStartTelegramBridge}
          onStopBridge={onStopTelegramBridge}
          onUpdateBridgeSettings={onUpdateTelegramBridge}
          onRotatePairingCode={onRotateTelegramPairingCode}
          onRequestUnlinkBridge={onRequestUnlinkTelegramBridge}
        />
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {tab === 'llm' ? 'Add an LLM Provider' : 'Add an External Tool or HTTP Connector'}
            </h3>
            {callbackBaseUrl && tab === 'tool' && (
              <span className="text-[11px] font-mono text-slate-400 truncate max-w-md">
                OAuth Callback Base: {callbackBaseUrl}
              </span>
            )}
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {(tab === 'llm' ? LLM_PROVIDER_CATALOG : TOOL_CONNECTOR_CATALOG).map((item) => {
              const oauthMeta = oauthProviders[item.provider];
              const canOneClickOAuth = item.supportsOAuthLogin && (item.provider === 'openrouter' || oauthMeta?.oauthReady);
              const supportsEmail = 'supportsEmailLogin' in item && Boolean(item.supportsEmailLogin);
              const isEmailPrimary = item.provider === 'email_account' || item.provider === 'app_login';
              return (
                <div
                  key={item.provider}
                  className="px-5 py-4 flex flex-wrap items-center justify-between gap-4"
                >
                  <div className="space-y-0.5 max-w-xl">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {item.name}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{item.helperText}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {item.supportsOAuthLogin && (
                      <button
                        type="button"
                        onClick={() => void handleOAuthPopupLogin(item.provider)}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                          canOneClickOAuth
                            ? 'bg-blue-600 text-white hover:bg-blue-700'
                            : 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Sign in with Account</span>
                      </button>
                    )}

                    {supportsEmail && (
                      <button
                        type="button"
                        onClick={() =>
                          openManualConnect({
                            provider: item.provider,
                            name: item.name,
                            category: item.category,
                            baseUrl: item.baseUrl,
                            defaultModel: 'defaultModel' in item ? String(item.defaultModel || '') : '',
                            helperText: item.helperText,
                            initialAuthMethod: 'email_password',
                          })
                        }
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                          isEmailPrimary
                            ? 'bg-blue-600 text-white hover:bg-blue-700'
                            : 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Mail className="w-3.5 h-3.5" />
                        <span>{isEmailPrimary ? 'Save Email Login' : 'Email Login'}</span>
                      </button>
                    )}

                    {!isEmailPrimary && (
                      <button
                        type="button"
                        onClick={() =>
                          openManualConnect({
                            provider: item.provider,
                            name: item.name,
                            category: item.category,
                            baseUrl: item.baseUrl,
                            defaultModel: 'defaultModel' in item ? String(item.defaultModel || '') : '',
                            helperText: item.helperText,
                            initialAuthMethod: 'api_key',
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{item.provider === 'web_http' ? 'Add HTTP Preset' : 'API Key / Token'}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Stored Encrypted Vault Entries (LLMs & External API Tools) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-slate-500" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Saved Vault Credentials &amp; HTTP Presets
            </h3>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {otherVaultEntries.length} stored
          </span>
        </div>

        {otherVaultEntries.length === 0 ? (
          <div className="p-8 text-center space-y-1.5">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              No custom providers or external API credentials stored yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Connect OpenRouter, DeepSeek, OpenAI, Anthropic, Groq, or xAI above to set your default LLM provider.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                  <th className="py-2.5 px-5 font-medium">Connector</th>
                  <th className="py-2.5 px-4 font-medium">Auth Method</th>
                  <th className="py-2.5 px-4 font-medium">Encrypted Preview</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {otherVaultEntries.map((entry) => {
                  const testRes = testResults[entry.id];
                  const isRotatingThis = rotatingEntryId === entry.id;
                  return (
                    <tr key={entry.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 align-top">
                      <td className="py-3 px-5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-medium text-slate-900 dark:text-slate-100">
                            {entry.label}
                          </p>
                          {entry.category === 'llm' && defaultLlmOptionId === entry.id && (
                            <span className="px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide rounded bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                              Default
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] font-mono text-slate-500">
                          {entry.category} · {entry.defaultModel || entry.baseUrl}
                        </p>
                        {isRotatingThis && (
                          entry.authMethod === 'email_password' || entry.provider === 'email_account' ? (
                            <form
                              onSubmit={async (e) => {
                                e.preventDefault();
                                if (!rotatingEmailInput.trim() || !rotatingPasswordInput.trim() || rotatingBusy) return;
                                setRotatingBusy(true);
                                setError(null);
                                try {
                                  const isImap = entry.provider === 'email_account';
                                  await onRotateVaultEntryEmailLogin(entry, {
                                    email: rotatingEmailInput.trim(),
                                    password: rotatingPasswordInput,
                                    authMode: isImap ? 'imap_smtp' : rotatingEmailMode,
                                    imapHost: isImap ? rotatingImapHost.trim() : undefined,
                                    imapPort: isImap ? Number(rotatingImapPort) || 993 : undefined,
                                    smtpHost: isImap ? rotatingSmtpHost.trim() : undefined,
                                    smtpPort: isImap ? Number(rotatingSmtpPort) || 465 : undefined,
                                    secure: isImap ? (Number(rotatingSmtpPort) || 465) === 465 : undefined,
                                  });
                                  setRotatingEntryId(null);
                                  setRotatingEmailInput('');
                                  setRotatingPasswordInput('');
                                  setTestResults((prev) => ({
                                    ...prev,
                                    [entry.id]: {
                                      ok: true,
                                      message: 'Saved email login with persistent encryption',
                                      latencyMs: 0,
                                    },
                                  }));
                                } catch (err) {
                                  setError(
                                    err instanceof Error ? err.message : 'Unable to update email login.'
                                  );
                                } finally {
                                  setRotatingBusy(false);
                                }
                              }}
                              className="mt-2.5 space-y-2 max-w-md"
                            >
                              <div className="flex flex-wrap gap-2">
                                <input
                                  type="email"
                                  required
                                  autoComplete="username"
                                  value={rotatingEmailInput}
                                  onChange={(e) => setRotatingEmailInput(e.target.value)}
                                  placeholder="Login email address..."
                                  className="w-52 h-8 px-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                                />
                                <input
                                  type="password"
                                  required
                                  autoComplete="new-password"
                                  value={rotatingPasswordInput}
                                  onChange={(e) => setRotatingPasswordInput(e.target.value)}
                                  placeholder="New password / app password..."
                                  className="w-52 h-8 px-2.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                                />
                              </div>
                              {entry.provider === 'email_account' && (
                                <div className="flex flex-wrap gap-2">
                                  <input
                                    type="text"
                                    required
                                    value={rotatingImapHost}
                                    onChange={(e) => setRotatingImapHost(e.target.value)}
                                    placeholder="IMAP host (e.g. imap.gmail.com)"
                                    className="w-44 h-8 px-2.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                                  />
                                  <input
                                    type="number"
                                    value={rotatingImapPort}
                                    onChange={(e) => setRotatingImapPort(e.target.value)}
                                    placeholder="993"
                                    className="w-16 h-8 px-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                                  />
                                  <input
                                    type="text"
                                    value={rotatingSmtpHost}
                                    onChange={(e) => setRotatingSmtpHost(e.target.value)}
                                    placeholder="SMTP host"
                                    className="w-44 h-8 px-2.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                                  />
                                  <input
                                    type="number"
                                    value={rotatingSmtpPort}
                                    onChange={(e) => setRotatingSmtpPort(e.target.value)}
                                    placeholder="465"
                                    className="w-16 h-8 px-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                                  />
                                </div>
                              )}
                              <div className="flex items-center gap-2">
                                <button
                                  type="submit"
                                  disabled={rotatingBusy || !rotatingEmailInput.trim() || !rotatingPasswordInput.trim()}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
                                >
                                  <Lock className="w-3 h-3" />
                                  <span>{rotatingBusy ? 'Saving...' : 'Save Login'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRotatingEntryId(null);
                                    setRotatingEmailInput('');
                                    setRotatingPasswordInput('');
                                  }}
                                  className="px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700"
                                >
                                  Cancel
                                </button>
                              </div>
                            </form>
                          ) : (
                            <form
                              onSubmit={async (e) => {
                                e.preventDefault();
                                if (!rotatingSecretInput.trim() || rotatingBusy) return;
                                setRotatingBusy(true);
                                setError(null);
                                try {
                                  await onRotateVaultEntrySecret(entry, rotatingSecretInput.trim());
                                  setRotatingEntryId(null);
                                  setRotatingSecretInput('');
                                  setTestResults((prev) => ({
                                    ...prev,
                                    [entry.id]: {
                                      ok: true,
                                      message: 'Saved with persistent encryption',
                                      latencyMs: 0,
                                    },
                                  }));
                                } catch (err) {
                                  setError(
                                    err instanceof Error ? err.message : 'Unable to update credential.'
                                  );
                                } finally {
                                  setRotatingBusy(false);
                                }
                              }}
                              className="mt-2.5 flex flex-wrap items-center gap-2"
                            >
                              <input
                                type="password"
                                required
                                autoComplete="off"
                                value={rotatingSecretInput}
                                onChange={(e) => setRotatingSecretInput(e.target.value)}
                                placeholder="Paste API key or token to save persistently..."
                                className="w-64 h-8 px-2.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                              />
                              <button
                                type="submit"
                                disabled={rotatingBusy || !rotatingSecretInput.trim()}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
                              >
                                <Lock className="w-3 h-3" />
                                <span>{rotatingBusy ? 'Saving...' : 'Save Key'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRotatingEntryId(null);
                                  setRotatingSecretInput('');
                                }}
                                className="px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700"
                              >
                                Cancel
                              </button>
                            </form>
                          )
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                        {entry.provider === 'email_account'
                          ? `Email IMAP/SMTP${entry.accountHandle ? ` (${entry.accountHandle})` : ''}`
                          : entry.authMethod === 'email_password'
                            ? `Email Login${entry.accountHandle ? ` (${entry.accountHandle})` : ''}`
                            : entry.authMethod === 'oauth_login'
                              ? `Account Login${entry.accountHandle ? ` (${entry.accountHandle})` : ''}`
                              : entry.authMethod.replace('_', ' ')}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-500 dark:text-slate-400">
                        {entry.maskedPreview}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`font-medium ${
                            entry.status === 'connected'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {entry.status === 'connected' ? 'Verified' : 'Attention needed'}
                        </span>
                        {testRes && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                            {testRes.message} {testRes.latencyMs > 0 ? `(${testRes.latencyMs} ms)` : ''}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap space-x-2">
                        {entry.category === 'llm' && defaultLlmOptionId !== entry.id && (
                          <button
                            type="button"
                            onClick={() => onSetDefaultLlm(entry.id, entry.defaultModel || 'default')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 bg-blue-50/70 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-950/70"
                          >
                            <span>Set Default</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (rotatingEntryId === entry.id) {
                              setRotatingEntryId(null);
                              return;
                            }
                            setRotatingEntryId(entry.id);
                            setRotatingSecretInput('');
                            setRotatingEmailInput(entry.accountHandle || '');
                            setRotatingPasswordInput('');
                            setRotatingEmailMode(
                              entry.provider === 'email_account'
                                ? 'imap_smtp'
                                : entry.provider === 'web_http' || entry.provider === 'custom_api'
                                  ? 'basic'
                                  : 'saved_only'
                            );
                            if (entry.provider === 'email_account') {
                              const match = entry.baseUrl.match(/^(?:imaps?|smtps?):\/\/([^:]+)(?::(\d+))?/i);
                              setRotatingImapHost(match?.[1] || 'imap.gmail.com');
                              setRotatingImapPort(match?.[2] || '993');
                              setRotatingSmtpHost(
                                match?.[1]?.replace(/^imap\./i, 'smtp.') || 'smtp.gmail.com'
                              );
                              setRotatingSmtpPort('465');
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          {entry.authMethod === 'email_password' ? (
                            <Mail className="w-3 h-3" />
                          ) : (
                            <KeyRound className="w-3 h-3" />
                          )}
                          <span>{entry.authMethod === 'email_password' ? 'Update Login' : 'Update Key'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleTestVaultEntry(entry)}
                          disabled={testingId === entry.id}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${testingId === entry.id ? 'animate-spin' : ''}`}
                          />
                          <span>Test</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onRequestDeleteVaultEntry(entry)}
                          className="inline-flex items-center p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                          aria-label="Delete vault entry"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
