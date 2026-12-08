import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { AppSettings } from '../src/shared/types';

export const DEFAULT_SETTINGS: AppSettings = {
  windowMode: 'full',
  safetyPolicy: {
    enableInReplay: true,
    enableInAiMatch: true,
    enableInFriendMatch: true,
    enableInRankedMatch: false,
  },
  mortal: {
    enabled: false,
    executablePath: '',
    modelPath: '',
    useGpu: false,
  },
  strategy: {
    rankTier: 'gold',
    playStyle: 'balanced',
    mortalWeight: 70,
  },
  activeLlmProfileId: 'ds-flash-41',
  llmProfiles: [
    {
      id: 'ds-flash-41',
      name: 'DS Flash 4.1 (在线 OpenAI 兼容)',
      kind: 'online',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      model: 'ds-flash-4.1',
      temperature: 0.3,
    },
    {
      id: 'ollama-local',
      name: '本地 Ollama (RTX 2080 离线免费)',
      kind: 'local',
      baseUrl: 'http://127.0.0.1:11434/v1',
      apiKey: 'ollama',
      model: 'qwen2.5:7b',
      temperature: 0.3,
    },
  ],
  blunderThresholdEV: 450,
};

/**
 * In-memory cached settings store with serialized atomic writes and corruption backup.
 */
export class SettingsStore {
  private readonly filePath: string;
  private cache: AppSettings | null = null;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  private mergeWithDefaults(parsed: Partial<AppSettings>): AppSettings {
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      safetyPolicy: {
        ...DEFAULT_SETTINGS.safetyPolicy,
        ...(parsed.safetyPolicy ?? {}),
      },
      mortal: {
        ...DEFAULT_SETTINGS.mortal,
        ...(parsed.mortal ?? {}),
      },
      strategy: {
        ...DEFAULT_SETTINGS.strategy,
        ...(parsed.strategy ?? {}),
      },
      llmProfiles:
        Array.isArray(parsed.llmProfiles) && parsed.llmProfiles.length > 0
          ? parsed.llmProfiles
          : structuredClone(DEFAULT_SETTINGS.llmProfiles),
    };
  }

  private async readFromDisk(): Promise<AppSettings> {
    if (this.cache) {
      return structuredClone(this.cache);
    }

    let raw: string;
    try {
      raw = await fs.readFile(this.filePath, 'utf-8');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') {
        console.warn('[settingsStore] Failed to read settings, falling back to defaults:', err);
      }
      const fallback = structuredClone(DEFAULT_SETTINGS);
      this.cache = structuredClone(fallback);
      return fallback;
    }

    try {
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('settings root is not an object');
      }
      const merged = this.mergeWithDefaults(parsed);
      this.cache = structuredClone(merged);
      return merged;
    } catch (err) {
      const backupPath = `${this.filePath}.corrupt-${Date.now()}.bak`;
      await fs.copyFile(this.filePath, backupPath).catch(() => {});
      console.warn(
        `[settingsStore] Corrupt settings JSON backed up to ${backupPath}; using defaults:`,
        err
      );
      const fallback = structuredClone(DEFAULT_SETTINGS);
      this.cache = structuredClone(fallback);
      return fallback;
    }
  }

  private async writeAtomically(next: AppSettings): Promise<AppSettings> {
    const snapshot = structuredClone(next);
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    try {
      await fs.writeFile(tmpPath, JSON.stringify(snapshot, null, 2), 'utf-8');
      await fs.rename(tmpPath, this.filePath);
    } catch (err) {
      await fs.unlink(tmpPath).catch(() => {});
      throw err;
    }
    this.cache = structuredClone(snapshot);
    return snapshot;
  }

  public async load(): Promise<AppSettings> {
    return this.readFromDisk();
  }

  public async save(next: AppSettings): Promise<AppSettings> {
    const task = this.writeQueue.then(
      () => this.writeAtomically(next),
      () => this.writeAtomically(next)
    );
    this.writeQueue = task.catch(() => {});
    return task;
  }

  public async update(updater: (current: AppSettings) => AppSettings): Promise<AppSettings> {
    const run = async (): Promise<AppSettings> => {
      const current = await this.readFromDisk();
      const updated = updater(current);
      return this.writeAtomically(updated);
    };
    const task = this.writeQueue.then(run, run);
    this.writeQueue = task.catch(() => {});
    return task;
  }
}
