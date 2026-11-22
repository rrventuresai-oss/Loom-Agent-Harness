import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  type AgentMemoryContext,
  type AgentSkillContext,
  type AgentVaultConnectorContext,
  executeSkillImplementation,
  runAgentLoop,
} from './server/agentEngine.ts';
import { type AuthenticatedRequest, requireFirebaseAuth } from './server/auth.ts';
import {
  PROVIDER_DEFAULTS,
  type ProviderId,
  type ProviderRuntimeConfig,
  runLlmTurn,
  testProviderConnection,
} from './server/llmProviders.ts';
import { registerOAuthRoutes } from './server/oauthRoutes.ts';
import { validateOutboundUrl } from './server/ssrf.ts';
import {
  decryptVaultSecret,
  encryptVaultSecret,
  isPersistentVaultKeyConfigured,
} from './server/vaultCrypto.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '2mb' }));

  // Health & runtime capability status (no secrets)
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      builtInGeminiReady: Boolean(process.env.GEMINI_API_KEY),
      persistentVaultKeyConfigured: isPersistentVaultKeyConfigured(),
      providers: PROVIDER_DEFAULTS,
    });
  });

  // Register popup OAuth routes for OpenRouter, GitHub, Slack, Notion, Linear
  registerOAuthRoutes(app);

  // Encrypt a user-supplied secret server-side (AES-256-GCM bound to user UID) before saving to Firestore
  app.post('/api/vault/encrypt', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { secret, baseUrl } = req.body as { secret?: string; baseUrl?: string };
      if (!secret || typeof secret !== 'string' || secret.trim().length < 4) {
        res.status(400).json({ error: 'Please provide a valid API key, token, or webhook URL.' });
        return;
      }
      if (secret.length > 4000) {
        res.status(400).json({ error: 'Credential exceeds maximum allowed length.' });
        return;
      }
      if (baseUrl && typeof baseUrl === 'string' && baseUrl.trim()) {
        await validateOutboundUrl(baseUrl.trim());
      }

      const encrypted = encryptVaultSecret(secret.trim(), req.user!.uid);
      res.json({
        ...encrypted,
        persistentKeyConfigured: isPersistentVaultKeyConfigured(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Encryption failed' });
    }
  });

  // Live server-side connection test for an LLM provider or external tool vault entry
  app.post('/api/vault/test', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { provider, category, baseUrl, defaultModel, ciphertext, iv, authTag } = req.body as {
        provider: string;
        category: 'llm' | 'tool' | 'storage';
        baseUrl: string;
        defaultModel: string;
        ciphertext: string;
        iv: string;
        authTag: string;
      };

      const uid = req.user!.uid;

      if (provider === 'gemini') {
        const result = await testProviderConnection({
          provider: 'gemini',
          model: defaultModel || 'gemini-4-hydrogen',
        });
        res.json(result);
        return;
      }

      const secret = decryptVaultSecret({ ciphertext, iv, authTag }, uid);

      if (category === 'llm') {
        const validProvider = (
          ['openai', 'deepseek', 'anthropic', 'openrouter', 'groq', 'xai', 'custom'].includes(provider)
            ? provider
            : 'custom'
        ) as ProviderId;
        const result = await testProviderConnection({
          provider: validProvider,
          model: defaultModel || PROVIDER_DEFAULTS[validProvider].defaultModel,
          apiKey: secret,
          baseUrl,
        });
        res.json(result);
        return;
      }

      // External Tool connector connectivity check
      const start = Date.now();
      let testUrl = baseUrl;
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'User-Agent': 'Loom-Agent-Harness/1.0',
      };

      if (provider === 'github') {
        testUrl = 'https://api.github.com/user';
        headers.Authorization = `Bearer ${secret}`;
      } else if (provider === 'notion') {
        testUrl = 'https://api.notion.com/v1/users/me';
        headers.Authorization = `Bearer ${secret}`;
        headers['Notion-Version'] = '2022-06-28';
      } else if (provider === 'slack') {
        testUrl = 'https://slack.com/api/auth.test';
        headers.Authorization = `Bearer ${secret}`;
      } else if (provider === 'linear') {
        testUrl = 'https://api.linear.app/graphql';
        headers.Authorization = secret;
        headers['Content-Type'] = 'application/json';
      } else {
        headers.Authorization = `Bearer ${secret}`;
      }

      await validateOutboundUrl(testUrl);

      const response = await fetch(testUrl, {
        method: provider === 'linear' ? 'POST' : 'GET',
        headers,
        body: provider === 'linear' ? JSON.stringify({ query: '{ viewer { id name } }' }) : undefined,
        signal: AbortSignal.timeout(10000),
      });

      const latencyMs = Date.now() - start;
      if (response.ok) {
        res.json({ ok: true, latencyMs, message: `Verified (${response.status} OK)` });
      } else {
        res.json({ ok: false, latencyMs, message: `Endpoint responded with HTTP ${response.status}` });
      }
    } catch (err) {
      res.status(400).json({
        ok: false,
        latencyMs: 0,
        message: err instanceof Error ? err.message : 'Connection test failed',
      });
    }
  });

  // Resolve active LLM provider runtime config (built-in Gemini OR decrypted Vault LLM)
  function resolveLlmConfig(
    uid: string,
    provider: string,
    model: string,
    vaultLlm?: { baseUrl?: string; ciphertext?: string; iv?: string; authTag?: string }
  ): ProviderRuntimeConfig {
    if (!provider || provider === 'gemini') {
      return {
        provider: 'gemini',
        model: model || 'gemini-4-hydrogen',
      };
    }

    if (!vaultLlm?.ciphertext || !vaultLlm.iv || !vaultLlm.authTag) {
      throw new Error(`Provider "${provider}" requires a connected credential in Connector Vault.`);
    }

    const apiKey = decryptVaultSecret(
      { ciphertext: vaultLlm.ciphertext, iv: vaultLlm.iv, authTag: vaultLlm.authTag },
      uid
    );

    const validProvider = (
      ['openai', 'deepseek', 'anthropic', 'openrouter', 'groq', 'xai', 'custom'].includes(provider)
        ? provider
        : 'custom'
    ) as ProviderId;

    return {
      provider: validProvider,
      model: model || PROVIDER_DEFAULTS[validProvider].defaultModel,
      apiKey,
      baseUrl: vaultLlm.baseUrl || PROVIDER_DEFAULTS[validProvider].baseUrl,
    };
  }

  // Autonomous Agentic Execution Route
  app.post('/api/agent/run', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      const body = req.body as {
        prompt: string;
        conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>;
        provider: string;
        model: string;
        vaultLlm?: { baseUrl?: string; ciphertext?: string; iv?: string; authTag?: string };
        memories?: AgentMemoryContext[];
        skills?: AgentSkillContext[];
        connectors?: AgentVaultConnectorContext[];
        enableMemory?: boolean;
        enableSelfImprove?: boolean;
        driveFolderId?: string;
      };

      if (!body.prompt || typeof body.prompt !== 'string' || !body.prompt.trim()) {
        res.status(400).json({ error: 'Prompt is required.' });
        return;
      }

      const llmConfig = resolveLlmConfig(uid, body.provider, body.model, body.vaultLlm);
      const googleDriveToken = req.headers['x-google-drive-token']
        ? String(req.headers['x-google-drive-token']).trim()
        : undefined;

      const result = await runAgentLoop({
        ownerUid: uid,
        prompt: body.prompt.trim().slice(0, 10000),
        conversationHistory: Array.isArray(body.conversationHistory) ? body.conversationHistory : [],
        llmConfig,
        memories: Array.isArray(body.memories) ? body.memories : [],
        skills: Array.isArray(body.skills) ? body.skills : [],
        connectors: Array.isArray(body.connectors) ? body.connectors : [],
        enableMemory: body.enableMemory !== false,
        enableSelfImprove: body.enableSelfImprove !== false,
        googleDriveToken,
        driveFolderId: body.driveFolderId,
      });

      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Agent execution failed.',
      });
    }
  });

  // Direct Skill Test Runner
  app.post('/api/skills/test', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      const { skill, inputs, provider, model, vaultLlm, connectors } = req.body as {
        skill: AgentSkillContext;
        inputs: Record<string, unknown>;
        provider: string;
        model: string;
        vaultLlm?: { baseUrl?: string; ciphertext?: string; iv?: string; authTag?: string };
        connectors?: AgentVaultConnectorContext[];
      };

      const llmConfig = resolveLlmConfig(uid, provider, model, vaultLlm);
      const start = Date.now();
      const output = await executeSkillImplementation({
        skill,
        inputs: inputs ?? {},
        llmConfig,
        connectors: Array.isArray(connectors) ? connectors : [],
        ownerUid: uid,
      });

      res.json({ output, durationMs: Date.now() - start });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Skill test failed.' });
    }
  });

  // Autonomous Skill Self-Improvement Route
  app.post('/api/skills/improve', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      const { skill, goal, provider, model, vaultLlm } = req.body as {
        skill: AgentSkillContext;
        goal?: string;
        provider: string;
        model: string;
        vaultLlm?: { baseUrl?: string; ciphertext?: string; iv?: string; authTag?: string };
      };

      const llmConfig = resolveLlmConfig(uid, provider, model, vaultLlm);
      const prompt = `Audit and upgrade the following reusable Loom agent skill.
Current Skill Name: ${skill.name}
Kind: ${skill.kind}
Current Version: v${skill.version}
Description: ${skill.description}
Input Params: ${skill.inputParams.join(', ')}
Current Implementation:
\`\`\`
${skill.implementation}
\`\`\`
${goal ? `User Improvement Goal: ${goal}` : 'Goal: Make this skill sharper, handle edge cases cleanly, and produce higher-signal structured outputs.'}

Return STRICT JSON with keys:
- "description": concise upgraded description (max 450 chars)
- "implementation": complete upgraded implementation preserving {{param}} placeholders (or pure JS body for js_transform)
- "inputParams": array of parameter names
- "improvementNotes": concise summary of what changed and why (max 400 chars)
Return ONLY valid JSON without markdown fences.`;

      const turn = await runLlmTurn({
        config: llmConfig,
        systemInstruction: 'You are an expert agentic systems engineer improving reusable skills. Output strictly valid JSON.',
        messages: [{ role: 'user', content: prompt }],
        tools: [],
      });

      const cleaned = turn.text
        .trim()
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```$/i, '')
        .trim();

      const parsed = JSON.parse(cleaned) as {
        description?: string;
        implementation?: string;
        inputParams?: string[];
        improvementNotes?: string;
      };

      if (!parsed.implementation) {
        throw new Error('Model did not return an upgraded implementation.');
      }

      res.json({
        description: String(parsed.description || skill.description).slice(0, 500),
        implementation: String(parsed.implementation).slice(0, 12000),
        inputParams: Array.isArray(parsed.inputParams)
          ? parsed.inputParams.map((p) => String(p).slice(0, 140)).slice(0, 10)
          : skill.inputParams,
        improvementNotes: String(parsed.improvementNotes || 'Refined via autonomous skill audit.').slice(0, 2000),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Skill self-improvement failed.' });
    }
  });

  // Modular Workflow Step Runner (supports switching LLM providers or invoking Skills per step!)
  app.post('/api/workflows/run-step', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      const { step, inputText, previousOutput, vaultLlm, skill, connectors, memories } = req.body as {
        step: {
          title: string;
          type: 'llm' | 'skill';
          provider: string;
          model: string;
          promptTemplate: string;
        };
        inputText: string;
        previousOutput: string;
        vaultLlm?: { baseUrl?: string; ciphertext?: string; iv?: string; authTag?: string };
        skill?: AgentSkillContext;
        connectors?: AgentVaultConnectorContext[];
        memories?: AgentMemoryContext[];
      };

      const start = Date.now();
      const llmConfig = resolveLlmConfig(uid, step.provider, step.model, vaultLlm);

      const rendered = (step.promptTemplate || '{{prev_output}}')
        .replace(/\{\{\s*input\s*\}\}/g, inputText || '')
        .replace(/\{\{\s*prev_output\s*\}\}/g, previousOutput || inputText || '');

      let output = '';
      if (step.type === 'skill' && skill) {
        output = await executeSkillImplementation({
          skill,
          inputs: { input: inputText, prev_output: previousOutput, prompt: rendered },
          llmConfig,
          connectors: Array.isArray(connectors) ? connectors : [],
          ownerUid: uid,
        });
      } else {
        const memContext =
          Array.isArray(memories) && memories.length > 0
            ? `\nRelevant persistent memory:\n${memories
                .slice(0, 8)
                .map((m) => `- ${m.title}: ${m.content.slice(0, 220)}`)
                .join('\n')}`
            : '';

        const turn = await runLlmTurn({
          config: llmConfig,
          systemInstruction: `You are executing workflow step "${step.title}" in Loom Agent Harness.${memContext}`,
          messages: [{ role: 'user', content: rendered }],
          tools: [],
        });
        output = turn.text || '(No output)';
      }

      res.json({ output, durationMs: Date.now() - start });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Workflow step execution failed.' });
    }
  });

  // Vite dev middleware or static production build
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Loom Agent Harness server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Loom server:', err);
  process.exit(1);
});
