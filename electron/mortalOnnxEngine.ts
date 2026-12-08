import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  decodeMortalQValues,
  encodeMortalV4Obs,
  MORTAL_ACTION_SPACE,
  MORTAL_OBS_CHANNELS,
  MORTAL_OBS_TILES,
  type DecodedMortalOutput,
  type EncodeMortalObsOptions,
  type MortalActionScores,
} from '../src/core/mortalObs';
import { analyzeDiscards } from '../src/core/ev';
import { formatTileZh, parseMpsz, tileKey } from '../src/core/tiles';
import type {
  MortalStatus,
  MortalSummary,
  TableState,
  TileInstance,
  TurnAnalysisResult,
} from '../src/shared/types';

interface OrtTensor {
  data: Float32Array | Uint8Array | Int32Array | BigInt64Array;
}

interface OrtSession {
  run(feeds: Record<string, OrtTensor>): Promise<Record<string, OrtTensor>>;
  release?: () => Promise<void> | void;
}

interface OrtModule {
  InferenceSession: {
    create(
      modelPath: string,
      options?: { executionProviders?: string[]; graphOptimizationLevel?: string }
    ): Promise<OrtSession>;
  };
  Tensor: new (
    type: string,
    data: Float32Array | boolean[],
    dims: number[]
  ) => OrtTensor;
}

export interface MortalOnnxEvalResult {
  tileScores: Record<string, number>;
  actionScores: MortalActionScores;
  summary: MortalSummary;
}

function loadOrtModule(): OrtModule {
  // Lazy require so unit tests and renderer builds do not pull native bindings unnecessarily
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('onnxruntime-node') as OrtModule;
}

export class MortalOnnxEngine {
  private session: OrtSession | null = null;
  private loadedModelPath = '';
  private lastError: string | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  public isReady(): boolean {
    return Boolean(this.session && this.loadedModelPath);
  }

  public getStatus(): MortalStatus {
    return {
      configured: Boolean(this.loadedModelPath),
      running: Boolean(this.session),
      ready: this.isReady(),
      backend: this.isReady() ? 'onnx' : 'none',
      lastError: this.lastError,
      modelName: this.loadedModelPath ? path.basename(this.loadedModelPath) : undefined,
    };
  }

  public unload(): void {
    const prev = this.session;
    this.session = null;
    this.loadedModelPath = '';
    this.lastError = undefined;
    if (prev?.release) {
      Promise.resolve(prev.release()).catch(() => {});
    }
  }

  public async loadModel(modelPath: string): Promise<boolean> {
    const cleanPath = modelPath.trim();
    if (!cleanPath) {
      this.unload();
      return false;
    }
    if (this.session && this.loadedModelPath === cleanPath) {
      return true;
    }

    try {
      const stat = await fs.stat(cleanPath);
      if (!stat.isFile() || stat.size < 1_000_000) {
        throw new Error('ONNX 模型文件无效或尚未下载完整（需 > 1MB）');
      }

      const ort = loadOrtModule();
      const session = await ort.InferenceSession.create(cleanPath, {
        executionProviders: ['cpu'],
        graphOptimizationLevel: 'all',
      });

      this.session = session;
      this.loadedModelPath = cleanPath;
      this.lastError = undefined;
      return true;
    } catch (err) {
      this.session = null;
      this.loadedModelPath = '';
      this.lastError = err instanceof Error ? err.message : '加载 Mortal ONNX 模型失败';
      return false;
    }
  }

  private async runInferenceOnce(
    state: TableState,
    analysis?: TurnAnalysisResult,
    options?: EncodeMortalObsOptions
  ): Promise<DecodedMortalOutput | null> {
    if (!this.session) return null;
    const ort = loadOrtModule();
    const { obs, mask } = encodeMortalV4Obs(state, analysis, options);
    const obsTensor = new ort.Tensor('float32', obs, [
      1,
      MORTAL_OBS_CHANNELS,
      MORTAL_OBS_TILES,
    ]);
    const maskTensor = new ort.Tensor('bool', mask, [1, MORTAL_ACTION_SPACE]);

    const outputs = await this.session.run({
      obs: obsTensor,
      mask: maskTensor,
    });
    const qTensor = outputs.q ?? Object.values(outputs)[0];
    if (!qTensor) return null;

    const qValues = qTensor.data as Float32Array;
    return decodeMortalQValues(qValues, mask);
  }

  public async evaluateTurn(
    state: TableState,
    analysis?: TurnAnalysisResult
  ): Promise<MortalOnnxEvalResult | null> {
    if (!this.session) return null;

    const runTask = async (): Promise<MortalOnnxEvalResult | null> => {
      if (!this.session) return null;
      const t0 = performance.now();
      try {
        const decoded = await this.runInferenceOnce(state, analysis);
        if (!decoded) return null;

        const tileScores: Record<string, number> = { ...decoded.tileScores };
        let bestActionLabel = decoded.bestActionLabel;
        let riichiBestDiscard: TileInstance | undefined;
        let riichiDiscardProbs: Record<string, number> | undefined;

        const riichiProb = decoded.actionScores.riichi ?? 0;
        if (riichiProb > 0) {
          const candidates =
            analysis?.discards && analysis.discards.length > 0
              ? analysis.discards
              : analyzeDiscards(state);
          const tenpaiDiscards = candidates.filter((d) => d.shanten === 0);

          if (tenpaiDiscards.length === 1) {
            const onlyTile = tenpaiDiscards[0].discard;
            const key = tileKey(onlyTile);
            riichiBestDiscard = onlyTile;
            riichiDiscardProbs = { [key]: riichiProb };
            tileScores[key] = Math.min(100, (tileScores[key] ?? 0) + riichiProb);
          } else if (tenpaiDiscards.length > 1) {
            const step2 = await this.runInferenceOnce(state, analysis, {
              riichiDiscardOnly: true,
            });
            if (step2) {
              const condSum =
                tenpaiDiscards.reduce(
                  (sum, d) => sum + (step2.tileScores[tileKey(d.discard)] ?? 0),
                  0
                ) || 100;
              riichiDiscardProbs = {};
              let topTile = tenpaiDiscards[0].discard;
              let topProb = -1;
              for (const d of tenpaiDiscards) {
                const k = tileKey(d.discard);
                const condPct = step2.tileScores[k] ?? 0;
                const attrProb = Math.round((riichiProb * condPct) / condSum);
                riichiDiscardProbs[k] = attrProb;
                tileScores[k] = Math.min(100, (tileScores[k] ?? 0) + attrProb);
                if (attrProb > topProb) {
                  topProb = attrProb;
                  topTile = d.discard;
                }
              }
              riichiBestDiscard = topTile;
            }
          }

          if (riichiBestDiscard && bestActionLabel.startsWith('宣告立直')) {
            bestActionLabel = `立直切 ${formatTileZh(riichiBestDiscard)} (立直 ${riichiProb}%)`;
          }
        }

        const inferenceMs = Math.round(performance.now() - t0);
        const callProbs = [
          decoded.actionScores.chiLow,
          decoded.actionScores.chiMid,
          decoded.actionScores.chiHigh,
          decoded.actionScores.pon,
          decoded.actionScores.kan,
        ].filter((v): v is number => typeof v === 'number');

        return {
          tileScores,
          actionScores: decoded.actionScores,
          summary: {
            bestActionLabel,
            riichiProb: decoded.actionScores.riichi,
            riichiBestDiscard,
            riichiDiscardProbs,
            passProb: decoded.actionScores.pass,
            callBestProb: callProbs.length > 0 ? Math.max(...callProbs) : undefined,
            inferenceMs,
          },
        };
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : 'Mortal ONNX 推理失败';
        return null;
      }
    };

    const next = this.queue.then(runTask, runTask);
    this.queue = next;
    return next;
  }

  public async testModel(modelPath: string): Promise<{
    ok: boolean;
    latencyMs: number;
    error?: string;
    sampleScores?: Record<string, number> | null;
    bestActionLabel?: string;
  }> {
    const t0 = performance.now();
    const tester = new MortalOnnxEngine();
    try {
      const loaded = await tester.loadModel(modelPath);
      if (!loaded) {
        return {
          ok: false,
          latencyMs: Math.round(performance.now() - t0),
          error: tester.getStatus().lastError || '无法加载 Mortal ONNX 模型',
        };
      }

      const sampleState: TableState = {
        roundWind: 0,
        kyoku: 1,
        honba: 0,
        kyotaku: 0,
        doraIndicators: parseMpsz('3p'),
        remainingWallCount: 50,
        turn: 5,
        heroSeat: 0,
        heroWind: 0,
        heroScore: 25000,
        heroHand: parseMpsz('2345m450p67p3479s6s'),
        heroMelds: [],
        heroIsRiichi: false,
        players: [0, 1, 2, 3].map((seat) => ({
          seat,
          wind: seat as 0 | 1 | 2 | 3,
          score: 25000,
          discards: seat === 1 ? parseMpsz('1z2z9p').map((tile) => ({ tile })) : [],
          melds: [],
          isRiichi: false,
        })),
      };

      const res = await tester.evaluateTurn(sampleState);
      const latencyMs = Math.round(performance.now() - t0);
      if (!res) {
        return {
          ok: false,
          latencyMs,
          error: tester.getStatus().lastError || 'ONNX 推理返回为空',
        };
      }

      return {
        ok: true,
        latencyMs,
        sampleScores: res.tileScores,
        bestActionLabel: res.summary.bestActionLabel,
      };
    } finally {
      tester.unload();
    }
  }
}
