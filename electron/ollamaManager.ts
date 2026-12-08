import { execFile, spawn } from 'node:child_process';
import * as fsSync from 'node:fs';
import * as path from 'node:path';
import type {
  AppSettings,
  LlmProfile,
  OllamaModelInfo,
  OllamaPullProgress,
  OllamaStatus,
} from '../src/shared/types';

export const DEFAULT_OLLAMA_API_ORIGIN = 'http://127.0.0.1:11434';
export const DEFAULT_OLLAMA_OPENAI_BASE_URL = 'http://127.0.0.1:11434/v1';

let activePullController: AbortController | null = null;

export interface ParsedOllamaPullChunk {
  stage: string;
  completedBytes: number;
  totalBytes: number;
  percent: number;
  error?: string;
}

export function parseOllamaPullLine(rawLine: string): ParsedOllamaPullChunk | null {
  const trimmed = rawLine.trim();
  if (!trimmed) return null;
  try {
    const obj = JSON.parse(trimmed) as {
      status?: string;
      completed?: number;
      total?: number;
      error?: string;
    };
    if (obj.error) {
      return {
        stage: 'error',
        completedBytes: 0,
        totalBytes: 0,
        percent: 0,
        error: obj.error,
      };
    }
    const completedBytes =
      typeof obj.completed === 'number' && Number.isFinite(obj.completed) ? obj.completed : 0;
    const totalBytes =
      typeof obj.total === 'number' && Number.isFinite(obj.total) ? obj.total : 0;
    const percent =
      totalBytes > 0
        ? Math.min(100, Math.round((completedBytes / totalBytes) * 100))
        : obj.status === 'success'
          ? 100
          : 0;
    return {
      stage: obj.status || 'pulling',
      completedBytes,
      totalBytes,
      percent,
    };
  } catch {
    return null;
  }
}

export async function findOllamaExecutable(): Promise<string | undefined> {
  const candidates: string[] = [];
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Ollama', 'ollama.exe'));
  }
  candidates.push('C:\\Program Files\\Ollama\\ollama.exe');

  for (const p of candidates) {
    if (fsSync.existsSync(p)) {
      return p;
    }
  }

  return new Promise((resolve) => {
    execFile('where', ['ollama'], { timeout: 2000, windowsHide: true }, (err, stdout) => {
      if (err || !stdout) {
        resolve(undefined);
        return;
      }
      const first = stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .find((s) => s.length > 0 && fsSync.existsSync(s));
      resolve(first);
    });
  });
}

export async function detectOllamaStatus(
  apiOrigin = DEFAULT_OLLAMA_API_ORIGIN
): Promise<OllamaStatus> {
  const executablePath = await findOllamaExecutable();
  const baseUrl = `${apiOrigin.replace(/\/+$/, '')}/v1`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);

  try {
    const [tagsRes, verRes] = await Promise.all([
      fetch(`${apiOrigin}/api/tags`, { signal: controller.signal }),
      fetch(`${apiOrigin}/api/version`, { signal: controller.signal }).catch(() => null),
    ]);

    if (!tagsRes.ok) {
      return {
        installed: Boolean(executablePath),
        executablePath,
        running: false,
        baseUrl,
        models: [],
        error: `Ollama HTTP ${tagsRes.status}`,
      };
    }

    const tagsData = (await tagsRes.json()) as {
      models?: { name?: string; size?: number; modified_at?: string }[];
    };
    const versionData =
      verRes && verRes.ok
        ? ((await verRes.json().catch(() => null)) as { version?: string } | null)
        : null;

    const models: OllamaModelInfo[] = (tagsData.models ?? [])
      .filter((m) => typeof m.name === 'string' && m.name.trim().length > 0)
      .map((m) => ({
        name: m.name!,
        sizeBytes: typeof m.size === 'number' ? m.size : 0,
        modifiedAt: m.modified_at,
      }));

    return {
      installed: true,
      executablePath,
      running: true,
      version: versionData?.version,
      baseUrl,
      models,
    };
  } catch {
    return {
      installed: Boolean(executablePath),
      executablePath,
      running: false,
      baseUrl,
      models: [],
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function startOllamaService(): Promise<OllamaStatus> {
  const initial = await detectOllamaStatus();
  if (initial.running) return initial;

  const exe = initial.executablePath ?? (await findOllamaExecutable());
  if (!exe) {
    return {
      ...initial,
      installed: false,
      running: false,
      error: '未检测到本机安装 Ollama，请先下载安装 Ollama Windows 版',
    };
  }

  try {
    const child = spawn(exe, ['serve'], {
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
    });
    child.unref();
  } catch (err) {
    return {
      ...initial,
      installed: true,
      running: false,
      error: err instanceof Error ? err.message : '启动 Ollama 服务失败',
    };
  }

  for (let i = 0; i < 16; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const st = await detectOllamaStatus();
    if (st.running) return st;
  }

  const finalStatus = await detectOllamaStatus();
  return {
    ...finalStatus,
    error: finalStatus.running ? undefined : 'Ollama 服务启动超时，请检查系统托盘或端口 11434',
  };
}

export function cancelOllamaPull(): void {
  if (activePullController) {
    activePullController.abort();
    activePullController = null;
  }
}

export async function pullOllamaModel(
  modelName: string,
  onProgress: (p: OllamaPullProgress) => void
): Promise<{ ok: boolean; error?: string }> {
  const cleanName = modelName.trim();
  if (!cleanName) {
    return { ok: false, error: '请输入要拉取的模型名称（例如 qwen2.5:7b）' };
  }

  cancelOllamaPull();

  onProgress({
    status: 'starting',
    modelName: cleanName,
    stage: '检查 Ollama 服务状态...',
    completedBytes: 0,
    totalBytes: 0,
    percent: 0,
  });

  let status = await detectOllamaStatus();
  if (!status.running) {
    status = await startOllamaService();
    if (!status.running) {
      const errMsg = status.error || 'Ollama 未安装或服务未运行，无法自动拉取离线模型';
      onProgress({
        status: 'error',
        modelName: cleanName,
        stage: 'failed',
        completedBytes: 0,
        totalBytes: 0,
        percent: 0,
        error: errMsg,
      });
      return { ok: false, error: errMsg };
    }
  }

  const controller = new AbortController();
  activePullController = controller;

  try {
    const res = await fetch(`${DEFAULT_OLLAMA_API_ORIGIN}/api/pull`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: cleanName, stream: true }),
      signal: controller.signal,
    });

    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 200) || res.statusText}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let lastEmit = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const parsed = parseOllamaPullLine(line);
        if (!parsed) continue;
        if (parsed.error) {
          throw new Error(parsed.error);
        }
        const now = Date.now();
        if (now - lastEmit >= 120 || parsed.percent === 100) {
          onProgress({
            status: 'pulling',
            modelName: cleanName,
            stage: parsed.stage,
            completedBytes: parsed.completedBytes,
            totalBytes: parsed.totalBytes,
            percent: parsed.percent,
          });
          lastEmit = now;
        }
      }
    }

    if (buffer.trim()) {
      const tail = parseOllamaPullLine(buffer);
      if (tail?.error) throw new Error(tail.error);
    }

    onProgress({
      status: 'completed',
      modelName: cleanName,
      stage: 'success',
      completedBytes: 1,
      totalBytes: 1,
      percent: 100,
    });
    return { ok: true };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const errMsg = isAbort
      ? '已取消模型拉取'
      : err instanceof Error
        ? err.message
        : '拉取离线模型失败';
    onProgress({
      status: isAbort ? 'cancelled' : 'error',
      modelName: cleanName,
      stage: 'error',
      completedBytes: 0,
      totalBytes: 0,
      percent: 0,
      error: errMsg,
    });
    return { ok: false, error: errMsg };
  } finally {
    if (activePullController === controller) {
      activePullController = null;
    }
  }
}

export function upsertLocalOllamaProfile(
  settings: AppSettings,
  modelName: string,
  activate: boolean
): AppSettings {
  const cleanModel = modelName.trim() || 'qwen2.5:7b';
  const existingIdx = settings.llmProfiles.findIndex(
    (p) => p.id === 'ollama-local' || p.baseUrl.includes(':11434')
  );

  let nextProfiles: LlmProfile[];
  let targetProfileId: string;

  if (existingIdx !== -1) {
    const existing = settings.llmProfiles[existingIdx];
    targetProfileId = existing.id;
    nextProfiles = settings.llmProfiles.map((p, idx) =>
      idx === existingIdx
        ? {
            ...p,
            kind: 'local',
            baseUrl: DEFAULT_OLLAMA_OPENAI_BASE_URL,
            apiKey: p.apiKey?.trim() || 'ollama',
            model: cleanModel,
          }
        : p
    );
  } else {
    targetProfileId = 'ollama-local';
    const created: LlmProfile = {
      id: targetProfileId,
      name: '本地 Ollama (自动配置)',
      kind: 'local',
      baseUrl: DEFAULT_OLLAMA_OPENAI_BASE_URL,
      apiKey: 'ollama',
      model: cleanModel,
      temperature: 0.3,
    };
    nextProfiles = [...settings.llmProfiles, created];
  }

  return {
    ...settings,
    activeLlmProfileId: activate ? targetProfileId : settings.activeLlmProfileId,
    llmProfiles: nextProfiles,
  };
}
