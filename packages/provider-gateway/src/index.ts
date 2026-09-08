import { createHash, randomUUID } from 'node:crypto';
import { deflateSync } from 'node:zlib';

const FAKE_VIDEO_MP4_BASE64 = [
  'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAYybW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAAPoAAQAAAQAA',
  'AAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwAA',
  'Ash0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAAPoAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAA',
  'AAAAAAAAAAAAAABAAAAAAEAAAABAAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAD6AAAEAAABAAAAAAJAbWRpYQAAACBtZGhk',
  'AAAAAAAAAAAAAAAAAAAwAAAADABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAAB621p',
  'bmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAatzdGJsAAAAv3N0c2QA',
  'AAAAAAAAAQAAAK9hdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAEAAQABIAAAASAAAAAAAAAABFUxhdmM2MS4xOS4xMDAgbGli',
  'eDI2NAAAAAAAAAAAAAAAGP//AAAANWF2Y0MBZAAK/+EAGGdkAAqs2UQmwEQAAAMABAAAAwDAPEiWWAEABmjr48siwP34+AAAAAAQ',
  'cGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAABkIAAAZCAAAAAYc3R0cwAAAAAAAAABAAAABgAAAgAAAAAUc3RzcwAAAAAAAAABAAAA',
  'AQAAAEBjdHRzAAAAAAAAAAYAAAABAAAEAAAAAAEAAAoAAAAAAQAABAAAAAABAAAAAAAAAAEAAAIAAAAAAQAABAAAAAAoc3RzYwAA',
  'AAAAAAACAAAAAQAAAAIAAAABAAAAAgAAAAEAAAABAAAALHN0c3oAAAAAAAAAAAAAAAYAAALbAAAADgAAAAwAAAAMAAAADAAAABQA',
  'AAAkc3RjbwAAAAAAAAAFAAAGYgAACWIAAAl6AAAJkgAACaoAAAKVdHJhawAAAFx0a2hkAAAAAwAAAAAAAAAAAAAAAgAAAAAAAAD6',
  'AAAAAAAAAAAAAAABAQAAAAABAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAJGVkdHMAAAAcZWxz',
  'dAAAAAAAAAABAAAA+gAABAAAAQAAAAACDW1kaWEAAAAgbWRoZAAAAAAAAAAAAAAAAAAAu4AAADLgVcQAAAAAAC1oZGxyAAAAAAAA',
  'AABzb3VuAAAAAAAAAAAAAAAAU291bmRIYW5kbGVyAAAAAbhtaW5mAAAAEHNtaGQAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAA',
  'AAAAAQAAAAx1cmwgAAAAAQAAAXxzdGJsAAAAfnN0c2QAAAAAAAAAAQAAAG5tcDRhAAAAAAAAAAEAAAAAAAAAAAACABAAAAAAu4AA',
  'AAAAADZlc2RzAAAAAAOAgIAlAAIABICAgBdAFQAAAAAB9AAAAArwBYCAgAURkFblAAaAgIABAgAAABRidHJ0AAAAAAAB9AAAAArw',
  'AAAAIHN0dHMAAAAAAAAAAgAAAAwAAAQAAAAAAQAAAuAAAAA0c3RzYwAAAAAAAAADAAAAAQAAAAEAAAABAAAAAgAAAAIAAAABAAAA',
  'BQAAAAYAAAABAAAASHN0c3oAAAAAAAAAAAAAAA0AAAAXAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAA',
  'AAYAAAAGAAAAJHN0Y28AAAAAAAAABQAACUsAAAluAAAJhgAACZ4AAAm+AAAAGnNncGQBAAAAcm9sbAAAAAIAAAAB//8AAAAcc2Jn',
  'cAAAAAByb2xsAAAAAQAAAA0AAAABAAAAYXVkdGEAAABZbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAA',
  'AAAsaWxzdAAAACSpdG9vAAAAHGRhdGEAAAABAAAAAExhdmY2MS43LjEwMAAAAAhmcmVlAAADiG1kYXQAAAKuBgX//6rcRem95tlI',
  't5Ys2CDZI+7veDI2NCAtIGNvcmUgMTY0IHIzMTkwIDdlZDc1M2IgLSBILjI2NC9NUEVHLTQgQVZDIGNvZGVjIC0gQ29weWxlZnQg',
  'MjAwMy0yMDI0IC0gaHR0cDovL3d3dy52aWRlb2xhbi5vcmcveDI2NC5odG1sIC0gb3B0aW9uczogY2FiYWM9MSByZWY9MyBkZWJs',
  'b2NrPTE6MDowIGFuYWx5c2U9MHgzOjB4MTEzIG1lPWhleCBzdWJtZT03IHBzeT0xIHBzeV9yZD0xLjAwOjAuMDAgbWl4ZWRfcmVm',
  'PTEgbWVfcmFuZ2U9MTYgY2hyb21hX21lPTEgdHJlbGxpcz0xIDh4OGRjdD0xIGNxbT0wIGRlYWR6b25lPTIxLDExIGZhc3RfcHNr',
  'aXA9MSBjaHJvbWFfcXBfb2Zmc2V0PS0yIHRocmVhZHM9MiBsb29rYWhlYWRfdGhyZWFkcz0xIHNsaWNlZF90aHJlYWRzPTAgbnI9',
  'MCBkZWNpbWF0ZT0xIGludGVybGFjZWQ9MCBibHVyYXlfY29tcGF0PTAgY29uc3RyYWluZWRfaW50cmE9MCBiZnJhbWVzPTMgYl9w',
  'eXJhbWlkPTIgYl9hZGFwdD0xIGJfYmlhcz0wIGRpcmVjdD0xIHdlaWdodGI9MSBvcGVuX2dvcD0wIHdlaWdodHA9MiBrZXlpbnQ9',
  'MjUwIGtleWludF9taW49MjQgc2NlbmVjdXQ9NDAgaW50cmFfcmVmcmVzaD0wIHJjX2xvb2thaGVhZD00MCByYz1jcmYgbWJ0cmVl',
  'PTEgY3JmPTIzLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MToxLjAwAIAA',
  'AAAlZYiEADf//uED+BTV6x5g8eBQNVy5G3Eo6fIA1vE5v/kTEDNdcQAAAApBmiRsQv/+jNNg3gIATGF2YzYxLjE5LjEwMABCIAjB',
  'GDgAAAAIQZ5CeIX/CbkhEARgjBwhEARgjBwAAAAIAZ5hdEK/DDghEARgjBwhEARgjBwAAAAIAZ5jakK/DDkhEARgjBwhEARgjBwA',
  'AAAQQZplSahBaJlMCFf//jiNwSEQBGCMHCEQBGCMHCEQBGCMHCEQBGCMHCEQBGCMHCEQBGCMHA==',
].join('');

export type ProviderCapability =
  | 'text.generate'
  | 'image.understand'
  | 'image.generate'
  | 'audio.transcribe'
  | 'video.analyze'
  | 'video.generate';

export type ContentPart =
  { type: 'text'; text: string } | { type: 'image_url'; url: string; mimeType?: string };

export type GenerateTextRequest = {
  model: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string | ContentPart[] }>;
  temperature?: number;
  maxOutputTokens?: number;
  signal?: AbortSignal;
};

export type ProviderUsage = {
  inputTokens?: number;
  outputTokens?: number;
  costUsdMicros?: number;
};

export type GenerateTextResult = {
  text: string;
  model: string;
  finishReason: string;
  usage?: ProviderUsage;
  rawId?: string;
};

export type GenerateImageRequest = {
  model: string;
  prompt: string;
  width: number;
  height: number;
  seed?: number;
  signal?: AbortSignal;
};

export type GenerateImageResult = {
  bytes: Uint8Array;
  mimeType: string;
  model: string;
  seed?: number;
  requestHash: string;
  usage?: ProviderUsage;
};

export type UnderstandImageRequest = {
  model: string;
  prompt: string;
  imageUrl: string;
  mimeType?: string;
  signal?: AbortSignal;
};

export type UnderstandImageResult = GenerateTextResult & {
  evidence: Array<{ description: string; confidence?: number }>;
};

export type TranscribeAudioRequest = {
  model: string;
  bytes: Uint8Array;
  mimeType: string;
  language?: string;
  signal?: AbortSignal;
};

export type TranscribeAudioResult = {
  text: string;
  model: string;
  language?: string;
  segments: Array<{ startUs: number; endUs: number; text: string }>;
};

export type GenerateVideoRequest = {
  model: string;
  prompt: string;
  mode: 'text_to_video' | 'image_to_video' | 'video_to_video' | 'extend' | 'edit';
  tier?: 'fast' | 'standard' | 'quality';
  promptOptimization?: 'auto' | 'enhance' | 'raw';
  durationSeconds?: number;
  aspectRatio?: string;
  resolution?: string;
  firstFrameUrl?: string;
  referenceImageUrls?: string[];
  sourceVideoUrl?: string;
  seed?: number;
  signal?: AbortSignal;
  extensions?: Record<string, unknown>;
};

export type ProviderJob = {
  id: string;
  providerId: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  progress?: number;
  createdAt: string;
  updatedAt: string;
  error?: string;
};

export type GeneratedMedia = {
  bytes: Uint8Array;
  mimeType: string;
  model: string;
  requestHash: string;
  providerJobId?: string;
  usage?: ProviderUsage;
};

export interface ModelProvider {
  readonly id: string;
  readonly capabilities: ReadonlySet<ProviderCapability>;
  generateText?(request: GenerateTextRequest): Promise<GenerateTextResult>;
  understandImage?(request: UnderstandImageRequest): Promise<UnderstandImageResult>;
  transcribeAudio?(request: TranscribeAudioRequest): Promise<TranscribeAudioResult>;
  generateImage?(request: GenerateImageRequest): Promise<GenerateImageResult>;
  submitVideo?(request: GenerateVideoRequest): Promise<ProviderJob>;
  getVideoJob?(jobId: string, signal?: AbortSignal): Promise<ProviderJob>;
  collectVideo?(jobId: string, signal?: AbortSignal): Promise<GeneratedMedia[]>;
  cancelVideo?(jobId: string): Promise<ProviderJob>;
}

function normalizeUsage(input: {
  inputTokens: unknown;
  outputTokens: unknown;
  costUsdMicros: unknown;
}): NonNullable<GenerateTextResult['usage']> {
  const normalized: NonNullable<GenerateTextResult['usage']> = {};
  for (const key of ['inputTokens', 'outputTokens', 'costUsdMicros'] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (!Number.isSafeInteger(value) || Number(value) < 0) {
      throw new Error(`Provider returned invalid ${key}`);
    }
    normalized[key] = Number(value);
  }
  return normalized;
}

export class ProviderGateway {
  private readonly providers = new Map<string, ModelProvider>();

  register(provider: ModelProvider): void {
    if (this.providers.has(provider.id))
      throw new Error(`Provider already registered: ${provider.id}`);
    this.providers.set(provider.id, provider);
  }

  upsert(provider: ModelProvider): void {
    this.providers.set(provider.id, provider);
  }

  get(providerId: string): ModelProvider {
    const provider = this.providers.get(providerId);
    if (!provider) throw new Error(`Provider not found: ${providerId}`);
    return provider;
  }

  list(): Array<{ id: string; capabilities: ProviderCapability[] }> {
    return [...this.providers.values()].map((provider) => ({
      id: provider.id,
      capabilities: [...provider.capabilities],
    }));
  }
}

function pngCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const name = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.byteLength);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(pngCrc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, crc]);
}

/** A visible deterministic slate used only by the built-in demo provider. */
function createFixturePng(
  requestedWidth: number,
  requestedHeight: number,
  prompt: string,
): Uint8Array {
  const width = Math.min(2048, Math.max(1, Math.round(requestedWidth)));
  const height = Math.min(2048, Math.max(1, Math.round(requestedHeight)));
  const promptTint = createHash('sha256').update(prompt).digest()[0] ?? 0;
  const scanline = width * 3 + 1;
  const raw = Buffer.alloc(scanline * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * scanline;
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      const offset = row + 1 + x * 3;
      const frame =
        x < Math.max(1, width / 80) ||
        x >= width - Math.max(1, width / 80) ||
        y < Math.max(1, height / 80) ||
        y >= height - Math.max(1, height / 80);
      const guide =
        Math.abs(x - width / 3) < Math.max(1, width / 300) ||
        Math.abs(x - (width * 2) / 3) < Math.max(1, width / 300) ||
        Math.abs(y - height / 3) < Math.max(1, height / 300) ||
        Math.abs(y - (height * 2) / 3) < Math.max(1, height / 300);
      const flare = Math.abs(y - height * (0.28 + (promptTint % 20) / 100)) < height / 18;
      if (frame || guide) {
        raw[offset] = 207;
        raw[offset + 1] = 247;
        raw[offset + 2] = 78;
      } else if (flare) {
        raw[offset] = 48 + Math.floor((x / width) * 48);
        raw[offset + 1] = 92 + Math.floor((x / width) * 70);
        raw[offset + 2] = 105 + (promptTint % 42);
      } else {
        raw[offset] = 17 + Math.floor((x / width) * 22);
        raw[offset + 1] = 20 + Math.floor((y / height) * 28);
        raw[offset + 2] = 24 + Math.floor(((x + y) / (width + height)) * 35);
      }
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', new Uint8Array()),
  ]);
}

export class FakeProvider implements ModelProvider {
  readonly id = 'fake';
  readonly capabilities = new Set<ProviderCapability>([
    'text.generate',
    'image.understand',
    'image.generate',
    'audio.transcribe',
    'video.analyze',
    'video.generate',
  ]);
  private readonly videoJobs = new Map<
    string,
    { job: ProviderJob; request: GenerateVideoRequest }
  >();

  generateText(request: GenerateTextRequest): Promise<GenerateTextResult> {
    if (request.signal?.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
    const last = request.messages.at(-1)?.content;
    const text =
      typeof last === 'string' ? last : (last?.find((part) => part.type === 'text')?.text ?? '');
    return Promise.resolve({
      text: `Fake response: ${text}`,
      model: request.model,
      finishReason: 'stop',
      usage: { inputTokens: 0, outputTokens: 0, costUsdMicros: 0 },
    });
  }

  generateImage(request: GenerateImageRequest): Promise<GenerateImageResult> {
    if (request.signal?.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
    return Promise.resolve({
      bytes: createFixturePng(request.width, request.height, request.prompt),
      mimeType: 'image/png',
      model: request.model,
      ...(request.seed === undefined ? {} : { seed: request.seed }),
      requestHash: createHash('sha256')
        .update(JSON.stringify(request, ['model', 'prompt', 'width', 'height', 'seed']))
        .digest('hex'),
      usage: { costUsdMicros: 0 },
    });
  }

  understandImage(request: UnderstandImageRequest): Promise<UnderstandImageResult> {
    if (request.signal?.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
    return Promise.resolve({
      text: `Fake visual analysis: ${request.prompt}`,
      model: request.model,
      finishReason: 'stop',
      evidence: [{ description: 'Deterministic fixture image', confidence: 1 }],
      usage: { inputTokens: 0, outputTokens: 0, costUsdMicros: 0 },
    });
  }

  transcribeAudio(request: TranscribeAudioRequest): Promise<TranscribeAudioResult> {
    if (request.signal?.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
    return Promise.resolve({
      text: 'Fake transcript: deterministic fixture audio.',
      model: request.model,
      ...(request.language ? { language: request.language } : {}),
      segments: [
        { startUs: 0, endUs: 1_000_000, text: 'Fake transcript: deterministic fixture audio.' },
      ],
    });
  }

  submitVideo(request: GenerateVideoRequest): Promise<ProviderJob> {
    if (request.signal?.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
    const now = new Date().toISOString();
    const id = `fake_video_${createHash('sha256')
      .update(JSON.stringify({ model: request.model, prompt: request.prompt, mode: request.mode }))
      .digest('hex')
      .slice(0, 16)}`;
    const job: ProviderJob = {
      id,
      providerId: this.id,
      status: 'succeeded',
      progress: 1,
      createdAt: now,
      updatedAt: now,
    };
    this.videoJobs.set(id, { job, request });
    return Promise.resolve(structuredClone(job));
  }

  getVideoJob(jobId: string, signal?: AbortSignal): Promise<ProviderJob> {
    if (signal?.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
    const stored = this.videoJobs.get(jobId);
    if (!stored) return Promise.reject(new Error(`Fake video job not found: ${jobId}`));
    return Promise.resolve(structuredClone(stored.job));
  }

  collectVideo(jobId: string, signal?: AbortSignal): Promise<GeneratedMedia[]> {
    if (signal?.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'));
    const stored = this.videoJobs.get(jobId);
    if (!stored) return Promise.reject(new Error(`Fake video job not found: ${jobId}`));
    if (stored.job.status !== 'succeeded')
      return Promise.reject(new Error(`Fake video job is ${stored.job.status}`));
    const bytes = Uint8Array.from(Buffer.from(FAKE_VIDEO_MP4_BASE64, 'base64'));
    return Promise.resolve([
      {
        bytes,
        mimeType: 'video/mp4',
        model: stored.request.model,
        providerJobId: jobId,
        requestHash: createHash('sha256')
          .update(JSON.stringify(stored.request, ['model', 'prompt', 'mode', 'durationSeconds']))
          .digest('hex'),
        usage: { costUsdMicros: 0 },
      },
    ]);
  }

  cancelVideo(jobId: string): Promise<ProviderJob> {
    const stored = this.videoJobs.get(jobId);
    if (!stored) return Promise.reject(new Error(`Fake video job not found: ${jobId}`));
    stored.job.status = 'cancelled';
    stored.job.updatedAt = new Date().toISOString();
    return Promise.resolve(structuredClone(stored.job));
  }
}

export type OpenAICompatibleOptions = {
  id: string;
  baseUrl: string;
  apiKey: string;
  headers?: Record<string, string>;
  imageGeneration?: boolean;
  fetch?: typeof fetch;
};

export class OpenAICompatibleProvider implements ModelProvider {
  readonly capabilities: ReadonlySet<ProviderCapability>;

  constructor(private readonly options: OpenAICompatibleOptions) {
    this.capabilities = new Set<ProviderCapability>([
      'text.generate',
      'image.understand',
      ...(options.imageGeneration ? (['image.generate'] as const) : []),
    ]);
  }

  get id(): string {
    return this.options.id;
  }

  async generateText(request: GenerateTextRequest): Promise<GenerateTextResult> {
    const url = new URL(
      'chat/completions',
      this.options.baseUrl.endsWith('/') ? this.options.baseUrl : `${this.options.baseUrl}/`,
    );
    if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
      throw new Error('Provider endpoint must use HTTPS unless it is localhost');
    }
    const response = await (this.options.fetch ?? fetch)(url, {
      method: 'POST',
      ...(request.signal ? { signal: request.signal } : {}),
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.options.apiKey}`,
        ...this.options.headers,
      },
      body: JSON.stringify({
        model: request.model,
        messages: request.messages.map((message) => ({
          role: message.role,
          content:
            typeof message.content === 'string'
              ? message.content
              : message.content.map((part) =>
                  part.type === 'text' ? part : { type: 'image_url', image_url: { url: part.url } },
                ),
        })),
        ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
        ...(request.maxOutputTokens === undefined ? {} : { max_tokens: request.maxOutputTokens }),
      }),
    });
    if (!response.ok) throw new Error(`Provider HTTP ${response.status}`);
    const value = (await response.json()) as {
      id?: string;
      model?: string;
      choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        cost_usd_micros?: number;
      };
    };
    const choice = value.choices?.[0];
    if (!choice?.message?.content) throw new Error('Provider response contains no assistant text');
    return {
      text: choice.message.content,
      model: value.model ?? request.model,
      finishReason: choice.finish_reason ?? 'unknown',
      ...(value.id ? { rawId: value.id } : {}),
      usage: normalizeUsage({
        inputTokens: value.usage?.prompt_tokens,
        outputTokens: value.usage?.completion_tokens,
        costUsdMicros: value.usage?.cost_usd_micros,
      }),
    };
  }

  async understandImage(request: UnderstandImageRequest): Promise<UnderstandImageResult> {
    const response = await this.generateText({
      model: request.model,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: request.prompt },
            {
              type: 'image_url',
              url: request.imageUrl,
              ...(request.mimeType ? { mimeType: request.mimeType } : {}),
            },
          ],
        },
      ],
      ...(request.signal ? { signal: request.signal } : {}),
    });
    return { ...response, evidence: [] };
  }

  async generateImage(request: GenerateImageRequest): Promise<GenerateImageResult> {
    if (!this.options.imageGeneration) {
      throw new Error(`Image generation is not enabled for Provider ${this.id}`);
    }
    const url = new URL(
      'images/generations',
      this.options.baseUrl.endsWith('/') ? this.options.baseUrl : `${this.options.baseUrl}/`,
    );
    if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
      throw new Error('Provider endpoint must use HTTPS unless it is localhost');
    }
    const response = await (this.options.fetch ?? fetch)(url, {
      method: 'POST',
      ...(request.signal ? { signal: request.signal } : {}),
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.options.apiKey}`,
        ...this.options.headers,
      },
      body: JSON.stringify({
        model: request.model,
        prompt: request.prompt,
        size: `${request.width}x${request.height}`,
        response_format: 'b64_json',
        ...(request.seed === undefined ? {} : { seed: request.seed }),
      }),
    });
    if (!response.ok) throw new Error(`Provider image HTTP ${response.status}`);
    const value = (await response.json()) as {
      data?: Array<{ b64_json?: string; url?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number; cost_usd_micros?: number };
    };
    const item = value.data?.[0];
    let bytes: Uint8Array;
    if (item?.b64_json) {
      bytes = Uint8Array.from(Buffer.from(item.b64_json, 'base64'));
    } else if (item?.url) {
      const outputUrl = new URL(item.url);
      if (outputUrl.protocol !== 'https:') throw new Error('Provider image URL must use HTTPS');
      const output = await (this.options.fetch ?? fetch)(
        outputUrl,
        request.signal ? { signal: request.signal } : {},
      );
      if (!output.ok) throw new Error(`Provider image download HTTP ${output.status}`);
      bytes = new Uint8Array(await output.arrayBuffer());
    } else {
      throw new Error('Provider image response contains no output');
    }
    return {
      bytes,
      mimeType: 'image/png',
      model: request.model,
      ...(request.seed === undefined ? {} : { seed: request.seed }),
      requestHash: createHash('sha256')
        .update(JSON.stringify(request, ['model', 'prompt', 'width', 'height', 'seed']))
        .digest('hex'),
      usage: normalizeUsage({
        inputTokens: value.usage?.input_tokens,
        outputTokens: value.usage?.output_tokens,
        costUsdMicros: value.usage?.cost_usd_micros,
      }),
    };
  }
}

export type OpenAIResponsesOptions = {
  id: string;
  baseUrl: string;
  apiKey: string;
  headers?: Record<string, string>;
  fetch?: typeof fetch;
};

export class OpenAIResponsesProvider implements ModelProvider {
  readonly capabilities = new Set<ProviderCapability>(['text.generate', 'image.understand']);

  constructor(private readonly options: OpenAIResponsesOptions) {}

  get id(): string {
    return this.options.id;
  }

  async generateText(request: GenerateTextRequest): Promise<GenerateTextResult> {
    const url = new URL(
      'responses',
      this.options.baseUrl.endsWith('/') ? this.options.baseUrl : `${this.options.baseUrl}/`,
    );
    if (url.username || url.password || url.hash) {
      throw new Error('Provider endpoint cannot contain credentials or a URL fragment');
    }
    if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
      throw new Error('Provider endpoint must use HTTPS unless it is localhost');
    }
    const instructions = request.messages
      .filter((message) => message.role === 'system')
      .map((message) =>
        typeof message.content === 'string'
          ? message.content
          : message.content
              .filter((part) => part.type === 'text')
              .map((part) => part.text)
              .join('\n'),
      )
      .filter(Boolean)
      .join('\n\n');
    const input = request.messages
      .filter((message) => message.role !== 'system')
      .map((message) => ({
        role: message.role,
        content:
          typeof message.content === 'string'
            ? [{ type: 'input_text', text: message.content }]
            : message.content.map((part) =>
                part.type === 'text'
                  ? { type: 'input_text', text: part.text }
                  : { type: 'input_image', image_url: part.url },
              ),
      }));
    const response = await (this.options.fetch ?? fetch)(url, {
      method: 'POST',
      ...(request.signal ? { signal: request.signal } : {}),
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.options.apiKey}`,
        ...this.options.headers,
      },
      body: JSON.stringify({
        model: request.model,
        input,
        store: false,
        ...(instructions ? { instructions } : {}),
        ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
        ...(request.maxOutputTokens === undefined
          ? {}
          : { max_output_tokens: request.maxOutputTokens }),
      }),
    });
    if (!response.ok) throw new Error(`Provider Responses HTTP ${response.status}`);
    const value = (await response.json()) as {
      id?: string;
      model?: string;
      status?: string;
      output_text?: string;
      incomplete_details?: { reason?: string } | null;
      output?: Array<{
        type?: string;
        content?: Array<{ type?: string; text?: string }>;
      }>;
      usage?: { input_tokens?: number; output_tokens?: number; cost_usd_micros?: number };
    };
    const text =
      value.output_text ??
      value.output
        ?.flatMap((item) => item.content ?? [])
        .filter((part) => part.type === 'output_text')
        .map((part) => part.text ?? '')
        .join('');
    if (!text) throw new Error('Provider Responses output contains no assistant text');
    return {
      text,
      model: value.model ?? request.model,
      finishReason: value.incomplete_details?.reason ?? value.status ?? 'unknown',
      ...(value.id ? { rawId: value.id } : {}),
      usage: normalizeUsage({
        inputTokens: value.usage?.input_tokens,
        outputTokens: value.usage?.output_tokens,
        costUsdMicros: value.usage?.cost_usd_micros,
      }),
    };
  }

  async understandImage(request: UnderstandImageRequest): Promise<UnderstandImageResult> {
    const response = await this.generateText({
      model: request.model,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: request.prompt },
            {
              type: 'image_url',
              url: request.imageUrl,
              ...(request.mimeType ? { mimeType: request.mimeType } : {}),
            },
          ],
        },
      ],
      ...(request.signal ? { signal: request.signal } : {}),
    });
    return { ...response, evidence: [] };
  }
}

export type HttpVideoJobProviderOptions = {
  id: string;
  baseUrl: string;
  apiKey: string;
  path?: string;
  adapter?: 'generic' | 'vgenv';
  headers?: Record<string, string>;
  fetch?: typeof fetch;
};

export class HttpVideoJobProvider implements ModelProvider {
  readonly capabilities = new Set<ProviderCapability>(['video.generate']);
  private readonly jobs = new Map<string, ProviderJob>();

  constructor(private readonly options: HttpVideoJobProviderOptions) {}

  get id(): string {
    return this.options.id;
  }

  async submitVideo(request: GenerateVideoRequest): Promise<ProviderJob> {
    const isVgenv = this.options.adapter === 'vgenv';
    const prompt = request.prompt.trim();
    if (isVgenv && (prompt.length < 5 || prompt.length > 30_000)) {
      throw new Error('VGenV prompt must contain 5–30000 characters');
    }
    const response = await this.request(this.options.path ?? 'videos', {
      method: 'POST',
      ...(request.signal ? { signal: request.signal } : {}),
      ...(isVgenv
        ? {
            headers: {
              'idempotency-key':
                typeof request.extensions?.idempotencyKey === 'string'
                  ? request.extensions.idempotencyKey
                  : randomUUID(),
            },
          }
        : {}),
      body: JSON.stringify({
        model: request.model,
        ...(isVgenv
          ? {
              tier: request.tier ?? 'fast',
              prompt_optimization: { mode: request.promptOptimization ?? 'auto' },
            }
          : {}),
        prompt,
        ...(isVgenv ? {} : { mode: request.mode }),
        ...(request.durationSeconds === undefined
          ? {}
          : {
              duration: isVgenv
                ? Math.min(15, Math.max(4, Math.round(request.durationSeconds)))
                : request.durationSeconds,
            }),
        ...(request.aspectRatio || isVgenv ? { aspect_ratio: request.aspectRatio ?? '16:9' } : {}),
        ...(request.resolution || isVgenv ? { resolution: request.resolution ?? '480p' } : {}),
        ...(request.firstFrameUrl
          ? isVgenv
            ? {
                frame_images: [
                  {
                    type: 'image_url',
                    image_url: { url: request.firstFrameUrl },
                    frame_type: 'first_frame',
                  },
                ],
              }
            : { first_frame: request.firstFrameUrl }
          : {}),
        ...(isVgenv && !request.firstFrameUrl && request.referenceImageUrls?.length
          ? {
              reference_images: request.referenceImageUrls.slice(0, 9).map((url) => ({
                type: 'image_url',
                image_url: { url },
              })),
            }
          : {}),
        ...(!isVgenv && request.sourceVideoUrl ? { source_video: request.sourceVideoUrl } : {}),
        ...(request.seed === undefined ? {} : { seed: request.seed }),
        ...(!isVgenv ? (request.extensions ?? {}) : {}),
      }),
    });
    const value = (await response.json()) as { id?: string; job_id?: string; status?: string };
    const id = value.id ?? value.job_id;
    if (!id) throw new Error('Video Provider returned no job ID');
    const now = new Date().toISOString();
    const job: ProviderJob = {
      id,
      providerId: this.id,
      status: this.normalizeStatus(value.status ?? 'queued'),
      createdAt: now,
      updatedAt: now,
    };
    this.jobs.set(id, job);
    return structuredClone(job);
  }

  async getVideoJob(jobId: string, signal?: AbortSignal): Promise<ProviderJob> {
    const response = await this.request(
      `${this.options.path ?? 'videos'}/${encodeURIComponent(jobId)}`,
      {
        method: 'GET',
        ...(signal ? { signal } : {}),
      },
    );
    const value = (await response.json()) as {
      status?: string;
      progress?: number;
      error?: { message?: string } | string;
    };
    const previous = this.jobs.get(jobId);
    const job: ProviderJob = {
      id: jobId,
      providerId: this.id,
      status: this.normalizeStatus(value.status ?? previous?.status ?? 'running'),
      ...(typeof value.progress === 'number' ? { progress: value.progress } : {}),
      createdAt: previous?.createdAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      ...(value.error
        ? {
            error:
              typeof value.error === 'string'
                ? value.error
                : (value.error.message ?? 'Video Provider job failed'),
          }
        : {}),
    };
    this.jobs.set(jobId, job);
    return structuredClone(job);
  }

  async collectVideo(jobId: string, signal?: AbortSignal): Promise<GeneratedMedia[]> {
    const response = await this.request(
      `${this.options.path ?? 'videos'}/${encodeURIComponent(jobId)}`,
      {
        method: 'GET',
        ...(signal ? { signal } : {}),
      },
    );
    const value = (await response.json()) as {
      status?: string;
      model?: string;
      output?: { url?: string; b64_json?: string; mime_type?: string };
      url?: string;
      b64_json?: string;
      usage?: { input_tokens?: number; output_tokens?: number; cost_usd_micros?: number };
    };
    if (this.normalizeStatus(value.status ?? 'succeeded') !== 'succeeded') {
      throw new Error(`Video Provider job is ${value.status ?? 'not complete'}`);
    }
    const encoded = value.output?.b64_json ?? value.b64_json;
    const remoteUrl = value.output?.url ?? value.url;
    let bytes: Uint8Array;
    if (encoded) {
      bytes = Uint8Array.from(Buffer.from(encoded, 'base64'));
    } else if (remoteUrl) {
      const url = new URL(remoteUrl);
      if (url.protocol !== 'https:') throw new Error('Video output URL must use HTTPS');
      const output = await (this.options.fetch ?? fetch)(url, signal ? { signal } : {});
      if (!output.ok) throw new Error(`Video download HTTP ${output.status}`);
      bytes = new Uint8Array(await output.arrayBuffer());
    } else {
      throw new Error('Video Provider returned no output media');
    }
    return [
      {
        bytes,
        mimeType: value.output?.mime_type ?? 'video/mp4',
        model: value.model ?? 'unknown',
        providerJobId: jobId,
        requestHash: createHash('sha256').update(bytes).digest('hex'),
        usage: normalizeUsage({
          inputTokens: value.usage?.input_tokens,
          outputTokens: value.usage?.output_tokens,
          costUsdMicros: value.usage?.cost_usd_micros,
        }),
      },
    ];
  }

  async cancelVideo(jobId: string): Promise<ProviderJob> {
    await this.request(
      this.options.adapter === 'vgenv'
        ? `${this.options.path ?? 'videos'}/${encodeURIComponent(jobId)}`
        : `${this.options.path ?? 'videos'}/${encodeURIComponent(jobId)}/cancel`,
      { method: this.options.adapter === 'vgenv' ? 'DELETE' : 'POST' },
    );
    const previous = this.jobs.get(jobId);
    const now = new Date().toISOString();
    const job: ProviderJob = {
      id: jobId,
      providerId: this.id,
      status: 'cancelled',
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
    };
    this.jobs.set(jobId, job);
    return structuredClone(job);
  }

  private async request(path: string, init: RequestInit): Promise<Response> {
    const url = new URL(
      path,
      this.options.baseUrl.endsWith('/') ? this.options.baseUrl : `${this.options.baseUrl}/`,
    );
    if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
      throw new Error('Provider endpoint must use HTTPS unless it is localhost');
    }
    const response = await (this.options.fetch ?? fetch)(url, {
      ...init,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.options.apiKey}`,
        ...this.options.headers,
        ...init.headers,
      },
    });
    if (!response.ok) {
      const fallback = `Video Provider HTTP ${response.status}`;
      if (this.options.adapter !== 'vgenv') throw new Error(fallback);
      let message =
        response.status === 413
          ? 'VGenV rejected an oversized reference-image request. Reduce or compress the supplied images and retry.'
          : fallback;
      try {
        const value = (await response.json()) as { code?: string; message?: unknown };
        const detail = Array.isArray(value.message)
          ? value.message.map(String).join('; ')
          : typeof value.message === 'string'
            ? value.message
            : undefined;
        if (detail) message = value.code ? `${value.code}: ${detail}` : detail;
      } catch {
        // Preserve the status-specific fallback when the service does not return JSON.
      }
      throw new Error(message);
    }
    return response;
  }

  private normalizeStatus(status: string): ProviderJob['status'] {
    if (['completed', 'succeeded', 'ready'].includes(status)) return 'succeeded';
    if (['failed', 'error'].includes(status)) return 'failed';
    if (['cancelled', 'canceled'].includes(status)) return 'cancelled';
    if (['queued', 'pending'].includes(status)) return 'queued';
    return 'running';
  }
}
