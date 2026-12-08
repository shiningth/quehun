import { spawn } from 'node:child_process';
import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type {
  MortalDownloadProgress,
  MortalDownloadRequest,
  MortalLocalScanResult,
  MortalPresetId,
} from '../src/shared/types';

export const MORTAL_PRESET_URLS: Record<
  Exclude<MortalPresetId, 'custom'>,
  { url: string; fileName: string; label: string }
> = {
  'mortal-s42-onnx-mirror': {
    url: 'https://hf-mirror.com/xzhe121/Mortal-S42-onnx/resolve/main/model.onnx',
    fileName: 'mortal-s42-v4.onnx',
    label: 'Mortal-S42 v4 ONNX 模型 (国内镜像 hf-mirror · 约42MB)',
  },
  'mortal-s42-onnx-hf': {
    url: 'https://huggingface.co/xzhe121/Mortal-S42-onnx/resolve/main/model.onnx',
    fileName: 'mortal-s42-v4.onnx',
    label: 'Mortal-S42 v4 ONNX 模型 (Hugging Face 官方 · 约42MB)',
  },
  'mortal-298k-mirror': {
    url: 'https://hf-mirror.com/VoidShine/mortal-298k/resolve/main/mortal_298k.pth',
    fileName: 'mortal_298k.pth',
    label: 'Mortal 298k PyTorch 权重 (国内镜像)',
  },
  'mortal-298k-hf': {
    url: 'https://huggingface.co/VoidShine/mortal-298k/resolve/main/mortal_298k.pth',
    fileName: 'mortal_298k.pth',
    label: 'Mortal 298k PyTorch 权重 (HF 官方)',
  },
};

const EXECUTABLE_EXTS = new Set(['.exe', '.bat', '.cmd', '.py']);
const MODEL_EXTS = new Set(['.pth', '.pt', '.onnx', '.bin']);

let activeDownloadController: AbortController | null = null;

export function sanitizeDownloadFilename(rawName: string): string {
  const base = path.basename(rawName.split('?')[0].split('#')[0]).trim();
  const cleaned = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'mortal_download.bin';
  }
  return cleaned;
}

export async function scanMortalDirectory(
  dir: string,
  maxDepth = 3
): Promise<MortalLocalScanResult> {
  const executables: string[] = [];
  const models: string[] = [];

  async function walk(currentDir: string, depth: number): Promise<void> {
    if (depth > maxDepth) return;
    let entries: fsSync.Dirent[];
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath, depth + 1);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (EXECUTABLE_EXTS.has(ext)) {
          executables.push(fullPath);
        } else if (MODEL_EXTS.has(ext)) {
          models.push(fullPath);
        }
      }
    }
  }

  await walk(dir, 0);
  executables.sort();
  // Prefer directly runnable .onnx models before .pth weights
  models.sort((a, b) => {
    const aOnnx = a.toLowerCase().endsWith('.onnx') ? 0 : 1;
    const bOnnx = b.toLowerCase().endsWith('.onnx') ? 0 : 1;
    if (aOnnx !== bOnnx) return aOnnx - bOnnx;
    return a.localeCompare(b);
  });

  return {
    modelsDir: dir,
    executables,
    models,
  };
}

function resolveDownloadTarget(req: MortalDownloadRequest): {
  url: string;
  fileName: string;
} {
  if (req.presetId === 'custom') {
    const trimmed = (req.customUrl ?? '').trim();
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error('请输入合法的 HTTP/HTTPS 下载链接');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('仅支持 http:// 或 https:// 下载链接');
    }
    const rawTail = parsed.pathname.split('/').filter(Boolean).pop() || 'mortal_asset.bin';
    return {
      url: parsed.toString(),
      fileName: sanitizeDownloadFilename(rawTail),
    };
  }
  const preset = MORTAL_PRESET_URLS[req.presetId];
  return {
    url: preset.url,
    fileName: preset.fileName,
  };
}

async function extractZipArchive(zipPath: string, destDir: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const escapedZip = zipPath.replace(/'/g, "''");
    const escapedDest = destDir.replace(/'/g, "''");
    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        `Expand-Archive -LiteralPath '${escapedZip}' -DestinationPath '${escapedDest}' -Force`,
      ],
      { windowsHide: true }
    );
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf-8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `解压失败 (exit ${code})`));
    });
  });
}

export function cancelMortalDownload(): void {
  if (activeDownloadController) {
    activeDownloadController.abort();
    activeDownloadController = null;
  }
}

export async function downloadMortalAsset(
  modelsDir: string,
  req: MortalDownloadRequest,
  onProgress: (progress: MortalDownloadProgress) => void
): Promise<{
  ok: boolean;
  savedPath?: string;
  scanResult: MortalLocalScanResult;
  error?: string;
}> {
  cancelMortalDownload();
  await fs.mkdir(modelsDir, { recursive: true });

  let url = '';
  let fileName = 'mortal_download.bin';
  try {
    const resolved = resolveDownloadTarget(req);
    url = resolved.url;
    fileName = resolved.fileName;
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : '下载地址无效';
    onProgress({
      status: 'error',
      presetId: req.presetId,
      fileName,
      downloadedBytes: 0,
      totalBytes: 0,
      percent: 0,
      speedBps: 0,
      error: errorMsg,
    });
    return {
      ok: false,
      scanResult: await scanMortalDirectory(modelsDir),
      error: errorMsg,
    };
  }

  const destPath = path.join(modelsDir, fileName);
  const partPath = `${destPath}.part`;
  const controller = new AbortController();
  activeDownloadController = controller;

  onProgress({
    status: 'downloading',
    presetId: req.presetId,
    fileName,
    downloadedBytes: 0,
    totalBytes: 0,
    percent: 0,
    speedBps: 0,
    message: '正在连接下载源...',
  });

  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
    });

    if (!res.ok || !res.body) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`.trim());
    }

    const totalBytes = Number(res.headers.get('content-length')) || 0;
    const fileStream = fsSync.createWriteStream(partPath);
    const reader = res.body.getReader();

    let downloadedBytes = 0;
    let lastEmitTime = Date.now();
    let lastEmitBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          downloadedBytes += value.byteLength;
          if (!fileStream.write(Buffer.from(value))) {
            await new Promise<void>((resolve) => fileStream.once('drain', resolve));
          }

          const now = Date.now();
          if (now - lastEmitTime >= 150) {
            const elapsedSec = Math.max(0.05, (now - lastEmitTime) / 1000);
            const speedBps = Math.round((downloadedBytes - lastEmitBytes) / elapsedSec);
            const percent =
              totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
            onProgress({
              status: 'downloading',
              presetId: req.presetId,
              fileName,
              downloadedBytes,
              totalBytes,
              percent,
              speedBps,
            });
            lastEmitTime = now;
            lastEmitBytes = downloadedBytes;
          }
        }
      }
      await new Promise<void>((resolve, reject) => {
        fileStream.once('error', reject);
        fileStream.end(() => resolve());
      });
    } catch (err) {
      fileStream.destroy();
      await fs.rm(partPath, { force: true }).catch(() => {});
      throw err;
    }

    if (totalBytes > 0 && downloadedBytes !== totalBytes) {
      await fs.rm(partPath, { force: true }).catch(() => {});
      throw new Error(`下载不完整：期望 ${totalBytes} 字节，实际 ${downloadedBytes} 字节`);
    }

    await fs.rm(destPath, { force: true }).catch(() => {});
    await fs.rename(partPath, destPath);

    if (fileName.toLowerCase().endsWith('.onnx') && downloadedBytes < 1_000_000) {
      await fs.rm(destPath, { force: true }).catch(() => {});
      throw new Error('下载的 ONNX 文件过小，可能被镜像拦截或链接失效');
    }

    if (fileName.toLowerCase().endsWith('.zip')) {
      onProgress({
        status: 'extracting',
        presetId: req.presetId,
        fileName,
        downloadedBytes,
        totalBytes: totalBytes || downloadedBytes,
        percent: 99,
        speedBps: 0,
        savedPath: destPath,
        message: '下载完成，正在自动解压压缩包...',
      });
      await extractZipArchive(destPath, modelsDir);
    }

    const scanResult = await scanMortalDirectory(modelsDir);
    const detectedExePath = scanResult.executables[0];
    const detectedModelPath =
      MODEL_EXTS.has(path.extname(destPath).toLowerCase()) ? destPath : scanResult.models[0];

    onProgress({
      status: 'completed',
      presetId: req.presetId,
      fileName,
      downloadedBytes,
      totalBytes: totalBytes || downloadedBytes,
      percent: 100,
      speedBps: 0,
      savedPath: destPath,
      detectedExePath,
      detectedModelPath,
      message: '下载与本地挂载已完成',
    });

    return {
      ok: true,
      savedPath: destPath,
      scanResult,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const errorMsg = isAbort
      ? '用户已取消下载'
      : err instanceof Error
        ? err.message
        : '下载失败';
    onProgress({
      status: isAbort ? 'cancelled' : 'error',
      presetId: req.presetId,
      fileName,
      downloadedBytes: 0,
      totalBytes: 0,
      percent: 0,
      speedBps: 0,
      error: errorMsg,
    });
    return {
      ok: false,
      scanResult: await scanMortalDirectory(modelsDir),
      error: errorMsg,
    };
  } finally {
    if (activeDownloadController === controller) {
      activeDownloadController = null;
    }
  }
}
