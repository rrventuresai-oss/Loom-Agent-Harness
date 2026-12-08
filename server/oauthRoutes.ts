import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import { type AuthenticatedRequest, requireFirebaseAuth } from './auth.ts';
import { encryptVaultSecret } from './vaultCrypto.ts';

interface PendingOAuthState {
  uid: string;
  provider: string;
  codeVerifier?: string;
  createdAt: number;
}

interface CompletedOAuthClaim {
  uid: string;
  provider: string;
  label: string;
  category: 'llm' | 'tool';
  baseUrl: string;
  defaultModel: string;
  accountHandle: string;
  ciphertext: string;
  iv: string;
  authTag: string;
  maskedPreview: string;
  createdAt: number;
}

const pendingStates = new Map<string, PendingOAuthState>();
const completedClaims = new Map<string, CompletedOAuthClaim>();

function cleanupExpired() {
  const now = Date.now();
  for (const [k, v] of pendingStates.entries()) {
    if (now - v.createdAt > 10 * 60 * 1000) pendingStates.delete(k);
  }
  for (const [k, v] of completedClaims.entries()) {
    if (now - v.createdAt > 5 * 60 * 1000) completedClaims.delete(k);
  }
}

function getAppOrigin(): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && envUrl !== 'MY_APP_URL') {
    return envUrl.replace(/\/+$/, '');
  }
  return 'http://localhost:3000';
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderCallbackHtml(payload: { ok: boolean; provider: string; claimId?: string; error?: string }): string {
  const safePayload = JSON.stringify(payload).replace(/</g, '\\u003c');
  const safeMessage = payload.ok
    ? 'Returning to Loom Agent Harness...'
    : escapeHtml(payload.error || 'Unable to complete sign-in.');
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Loom Connector Sign-In</title>
    <style>
      body { font-family: system-ui, sans-serif; padding: 32px; background: #0f172a; color: #f8fafc; display: grid; place-items: center; min-height: 80vh; margin: 0; }
      .box { max-width: 400px; text-align: center; border: 1px solid #334155; border-radius: 12px; padding: 24px; background: #1e293b; }
    </style>
  </head>
  <body>
    <div class="box">
      <h3>${payload.ok ? 'Account Connected' : 'Connection Failed'}</h3>
      <p>${safeMessage}</p>
    </div>
    <script>
      (function() {
        var msg = ${safePayload};
        if (window.opener) {
          window.opener.postMessage({ type: 'OAUTH_AUTH_SUCCESS', payload: msg }, window.location.origin);
          setTimeout(function() { window.close(); }, 350);
        }
      })();
    </script>
  </body>
</html>`;
}

export function registerOAuthRoutes(app: Express): void {
  // List OAuth provider availability (never exposes secrets)
  app.get('/api/oauth/providers', requireFirebaseAuth, (_req: AuthenticatedRequest, res: Response) => {
    const appOrigin = getAppOrigin();
    res.json({
      callbackBaseUrl: `${appOrigin}/auth/callback`,
      providers: {
        openrouter: {
          oauthReady: true,
          mode: 'pkce',
          note: 'Zero-config one-click sign-in unlocking DeepSeek, GPT-4o, Claude, and 200+ models.',
        },
        github: {
          oauthReady: Boolean(process.env.GITHUB_OAUTH_CLIENT_ID && process.env.GITHUB_OAUTH_CLIENT_SECRET),
          callbackUrl: `${appOrigin}/auth/callback/github`,
        },
        slack: {
          oauthReady: Boolean(process.env.SLACK_OAUTH_CLIENT_ID && process.env.SLACK_OAUTH_CLIENT_SECRET),
          callbackUrl: `${appOrigin}/auth/callback/slack`,
        },
        notion: {
          oauthReady: Boolean(process.env.NOTION_OAUTH_CLIENT_ID && process.env.NOTION_OAUTH_CLIENT_SECRET),
          callbackUrl: `${appOrigin}/auth/callback/notion`,
        },
        linear: {
          oauthReady: Boolean(process.env.LINEAR_OAUTH_CLIENT_ID && process.env.LINEAR_OAUTH_CLIENT_SECRET),
          callbackUrl: `${appOrigin}/auth/callback/linear`,
        },
      },
    });
  });

  // Step 1: Build direct provider OAuth authorization URL
  app.get('/api/oauth/:provider/url', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    cleanupExpired();
    const provider = String(req.params.provider || '').toLowerCase();
    const uid = req.user!.uid;
    const appOrigin = getAppOrigin();
    const state = crypto.randomBytes(24).toString('hex');

    if (provider === 'openrouter') {
      // OpenRouter native PKCE OAuth: no pre-registered client_id/secret needed!
      const codeVerifier = crypto.randomBytes(32).toString('base64url');
      const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

      pendingStates.set(state, {
        uid,
        provider: 'openrouter',
        codeVerifier,
        createdAt: Date.now(),
      });

      const callbackUrl = `${appOrigin}/auth/callback/openrouter?state=${encodeURIComponent(state)}`;
      const params = new URLSearchParams({
        callback_url: callbackUrl,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      });

      res.json({ url: `https://openrouter.ai/auth?${params.toString()}` });
      return;
    }

    if (provider === 'github') {
      const clientId = process.env.GITHUB_OAUTH_CLIENT_ID;
      if (!clientId || !process.env.GITHUB_OAUTH_CLIENT_SECRET) {
        res.status(400).json({
          error: 'GitHub OAuth requires GITHUB_OAUTH_CLIENT_ID and GITHUB_OAUTH_CLIENT_SECRET in Settings > Secrets, or connect with a Personal Access Token.',
          callbackUrl: `${appOrigin}/auth/callback/github`,
        });
        return;
      }
      pendingStates.set(state, { uid, provider: 'github', createdAt: Date.now() });
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: `${appOrigin}/auth/callback/github`,
        scope: 'read:user repo',
        state,
      });
      res.json({ url: `https://github.com/login/oauth/authorize?${params.toString()}` });
      return;
    }

    if (provider === 'slack') {
      const clientId = process.env.SLACK_OAUTH_CLIENT_ID;
      if (!clientId || !process.env.SLACK_OAUTH_CLIENT_SECRET) {
        res.status(400).json({
          error: 'Slack OAuth requires SLACK_OAUTH_CLIENT_ID and SLACK_OAUTH_CLIENT_SECRET in Settings > Secrets, or connect via Bot Token / Webhook.',
          callbackUrl: `${appOrigin}/auth/callback/slack`,
        });
        return;
      }
      pendingStates.set(state, { uid, provider: 'slack', createdAt: Date.now() });
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: `${appOrigin}/auth/callback/slack`,
        scope: 'channels:read,chat:write',
        state,
      });
      res.json({ url: `https://slack.com/oauth/v2/authorize?${params.toString()}` });
      return;
    }

    if (provider === 'notion') {
      const clientId = process.env.NOTION_OAUTH_CLIENT_ID;
      if (!clientId || !process.env.NOTION_OAUTH_CLIENT_SECRET) {
        res.status(400).json({
          error: 'Notion OAuth requires NOTION_OAUTH_CLIENT_ID and NOTION_OAUTH_CLIENT_SECRET in Settings > Secrets, or connect via Internal Integration Token.',
          callbackUrl: `${appOrigin}/auth/callback/notion`,
        });
        return;
      }
      pendingStates.set(state, { uid, provider: 'notion', createdAt: Date.now() });
      const params = new URLSearchParams({
        client_id: clientId,
        response_type: 'code',
        owner: 'user',
        redirect_uri: `${appOrigin}/auth/callback/notion`,
        state,
      });
      res.json({ url: `https://api.notion.com/v1/oauth/authorize?${params.toString()}` });
      return;
    }

    if (provider === 'linear') {
      const clientId = process.env.LINEAR_OAUTH_CLIENT_ID;
      if (!clientId || !process.env.LINEAR_OAUTH_CLIENT_SECRET) {
        res.status(400).json({
          error: 'Linear OAuth requires LINEAR_OAUTH_CLIENT_ID and LINEAR_OAUTH_CLIENT_SECRET in Settings > Secrets, or connect via Personal API Key.',
          callbackUrl: `${appOrigin}/auth/callback/linear`,
        });
        return;
      }
      pendingStates.set(state, { uid, provider: 'linear', createdAt: Date.now() });
      const params = new URLSearchParams({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: `${appOrigin}/auth/callback/linear`,
        scope: 'read,write',
        state,
      });
      res.json({ url: `https://linear.app/oauth/authorize?${params.toString()}` });
      return;
    }

    res.status(404).json({ error: `Unsupported OAuth provider: ${provider}` });
  });

  // Step 2: Provider OAuth Callback Handlers (handling optional trailing slashes)
  app.get(['/auth/callback/openrouter', '/auth/callback/openrouter/'], async (req: Request, res: Response) => {
    try {
      const code = String(req.query.code || '');
      const state = String(req.query.state || '');
      const pending = pendingStates.get(state);
      pendingStates.delete(state);

      if (!code || !pending || pending.provider !== 'openrouter' || !pending.codeVerifier) {
        res.status(400).send(renderCallbackHtml({ ok: false, provider: 'openrouter', error: 'Invalid or expired OAuth state.' }));
        return;
      }

      const tokenRes = await fetch('https://openrouter.ai/api/v1/auth/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          code_verifier: pending.codeVerifier,
          code_challenge_method: 'S256',
        }),
      });

      const tokenData = (await tokenRes.json()) as { key?: string; error?: string };
      if (!tokenRes.ok || !tokenData.key) {
        res.status(400).send(
          renderCallbackHtml({
            ok: false,
            provider: 'openrouter',
            error: tokenData.error || 'OpenRouter did not return an account key.',
          })
        );
        return;
      }

      const encrypted = encryptVaultSecret(tokenData.key, pending.uid);
      const claimId = crypto.randomBytes(20).toString('hex');
      completedClaims.set(claimId, {
        uid: pending.uid,
        provider: 'openrouter',
        label: 'OpenRouter Account (All LLMs)',
        category: 'llm',
        baseUrl: 'https://openrouter.ai/api/v1',
        defaultModel: 'deepseek/deepseek-chat',
        accountHandle: 'OpenRouter PKCE Sign-In',
        ...encrypted,
        createdAt: Date.now(),
      });

      res.send(renderCallbackHtml({ ok: true, provider: 'openrouter', claimId }));
    } catch (err) {
      res.status(500).send(
        renderCallbackHtml({
          ok: false,
          provider: 'openrouter',
          error: err instanceof Error ? err.message : 'OAuth exchange failed.',
        })
      );
    }
  });

  app.get(
    ['/auth/callback/:provider', '/auth/callback/:provider/'],
    async (req: Request, res: Response) => {
      const provider = String(req.params.provider || '').toLowerCase();
      try {
        const code = String(req.query.code || '');
        const state = String(req.query.state || '');
        const pending = pendingStates.get(state);
        pendingStates.delete(state);

        if (!code || !pending || pending.provider !== provider) {
          res.status(400).send(renderCallbackHtml({ ok: false, provider, error: 'Invalid or expired OAuth session.' }));
          return;
        }

        const appOrigin = getAppOrigin();
        let accessToken = '';
        let accountHandle = `${provider} account`;
        let baseUrl = '';
        let label = provider;

        if (provider === 'github') {
          const r = await fetch('https://github.com/login/oauth/access_token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
              client_id: process.env.GITHUB_OAUTH_CLIENT_ID,
              client_secret: process.env.GITHUB_OAUTH_CLIENT_SECRET,
              code,
              redirect_uri: `${appOrigin}/auth/callback/github`,
            }),
          });
          const data = (await r.json()) as { access_token?: string };
          accessToken = data.access_token || '';
          baseUrl = 'https://api.github.com';
          label = 'GitHub';
          if (accessToken) {
            const u = await fetch('https://api.github.com/user', {
              headers: { Authorization: `Bearer ${accessToken}`, 'User-Agent': 'Loom-Agent-Harness' },
            });
            if (u.ok) {
              const userJson = (await u.json()) as { login?: string };
              if (userJson.login) accountHandle = `@${userJson.login}`;
            }
          }
        } else if (provider === 'slack') {
          const r = await fetch('https://slack.com/api/oauth.v2.access', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              client_id: process.env.SLACK_OAUTH_CLIENT_ID || '',
              client_secret: process.env.SLACK_OAUTH_CLIENT_SECRET || '',
              code,
              redirect_uri: `${appOrigin}/auth/callback/slack`,
            }),
          });
          const data = (await r.json()) as { access_token?: string; team?: { name?: string } };
          accessToken = data.access_token || '';
          baseUrl = 'https://slack.com/api';
          label = 'Slack';
          if (data.team?.name) accountHandle = data.team.name;
        } else if (provider === 'notion') {
          const basic = Buffer.from(
            `${process.env.NOTION_OAUTH_CLIENT_ID}:${process.env.NOTION_OAUTH_CLIENT_SECRET}`
          ).toString('base64');
          const r = await fetch('https://api.notion.com/v1/oauth/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Basic ${basic}` },
            body: JSON.stringify({
              grant_type: 'authorization_code',
              code,
              redirect_uri: `${appOrigin}/auth/callback/notion`,
            }),
          });
          const data = (await r.json()) as { access_token?: string; workspace_name?: string };
          accessToken = data.access_token || '';
          baseUrl = 'https://api.notion.com/v1';
          label = 'Notion';
          if (data.workspace_name) accountHandle = data.workspace_name;
        } else if (provider === 'linear') {
          const r = await fetch('https://api.linear.app/oauth/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              grant_type: 'authorization_code',
              client_id: process.env.LINEAR_OAUTH_CLIENT_ID || '',
              client_secret: process.env.LINEAR_OAUTH_CLIENT_SECRET || '',
              code,
              redirect_uri: `${appOrigin}/auth/callback/linear`,
            }),
          });
          const data = (await r.json()) as { access_token?: string };
          accessToken = data.access_token || '';
          baseUrl = 'https://api.linear.app/graphql';
          label = 'Linear';
        }

        if (!accessToken) {
          res.status(400).send(renderCallbackHtml({ ok: false, provider, error: 'Provider did not return an access token.' }));
          return;
        }

        const encrypted = encryptVaultSecret(accessToken, pending.uid);
        const claimId = crypto.randomBytes(20).toString('hex');
        completedClaims.set(claimId, {
          uid: pending.uid,
          provider,
          label,
          category: 'tool',
          baseUrl,
          defaultModel: '',
          accountHandle,
          ...encrypted,
          createdAt: Date.now(),
        });

        res.send(renderCallbackHtml({ ok: true, provider, claimId }));
      } catch (err) {
        res.status(500).send(
          renderCallbackHtml({
            ok: false,
            provider,
            error: err instanceof Error ? err.message : 'OAuth callback error.',
          })
        );
      }
    }
  );

  // Step 3: Authenticated user claims their encrypted vault blob (bound strictly to req.user.uid)
  app.post('/api/oauth/claim/:claimId', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    cleanupExpired();
    const claimId = String(req.params.claimId || '');
    const claim = completedClaims.get(claimId);
    if (!claim || claim.uid !== req.user!.uid) {
      res.status(404).json({ error: 'OAuth claim expired or not found.' });
      return;
    }
    completedClaims.delete(claimId);
    res.json({
      provider: claim.provider,
      label: claim.label,
      category: claim.category,
      authMethod: 'oauth_login',
      baseUrl: claim.baseUrl,
      defaultModel: claim.defaultModel,
      accountHandle: claim.accountHandle,
      maskedPreview: claim.maskedPreview,
      ciphertext: claim.ciphertext,
      iv: claim.iv,
      authTag: claim.authTag,
    });
  });
}
