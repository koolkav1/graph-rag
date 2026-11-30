// The provider layer for models and embeddings (D26): Bedrock, Azure Foundry,
// Vertex, OpenAI-compatible and local, over plain fetch, with no vendor SDK.
// Hosted, each one takes its cloud's own identity: the ECS task role (SigV4),
// a Container Apps managed identity, or the Cloud Run service account.

import { createHash, createHmac } from 'node:crypto';
import { UserError } from '@graph-rag-kit/tools/lib';

export interface EmbeddingProvider {
  /** "provider:model"; recorded in graph/loaded.json and on every embedding. */
  readonly id: string;
  embed(texts: string[]): Promise<number[][]>;
}

export interface ChatModel {
  readonly id: string;
  /** One reply to a system and user message; asks for JSON where the API can. */
  complete(req: { system: string; user: string }): Promise<string>;
}

export const PROVIDERS = [
  'bedrock',
  'azure-foundry',
  'vertex',
  'openai-compatible',
  'local',
] as const;
export type ProviderName = (typeof PROVIDERS)[number];

type Fetch = typeof fetch;
type Env = NodeJS.ProcessEnv;

const BATCH = 32;

interface Settings {
  prefix: 'EMBEDDING' | 'LLM';
  provider: ProviderName;
  model: string;
  endpoint: string | undefined;
  apiKey: string | undefined;
}

function settings(env: Env, prefix: Settings['prefix']): Settings | null {
  const provider = env[`${prefix}_PROVIDER`]?.trim();
  if (!provider) return null;
  if (!(PROVIDERS as readonly string[]).includes(provider))
    throw new UserError(
      `${prefix}_PROVIDER "${provider}" is not one of ${PROVIDERS.join(', ')}`,
    );
  const model = env[`${prefix}_MODEL`]?.trim();
  if (!model) throw new UserError(`${prefix}_MODEL is not set`);
  return {
    prefix,
    provider: provider as ProviderName,
    model,
    endpoint: env[`${prefix}_ENDPOINT`]?.trim() || undefined,
    apiKey: env[`${prefix}_API_KEY`]?.trim() || undefined,
  };
}

async function json(
  res: Response,
  what: string,
): Promise<Record<string, unknown>> {
  const text = await res.text();
  if (!res.ok)
    throw new UserError(`${what}: HTTP ${res.status} ${text.slice(0, 300)}`);
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new UserError(`${what}: response is not JSON`);
  }
}

/** Base URL plus a path, keeping any query string (Azure's api-version) at the end. */
export function joinUrl(base: string, path: string): string {
  const [head, query] = base.split('?');
  return `${head.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}${query ? `?${query}` : ''}`;
}

// ---------------------------------------------------------------------------
// Credentials
// ---------------------------------------------------------------------------

/** A bearer token that refreshes itself shortly before it expires. */
class CachedToken {
  private value: { token: string; until: number } | null = null;
  constructor(
    private readonly fetchToken: () => Promise<{
      token: string;
      expiresIn: number;
    }>,
  ) {}
  async get(): Promise<string> {
    if (this.value && Date.now() < this.value.until) return this.value.token;
    const t = await this.fetchToken();
    this.value = {
      token: t.token,
      until: Date.now() + Math.max(0, t.expiresIn - 120) * 1000,
    };
    return t.token;
  }
}

/** Azure managed identity (Container Apps and App Service set IDENTITY_ENDPOINT). */
function azureIdentity(env: Env, fetchImpl: Fetch): CachedToken {
  return new CachedToken(async () => {
    if (!env.IDENTITY_ENDPOINT || !env.IDENTITY_HEADER)
      throw new UserError(
        'azure-foundry: set the API key, or run with a managed identity (IDENTITY_ENDPOINT is not set)',
      );
    const url = new URL(env.IDENTITY_ENDPOINT);
    url.searchParams.set('resource', 'https://cognitiveservices.azure.com');
    url.searchParams.set('api-version', '2019-08-01');
    if (env.AZURE_CLIENT_ID)
      url.searchParams.set('client_id', env.AZURE_CLIENT_ID);
    const body = await json(
      await fetchImpl(url, {
        headers: { 'X-IDENTITY-HEADER': env.IDENTITY_HEADER },
      }),
      'azure managed identity',
    );
    return {
      token: String(body.access_token),
      expiresIn: Number(body.expires_on)
        ? Number(body.expires_on) - Date.now() / 1000
        : 3000,
    };
  });
}

/** Google service account token from the metadata server (Cloud Run, GKE, GCE). */
function googleIdentity(fetchImpl: Fetch): CachedToken {
  return new CachedToken(async () => {
    const body = await json(
      await fetchImpl(
        'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
        { headers: { 'Metadata-Flavor': 'Google' } },
      ),
      'google metadata token',
    );
    return {
      token: String(body.access_token),
      expiresIn: Number(body.expires_in ?? 3000),
    };
  });
}

export interface AwsCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
}

/** Environment variables, else the ECS container credentials endpoint (the task role). */
function awsCredentials(
  env: Env,
  fetchImpl: Fetch,
): () => Promise<AwsCredentials> {
  let cached: { creds: AwsCredentials; until: number } | null = null;
  return async () => {
    if (env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY)
      return {
        accessKeyId: env.AWS_ACCESS_KEY_ID,
        secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
        sessionToken: env.AWS_SESSION_TOKEN || undefined,
      };
    if (cached && Date.now() < cached.until) return cached.creds;
    const url = env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI
      ? `http://169.254.170.2${env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI}`
      : env.AWS_CONTAINER_CREDENTIALS_FULL_URI;
    if (!url)
      throw new UserError(
        'bedrock: no credentials; set AWS_BEARER_TOKEN_BEDROCK or AWS_ACCESS_KEY_ID, or run with an ECS task role',
      );
    const headers: Record<string, string> = {};
    if (env.AWS_CONTAINER_AUTHORIZATION_TOKEN)
      headers.Authorization = env.AWS_CONTAINER_AUTHORIZATION_TOKEN;
    const body = await json(
      await fetchImpl(url, { headers }),
      'aws container credentials',
    );
    const creds = {
      accessKeyId: String(body.AccessKeyId),
      secretAccessKey: String(body.SecretAccessKey),
      sessionToken: body.Token ? String(body.Token) : undefined,
    };
    const expires = Date.parse(String(body.Expiration ?? ''));
    cached = {
      creds,
      until: Number.isNaN(expires) ? Date.now() + 300_000 : expires - 300_000,
    };
    return creds;
  };
}

const sha256 = (data: string) =>
  createHash('sha256').update(data, 'utf8').digest('hex');
const hmac = (key: string | Buffer, data: string) =>
  createHmac('sha256', key).update(data, 'utf8').digest();

/** RFC 3986 encoding, as SigV4 wants it. */
const rfc3986 = (s: string) =>
  encodeURIComponent(s).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/**
 * AWS Signature Version 4 headers for a request. Path segments are encoded
 * again on top of the request's own encoding, as every service but S3 expects.
 */
export function signV4(req: {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string;
  region: string;
  service: string;
  credentials: AwsCredentials;
  date: Date;
}): Record<string, string> {
  const url = new URL(req.url);
  const amzDate = req.date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    ...req.headers,
    host: url.host,
    'x-amz-date': amzDate,
  };
  if (req.credentials.sessionToken)
    headers['x-amz-security-token'] = req.credentials.sessionToken;
  const names = Object.keys(headers)
    .map((h) => h.toLowerCase())
    .sort();
  const lower = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  const canonicalHeaders = names
    .map((h) => `${h}:${lower[h].trim().replace(/\s+/g, ' ')}\n`)
    .join('');
  const query = [...url.searchParams.entries()]
    .map(([k, v]) => [rfc3986(k), rfc3986(v)])
    .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : 1) : a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const path =
    url.pathname
      .split('/')
      .map((seg) => rfc3986(seg))
      .join('/') || '/';
  const canonical = [
    req.method,
    path,
    query,
    canonicalHeaders,
    names.join(';'),
    sha256(req.body),
  ].join('\n');
  const scope = `${day}/${req.region}/${req.service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join(
    '\n',
  );
  const key = hmac(
    hmac(
      hmac(hmac(`AWS4${req.credentials.secretAccessKey}`, day), req.region),
      req.service,
    ),
    'aws4_request',
  );
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${req.credentials.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
  };
}

// ---------------------------------------------------------------------------
// Transports per provider
// ---------------------------------------------------------------------------

type Post = (url: string, body: unknown) => Promise<Record<string, unknown>>;
type Headers = Record<string, string>;

const bearer = (key: string | undefined): Headers =>
  key ? { authorization: `Bearer ${key}` } : {};

function bearerPost(
  what: string,
  fetchImpl: Fetch,
  auth: () => Promise<Headers>,
): Post {
  return async (url, body) =>
    json(
      await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(await auth()) },
        body: JSON.stringify(body),
      }),
      what,
    );
}

interface Wire {
  /** Base URL for OpenAI-shaped APIs. */
  base: string;
  post: Post;
}

function openAiWire(s: Settings, env: Env, fetchImpl: Fetch): Wire {
  const what = `${s.prefix} ${s.provider}`;
  switch (s.provider) {
    case 'openai-compatible': {
      if (!s.endpoint)
        throw new UserError(
          `${s.prefix}_ENDPOINT is required for openai-compatible (the base URL, e.g. ending in /v1)`,
        );
      return {
        base: s.endpoint,
        post: bearerPost(what, fetchImpl, async () => bearer(s.apiKey)),
      };
    }
    case 'local':
      return {
        base: s.endpoint ?? 'http://localhost:11434/v1',
        post: bearerPost(what, fetchImpl, async () => bearer(s.apiKey)),
      };
    case 'azure-foundry': {
      if (!s.endpoint)
        throw new UserError(
          `${s.prefix}_ENDPOINT is required for azure-foundry (e.g. https://<resource>.openai.azure.com/openai/v1)`,
        );
      const identity = azureIdentity(env, fetchImpl);
      return {
        base: s.endpoint,
        post: bearerPost(what, fetchImpl, async (): Promise<Headers> =>
          s.apiKey ? { 'api-key': s.apiKey } : bearer(await identity.get()),
        ),
      };
    }
    case 'vertex': {
      const project = env.VERTEX_PROJECT || env.GOOGLE_CLOUD_PROJECT;
      const location = env.VERTEX_LOCATION || 'us-central1';
      if (!s.endpoint && !project)
        throw new UserError(
          'vertex: set VERTEX_PROJECT (or GOOGLE_CLOUD_PROJECT), or the full endpoint',
        );
      const identity = googleIdentity(fetchImpl);
      return {
        base:
          s.endpoint ??
          `https://${location}-aiplatform.googleapis.com/v1/projects/${project}/locations/${location}`,
        post: bearerPost(what, fetchImpl, async () =>
          bearer(s.apiKey ?? (await identity.get())),
        ),
      };
    }
    case 'bedrock': {
      const region = env.AWS_REGION || env.AWS_DEFAULT_REGION;
      if (!region) throw new UserError('bedrock: AWS_REGION is not set');
      const apiKey = s.apiKey ?? env.AWS_BEARER_TOKEN_BEDROCK;
      const creds = awsCredentials(env, fetchImpl);
      return {
        base: s.endpoint ?? `https://bedrock-runtime.${region}.amazonaws.com`,
        post: async (url, body) => {
          const payload = JSON.stringify(body);
          const headers: Record<string, string> = {
            'content-type': 'application/json',
            accept: 'application/json',
          };
          const signed = apiKey
            ? { ...headers, authorization: `Bearer ${apiKey}` }
            : signV4({
                method: 'POST',
                url,
                headers,
                body: payload,
                region,
                service: 'bedrock',
                credentials: await creds(),
                date: new Date(),
              });
          return json(
            await fetchImpl(url, {
              method: 'POST',
              headers: signed,
              body: payload,
            }),
            what,
          );
        },
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Embeddings
// ---------------------------------------------------------------------------

function bedrockEmbed(s: Settings, wire: Wire) {
  const url = joinUrl(wire.base, `model/${encodeURIComponent(s.model)}/invoke`);
  if (s.model.startsWith('cohere.'))
    return async (texts: string[]) => {
      const body = await wire.post(url, {
        texts,
        input_type: 'search_document',
      });
      const e = body.embeddings as number[][] | { float: number[][] };
      return Array.isArray(e) ? e : e.float;
    };
  // Amazon Titan Text Embeddings take one text per call.
  return async (texts: string[]) => {
    const out: number[][] = [];
    for (const inputText of texts) {
      const body = await wire.post(url, { inputText, normalize: true });
      out.push(body.embedding as number[]);
    }
    return out;
  };
}

/** The embedding provider EMBEDDING_PROVIDER names. There is no default (D26). */
export function embeddingFromEnv(
  env: Env,
  fetchImpl: Fetch = fetch,
): EmbeddingProvider {
  const s = settings(env, 'EMBEDDING');
  if (!s)
    throw new UserError(
      `EMBEDDING_PROVIDER is not set. Phase 3 needs an embedding model: set EMBEDDING_PROVIDER (${PROVIDERS.join(', ')}) and EMBEDDING_MODEL. There is no default.`,
    );
  const wire = openAiWire(s, env, fetchImpl);
  let call: (texts: string[]) => Promise<number[][]>;
  if (s.provider === 'bedrock') call = bedrockEmbed(s, wire);
  else if (s.provider === 'vertex') {
    const url = joinUrl(
      wire.base,
      `publishers/google/models/${s.model}:predict`,
    );
    call = async (texts) => {
      const body = await wire.post(url, {
        instances: texts.map((content) => ({
          content,
          task_type: 'RETRIEVAL_DOCUMENT',
        })),
      });
      return (body.predictions as { embeddings: { values: number[] } }[]).map(
        (p) => p.embeddings.values,
      );
    };
  } else {
    const url = joinUrl(wire.base, 'embeddings');
    call = async (texts) => {
      const body = await wire.post(url, { model: s.model, input: texts });
      return [...(body.data as { index: number; embedding: number[] }[])]
        .sort((a, b) => a.index - b.index)
        .map((d) => d.embedding);
    };
  }
  return {
    id: `${s.provider}:${s.model}`,
    async embed(texts) {
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += BATCH) {
        const part = texts.slice(i, i + BATCH);
        const vectors = await call(part);
        if (vectors.length !== part.length)
          throw new UserError(
            `${s.provider}: asked for ${part.length} embeddings, got ${vectors.length}`,
          );
        out.push(...vectors);
      }
      return out;
    },
  };
}

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------

/** The model LLM_PROVIDER names, or null when it is not set. */
export function chatFromEnv(
  env: Env,
  fetchImpl: Fetch = fetch,
): ChatModel | null {
  const s = settings(env, 'LLM');
  if (!s) return null;
  const wire = openAiWire(s, env, fetchImpl);
  if (s.provider === 'bedrock') {
    const url = joinUrl(
      wire.base,
      `model/${encodeURIComponent(s.model)}/converse`,
    );
    return {
      id: `bedrock:${s.model}`,
      async complete({ system, user }) {
        const body = await wire.post(url, {
          system: [{ text: system }],
          messages: [{ role: 'user', content: [{ text: user }] }],
          inferenceConfig: { temperature: 0 },
        });
        const content = (
          body.output as { message: { content: { text?: string }[] } }
        ).message.content;
        return content.map((c) => c.text ?? '').join('');
      },
    };
  }
  // Vertex serves an OpenAI-compatible chat API under endpoints/openapi.
  const base =
    s.provider === 'vertex' && !s.endpoint
      ? joinUrl(wire.base, 'endpoints/openapi')
      : wire.base;
  const url = joinUrl(base, 'chat/completions');
  return {
    id: `${s.provider}:${s.model}`,
    async complete({ system, user }) {
      const body = await wire.post(url, {
        model: s.model,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      });
      const choice = (body.choices as { message: { content: string } }[])[0];
      return choice?.message?.content ?? '';
    },
  };
}
