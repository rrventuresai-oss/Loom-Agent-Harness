import { CheckCircle2, ExternalLink, KeyRound, Lock, Plus, RefreshCw, ShieldAlert, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { authenticatedApiFetch } from '../lib/apiClient';
import {
  LLM_PROVIDER_CATALOG,
  TOOL_CONNECTOR_CATALOG,
  type VaultAuthMethod,
  type VaultCategory,
  type VaultEntry,
  type VaultStatus,
} from '../types/loom';

interface VaultViewProps {
  vaultEntries: VaultEntry[];
  builtInGeminiReady: boolean;
  persistentVaultKeyConfigured: boolean;
  driveConnected: boolean;
  onReconnectDrive: () => void;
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
  }) => Promise<string>;
  onUpdateVaultStatus: (entryId: string, status: VaultStatus) => Promise<void>;
  onRequestDeleteVaultEntry: (entry: VaultEntry) => void;
}

interface OAuthProviderMeta {
  oauthReady: boolean;
  mode?: string;
  callbackUrl?: string;
  note?: string;
}

export function VaultView({
  vaultEntries,
  builtInGeminiReady,
  persistentVaultKeyConfigured,
  driveConnected,
  onReconnectDrive,
  onCreateVaultEntry,
  onUpdateVaultStatus,
  onRequestDeleteVaultEntry,
}: VaultViewProps) {
  const [tab, setTab] = useState<'llm' | 'tool'>('llm');
  const [oauthProviders, setOauthProviders] = useState<Record<string, OAuthProviderMeta>>({});
  const [callbackBaseUrl, setCallbackBaseUrl] = useState('');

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
  const [secretValue, setSecretValue] = useState('');
  const [accountHandle, setAccountHandle] = useState('');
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

  function openManualConnect(spec: {
    provider: string;
    name: string;
    category: VaultCategory;
    baseUrl: string;
    defaultModel?: string;
    helperText: string;
  }) {
    setConnectingSpec({
      provider: spec.provider,
      name: spec.name,
      category: spec.category,
      baseUrl: spec.baseUrl,
      defaultModel: spec.defaultModel || '',
      helperText: spec.helperText,
    });
    setLabel(spec.name);
    setBaseUrl(spec.baseUrl);
    setDefaultModel(spec.defaultModel || '');
    setAuthMethod('api_key');
    setSecretValue('');
    setAccountHandle('');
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
    if (!connectingSpec || !secretValue.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      const encrypted = await authenticatedApiFetch<{
        ciphertext: string;
        iv: string;
        authTag: string;
        maskedPreview: string;
      }>('/api/vault/encrypt', {
        method: 'POST',
        body: {
          secret: secretValue.trim(),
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
        maskedPreview: encrypted.maskedPreview,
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
      const res = await authenticatedApiFetch<{ ok: boolean; latencyMs: number; message: string }>(
        '/api/vault/test',
        {
          method: 'POST',
          body: {
            provider: entry.provider,
            category: entry.category,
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
              Connect LLMs and external tools via one-click account login or encrypted credentials. Secrets are encrypted server-side with AES-256-GCM bound to your Firebase user ID before storing in Firestore; plaintext values never return to the browser.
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
              External Tools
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

        {/* Built-in Native Connections */}
        <div className="grid md:grid-cols-2 gap-4 pt-1">
          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Google Gemini (Built-in Engine)
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                gemini-4-hydrogen · {builtInGeminiReady ? 'Active server-side' : 'Configure secret'}
              </p>
            </div>
            <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 whitespace-nowrap">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Ready</span>
            </span>
          </div>

          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Google Drive Workspace
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {driveConnected
                  ? 'Connected via Google Sign-In (drive.file scope)'
                  : 'Re-authenticate with Google to enable Drive read/write'}
              </p>
            </div>
            {driveConnected ? (
              <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 whitespace-nowrap">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Connected</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={onReconnectDrive}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Connect Drive
              </button>
            )}
          </div>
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

      {/* Manual / Token Credential Form */}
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
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Credential Type
              </label>
              <select
                value={authMethod}
                onChange={(e) => setAuthMethod(e.target.value as VaultAuthMethod)}
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="api_key">API Key / Personal Access Token</option>
                <option value="session_token">Account Session / Bearer Token</option>
                <option value="webhook">Webhook Secret / Token</option>
              </select>
            </div>
          </div>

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
                placeholder="https://api.deepseek.com/v1"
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
                  Account Handle / Workspace Note (optional)
                </label>
                <input
                  type="text"
                  value={accountHandle}
                  onChange={(e) => setAccountHandle(e.target.value)}
                  placeholder="@engineering-org"
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            )}
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
              API Key or Token (Encrypted server-side with AES-256-GCM)
            </label>
            <input
              type="password"
              required
              autoComplete="off"
              value={secretValue}
              onChange={(e) => setSecretValue(e.target.value)}
              placeholder="Paste key or bearer token..."
              className="w-full h-9 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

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
              <span>{saving ? 'Encrypting...' : 'Encrypt & Save to Vault'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Connector Catalog */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {tab === 'llm' ? 'Add an LLM Provider' : 'Add an External Tool Connector'}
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

                <div className="flex items-center gap-2 shrink-0">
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

                  <button
                    type="button"
                    onClick={() =>
                      openManualConnect({
                        provider: item.provider,
                        name: item.name,
                        category: item.category,
                        baseUrl: item.baseUrl,
                        defaultModel: 'defaultModel' in item ? item.defaultModel : '',
                        helperText: item.helperText,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>API Key / Token</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Stored Encrypted Vault Entries */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-slate-500" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Saved Vault Connections
            </h3>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {vaultEntries.length} encrypted
          </span>
        </div>

        {vaultEntries.length === 0 ? (
          <div className="p-8 text-center space-y-1.5">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              No custom providers or external tools stored yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Built-in Gemini works immediately. Sign in with OpenRouter or save a DeepSeek, OpenAI, Claude, or GitHub token above.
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
                {vaultEntries.map((entry) => {
                  const testRes = testResults[entry.id];
                  return (
                    <tr key={entry.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-5">
                        <p className="font-medium text-slate-900 dark:text-slate-100">
                          {entry.label}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500">
                          {entry.category} · {entry.defaultModel || entry.baseUrl}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                        {entry.authMethod === 'oauth_login'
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
