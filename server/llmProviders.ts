import { type FunctionDeclaration, GoogleGenAI, Type } from '@google/genai';
import { validateOutboundUrl } from './ssrf.ts';

export type ProviderId =
  | 'gemini'
  | 'openai'
  | 'deepseek'
  | 'anthropic'
  | 'openrouter'
  | 'groq'
  | 'xai'
  | 'custom';

export interface UnifiedToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<
      string,
      {
        type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
        description: string;
        enum?: string[];
        items?: { type: 'string' };
      }
    >;
    required?: string[];
  };
}

export interface UnifiedToolCall {
  id: string;
  nativeId?: string;
  name: string;
  args: Record<string, unknown>;
}

export interface UnifiedAttachment {
  name: string;
  mimeType: string;
  base64Data?: string;
}

export interface UnifiedMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  attachments?: UnifiedAttachment[];
  toolCalls?: UnifiedToolCall[];
  toolCallId?: string;
  toolName?: string;
}

export interface UnifiedTurnResponse {
  text: string;
  toolCalls: UnifiedToolCall[];
  rawGeminiContent?: unknown;
}

export interface ProviderRuntimeConfig {
  provider: ProviderId;
  model: string;
  apiKey?: string;
  baseUrl?: string;
}

export const PROVIDER_DEFAULTS: Record<
  ProviderId,
  { name: string; baseUrl: string; defaultModel: string; models: string[] }
> = {
  gemini: {
    name: 'Google Gemini (Built-in)',
    baseUrl: 'https://generativelanguage.googleapis.com',
    defaultModel: 'gemini-4-hydrogen',
    models: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
  },
  openrouter: {
    name: 'OpenRouter (All LLMs)',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'deepseek/deepseek-chat',
    models: [
      'deepseek/deepseek-chat',
      'deepseek/deepseek-r1',
      'openai/gpt-4o',
      'openai/gpt-4o-mini',
      'anthropic/claude-3.7-sonnet',
      'meta-llama/llama-3.3-70b-instruct',
    ],
  },
  deepseek: {
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner'],
  },
  openai: {
    name: 'OpenAI / ChatGPT',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o', 'gpt-4o-mini', 'o3-mini'],
  },
  anthropic: {
    name: 'Anthropic Claude',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-3-7-sonnet-latest',
    models: ['claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'],
  },
  groq: {
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    models: ['llama-3.3-70b-versatile', 'qwen-qwq-32b'],
  },
  xai: {
    name: 'xAI Grok',
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-2-latest',
    models: ['grok-2-latest', 'grok-2-mini'],
  },
  custom: {
    name: 'Custom OpenAI-Compatible',
    baseUrl: '',
    defaultModel: 'default-model',
    models: [],
  },
};

function getBuiltInGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function mapTypeToGemini(t: string): Type {
  switch (t) {
    case 'number':
      return Type.NUMBER;
    case 'integer':
      return Type.INTEGER;
    case 'boolean':
      return Type.BOOLEAN;
    case 'array':
      return Type.ARRAY;
    case 'object':
      return Type.OBJECT;
    default:
      return Type.STRING;
  }
}

function toGeminiFunctionDeclarations(tools: UnifiedToolDefinition[]): FunctionDeclaration[] {
  return tools.map((tool) => {
    const props: Record<string, Record<string, unknown>> = {};
    for (const [key, spec] of Object.entries(tool.parameters.properties)) {
      const entry: Record<string, unknown> = {
        type: mapTypeToGemini(spec.type),
        description: spec.description,
      };
      if (spec.enum) entry.enum = spec.enum;
      if (spec.type === 'array') {
        entry.items = { type: Type.STRING };
      }
      props[key] = entry;
    }
    return {
      name: tool.name,
      description: tool.description,
      parameters: {
        type: Type.OBJECT,
        properties: props as never,
        required: tool.parameters.required ?? [],
      },
    };
  });
}

export async function runLlmTurn(params: {
  config: ProviderRuntimeConfig;
  systemInstruction: string;
  messages: UnifiedMessage[];
  geminiHistory?: unknown[];
  tools: UnifiedToolDefinition[];
}): Promise<UnifiedTurnResponse> {
  const { config, systemInstruction, messages, tools } = params;

  if (config.provider === 'gemini') {
    const ai = getBuiltInGeminiClient();
    const model = config.model || 'gemini-4-hydrogen';
    const contents = params.geminiHistory
      ? params.geminiHistory
      : messages.map((m) => {
          const parts: Array<Record<string, unknown>> = [{ text: m.content }];
          if (m.attachments?.length) {
            for (const att of m.attachments) {
              if (att.base64Data) {
                parts.push({
                  inlineData: {
                    mimeType: att.mimeType,
                    data: att.base64Data,
                  },
                });
              }
            }
          }
          return {
            role: m.role === 'assistant' ? 'model' : 'user',
            parts,
          };
        });

    const response = await ai.models.generateContent({
      model,
      contents: contents as never,
      config: {
        systemInstruction,
        tools: tools.length > 0 ? [{ functionDeclarations: toGeminiFunctionDeclarations(tools) }] : undefined,
      },
    });

    const rawCalls = response.functionCalls ?? [];
    const toolCalls: UnifiedToolCall[] = rawCalls.map((fc, idx) => ({
      id: fc.id || `call_${Date.now()}_${idx}`,
      nativeId: fc.id || undefined,
      name: fc.name || '',
      args: (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>,
    }));

    return {
      text: response.text ?? '',
      toolCalls,
      rawGeminiContent: response.candidates?.[0]?.content,
    };
  }

  if (!config.apiKey) {
    throw new Error(`No API key or login token found for provider "${config.provider}". Connect it in Connector Vault.`);
  }

  if (config.provider === 'anthropic') {
    const baseUrl = (config.baseUrl || PROVIDER_DEFAULTS.anthropic.baseUrl).replace(/\/+$/, '');
    const endpoint = `${baseUrl}/messages`;
    await validateOutboundUrl(endpoint);

    const anthropicMessages = messages.map((m) => {
      if (m.role === 'tool') {
        return {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: m.toolCallId || 'tool_0',
              content: m.content,
            },
          ],
        };
      }
      if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
        const blocks: Array<Record<string, unknown>> = [];
        if (m.content) blocks.push({ type: 'text', text: m.content });
        for (const tc of m.toolCalls) {
          blocks.push({
            type: 'tool_use',
            id: tc.id,
            name: tc.name,
            input: tc.args,
          });
        }
        return { role: 'assistant', content: blocks };
      }
      if (m.role === 'user' && m.attachments?.length) {
        const blocks: Array<Record<string, unknown>> = [];
        for (const att of m.attachments) {
          if (!att.base64Data) continue;
          if (att.mimeType.startsWith('image/')) {
            blocks.push({
              type: 'image',
              source: {
                type: 'base64',
                media_type: att.mimeType,
                data: att.base64Data,
              },
            });
          } else if (att.mimeType === 'application/pdf') {
            blocks.push({
              type: 'document',
              source: {
                type: 'base64',
                media_type: 'application/pdf',
                data: att.base64Data,
              },
            });
          }
        }
        blocks.push({ type: 'text', text: m.content });
        return { role: 'user', content: blocks };
      }
      return { role: m.role, content: m.content };
    });

    const anthropicTools = tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters,
    }));

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: config.model || PROVIDER_DEFAULTS.anthropic.defaultModel,
        max_tokens: 4096,
        system: systemInstruction,
        messages: anthropicMessages,
        tools: anthropicTools.length > 0 ? anthropicTools : undefined,
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Anthropic API error (${res.status}): ${errText.slice(0, 300)}`);
    }

    const data = (await res.json()) as {
      content?: Array<{ type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }>;
    };

    const textParts: string[] = [];
    const toolCalls: UnifiedToolCall[] = [];

    for (const block of data.content ?? []) {
      if (block.type === 'text' && block.text) textParts.push(block.text);
      if (block.type === 'tool_use' && block.name) {
        toolCalls.push({
          id: block.id || `anth_${Date.now()}`,
          name: block.name,
          args: block.input ?? {},
        });
      }
    }

    return { text: textParts.join('\n'), toolCalls };
  }

  // OpenAI-compatible path: OpenAI, DeepSeek, OpenRouter, Groq, xAI, Custom
  const fallbackBase = PROVIDER_DEFAULTS[config.provider]?.baseUrl || '';
  const baseUrl = (config.baseUrl || fallbackBase).replace(/\/+$/, '');
  if (!baseUrl) {
    throw new Error('Base URL is required for custom OpenAI-compatible providers.');
  }

  const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
  await validateOutboundUrl(endpoint);

  const openAiMessages: Array<Record<string, unknown>> = [
    { role: 'system', content: systemInstruction },
    ...messages.map((m) => {
      if (m.role === 'tool') {
        return {
          role: 'tool',
          tool_call_id: m.toolCallId || 'call_0',
          content: m.content,
        };
      }
      if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
        return {
          role: 'assistant',
          content: m.content || null,
          tool_calls: m.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: {
              name: tc.name,
              arguments: JSON.stringify(tc.args ?? {}),
            },
          })),
        };
      }
      if (m.role === 'user' && m.attachments?.length) {
        const imageParts = m.attachments
          .filter((att) => att.base64Data && att.mimeType.startsWith('image/'))
          .map((att) => ({
            type: 'image_url',
            image_url: { url: `data:${att.mimeType};base64,${att.base64Data}` },
          }));
        if (imageParts.length > 0) {
          return {
            role: 'user',
            content: [{ type: 'text', text: m.content }, ...imageParts],
          };
        }
      }
      return { role: m.role, content: m.content };
    }),
  ];

  const openAiTools = tools.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${config.apiKey}`,
  };
  if (config.provider === 'openrouter') {
    headers['HTTP-Referer'] = process.env.APP_URL || 'https://loom-agent-harness.app';
    headers['X-Title'] = 'Loom Agent Harness';
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: config.model || PROVIDER_DEFAULTS[config.provider]?.defaultModel || 'gpt-4o-mini',
      messages: openAiMessages,
      tools: openAiTools.length > 0 ? openAiTools : undefined,
      tool_choice: openAiTools.length > 0 ? 'auto' : undefined,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`${config.provider.toUpperCase()} API error (${res.status}): ${errText.slice(0, 300)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{
      message?: {
        content?: string | null;
        tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }>;
      };
    }>;
  };

  const msg = data.choices?.[0]?.message;
  const toolCalls: UnifiedToolCall[] = (msg?.tool_calls ?? []).map((tc, idx) => {
    let parsedArgs: Record<string, unknown> = {};
    if (tc.function?.arguments) {
      try {
        parsedArgs = JSON.parse(tc.function.arguments) as Record<string, unknown>;
      } catch {
        parsedArgs = { raw: tc.function.arguments };
      }
    }
    return {
      id: tc.id || `oai_${Date.now()}_${idx}`,
      name: tc.function?.name || '',
      args: parsedArgs,
    };
  });

  return {
    text: msg?.content ?? '',
    toolCalls,
  };
}

export async function testProviderConnection(config: ProviderRuntimeConfig): Promise<{
  ok: boolean;
  latencyMs: number;
  message: string;
}> {
  const start = Date.now();
  try {
    const turn = await runLlmTurn({
      config,
      systemInstruction: 'Reply with OK in two characters.',
      messages: [{ role: 'user', content: 'Ping' }],
      tools: [],
    });
    return {
      ok: true,
      latencyMs: Date.now() - start,
      message: `Connected (${turn.text.trim().slice(0, 40) || 'OK'})`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      message: err instanceof Error ? err.message : 'Connection test failed',
    };
  }
}
