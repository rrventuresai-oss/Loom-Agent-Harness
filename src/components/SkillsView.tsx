import { Play, Plus, RefreshCw, Save, Search, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { authenticatedApiFetch } from '../lib/apiClient';
import type { LlmProviderOption, SkillItem, SkillKind, VaultEntry } from '../types/loom';
import { sanitizeSlug } from '../types/loom';

interface SkillsViewProps {
  skills: SkillItem[];
  vaultEntries: VaultEntry[];
  activeProviderOption: LlmProviderOption | null;
  selectedModel: string;
  onCreateSkill: (input: {
    name: string;
    slug?: string;
    description: string;
    kind: SkillKind;
    implementation: string;
    inputParams: string[];
    createdBy: 'agent' | 'user';
    connectorId?: string;
  }) => Promise<string>;
  onUpdateSkill: (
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
  ) => Promise<void>;
  onToggleEnabled: (skillId: string, enabled: boolean) => Promise<void>;
  onDeleteSkill: (skillId: string) => Promise<void>;
}

export function SkillsView({
  skills,
  vaultEntries,
  activeProviderOption,
  selectedModel,
  onCreateSkill,
  onUpdateSkill,
  onToggleEnabled,
  onDeleteSkill,
}: SkillsViewProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'agent' | SkillKind>('all');
  const [selectedId, setSelectedId] = useState<string | null>(skills[0]?.id ?? null);
  const [creating, setCreating] = useState(false);

  // Form fields
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [kind, setKind] = useState<SkillKind>('prompt_template');
  const [implementation, setImplementation] = useState('');
  const [paramsText, setParamsText] = useState('input');
  const [connectorId, setConnectorId] = useState('');

  // Test & Self-Improve states
  const [testInputJson, setTestInputJson] = useState('{\n  "input": "Sample payload"\n}');
  const [testOutput, setTestOutput] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [improveGoal, setImproveGoal] = useState('');
  const [improving, setImproving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const toolConnectors = vaultEntries.filter((v) => v.category === 'tool');

  const filtered = skills.filter((s) => {
    if (filter === 'agent' && s.createdBy !== 'agent') return false;
    if (filter !== 'all' && filter !== 'agent' && s.kind !== filter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      s.name.toLowerCase().includes(q) ||
      s.slug.toLowerCase().includes(q) ||
      s.description.toLowerCase().includes(q)
    );
  });

  const selectedSkill = skills.find((s) => s.id === selectedId) ?? filtered[0] ?? null;

  function openNewSkillForm() {
    setCreating(true);
    setName('');
    setSlug('');
    setDescription('');
    setKind('prompt_template');
    setImplementation('Analyze {{input}} and return a crisp bulleted summary with clear next actions.');
    setParamsText('input');
    setConnectorId('');
    setError(null);
    setNotice(null);
  }

  async function handleSaveNewSkill(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !implementation.trim()) return;
    setError(null);
    try {
      const inputParams = paramsText
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
      const id = await onCreateSkill({
        name,
        slug: sanitizeSlug(slug || name),
        description: description || `Reusable ${kind} skill`,
        kind,
        implementation,
        inputParams,
        createdBy: 'user',
        connectorId: kind === 'connector_action' ? connectorId || undefined : undefined,
      });
      setSelectedId(id);
      setCreating(false);
      setNotice('Skill created and registered with the agent harness.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create skill.');
    }
  }

  async function handleTestSkill() {
    if (!selectedSkill || testing) return;
    setTesting(true);
    setError(null);
    setTestOutput(null);
    try {
      let parsed: Record<string, unknown> = {};
      if (testInputJson.trim()) {
        parsed = JSON.parse(testInputJson) as Record<string, unknown>;
      }
      if (selectedSkill.kind === 'prompt_template' && !activeProviderOption) {
        throw new Error(
          'No LLM provider selected. Connect an LLM provider in Vault or select one in the Console toolbar first.'
        );
      }
      const res = await authenticatedApiFetch<{ output: string; durationMs: number }>(
        '/api/skills/test',
        {
          method: 'POST',
          body: {
            skill: selectedSkill,
            inputs: parsed,
            provider: activeProviderOption?.provider || '',
            model: selectedModel,
            vaultLlm: activeProviderOption?.vaultEntry
              ? {
                  baseUrl: activeProviderOption.vaultEntry.baseUrl,
                  ciphertext: activeProviderOption.vaultEntry.ciphertext,
                  iv: activeProviderOption.vaultEntry.iv,
                  authTag: activeProviderOption.vaultEntry.authTag,
                }
              : undefined,
            connectors: toolConnectors,
          },
        }
      );
      setTestOutput(`${res.output}\n\n— Executed in ${res.durationMs} ms`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Skill test failed.');
    } finally {
      setTesting(false);
    }
  }

  async function handleSelfImproveSkill() {
    if (!selectedSkill || improving) return;
    setImproving(true);
    setError(null);
    setNotice(null);
    try {
      if (!activeProviderOption) {
        throw new Error(
          'No LLM provider selected. Connect an LLM provider in Vault or select one in the Console toolbar first.'
        );
      }
      const upgraded = await authenticatedApiFetch<{
        description: string;
        implementation: string;
        inputParams: string[];
        improvementNotes: string;
      }>('/api/skills/improve', {
        method: 'POST',
        body: {
          skill: selectedSkill,
          goal: improveGoal.trim() || undefined,
          provider: activeProviderOption.provider,
          model: selectedModel,
          vaultLlm: activeProviderOption.vaultEntry
            ? {
                baseUrl: activeProviderOption.vaultEntry.baseUrl,
                ciphertext: activeProviderOption.vaultEntry.ciphertext,
                iv: activeProviderOption.vaultEntry.iv,
                authTag: activeProviderOption.vaultEntry.authTag,
              }
            : undefined,
        },
      });

      await onUpdateSkill(selectedSkill.id, {
        name: selectedSkill.name,
        slug: selectedSkill.slug,
        description: upgraded.description,
        kind: selectedSkill.kind,
        implementation: upgraded.implementation,
        inputParams: upgraded.inputParams,
        version: selectedSkill.version + 1,
        connectorId: selectedSkill.connectorId,
        improvementNotes: upgraded.improvementNotes,
      });
      setImproveGoal('');
      setNotice(`Skill upgraded to v${selectedSkill.version + 1}: ${upgraded.improvementNotes}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Autonomous skill improvement failed.');
    } finally {
      setImproving(false);
    }
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
      {/* Left Directory */}
      <div className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Skill Forge
            </h2>
            <button
              type="button"
              onClick={openNewSkillForm}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Skill</span>
            </button>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search skills by name or slug..."
              className="w-full h-9 pl-8 pr-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-lg overflow-x-auto">
            {(
              [
                ['all', 'All'],
                ['agent', 'Agent-Built'],
                ['prompt_template', 'Prompt'],
                ['js_transform', 'JS Sandbox'],
                ['connector_action', 'Connector'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setFilter(val)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  filter === val
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800 flex-1 overflow-y-auto max-h-[620px]">
          {filtered.length === 0 ? (
            <div className="p-6 text-center space-y-2">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                No matching skills yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Ask the agent in Agent Console to build a skill for you, or author one directly here.
              </p>
            </div>
          ) : (
            filtered.map((sk) => {
              const active = !creating && selectedSkill?.id === sk.id;
              return (
                <div
                  key={sk.id}
                  className={`px-5 py-3.5 transition-colors ${
                    active ? 'bg-slate-100 dark:bg-slate-800/80' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(sk.id);
                        setCreating(false);
                        setTestOutput(null);
                        setError(null);
                        setNotice(null);
                        const sample: Record<string, string> = {};
                        for (const p of sk.inputParams) sample[p] = `example_${p}`;
                        if (Object.keys(sample).length === 0) sample.input = 'Sample input';
                        setTestInputJson(JSON.stringify(sample, null, 2));
                      }}
                      className="text-left flex-1 min-w-0 space-y-1"
                    >
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {sk.name}
                        </p>
                        <span className="text-xs font-mono tabular-nums text-slate-500">
                          v{sk.version}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                        {sk.description}
                      </p>
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                        <span>{sk.slug}</span>
                        <span aria-hidden="true">·</span>
                        <span>{sk.createdBy === 'agent' ? 'Agent-authored' : 'User-authored'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{sk.usageCount} runs</span>
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void onToggleEnabled(sk.id, !sk.enabled)}
                        className={`px-2 py-1 text-[11px] font-medium rounded border transition-colors ${
                          sk.enabled
                            ? 'border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400'
                            : 'border-slate-300 dark:border-slate-700 text-slate-500'
                        }`}
                      >
                        {sk.enabled ? 'Enabled' : 'Paused'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteSkill(sk.id)}
                        className="p-1.5 text-slate-400 hover:text-red-600"
                        aria-label="Delete skill"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Right Inspector / Author / Self-Improve */}
      <div className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
        {creating ? (
          <form onSubmit={handleSaveNewSkill} className="space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Author New Reusable Skill
              </h3>
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
              >
                Cancel
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Name</label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (!slug) setSlug(sanitizeSlug(e.target.value));
                  }}
                  placeholder="Executive Decision Matrix"
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Tool Slug (snake_case)
                </label>
                <input
                  type="text"
                  required
                  maxLength={64}
                  value={slug}
                  onChange={(e) => setSlug(sanitizeSlug(e.target.value))}
                  placeholder="decision_matrix"
                  className="w-full h-9 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Execution Kind
                </label>
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value as SkillKind)}
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="prompt_template">Prompt Template (LLM sub-call)</option>
                  <option value="js_transform">JavaScript Transform (Sandboxed VM)</option>
                  <option value="connector_action">Vault Connector HTTP Action</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Input Parameters (comma-separated)
                </label>
                <input
                  type="text"
                  value={paramsText}
                  onChange={(e) => setParamsText(e.target.value)}
                  placeholder="topic, audience"
                  className="w-full h-9 px-3 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>

            {kind === 'connector_action' && (
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Vault Tool Connector
                </label>
                <select
                  value={connectorId}
                  onChange={(e) => setConnectorId(e.target.value)}
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">Select a connected external tool...</option>
                  {toolConnectors.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label} ({c.baseUrl})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Description
              </label>
              <input
                type="text"
                required
                maxLength={500}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Explain when the agent should invoke this skill."
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Implementation{' '}
                {kind === 'js_transform'
                  ? '(Return transformed value from `input` object)'
                  : kind === 'connector_action'
                    ? '(JSON request spec: {"method":"GET","path":"/user/repos"})'
                    : '(Prompt template using {{param}} placeholders)'}
              </label>
              <textarea
                rows={7}
                required
                value={implementation}
                onChange={(e) => setImplementation(e.target.value)}
                className="w-full p-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <button
              type="submit"
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700"
            >
              <Save className="w-4 h-4" />
              <span>Save Skill to Forge</span>
            </button>
          </form>
        ) : selectedSkill ? (
          <div className="space-y-6">
            <div className="space-y-1.5 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {selectedSkill.name}
                </h3>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  {selectedSkill.slug} · v{selectedSkill.version} · {selectedSkill.kind}
                </span>
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                {selectedSkill.description}
              </p>
              {selectedSkill.improvementNotes && (
                <p className="text-xs text-blue-700 dark:text-blue-400 pt-1">
                  Latest self-improvement note: {selectedSkill.improvementNotes}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Implementation ({selectedSkill.inputParams.length > 0 ? `Params: ${selectedSkill.inputParams.join(', ')}` : 'No declared params'})
              </p>
              <pre className="p-4 rounded-lg bg-slate-950 text-slate-200 font-mono text-xs overflow-x-auto max-h-56 leading-relaxed">
                {selectedSkill.implementation}
              </pre>
            </div>

            {/* Autonomous Self-Improvement Controls */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Autonomous Skill Self-Improvement
              </h4>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  value={improveGoal}
                  onChange={(e) => setImproveGoal(e.target.value)}
                  placeholder="Optional refinement goal (e.g., handle empty inputs, output strict markdown table)..."
                  className="flex-1 h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <button
                  type="button"
                  onClick={() => void handleSelfImproveSkill()}
                  disabled={improving}
                  className="inline-flex items-center justify-center gap-1.5 h-9 px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${improving ? 'animate-spin' : ''}`} />
                  <span>{improving ? 'Upgrading...' : `Self-Improve to v${selectedSkill.version + 1}`}</span>
                </button>
              </div>
            </div>

            {/* Live Skill Test Runner */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Live Skill Sandbox Test
                </h4>
                <button
                  type="button"
                  onClick={() => void handleTestSkill()}
                  disabled={testing}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50"
                >
                  <Play className="w-3 h-3" />
                  <span>{testing ? 'Executing...' : 'Run Test'}</span>
                </button>
              </div>

              <textarea
                rows={4}
                value={testInputJson}
                onChange={(e) => setTestInputJson(e.target.value)}
                className="w-full p-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />

              {testOutput && (
                <pre className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-mono whitespace-pre-wrap text-slate-800 dark:text-slate-200 max-h-56 overflow-y-auto">
                  {testOutput}
                </pre>
              )}
            </div>

            {notice && <p className="text-xs text-emerald-700 dark:text-emerald-400">{notice}</p>}
            {error && (
              <div className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}
          </div>
        ) : (
          <div className="py-12 text-center space-y-3">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Self-Improving Skill Forge
            </h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Every time Loom learns a new reusable capability, it saves a versioned skill here that becomes callable on all future runs.
            </p>
            <button
              type="button"
              onClick={openNewSkillForm}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950"
            >
              Create First Skill
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
