import { app } from 'electron';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type {
  ChatMessage,
  LlmProfile,
  LlmStreamRequest,
  LlmTestResult,
} from '../src/shared/types';

interface CacheEntry {
  text: string;
  updatedAt: number;
}

type CacheStore = Record<string, CacheEntry>;

const MAX_CACHE_ENTRIES = 200;
const activeControllers = new Map<string, AbortController>();
let cacheWriteQueue: Promise<unknown> = Promise.resolve();

function getCacheFilePath(): string {
  return path.join(app.getPath('userData'), 'coach-cache.json');
}

async function readCache(): Promise<CacheStore> {
  try {
    const raw = await fs.readFile(getCacheFilePath(), 'utf-8');
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? (parsed as CacheStore) : {};
  } catch {
    return {};
  }
}

async function writeCache(store: CacheStore): Promise<void> {
  const entries = Object.entries(store)
    .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    .slice(0, MAX_CACHE_ENTRIES);
  const trimmed = Object.fromEntries(entries);
  const filePath = getCacheFilePath();
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(tmpPath, JSON.stringify(trimmed, null, 2), 'utf-8');
    await fs.rename(tmpPath, filePath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

function enqueueCacheUpdate(key: string, text: string): Promise<void> {
  const run = async () => {
    const store = await readCache();
    store[key] = { text, updatedAt: Date.now() };
    await writeCache(store);
  };
  const task = cacheWriteQueue.then(run, run);
  cacheWriteQueue = task.catch(() => {});
  return task as Promise<void>;
}

export async function clearCoachCache(): Promise<void> {
  try {
    await fs.unlink(getCacheFilePath());
  } catch {
    // ignore if not present
  }
}

function normalizeEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('API Base URL 不能为空');
  }
  return trimmed.endsWith('/chat/completions')
    ? trimmed
    : `${trimmed}/chat/completions`;
}

function buildHeaders(profile: LlmProfile): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const key = profile.apiKey.trim();
  if (key) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

export async function testLlmProfile(profile: LlmProfile): Promise<LlmTestResult> {
  const t0 = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const url = normalizeEndpoint(profile.baseUrl);
    const resp = await fetch(url, {
      method: 'POST',
      headers: buildHeaders(profile),
      signal: controller.signal,
      body: JSON.stringify({
        model: profile.model.trim(),
        messages: [
          { role: 'user', content: '请只回复“连接成功”四个字。' },
        ],
        max_tokens: 32,
        temperature: 0.1,
        stream: false,
      }),
    });

    const latencyMs = Math.round(performance.now() - t0);
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return {
        ok: false,
        latencyMs,
        error: `HTTP ${resp.status}: ${errText.slice(0, 180) || resp.statusText}`,
      };
    }

    const data = (await resp.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const reply = data.choices?.[0]?.message?.content?.trim() ?? 'OK';
    return { ok: true, latencyMs, reply };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - t0);
    const msg =
      err instanceof Error
        ? err.name === 'AbortError'
          ? '请求超时 (15s)'
          : err.message
        : '未知网络错误';
    return { ok: false, latencyMs, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

export function abortLlmStream(requestId: string): void {
  const ctrl = activeControllers.get(requestId);
  if (ctrl) {
    ctrl.abort();
    activeControllers.delete(requestId);
  }
}

export async function streamLlmChat(
  req: LlmStreamRequest,
  callbacks: {
    onChunk: (delta: string) => void;
    onDone: (fullText: string, cached: boolean) => void;
    onError: (error: string) => void;
  }
): Promise<void> {
  const { requestId, profile, messages, cacheKey, bypassCache } = req;

  const controller = new AbortController();
  activeControllers.set(requestId, controller);
  const timeoutTimer = setTimeout(() => controller.abort(), 90000);

  try {
    if (cacheKey && !bypassCache) {
      const store = await readCache();
      if (controller.signal.aborted) {
        callbacks.onError('已取消或请求超时');
        return;
      }
      const hit = store[cacheKey];
      if (hit && hit.text.trim().length > 0) {
        callbacks.onDone(hit.text, true);
        return;
      }
    }

    const url = normalizeEndpoint(profile.baseUrl);
    const resp = await fetch(url, {
      method: 'POST',
      headers: buildHeaders(profile),
      signal: controller.signal,
      body: JSON.stringify({
        model: profile.model.trim(),
        messages: messages.map((m: ChatMessage) => ({ role: m.role, content: m.content })),
        temperature: profile.temperature ?? 0.3,
        stream: true,
      }),
    });

    if (!resp.ok || !resp.body) {
      const errText = await resp.text().catch(() => '');
      callbacks.onError(`HTTP ${resp.status}: ${errText.slice(0, 220) || resp.statusText}`);
      return;
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let fullText = '';

    const processSseLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith('data:')) return;
      const payload = trimmed.slice(5).trim();
      if (payload === '[DONE]') return;

      try {
        const parsed = JSON.parse(payload) as {
          choices?: {
            delta?: { content?: string };
            message?: { content?: string };
          }[];
        };
        const delta =
          parsed.choices?.[0]?.delta?.content ??
          parsed.choices?.[0]?.message?.content ??
          '';
        if (delta) {
          fullText += delta;
          callbacks.onChunk(delta);
        }
      } catch {
        // Ignore partial or non-JSON keepalive lines
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        processSseLine(line);
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      processSseLine(buffer);
    }

    if (cacheKey && fullText.trim().length > 0) {
      await enqueueCacheUpdate(cacheKey, fullText);
    }

    callbacks.onDone(fullText, false);
  } catch (err) {
    if (controller.signal.aborted) {
      callbacks.onError('已取消或请求超时');
    } else {
      callbacks.onError(err instanceof Error ? err.message : '流式请求失败');
    }
  } finally {
    clearTimeout(timeoutTimer);
    activeControllers.delete(requestId);
  }
}
