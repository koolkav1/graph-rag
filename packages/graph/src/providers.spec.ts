import { chatFromEnv, embeddingFromEnv, joinUrl, signV4 } from './providers.js';

interface Call {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

/** A fetch that records requests and answers from a function. */
function fakeFetch(answer: (call: Call) => unknown) {
  const calls: Call[] = [];
  const impl = (async (input: string | URL, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      headers: Object.fromEntries(
        Object.entries((init?.headers as Record<string, string>) ?? {}),
      ),
      body: init?.body ? JSON.parse(String(init.body)) : null,
    };
    calls.push(call);
    return new Response(JSON.stringify(answer(call)), { status: 200 });
  }) as typeof fetch;
  return { impl, calls };
}

describe('SigV4', () => {
  it('matches the AWS documentation example', () => {
    // From the AWS General Reference "Signature Version 4 signing process" example.
    const headers = signV4({
      method: 'GET',
      url: 'https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08',
      headers: {
        'content-type': 'application/x-www-form-urlencoded; charset=utf-8',
      },
      body: '',
      region: 'us-east-1',
      service: 'iam',
      credentials: {
        accessKeyId: 'AKIDEXAMPLE',
        secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
      },
      date: new Date('2015-08-30T12:36:00Z'),
    });
    expect(headers.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request, ' +
        'SignedHeaders=content-type;host;x-amz-date, ' +
        'Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7',
    );
  });
});

describe('embedding providers', () => {
  it('has no default: fails until EMBEDDING_PROVIDER is set, and names the fix', () => {
    expect(() => embeddingFromEnv({})).toThrow(/EMBEDDING_PROVIDER is not set/);
    expect(() =>
      embeddingFromEnv({ EMBEDDING_PROVIDER: 'magic', EMBEDDING_MODEL: 'x' }),
    ).toThrow(/not one of bedrock, azure-foundry/);
    expect(() =>
      embeddingFromEnv({ EMBEDDING_PROVIDER: 'openai-compatible' }),
    ).toThrow(/EMBEDDING_MODEL is not set/);
  });

  it('calls an OpenAI-compatible API in batches and keeps the order', async () => {
    const f = fakeFetch((c) => {
      const input = (c.body as { input: string[] }).input;
      return {
        data: input
          .map((t, index) => ({ index, embedding: [t.length, index] }))
          .reverse(),
      };
    });
    const p = embeddingFromEnv(
      {
        EMBEDDING_PROVIDER: 'openai-compatible',
        EMBEDDING_MODEL: 'embed-small',
        EMBEDDING_ENDPOINT: 'https://models.example.com/v1/',
        EMBEDDING_API_KEY: 'k',
      },
      f.impl,
    );
    expect(p.id).toBe('openai-compatible:embed-small');
    const texts = Array.from({ length: 40 }, (_, i) => 'x'.repeat(i + 1));
    const vectors = await p.embed(texts);
    expect(vectors).toHaveLength(40);
    expect(vectors[39]).toEqual([40, 7]);
    expect(f.calls).toHaveLength(2);
    expect(f.calls[0].url).toBe('https://models.example.com/v1/embeddings');
    expect(f.calls[0].headers.authorization).toBe('Bearer k');
    expect(f.calls[0].body).toMatchObject({ model: 'embed-small' });
  });

  it('uses a local server without a key by default', async () => {
    const f = fakeFetch(() => ({ data: [{ index: 0, embedding: [1] }] }));
    const p = embeddingFromEnv(
      { EMBEDDING_PROVIDER: 'local', EMBEDDING_MODEL: 'nomic-embed-text' },
      f.impl,
    );
    await p.embed(['a']);
    expect(f.calls[0].url).toBe('http://localhost:11434/v1/embeddings');
    expect(f.calls[0].headers.authorization).toBeUndefined();
  });

  it('takes an Azure key, or the managed identity, and keeps api-version last', async () => {
    const f = fakeFetch((c) =>
      c.url.includes('identity')
        ? {
            access_token: 'mi-token',
            expires_on: String(Date.now() / 1000 + 3600),
          }
        : { data: [{ index: 0, embedding: [1] }] },
    );
    const keyed = embeddingFromEnv(
      {
        EMBEDDING_PROVIDER: 'azure-foundry',
        EMBEDDING_MODEL: 'text-embed',
        EMBEDDING_ENDPOINT:
          'https://res.services.ai.azure.com/models?api-version=2024-05-01-preview',
        EMBEDDING_API_KEY: 'az-key',
      },
      f.impl,
    );
    await keyed.embed(['a']);
    expect(f.calls[0].url).toBe(
      'https://res.services.ai.azure.com/models/embeddings?api-version=2024-05-01-preview',
    );
    expect(f.calls[0].headers['api-key']).toBe('az-key');
    const identity = embeddingFromEnv(
      {
        EMBEDDING_PROVIDER: 'azure-foundry',
        EMBEDDING_MODEL: 'text-embed',
        EMBEDDING_ENDPOINT: 'https://res.openai.azure.com/openai/v1',
        IDENTITY_ENDPOINT: 'http://localhost:42356/msi/identity',
        IDENTITY_HEADER: 'secret-header',
      },
      f.impl,
    );
    await identity.embed(['a']);
    await identity.embed(['b']);
    const tokenCalls = f.calls.filter((c) => c.url.includes('identity'));
    expect(tokenCalls).toHaveLength(1);
    expect(tokenCalls[0].url).toContain(
      'resource=https%3A%2F%2Fcognitiveservices.azure.com',
    );
    expect(tokenCalls[0].headers['X-IDENTITY-HEADER']).toBe('secret-header');
    expect(f.calls.at(-1)!.headers.authorization).toBe('Bearer mi-token');
  });

  it('calls Vertex predict with the metadata server token', async () => {
    const f = fakeFetch((c) =>
      c.url.includes('metadata')
        ? { access_token: 'gcp-token', expires_in: 3599 }
        : {
            predictions: (c.body as { instances: unknown[] }).instances.map(
              () => ({ embeddings: { values: [0.5] } }),
            ),
          },
    );
    const p = embeddingFromEnv(
      {
        EMBEDDING_PROVIDER: 'vertex',
        EMBEDDING_MODEL: 'text-embedding-005',
        VERTEX_PROJECT: 'proj',
        VERTEX_LOCATION: 'europe-west4',
      },
      f.impl,
    );
    expect(await p.embed(['a', 'b'])).toEqual([[0.5], [0.5]]);
    const predict = f.calls.find((c) => c.url.includes(':predict'))!;
    expect(predict.url).toBe(
      'https://europe-west4-aiplatform.googleapis.com/v1/projects/proj/locations/europe-west4/publishers/google/models/text-embedding-005:predict',
    );
    expect(predict.headers.authorization).toBe('Bearer gcp-token');
  });

  it('calls Bedrock with an API key, or signs with the ECS task role', async () => {
    const f = fakeFetch((c) =>
      c.url.startsWith('http://169.254.170.2')
        ? {
            AccessKeyId: 'ASIA',
            SecretAccessKey: 'secret',
            Token: 'session',
            Expiration: new Date(Date.now() + 3_600_000).toISOString(),
          }
        : c.url.includes('cohere')
          ? { embeddings: { float: [[1], [2]] } }
          : { embedding: [9] },
    );
    const titan = embeddingFromEnv(
      {
        EMBEDDING_PROVIDER: 'bedrock',
        EMBEDDING_MODEL: 'amazon.titan-embed-text-v2:0',
        AWS_REGION: 'eu-west-1',
        AWS_BEARER_TOKEN_BEDROCK: 'br-key',
      },
      f.impl,
    );
    expect(await titan.embed(['a', 'b'])).toEqual([[9], [9]]);
    expect(f.calls[0].url).toBe(
      'https://bedrock-runtime.eu-west-1.amazonaws.com/model/amazon.titan-embed-text-v2%3A0/invoke',
    );
    expect(f.calls[0].headers.authorization).toBe('Bearer br-key');
    const cohere = embeddingFromEnv(
      {
        EMBEDDING_PROVIDER: 'bedrock',
        EMBEDDING_MODEL: 'cohere.embed-english-v3',
        AWS_REGION: 'eu-west-1',
        AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: '/v2/credentials/abc',
      },
      f.impl,
    );
    expect(await cohere.embed(['a', 'b'])).toEqual([[1], [2]]);
    const signed = f.calls.at(-1)!;
    expect(signed.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=ASIA\/\d{8}\/eu-west-1\/bedrock\/aws4_request, SignedHeaders=accept;content-type;host;x-amz-date;x-amz-security-token, Signature=[0-9a-f]{64}$/,
    );
    expect(signed.headers['x-amz-security-token']).toBe('session');
  });
});

describe('chat models', () => {
  it('is optional: null when LLM_PROVIDER is not set', () => {
    expect(chatFromEnv({})).toBeNull();
  });

  it('asks an OpenAI-compatible API for JSON at temperature 0', async () => {
    const f = fakeFetch(() => ({
      choices: [{ message: { content: '{"ok":true}' } }],
    }));
    const m = chatFromEnv(
      {
        LLM_PROVIDER: 'openai-compatible',
        LLM_MODEL: 'judge',
        LLM_ENDPOINT: 'https://models.example.com/v1',
        LLM_API_KEY: 'k',
      },
      f.impl,
    )!;
    expect(await m.complete({ system: 's', user: 'u' })).toBe('{"ok":true}');
    expect(f.calls[0].url).toBe(
      'https://models.example.com/v1/chat/completions',
    );
    expect(f.calls[0].body).toMatchObject({
      model: 'judge',
      temperature: 0,
      response_format: { type: 'json_object' },
    });
  });

  it('uses the Bedrock Converse API and the Vertex OpenAI endpoint', async () => {
    const f = fakeFetch((c) =>
      c.url.includes('converse')
        ? {
            output: {
              message: { content: [{ text: '{"a"' }, { text: ':1}' }] },
            },
          }
        : { choices: [{ message: { content: '{}' } }] },
    );
    const bedrock = chatFromEnv(
      {
        LLM_PROVIDER: 'bedrock',
        LLM_MODEL: 'some.model-v1:0',
        AWS_REGION: 'us-east-1',
        LLM_API_KEY: 'key',
      },
      f.impl,
    )!;
    expect(await bedrock.complete({ system: 's', user: 'u' })).toBe('{"a":1}');
    expect(f.calls[0].body).toMatchObject({ system: [{ text: 's' }] });
    const vertex = chatFromEnv(
      {
        LLM_PROVIDER: 'vertex',
        LLM_MODEL: 'google/gemini',
        VERTEX_PROJECT: 'p',
        LLM_API_KEY: 'token',
      },
      f.impl,
    )!;
    await vertex.complete({ system: 's', user: 'u' });
    expect(f.calls.at(-1)!.url).toBe(
      'https://us-central1-aiplatform.googleapis.com/v1/projects/p/locations/us-central1/endpoints/openapi/chat/completions',
    );
  });

  it('joins URLs without doubling slashes', () => {
    expect(joinUrl('https://a/b/', '/c')).toBe('https://a/b/c');
    expect(joinUrl('https://a/b?x=1', 'c')).toBe('https://a/b/c?x=1');
  });
});
