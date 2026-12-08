import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isMajsoulHost } from '../electron/hostMatch';
import { sanitizeDownloadFilename, scanMortalDirectory } from '../electron/mortalDownloader';
import { parseOllamaPullLine, upsertLocalOllamaProfile } from '../electron/ollamaManager';
import { DEFAULT_SETTINGS, SettingsStore } from '../electron/settingsStore';
import type { AppSettings } from '../src/shared/types';

function makeSampleSettings(): AppSettings {
  return {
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
        name: 'Online Debug Profile',
        kind: 'online',
        baseUrl: 'https://example.com/v1',
        apiKey: 'secret-token',
        model: 'ds-flash-4.1',
        temperature: 0.3,
      },
      {
        id: 'ollama-local',
        name: '本地 Ollama',
        kind: 'local',
        baseUrl: 'http://localhost:11434/v1',
        apiKey: 'ollama',
        model: 'qwen2.5:7b',
        temperature: 0.3,
      },
    ],
    blunderThresholdEV: 450,
  };
}

describe('Mortal & Ollama Auto-Config Helpers', () => {
  it('sanitizes unsafe filenames safely', () => {
    expect(sanitizeDownloadFilename('mortal_298k.pth?download=true')).toBe('mortal_298k.pth');
    expect(sanitizeDownloadFilename('bad<>:"*file.zip')).toBe('bad_____file.zip');
    expect(sanitizeDownloadFilename('')).toBe('mortal_download.bin');
  });

  it('scans nested Mortal directory for executables and weights', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'quehun-mortal-scan-'));
    try {
      const subDir = path.join(tmpDir, 'runner');
      await fs.mkdir(subDir, { recursive: true });
      await fs.writeFile(path.join(tmpDir, 'mortal_298k.pth'), 'dummy');
      await fs.writeFile(path.join(subDir, 'mortal-mjai.exe'), 'dummy');
      await fs.writeFile(path.join(tmpDir, 'README.md'), 'ignore');

      const res = await scanMortalDirectory(tmpDir);
      expect(res.models).toEqual([path.join(tmpDir, 'mortal_298k.pth')]);
      expect(res.executables).toEqual([path.join(subDir, 'mortal-mjai.exe')]);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('parses Ollama NDJSON pull progress lines safely', () => {
    expect(parseOllamaPullLine('{"status":"downloading","completed":50,"total":100}')).toEqual({
      stage: 'downloading',
      completedBytes: 50,
      totalBytes: 100,
      percent: 50,
    });
    expect(parseOllamaPullLine('{"status":"success"}')).toEqual({
      stage: 'success',
      completedBytes: 0,
      totalBytes: 0,
      percent: 100,
    });
    expect(parseOllamaPullLine('{"error":"model not found"}')).toEqual({
      stage: 'error',
      completedBytes: 0,
      totalBytes: 0,
      percent: 0,
      error: 'model not found',
    });
    expect(parseOllamaPullLine('{invalid-json')).toBeNull();
  });

  it('upserts local Ollama profile without clobbering online profiles', () => {
    const initial = makeSampleSettings();
    const updatedNoSwitch = upsertLocalOllamaProfile(initial, 'deepseek-r1:7b', false);

    expect(updatedNoSwitch.activeLlmProfileId).toBe('ds-flash-41');
    const online = updatedNoSwitch.llmProfiles.find((p) => p.id === 'ds-flash-41')!;
    expect(online.apiKey).toBe('secret-token');
    expect(online.baseUrl).toBe('https://example.com/v1');

    const local = updatedNoSwitch.llmProfiles.find((p) => p.id === 'ollama-local')!;
    expect(local.model).toBe('deepseek-r1:7b');
    expect(local.baseUrl).toBe('http://127.0.0.1:11434/v1');

    const updatedAndSwitch = upsertLocalOllamaProfile(initial, 'qwen2.5:3b', true);
    expect(updatedAndSwitch.activeLlmProfileId).toBe('ollama-local');
    expect(updatedAndSwitch.llmProfiles.find((p) => p.id === 'ollama-local')?.model).toBe(
      'qwen2.5:3b'
    );
  });

  it('preserves custom local LLM profiles (e.g. LM Studio) when upserting Ollama', () => {
    const initial: AppSettings = {
      ...makeSampleSettings(),
      llmProfiles: [
        {
          id: 'lm-studio',
          name: 'LM Studio Local',
          kind: 'local',
          baseUrl: 'http://127.0.0.1:1234/v1',
          apiKey: 'lm-studio',
          model: 'local-model',
          temperature: 0.3,
        },
      ],
    };

    const updated = upsertLocalOllamaProfile(initial, 'qwen2.5:7b', true);
    const lmStudio = updated.llmProfiles.find((p) => p.id === 'lm-studio');
    const ollama = updated.llmProfiles.find((p) => p.id === 'ollama-local');
    expect(lmStudio?.baseUrl).toBe('http://127.0.0.1:1234/v1');
    expect(lmStudio?.model).toBe('local-model');
    expect(ollama?.baseUrl).toBe('http://127.0.0.1:11434/v1');
    expect(updated.activeLlmProfileId).toBe('ollama-local');
  });

  it('caches reads, backs up corrupt JSON, and serializes concurrent SettingsStore updates', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'quehun-settings-store-'));
    const settingsPath = path.join(tmpDir, 'settings.json');
    try {
      await fs.writeFile(settingsPath, '{corrupt json', 'utf-8');
      const store = new SettingsStore(settingsPath);
      const loaded = await store.load();
      expect(loaded.blunderThresholdEV).toBe(DEFAULT_SETTINGS.blunderThresholdEV);

      const filesAfterFallback = await fs.readdir(tmpDir);
      expect(filesAfterFallback.some((f) => f.includes('.corrupt-'))).toBe(true);

      await Promise.all([
        store.update((s) => ({ ...s, windowMode: 'mini' })),
        store.update((s) => ({ ...s, blunderThresholdEV: 600 })),
      ]);

      const freshStore = new SettingsStore(settingsPath);
      const persisted = await freshStore.load();
      expect(persisted.windowMode).toBe('mini');
      expect(persisted.blunderThresholdEV).toBe(600);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('matches official Majsoul domains and rejects lookalike or arbitrary :8443 hosts', () => {
    expect(isMajsoulHost('game.maj-soul.com:443')).toBe(true);
    expect(isMajsoulHost('gateway-hw.maj-soul.com:443')).toBe(true);
    expect(isMajsoulHost('game.mahjongsoul.com')).toBe(true);
    expect(isMajsoulHost('mahjongsoul.game.yo-star.com:443')).toBe(true);

    expect(isMajsoulHost('evil-maj-soul.com:443')).toBe(false);
    expect(isMajsoulHost('maj-soul.com.attacker.org:443')).toBe(false);
    expect(isMajsoulHost('attacker.example.com:8443')).toBe(false);
    expect(isMajsoulHost('')).toBe(false);
  });
});
