import 'dotenv/config';
import crypto from 'crypto';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { AgentVirtualComputer, type VirtualComputerFile } from './server/agentComputer.ts';
import {
  type AgentDocumentContext,
  type AgentMemoryContext,
  type AgentPersonaContext,
  type AgentProjectContext,
  type AgentSkillContext,
  type AgentVaultConnectorContext,
  type GoogleWorkspaceConnectionContext,
  executeSkillImplementation,
  runAgentLoop,
} from './server/agentEngine.ts';
import {
  type AuthenticatedRequest,
  isSingleTenantLocked,
  requireFirebaseAuth,
} from './server/auth.ts';
import {
  type EmailLoginAuthMode,
  buildBasicAuthHeader,
  buildEmailPasswordSecretPayload,
  exchangeEmailLoginForAuthHeaders,
  parseEmailPasswordSecret,
  testEmailAccountConnection,
  validateEmailPasswordHosts,
} from './server/emailConnector.ts';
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
  type SchedulerContextSnapshot,
  type SyncedScheduledTask,
  type SyncedWorkflowEntry,
  ackSchedulerEvents,
  getSchedulerStatus,
  restorePersistedSchedulerStates,
  runDueScheduledTasksNow,
  startTaskSchedulerTicker,
  stopTaskSchedulerTicker,
  syncUserScheduler,
  triggerScheduledTaskNow,
  validateCronExpression,
} from './server/taskScheduler.ts';
import {
  type TelegramContextSnapshot,
  ackTelegramSyncEvents,
  getTelegramBridgeStatus,
  restorePersistedTelegramBridges,
  rotateTelegramPairingCode,
  shutdownTelegramBridgesForExit,
  startTelegramBridge,
  stopTelegramBridge,
  syncTelegramBridgeContext,
  validateTelegramTokenFormat,
  verifyAndProcessWebhook,
  verifyTelegramBotToken,
} from './server/telegramBridge.ts';
import {
  decryptVaultSecret,
  encryptVaultSecret,
  getVaultKeySource,
  isPersistentVaultKeyConfigured,
} from './server/vaultCrypto.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const parsedPort = Number.parseInt(process.env.PORT || '3000', 10);
  const PORT = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000;

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.use(express.json({ limit: '12mb' }));

  // Health & runtime capability status (no secrets or PII)
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      builtInGeminiReady: Boolean(process.env.GEMINI_API_KEY),
      persistentVaultKeyConfigured: isPersistentVaultKeyConfigured(),
      vaultKeySource: getVaultKeySource(),
      singleTenantLocked: isSingleTenantLocked(),
      cloudRunRuntime: Boolean(process.env.K_SERVICE),
      cloudSchedulerConfigured: Boolean(
        process.env.SCHEDULER_CRON_SECRET && process.env.SCHEDULER_CRON_SECRET.trim().length >= 16
      ),
      providers: PROVIDER_DEFAULTS,
    });
  });

  // Verify signed-in Google account against this instance's runtime ALLOWED_EMAIL policy
  app.get('/api/auth/verify', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({
      authorized: true,
      uid: req.user!.uid,
      email: req.user!.email,
    });
  });

  // Register popup OAuth routes for OpenRouter, GitHub, Slack, Notion, Linear
  registerOAuthRoutes(app);

  // Encrypt a user-supplied secret or email/password login server-side (AES-256-GCM bound to user UID) before saving to Firestore
  app.post('/api/vault/encrypt', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { secret, baseUrl, emailLogin } = req.body as {
        secret?: string;
        baseUrl?: string;
        emailLogin?: {
          email?: string;
          password?: string;
          authMode?: EmailLoginAuthMode;
          loginUrl?: string;
          imapHost?: string;
          imapPort?: number;
          smtpHost?: string;
          smtpPort?: number;
          secure?: boolean;
        };
      };

      if (emailLogin && typeof emailLogin === 'object') {
        const built = buildEmailPasswordSecretPayload({
          email: String(emailLogin.email || ''),
          password: String(emailLogin.password || ''),
          authMode: emailLogin.authMode,
          baseUrl,
          loginUrl: emailLogin.loginUrl,
          imapHost: emailLogin.imapHost,
          imapPort: emailLogin.imapPort,
          smtpHost: emailLogin.smtpHost,
          smtpPort: emailLogin.smtpPort,
          secure: emailLogin.secure,
        });
        await validateEmailPasswordHosts(built.payload, baseUrl);

        const encrypted = encryptVaultSecret(built.payloadJson, req.user!.uid);
        res.json({
          ciphertext: encrypted.ciphertext,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          maskedPreview: built.maskedPreview,
          normalizedBaseUrl: built.normalizedBaseUrl,
          accountHandle: built.accountHandle,
          persistentKeyConfigured: isPersistentVaultKeyConfigured(),
        });
        return;
      }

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
      const { provider, category, authMethod, baseUrl, defaultModel, ciphertext, iv, authTag } = req.body as {
        provider: string;
        category: 'llm' | 'tool' | 'storage';
        authMethod?: string;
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

      if (provider === 'telegram') {
        const start = Date.now();
        const me = await verifyTelegramBotToken(secret);
        res.json({
          ok: true,
          latencyMs: Date.now() - start,
          message: `Verified Telegram Bot @${me.username} (${me.firstName})`,
        });
        return;
      }

      const emailCred = parseEmailPasswordSecret(secret);
      if (provider === 'email_account' || emailCred?.authMode === 'imap_smtp') {
        if (!emailCred) {
          res.status(400).json({
            ok: false,
            latencyMs: 0,
            message: 'Email account credential format is invalid — update login credentials in Vault.',
          });
          return;
        }
        const result = await testEmailAccountConnection(emailCred);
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

      if (authMethod === 'email_password' || emailCred) {
        if (!emailCred) {
          res.status(400).json({
            ok: false,
            latencyMs: 0,
            message: 'Saved email login is missing structured credentials — click Update Login.',
          });
          return;
        }
        await validateEmailPasswordHosts(emailCred, baseUrl);
        if (emailCred.authMode === 'json_login') {
          await exchangeEmailLoginForAuthHeaders(emailCred, baseUrl);
          res.json({
            ok: true,
            latencyMs: Date.now() - start,
            message: `Verified email login for ${emailCred.email}`,
          });
          return;
        }
        if (emailCred.authMode === 'saved_only') {
          await validateOutboundUrl(testUrl);
          const response = await fetch(testUrl, {
            method: 'GET',
            headers,
            redirect: 'manual',
            signal: AbortSignal.timeout(10000),
          });
          const latencyMs = Date.now() - start;
          const reachable = response.status >= 200 && response.status < 500;
          res.json({
            ok: reachable,
            latencyMs,
            message: reachable
              ? `Saved login for ${emailCred.email} · Endpoint reachable (HTTP ${response.status})`
              : `Endpoint responded with HTTP ${response.status}`,
          });
          return;
        }
        // Default: HTTP Basic Auth with email:password
        headers.Authorization = buildBasicAuthHeader(emailCred.email, emailCred.password);
      } else if (provider === 'brave_search') {
        const normalizedBase = (baseUrl || 'https://api.search.brave.com').replace(/\/+$/, '');
        testUrl = `${normalizedBase}/res/v1/llm/context?q=brave+search`;
        headers['Accept-Encoding'] = 'gzip';
        headers['X-Subscription-Token'] = secret;
      } else if (provider === 'github') {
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
      } else if (secret !== '__NO_AUTH_PUBLIC__') {
        headers.Authorization = secret.startsWith('Bearer ') ? secret : `Bearer ${secret}`;
      }

      await validateOutboundUrl(testUrl);

      const response = await fetch(testUrl, {
        method: provider === 'linear' && !emailCred ? 'POST' : 'GET',
        headers,
        body: provider === 'linear' && !emailCred ? JSON.stringify({ query: '{ viewer { id name } }' }) : undefined,
        signal: AbortSignal.timeout(10000),
      });

      const latencyMs = Date.now() - start;
      if (response.ok) {
        res.json({
          ok: true,
          latencyMs,
          message: emailCred
            ? `Verified Basic Auth for ${emailCred.email} (${response.status} OK)`
            : `Verified (${response.status} OK)`,
        });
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
        prompt?: string;
        conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>;
        provider: string;
        model: string;
        vaultLlm?: { baseUrl?: string; ciphertext?: string; iv?: string; authTag?: string };
        memories?: AgentMemoryContext[];
        skills?: AgentSkillContext[];
        connectors?: AgentVaultConnectorContext[];
        documents?: AgentDocumentContext[];
        agentProfile?: AgentPersonaContext;
        projectContext?: AgentProjectContext;
        computerFiles?: VirtualComputerFile[];
        enableMemory?: boolean;
        enableSelfImprove?: boolean;
        enableWebConnector?: boolean;
        driveFolderId?: string;
        googleWorkspaceConnections?: GoogleWorkspaceConnectionContext[];
      };

      const rawPrompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      const rawDocs = Array.isArray(body.documents) ? body.documents.slice(0, 5) : [];
      const documents: AgentDocumentContext[] = rawDocs
        .filter((d) => d && typeof d.name === 'string' && d.name.trim())
        .map((d) => ({
          name: String(d.name).slice(0, 140),
          mimeType: String(d.mimeType || 'text/plain').slice(0, 120),
          size: typeof d.size === 'number' ? d.size : undefined,
          source: d.source === 'drive' ? 'drive' : 'upload',
          driveFileId: typeof d.driveFileId === 'string' ? d.driveFileId.slice(0, 128) : undefined,
          textContent: typeof d.textContent === 'string' ? d.textContent.slice(0, 80000) : undefined,
          base64Data: typeof d.base64Data === 'string' ? d.base64Data.slice(0, 6_000_000) : undefined,
        }));

      if (!rawPrompt && documents.length === 0) {
        res.status(400).json({ error: 'Prompt or attached document is required.' });
        return;
      }

      const effectivePrompt =
        rawPrompt || 'Review the attached document(s), summarize key points, and suggest or prepare any relevant updates.';

      const llmConfig = resolveLlmConfig(uid, body.provider, body.model, body.vaultLlm);
      const googleDriveToken = req.headers['x-google-drive-token']
        ? String(req.headers['x-google-drive-token']).trim()
        : undefined;

      const googleWorkspaceConnections: GoogleWorkspaceConnectionContext[] = Array.isArray(
        body.googleWorkspaceConnections
      )
        ? body.googleWorkspaceConnections
            .filter((c) => c && typeof c.accessToken === 'string' && c.accessToken.trim())
            .slice(0, 10)
            .map((c) => ({
              id: String(c.id || 'ws').slice(0, 64),
              label: String(c.label || 'Google Workspace').slice(0, 100),
              email: String(c.email || 'workspace-account').slice(0, 120),
              scopes: Array.isArray(c.scopes)
                ? c.scopes.map((s) => String(s).slice(0, 120)).slice(0, 15)
                : [],
              accessToken: String(c.accessToken).trim(),
              isPrimary: Boolean(c.isPrimary),
              driveFolderId: typeof c.driveFolderId === 'string' ? c.driveFolderId.slice(0, 128) : undefined,
            }))
        : [];

      const agentProfile: AgentPersonaContext | undefined =
        body.agentProfile && typeof body.agentProfile.name === 'string'
          ? {
              id: String(body.agentProfile.id || '').slice(0, 128),
              name: String(body.agentProfile.name).slice(0, 100),
              handle: String(body.agentProfile.handle || 'agent').slice(0, 48),
              role: String(body.agentProfile.role || 'AI Agent').slice(0, 120),
              systemPrompt: String(body.agentProfile.systemPrompt || '').slice(0, 8000),
              botStyle: typeof body.agentProfile.botStyle === 'string' ? body.agentProfile.botStyle.slice(0, 32) : undefined,
              computerEnabled: Boolean(body.agentProfile.computerEnabled),
            }
          : undefined;

      const computerFiles: VirtualComputerFile[] = Array.isArray(body.computerFiles)
        ? body.computerFiles
            .filter((f) => f && typeof f.path === 'string')
            .slice(0, 80)
            .map((f) => ({
              path: String(f.path).slice(0, 240),
              content: String(f.content || '').slice(0, 100000),
              mimeType: String(f.mimeType || 'text/plain').slice(0, 80),
              executable: Boolean(f.executable),
            }))
        : [];

      const projectContext: AgentProjectContext | undefined =
        body.projectContext && typeof body.projectContext.id === 'string' && body.projectContext.id.trim()
          ? {
              id: String(body.projectContext.id).trim().slice(0, 128),
              name: String(body.projectContext.name || 'Project').slice(0, 100),
              slug: String(body.projectContext.slug || 'project').slice(0, 64),
              description: String(body.projectContext.description || '').slice(0, 600),
              instructions: String(body.projectContext.instructions || '').slice(0, 8000),
              driveFolderId:
                typeof body.projectContext.driveFolderId === 'string' && body.projectContext.driveFolderId.trim()
                  ? body.projectContext.driveFolderId.trim().slice(0, 128)
                  : undefined,
            }
          : undefined;

      const result = await runAgentLoop({
        ownerUid: uid,
        prompt: effectivePrompt.slice(0, 10000),
        conversationHistory: Array.isArray(body.conversationHistory) ? body.conversationHistory : [],
        llmConfig,
        memories: Array.isArray(body.memories) ? body.memories : [],
        skills: Array.isArray(body.skills) ? body.skills : [],
        connectors: Array.isArray(body.connectors) ? body.connectors : [],
        documents,
        agentProfile,
        projectContext,
        computerFiles,
        enableMemory: body.enableMemory !== false,
        enableSelfImprove: body.enableSelfImprove !== false,
        enableWebConnector: body.enableWebConnector !== false,
        googleDriveToken,
        driveFolderId: projectContext?.driveFolderId || body.driveFolderId,
        googleWorkspaceConnections,
      });

      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Agent execution failed.',
      });
    }
  });

  // Direct Isolated Agent Computer Terminal Runner
  app.post('/api/agent/computer/exec', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { handle, files, command } = req.body as {
        handle?: string;
        files?: VirtualComputerFile[];
        command?: string;
      };
      if (!command || typeof command !== 'string' || !command.trim()) {
        res.status(400).json({ error: 'Terminal command is required.' });
        return;
      }

      const initialFiles: VirtualComputerFile[] = Array.isArray(files)
        ? files
            .filter((f) => f && typeof f.path === 'string')
            .slice(0, 80)
            .map((f) => ({
              path: String(f.path).slice(0, 240),
              content: String(f.content || '').slice(0, 100000),
              mimeType: String(f.mimeType || 'text/plain').slice(0, 80),
              executable: Boolean(f.executable),
            }))
        : [];

      const computer = new AgentVirtualComputer({
        handle: String(handle || 'agent').slice(0, 48),
        initialFiles,
      });

      const execRes = await computer.runTerminalCommand(command.slice(0, 2000));
      res.json({
        ...execRes,
        mutations: computer.getMutations(),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Computer command execution failed.',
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

  // Sanitize client-provided workspace snapshot for server-side Telegram agent runs
  function sanitizeTelegramContextSnapshot(raw: unknown): TelegramContextSnapshot {
    const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const vaultLlms = Array.isArray(obj.vaultLlms)
      ? obj.vaultLlms
          .filter((v) => v && typeof v === 'object')
          .slice(0, 20)
          .map((v) => {
            const item = v as Record<string, unknown>;
            return {
              id: String(item.id || '').slice(0, 128),
              provider: String(item.provider || 'custom').slice(0, 48),
              defaultModel: String(item.defaultModel || '').slice(0, 100),
              baseUrl: String(item.baseUrl || '').slice(0, 300),
              ciphertext: String(item.ciphertext || '').slice(0, 8000),
              iv: String(item.iv || '').slice(0, 64),
              authTag: String(item.authTag || '').slice(0, 64),
            };
          })
          .filter((v) => v.id && v.ciphertext && v.iv && v.authTag)
      : [];

    const agents = Array.isArray(obj.agents)
      ? obj.agents
          .filter((a) => a && typeof a === 'object')
          .slice(0, 25)
          .map((a) => {
            const item = a as Record<string, unknown>;
            const filesRaw = Array.isArray(item.computerFiles) ? item.computerFiles : [];
            return {
              id: String(item.id || '').slice(0, 128),
              name: String(item.name || 'AI Agent').slice(0, 100),
              handle: String(item.handle || 'agent').slice(0, 48),
              role: String(item.role || 'AI Agent').slice(0, 120),
              systemPrompt: String(item.systemPrompt || '').slice(0, 8000),
              botStyle: typeof item.botStyle === 'string' ? item.botStyle.slice(0, 32) : undefined,
              computerEnabled: Boolean(item.computerEnabled),
              provider: String(item.provider || 'gemini').slice(0, 48),
              model: String(item.model || 'gemini-4-hydrogen').slice(0, 100),
              vaultEntryId: typeof item.vaultEntryId === 'string' ? item.vaultEntryId.slice(0, 128) : undefined,
              webEnabled: item.webEnabled !== false,
              memoryEnabled: item.memoryEnabled !== false,
              selfImproveEnabled: item.selfImproveEnabled !== false,
              workspaceEnabled: item.workspaceEnabled !== false,
              computerFiles: filesRaw
                .filter((f) => f && typeof f === 'object')
                .slice(0, 80)
                .map((f) => {
                  const file = f as Record<string, unknown>;
                  return {
                    path: String(file.path || '').slice(0, 240),
                    content: String(file.content || '').slice(0, 100000),
                    mimeType: String(file.mimeType || 'text/plain').slice(0, 80),
                    executable: Boolean(file.executable),
                  };
                }),
            };
          })
          .filter((a) => a.id)
      : [];

    const googleWorkspaceConnections = Array.isArray(obj.googleWorkspaceConnections)
      ? obj.googleWorkspaceConnections
          .filter((c) => c && typeof c === 'object' && typeof (c as Record<string, unknown>).accessToken === 'string')
          .slice(0, 10)
          .map((c) => {
            const conn = c as Record<string, unknown>;
            return {
              id: String(conn.id || 'ws').slice(0, 64),
              label: String(conn.label || 'Google Workspace').slice(0, 100),
              email: String(conn.email || 'workspace-account').slice(0, 120),
              scopes: Array.isArray(conn.scopes)
                ? conn.scopes.map((s) => String(s).slice(0, 120)).slice(0, 15)
                : [],
              accessToken: String(conn.accessToken || '').trim(),
              isPrimary: Boolean(conn.isPrimary),
              driveFolderId: typeof conn.driveFolderId === 'string' ? conn.driveFolderId.slice(0, 128) : undefined,
            };
          })
      : [];

    const projects: AgentProjectContext[] = Array.isArray(obj.projects)
      ? obj.projects
          .filter((p) => p && typeof p === 'object')
          .slice(0, 40)
          .map((p) => {
            const proj = p as Record<string, unknown>;
            return {
              id: String(proj.id || '').slice(0, 128),
              name: String(proj.name || 'Project').slice(0, 100),
              slug: String(proj.slug || 'project').slice(0, 64),
              description: String(proj.description || '').slice(0, 600),
              instructions: String(proj.instructions || '').slice(0, 8000),
              driveFolderId:
                typeof proj.driveFolderId === 'string' && proj.driveFolderId.trim()
                  ? proj.driveFolderId.trim().slice(0, 128)
                  : undefined,
            };
          })
          .filter((p) => p.id)
      : [];

    return {
      defaultProvider: String(obj.defaultProvider || '').slice(0, 48),
      defaultModel: String(obj.defaultModel || '').slice(0, 100),
      defaultVaultLlmId: typeof obj.defaultVaultLlmId === 'string' ? obj.defaultVaultLlmId.slice(0, 128) : undefined,
      vaultLlms,
      defaultAgentId: typeof obj.defaultAgentId === 'string' ? obj.defaultAgentId.slice(0, 128) : undefined,
      agents,
      projects,
      memories: Array.isArray(obj.memories) ? (obj.memories as TelegramContextSnapshot['memories']).slice(0, 60) : [],
      skills: Array.isArray(obj.skills) ? (obj.skills as TelegramContextSnapshot['skills']).slice(0, 40) : [],
      connectors: Array.isArray(obj.connectors) ? (obj.connectors as TelegramContextSnapshot['connectors']).slice(0, 20) : [],
      googleWorkspaceConnections,
      driveFolderId: typeof obj.driveFolderId === 'string' ? obj.driveFolderId.slice(0, 128) : undefined,
    };
  }

  // Telegram Bot Token Validation (getMe — returns bot username & display name without storing/leaking token)
  app.post('/api/telegram/bridge/test', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { botToken } = req.body as { botToken?: string };
      if (!botToken || typeof botToken !== 'string') {
        res.status(400).json({ error: 'Telegram Bot Token from @BotFather is required.' });
        return;
      }
      const cleanToken = validateTelegramTokenFormat(botToken);
      const me = await verifyTelegramBotToken(cleanToken);
      res.json({ ok: true, bot: me });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Telegram verification failed.' });
    }
  });

  // Start / Activate Telegram Remote Bridge (Polling or Webhook mode)
  app.post('/api/telegram/bridge/start', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      const body = req.body as {
        bridgeId?: string;
        botToken?: string;
        vaultCredential?: { ciphertext: string; iv: string; authTag: string };
        mode?: 'polling' | 'webhook';
        webhookOrigin?: string;
        allowedChatIds?: string[];
        context?: unknown;
      };

      const bridgeId = String(body.bridgeId || '').trim();
      if (!bridgeId || !/^[a-zA-Z0-9_-]{1,128}$/.test(bridgeId)) {
        res.status(400).json({ error: 'Valid bridgeId is required.' });
        return;
      }

      const mode: 'polling' | 'webhook' = body.mode === 'webhook' ? 'webhook' : 'polling';
      let webhookUrl: string | undefined;
      if (mode === 'webhook') {
        const envOrigin = process.env.APP_URL?.trim();
        const candidateOrigin = (
          body.webhookOrigin ||
          envOrigin ||
          `${req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.get('host')}`
        ).replace(/\/+$/, '');
        if (!candidateOrigin.startsWith('https://')) {
          res.status(400).json({
            error: 'Webhook mode requires an https:// app origin. Use Long Polling for localhost or non-HTTPS origins.',
          });
          return;
        }
        await validateOutboundUrl(candidateOrigin);
        webhookUrl = `${candidateOrigin}/api/telegram/webhook/${bridgeId}`;
      }

      const allowedChatIds = Array.isArray(body.allowedChatIds)
        ? body.allowedChatIds.map((id) => String(id).trim()).filter(Boolean).slice(0, 20)
        : [];

      const started = await startTelegramBridge({
        ownerUid: uid,
        bridgeId,
        botToken: typeof body.botToken === 'string' && body.botToken.trim() ? body.botToken.trim() : undefined,
        vaultCredential: body.vaultCredential,
        mode,
        webhookUrl,
        allowedChatIds,
        context: sanitizeTelegramContextSnapshot(body.context),
      });

      res.json(started);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to start Telegram bridge.' });
    }
  });

  // Sync updated LLM, Agents, Computer files, Memories, Skills & Allowlist to running Telegram Bridge
  app.post('/api/telegram/bridge/sync', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      const body = req.body as {
        bridgeId?: string;
        allowedChatIds?: string[];
        context?: unknown;
      };
      const allowedChatIds = Array.isArray(body.allowedChatIds)
        ? body.allowedChatIds.map((id) => String(id).trim()).filter(Boolean).slice(0, 20)
        : undefined;
      const result = syncTelegramBridgeContext({
        ownerUid: uid,
        bridgeId: typeof body.bridgeId === 'string' ? body.bridgeId : undefined,
        allowedChatIds,
        context: sanitizeTelegramContextSnapshot(body.context),
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to sync bridge context.' });
    }
  });

  app.post('/api/telegram/bridge/stop', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      await stopTelegramBridge(req.user!.uid);
      res.json({ running: false });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to stop Telegram bridge.' });
    }
  });

  app.post('/api/telegram/bridge/rotate-pairing', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const pairingCode = rotateTelegramPairingCode(req.user!.uid);
    if (!pairingCode) {
      res.status(400).json({ error: 'Start the Telegram bridge first to generate a pairing code.' });
      return;
    }
    res.json({ pairingCode });
  });

  app.get('/api/telegram/bridge/status', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json(getTelegramBridgeStatus(req.user!.uid));
  });

  app.post('/api/telegram/bridge/ack', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const { eventIds } = req.body as { eventIds?: string[] };
    if (Array.isArray(eventIds)) {
      ackTelegramSyncEvents(
        req.user!.uid,
        eventIds.map((id) => String(id)).slice(0, 100)
      );
    }
    res.json({ ok: true });
  });

  // Telegram Inbound Webhook (Authenticated strictly via X-Telegram-Bot-Api-Secret-Token timingSafeEqual)
  app.post('/api/telegram/webhook/:bridgeId', async (req: Request, res: Response) => {
    const bridgeId = String(req.params.bridgeId || '');
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(bridgeId)) {
      res.status(400).json({ error: 'Invalid bridge ID.' });
      return;
    }
    const secretHeader = req.headers['x-telegram-bot-api-secret-token'];
    const result = await verifyAndProcessWebhook({
      bridgeId,
      secretHeader: typeof secretHeader === 'string' ? secretHeader : undefined,
      update: req.body as { update_id: number; message?: never },
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(200).json({ ok: true });
  });

  function sanitizeSchedulerContextSnapshot(raw: unknown): SchedulerContextSnapshot {
    const base = sanitizeTelegramContextSnapshot(raw);
    const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const workflows: SyncedWorkflowEntry[] = Array.isArray(obj.workflows)
      ? obj.workflows
          .filter((w) => w && typeof w === 'object')
          .slice(0, 40)
          .map((w) => {
            const wf = w as Record<string, unknown>;
            const stepsRaw = Array.isArray(wf.steps) ? wf.steps : [];
            return {
              id: String(wf.id || '').slice(0, 128),
              name: String(wf.name || 'Workflow').slice(0, 120),
              description: String(wf.description || '').slice(0, 600),
              runCount: typeof wf.runCount === 'number' ? wf.runCount : 0,
              steps: stepsRaw
                .filter((s) => s && typeof s === 'object')
                .slice(0, 12)
                .map((s) => {
                  const step = s as Record<string, unknown>;
                  return {
                    id: String(step.id || '').slice(0, 64),
                    title: String(step.title || 'Step').slice(0, 120),
                    type: (step.type === 'skill' ? 'skill' : 'llm') as 'llm' | 'skill',
                    provider: String(step.provider || 'gemini').slice(0, 48),
                    model: String(step.model || 'gemini-4-hydrogen').slice(0, 100),
                    vaultEntryId:
                      typeof step.vaultEntryId === 'string'
                        ? step.vaultEntryId.slice(0, 128)
                        : undefined,
                    skillId: typeof step.skillId === 'string' ? step.skillId.slice(0, 128) : undefined,
                    promptTemplate: String(step.promptTemplate || '{{prev_output}}').slice(0, 8000),
                  };
                }),
            };
          })
          .filter((w) => w.id)
      : [];

    return {
      ...base,
      workflows,
    };
  }

  function sanitizeSyncedScheduledTasks(raw: unknown): SyncedScheduledTask[] {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((t) => t && typeof t === 'object')
      .slice(0, 50)
      .map((t) => {
        const item = t as Record<string, unknown>;
        const scheduleType: SyncedScheduledTask['scheduleType'] =
          item.scheduleType === 'interval' || item.scheduleType === 'once'
            ? item.scheduleType
            : 'cron';
        const targetType: SyncedScheduledTask['targetType'] =
          item.targetType === 'workflow' ? 'workflow' : 'agent_prompt';
        const lastStatus: SyncedScheduledTask['lastStatus'] =
          item.lastStatus === 'running' ||
          item.lastStatus === 'completed' ||
          item.lastStatus === 'failed'
            ? item.lastStatus
            : 'idle';

        return {
          id: String(item.id || '').slice(0, 128),
          name: String(item.name || 'Scheduled Task').slice(0, 120),
          description: String(item.description || '').slice(0, 500),
          scheduleType,
          cronExpression: String(item.cronExpression || '').slice(0, 64),
          intervalMinutes:
            typeof item.intervalMinutes === 'number'
              ? Math.min(43200, Math.max(1, Math.round(item.intervalMinutes)))
              : undefined,
          timezone: String(item.timezone || 'UTC').slice(0, 64),
          targetType,
          projectId:
            typeof item.projectId === 'string' && item.projectId.trim()
              ? item.projectId.trim().slice(0, 128)
              : undefined,
          agentId: typeof item.agentId === 'string' && item.agentId ? item.agentId.slice(0, 128) : undefined,
          workflowId:
            typeof item.workflowId === 'string' && item.workflowId
              ? item.workflowId.slice(0, 128)
              : undefined,
          prompt: String(item.prompt || '').slice(0, 8000),
          notifyTelegram: Boolean(item.notifyTelegram),
          enabled: Boolean(item.enabled),
          runCount: typeof item.runCount === 'number' ? Math.max(0, Math.round(item.runCount)) : 0,
          lastStatus,
          lastRunAt: typeof item.lastRunAt === 'string' ? item.lastRunAt.slice(0, 64) : undefined,
          nextRunAt: typeof item.nextRunAt === 'string' ? item.nextRunAt.slice(0, 64) : undefined,
        };
      })
      .filter((t) => t.id && t.prompt);
  }

  // Validate a 5-field cron expression + timezone and return human summary + next 3 runs
  app.post('/api/scheduler/validate-cron', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const { cronExpression, timezone, count } = req.body as {
      cronExpression?: string;
      timezone?: string;
      count?: number;
    };
    const result = validateCronExpression(
      typeof cronExpression === 'string' ? cronExpression : '',
      typeof timezone === 'string' && timezone.trim() ? timezone.trim() : 'UTC',
      typeof count === 'number' ? Math.min(5, Math.max(1, Math.round(count))) : 3
    );
    res.json(result);
  });

  // Sync user's Firestore scheduledTasks and workspace context to the in-memory cron ticker
  app.post('/api/scheduler/sync', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    try {
      const { tasks, context } = req.body as { tasks?: unknown; context?: unknown };
      const summary = syncUserScheduler({
        ownerUid: req.user!.uid,
        tasks: sanitizeSyncedScheduledTasks(tasks),
        context: sanitizeSchedulerContextSnapshot(context),
      });
      res.json(summary);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to sync scheduler.' });
    }
  });

  // Trigger a scheduled task immediately ("Run Now")
  app.post('/api/scheduler/run-now', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { task, context } = req.body as { task?: unknown; context?: unknown };
      const cleanTasks = sanitizeSyncedScheduledTasks([task]);
      if (cleanTasks.length === 0) {
        res.status(400).json({ error: 'Valid scheduled task definition is required.' });
        return;
      }
      const logEntry = await triggerScheduledTaskNow({
        ownerUid: req.user!.uid,
        task: cleanTasks[0],
        context: context ? sanitizeSchedulerContextSnapshot(context) : undefined,
      });
      res.json(logEntry);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Manual task run failed.' });
    }
  });

  // Inspect active scheduled tasks, recent execution logs, and pending Firestore persistence events
  app.get('/api/scheduler/status', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json(getSchedulerStatus(req.user!.uid));
  });

  app.post('/api/scheduler/ack', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const { eventIds } = req.body as { eventIds?: string[] };
    if (Array.isArray(eventIds)) {
      ackSchedulerEvents(
        req.user!.uid,
        eventIds.map((id) => String(id)).slice(0, 100)
      );
    }
    res.json({ ok: true });
  });

  // Google Cloud Scheduler trigger (allows scale-to-zero Cloud Run instances to execute due tasks on schedule)
  app.post('/api/scheduler/tick', async (req: Request, res: Response) => {
    const configuredSecret = process.env.SCHEDULER_CRON_SECRET?.trim() || '';
    if (configuredSecret.length < 16) {
      res.status(503).json({
        error: 'Cloud Scheduler trigger is not enabled. Configure SCHEDULER_CRON_SECRET (>= 16 chars).',
      });
      return;
    }

    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const bearerSecret = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
    const customHeader =
      typeof req.headers['x-loom-scheduler-secret'] === 'string'
        ? req.headers['x-loom-scheduler-secret'].trim()
        : '';
    const supplied = bearerSecret || customHeader;

    const hashA = crypto.createHash('sha256').update(supplied, 'utf8').digest();
    const hashB = crypto.createHash('sha256').update(configuredSecret, 'utf8').digest();
    if (!supplied || !crypto.timingSafeEqual(hashA, hashB)) {
      res.status(401).json({ error: 'Invalid scheduler trigger secret.' });
      return;
    }

    try {
      const summary = await runDueScheduledTasksNow();
      res.json({ ok: true, ...summary });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Scheduler tick execution failed.',
      });
    }
  });

  // Vite dev middleware (lazy-loaded only outside production) or static production build
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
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

  // Restore persisted encrypted Telegram bridges & scheduled tasks before starting the background ticker
  const restoredBridges = restorePersistedTelegramBridges();
  const restoredTasks = restorePersistedSchedulerStates();
  if (restoredBridges > 0 || restoredTasks > 0) {
    console.log(
      `Restored ${restoredBridges} Telegram bridge(s) and ${restoredTasks} active scheduled task(s) from encrypted runtime state.`
    );
  }

  startTaskSchedulerTicker();

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Loom Agent Harness server running on http://0.0.0.0:${PORT}`);
  });

  const handleShutdown = (signal: string) => {
    console.log(`Received ${signal}; shutting down Loom server gracefully...`);
    stopTaskSchedulerTicker();
    shutdownTelegramBridgesForExit();
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 8_000).unref();
  };

  process.on('SIGTERM', () => handleShutdown('SIGTERM'));
  process.on('SIGINT', () => handleShutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start Loom server:', err);
  process.exit(1);
});
