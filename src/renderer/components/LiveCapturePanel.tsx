import React, { useState } from 'react';
import {
  Activity,
  Bot,
  ChevronDown,
  ChevronUp,
  FolderOpen,
  Gamepad2,
  Radio,
  ShieldAlert,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { tilesEqual } from '../../core/tiles';
import type {
  DiscardAnalysis,
  LiveSessionSnapshot,
  MortalStatus,
  PlayStylePreset,
  ProxyStatus,
  RankTierPreset,
  RoomCategory,
  StrategyConfig,
} from '../../shared/types';
import { RANK_DEFAULT_MORTAL_WEIGHT } from '../../core/ev';
import { CallDecisionCard } from './CallDecisionCard';
import { DiscardDetailCard } from './DiscardDetailCard';
import { TileBadge } from './TileBadge';

const ROOM_NAME: Record<RoomCategory, string> = {
  unknown: '等待识别场次',
  replay: '牌谱回放',
  ai: '人机练习场',
  friend: '友人场',
  ranked: '段位场',
};

const MELD_LABEL: Record<string, string> = {
  chi: '吃',
  pon: '碰',
  daiminkan: '明杠',
  ankan: '暗杠',
  kakan: '加杠',
};

interface LiveCapturePanelProps {
  proxyStatus: ProxyStatus;
  mortalStatus: MortalStatus;
  strategy: StrategyConfig;
  snapshot: LiveSessionSnapshot;
  busyAction: string | null;
  onUpdateStrategy: (next: StrategyConfig) => Promise<void>;
  onOpenEmbeddedGame: (server: 'cn' | 'jp' | 'en') => Promise<void>;
  onSimulateDemo: (roomType: 'ai' | 'ranked') => Promise<void>;
  onExportToReplay: () => Promise<void>;
  onAskCoach: (focusDiscard?: DiscardAnalysis) => void;
  onOpenSettings: () => void;
  narrowLayout?: boolean;
}

export const LiveCapturePanel: React.FC<LiveCapturePanelProps> = ({
  proxyStatus,
  mortalStatus,
  strategy,
  snapshot,
  busyAction,
  onUpdateStrategy,
  onOpenEmbeddedGame,
  onSimulateDemo,
  onExportToReplay,
  onAskCoach,
  onOpenSettings,
  narrowLayout = false,
}) => {
  const [logsExpanded, setLogsExpanded] = useState(true);
  const bestDiscardItem = snapshot.analysis?.discards[0];
  const bestDiscard = bestDiscardItem?.discard;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Embedded Majsoul Window + Engine Status Cards */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))',
          gap: 12,
        }}
      >
        <div
          className="card-panel"
          style={{
            background: 'linear-gradient(135deg, rgba(16,185,129,0.12), rgba(56,189,248,0.08))',
            borderColor: 'rgba(16,185,129,0.4)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Gamepad2 size={20} color="#34d399" />
              <strong style={{ fontSize: 14.5, color: '#ecfdf5' }}>
                内置雀魂网页客户端（免改系统代理 · 记登录态）
              </strong>
            </div>
            <span className={`pill ${proxyStatus.running ? 'pill-safe' : ''}`}>
              <Radio size={12} />
              {proxyStatus.running ? '本地监听中' : '点击打开自动启动'}
            </span>
          </div>
          <div style={{ fontSize: 12, color: '#94a3b8', lineHeight: 1.55 }}>
            纯只读监听内置窗口 WebSocket 流量（不修改封包、不注入内存、不自动打牌；段位场默认隐藏实时提示）。若原用 Steam 端，在 Steam 雀魂内绑定邮箱即可用国服网页端登录同账号。
          </div>
          <div style={{ fontSize: 11, color: '#7dd3fc' }}>
            WS帧：{proxyStatus.wsFramesCaptured} · 解码事件：{proxyStatus.decodedEvents}
            {proxyStatus.lastHost ? ` · 最近网关：${proxyStatus.lastHost}` : ''}
          </div>
          {proxyStatus.error && (
            <div style={{ fontSize: 11, color: '#fda4af' }}>错误：{proxyStatus.error}</div>
          )}
          <div style={{ display: 'flex', gap: 8, marginTop: 'auto', flexWrap: 'wrap' }}>
            <button
              className="btn btn-primary"
              onClick={() => void onOpenEmbeddedGame('cn')}
              disabled={busyAction !== null}
            >
              打开中文网页服
            </button>
            <button
              className="btn"
              onClick={() => void onOpenEmbeddedGame('jp')}
              disabled={busyAction !== null}
            >
              打开日服
            </button>
            <button
              className="btn"
              onClick={() => void onOpenEmbeddedGame('en')}
              disabled={busyAction !== null}
            >
              打开国际服
            </button>
          </div>
        </div>

        <div className="card-panel" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ fontSize: 14.5 }}>Mortal-S42 加权双引擎 · 段位/风格调节</strong>
            <span className={`pill ${mortalStatus.ready ? 'pill-safe' : ''}`}>
              <Bot size={12} />
              {mortalStatus.ready
                ? `Mortal ${strategy.mortalWeight}% + EV ${100 - strategy.mortalWeight}%`
                : '数学 EV 模式'}
            </span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
            <div>
              <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 3 }}>当前段位场次</div>
              <select
                className="input-dark"
                style={{ padding: '5px 8px', fontSize: 12 }}
                value={strategy.rankTier}
                onChange={(e) => {
                  const rankTier = e.target.value as RankTierPreset;
                  void onUpdateStrategy({
                    ...strategy,
                    rankTier,
                    mortalWeight: RANK_DEFAULT_MORTAL_WEIGHT[rankTier],
                  });
                }}
              >
                <option value="bronze_silver">铜/银之间（偏进攻 · Mortal 55%）</option>
                <option value="gold">金之间（攻守均衡 · Mortal 70%）</option>
                <option value="jade_throne">玉/王座之间（高段防铳 · Mortal 85%）</option>
              </select>
            </div>
            <div>
              <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 3 }}>打法倾向权重</div>
              <select
                className="input-dark"
                style={{ padding: '5px 8px', fontSize: 12 }}
                value={strategy.playStyle}
                onChange={(e) =>
                  void onUpdateStrategy({
                    ...strategy,
                    playStyle: e.target.value as PlayStylePreset,
                  })
                }
              >
                <option value="balanced">均衡（默认标准）</option>
                <option value="avoid4th">避四保位（防铳权重×1.35）</option>
                <option value="bigHand">追分做大牌（打点权重×1.25）</option>
                <option value="speed">速攻鸣牌（和率/鸣牌加速）</option>
              </select>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, marginTop: 'auto', flexWrap: 'wrap' }}>
            <button className="btn btn-primary" onClick={onOpenSettings}>
              <Bot size={13} />
              详细权重与模型设置
            </button>
            <button
              className="btn"
              onClick={() => void onSimulateDemo('ai')}
              disabled={busyAction !== null}
            >
              <Activity size={13} />
              模拟人机流
            </button>
            <button
              className="btn btn-amber"
              onClick={() => void onSimulateDemo('ranked')}
              disabled={busyAction !== null}
            >
              <ShieldAlert size={13} />
              段位场隔离测试
            </button>
          </div>
        </div>
      </div>

      {/* Live Table View */}
      {!snapshot.active ? (
        <div
          className="card-panel"
          style={{
            padding: 32,
            textAlign: 'center',
            color: '#94a3b8',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <Radio size={28} color="#38bdf8" />
          <div style={{ fontSize: 15, fontWeight: 700, color: '#e2e8f0' }}>
            等待内置窗口捕获雀魂对局或牌谱数据
          </div>
          <div style={{ fontSize: 13, maxWidth: 620, lineHeight: 1.6 }}>
            点击上方<strong>「打开中文网页服 / 日服 / 国际服」</strong>登录后开始人机或友人场对局，或前往「牌谱复盘 → 导入雀魂牌谱链接」，即可自动实时识别。
          </div>
        </div>
      ) : snapshot.blockedBySafetyPolicy ? (
        <div
          className="card-panel"
          style={{
            padding: 32,
            borderColor: 'rgba(244,63,94,0.55)',
            background: 'rgba(244,63,94,0.08)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 10,
            textAlign: 'center',
          }}
        >
          <ShieldAlert size={30} color="#fda4af" />
          <div style={{ fontSize: 16, fontWeight: 800, color: '#fda4af' }}>
            已触发安全策略隔离：{ROOM_NAME[snapshot.roomCategory]}实时提示已隐藏
          </div>
          <div style={{ fontSize: 13, color: '#cbd5e1', maxWidth: 540, lineHeight: 1.6 }}>
            检测到当前为<strong>{ROOM_NAME[snapshot.roomCategory]}</strong>，根据「引擎与设置」中的安全策略，对局中隐藏实时切牌建议。本局仍会在后台记录只读事件，对局结束后可一键导入「牌谱复盘」与 AI 教练共同复盘。
          </div>
          <button
            className="btn"
            onClick={() => void onExportToReplay()}
            disabled={snapshot.recordedMjaiEvents === 0}
          >
            将已录制片段导入复盘（{snapshot.recordedMjaiEvents} 条事件）
          </button>
        </div>
      ) : !snapshot.state || !snapshot.analysis ? (
        <div
          className="card-panel"
          style={{
            padding: 28,
            textAlign: 'center',
            color: '#94a3b8',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <Radio size={24} color="#38bdf8" />
          <div style={{ fontSize: 14, fontWeight: 700, color: '#e2e8f0' }}>
            正在同步本局手牌状态…
          </div>
          <div style={{ fontSize: 12 }}>
            {snapshot.roundLabel} · 已接收 {snapshot.recentEventsCount} 条事件（若为中途重连，将在下一巡摸牌时自动恢复识别）
          </div>
        </div>
      ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: narrowLayout
                ? '1fr'
                : 'repeat(auto-fit, minmax(380px, 1fr))',
              gap: 14,
              alignItems: 'start',
            }}
          >
            {/* Left: Live Table */}
            <div className="card-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="pill pill-safe">{ROOM_NAME[snapshot.roomCategory]}</span>
                  <strong style={{ fontSize: 15 }}>
                    {snapshot.roundLabel} · 第 {snapshot.state.turn} 巡
                  </strong>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 12, color: '#94a3b8' }}>宝牌:</span>
                  {snapshot.state.doraIndicators.map((d, idx) => (
                    <TileBadge key={idx} tile={d} size="sm" />
                  ))}
                  <span className="pill">余山 {snapshot.state.remainingWallCount}</span>
                </div>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                  gap: 8,
                }}
              >
                {snapshot.state.players.map((p) => (
                  <div
                    key={p.seat}
                    style={{
                      background: '#0e161d',
                      border: p.isRiichi
                        ? '1px solid rgba(244,63,94,0.55)'
                        : '1px solid var(--border-subtle)',
                      borderRadius: 8,
                      padding: 8,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 6 }}>
                      <strong>
                        {p.name ?? `座${p.seat + 1}`}
                        {p.seat === snapshot.state!.heroSeat ? ' (自家)' : ''}
                      </strong>
                      <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                        {p.isRiichi && <span className="pill pill-high">立直</span>}
                        <span style={{ color: '#94a3b8' }}>{p.score}</span>
                      </div>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', rowGap: 6, columnGap: 4, minHeight: 38 }}>
                      {p.discards.length === 0 ? (
                        <span style={{ fontSize: 11, color: '#64748b' }}>暂无舍牌</span>
                      ) : (
                        p.discards.map((d, di) => (
                          <TileBadge
                            key={di}
                            tile={d.tile}
                            size="sm"
                            highlight={d.isRiichiDeclare ? 'actual' : 'none'}
                          />
                        ))
                      )}
                    </div>
                    {p.melds.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6, paddingTop: 5, borderTop: '1px dashed rgba(148,163,184,0.16)' }}>
                        {p.melds.map((m, mi) => (
                          <div key={mi} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                            <span style={{ fontSize: 10, color: '#fbbf24', fontWeight: 700, marginRight: 2 }}>
                              {MELD_LABEL[m.type] ?? m.type}
                            </span>
                            {m.tiles.map((mt, ti) => (
                              <TileBadge key={ti} tile={mt} size="sm" />
                            ))}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div
                style={{
                  background: '#0e161d',
                  borderRadius: 10,
                  padding: 12,
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                  <span style={{ fontWeight: 700, fontSize: 13 }}>
                    自家手牌（
                    {snapshot.analysis.currentShanten <= 0
                      ? '听牌'
                      : `${snapshot.analysis.currentShanten}向听`}
                    ）
                  </span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button className="btn" style={{ padding: '4px 8px', fontSize: 12 }} onClick={() => void onExportToReplay()}>
                      转入复盘 ({snapshot.recordedMjaiEvents})
                    </button>
                    <button className="btn btn-amber" style={{ padding: '4px 8px', fontSize: 12 }} onClick={() => onAskCoach()}>
                      <Sparkles size={12} />
                      AI 精讲
                    </button>
                  </div>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', rowGap: 8, columnGap: 6 }}>
                  {snapshot.state.heroHand.map((tile, idx) => (
                    <TileBadge
                      key={`${tile.id}-${tile.isRed ? 'r' : 'n'}-${idx}`}
                      tile={tile}
                      size="md"
                      highlight={bestDiscard && tilesEqual(tile, bestDiscard) ? 'best' : 'none'}
                    />
                  ))}
                </div>
                {snapshot.state.heroMelds.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 8, paddingTop: 8, borderTop: '1px dashed rgba(148,163,184,0.18)' }}>
                    <span style={{ fontSize: 11.5, color: '#94a3b8' }}>自家副露：</span>
                    {snapshot.state.heroMelds.map((m, mi) => (
                      <div key={mi} style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        <span style={{ fontSize: 11, color: '#fbbf24', fontWeight: 700 }}>
                          {MELD_LABEL[m.type] ?? m.type}
                        </span>
                        {m.tiles.map((mt, ti) => (
                          <TileBadge key={ti} tile={mt} size="sm" />
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Right: Live Analysis */}
            <div className="card-panel" style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 800, fontSize: 15 }}>
                  实时攻防 EV 建议（{snapshot.analysis.engineSource === 'mortal+math-ev' ? 'Mortal + 数学EV' : '本地数学EV'}）
                </span>
                <span style={{ fontSize: 12, color: '#94a3b8' }}>
                  耗时 {snapshot.analysis.computeTimeMs} ms
                </span>
              </div>

              {snapshot.analysis.mortalSummary && (
                <div
                  style={{
                    padding: '7px 10px',
                    borderRadius: 8,
                    background: 'rgba(168,85,247,0.14)',
                    border: '1px solid rgba(168,85,247,0.45)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                    fontSize: 12,
                  }}
                >
                  <span style={{ color: '#e9d5ff' }}>
                    <strong>Mortal-S42 模型建议：</strong>
                    <strong style={{ color: '#d8b4fe' }}>
                      {snapshot.analysis.mortalSummary.bestActionLabel}
                    </strong>
                    {snapshot.analysis.mortalSummary.riichiProb !== undefined && (
                      <span style={{ marginLeft: 8, color: '#fde68a' }}>
                        立直倾向 {snapshot.analysis.mortalSummary.riichiProb}%
                      </span>
                    )}
                  </span>
                  <span style={{ fontSize: 11, color: '#cbd5e1' }}>
                    推理 {snapshot.analysis.mortalSummary.inferenceMs} ms
                  </span>
                </div>
              )}

              {bestDiscardItem?.riichiDecision && (
                <div
                  style={{
                    padding: '8px 10px',
                    borderRadius: 8,
                    background:
                      bestDiscardItem.riichiDecision.recommended === 'riichi'
                        ? 'rgba(245,158,11,0.14)'
                        : 'rgba(56,189,248,0.14)',
                    border:
                      bestDiscardItem.riichiDecision.recommended === 'riichi'
                        ? '1px solid rgba(245,158,11,0.45)'
                        : '1px solid rgba(56,189,248,0.45)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                    fontSize: 12,
                  }}
                >
                  <div>
                    <strong style={{ color: '#fde68a', marginRight: 8 }}>可立直判断：</strong>
                    立直 EV{' '}
                    <strong style={{ color: '#fbbf24' }}>
                      {bestDiscardItem.riichiDecision.riichiEV >= 0
                        ? `+${bestDiscardItem.riichiDecision.riichiEV}`
                        : bestDiscardItem.riichiDecision.riichiEV}
                    </strong>{' '}
                    vs 默听 EV{' '}
                    <strong style={{ color: '#7dd3fc' }}>
                      {bestDiscardItem.riichiDecision.damaEV >= 0
                        ? `+${bestDiscardItem.riichiDecision.damaEV}`
                        : bestDiscardItem.riichiDecision.damaEV}
                    </strong>
                  </div>
                  <span className="pill" style={{ fontWeight: 700 }}>
                    {bestDiscardItem.riichiDecision.recommended === 'riichi'
                      ? `建议立直 (+${bestDiscardItem.riichiDecision.evDiff})`
                      : `建议默听 (+${bestDiscardItem.riichiDecision.evDiff})`}
                  </span>
                </div>
              )}

              {snapshot.analysis.calls.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ fontSize: 15, fontWeight: 900, color: '#fbbf24' }}>
                    鸣牌决策建议（过 / 吃 / 碰 / 杠）
                  </div>
                  {snapshot.analysis.calls.map((c, idx) => (
                    <CallDecisionCard key={idx} item={c} rank={idx + 1} />
                  ))}
                </div>
              )}

              {snapshot.analysis.discards.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {snapshot.analysis.discards.map((item, idx) => (
                    <DiscardDetailCard
                      key={`${item.discard.id}-${item.discard.isRed ? 'r' : 'n'}`}
                      item={item}
                      rank={idx + 1}
                      bestEV={snapshot.analysis!.discards[0]?.netEV ?? 0}
                      mortalWeight={strategy.mortalWeight}
                      defaultExpanded={idx === 0}
                      onAskCoach={(chosen) => onAskCoach(chosen)}
                    />
                  ))}
                </div>
              ) : (
                snapshot.analysis.calls.length === 0 && (
                  <div
                    style={{
                      background: '#0e161d',
                      borderRadius: 10,
                      padding: 14,
                      border: '1px solid var(--border-subtle)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                    }}
                  >
                    <div style={{ fontSize: 13, fontWeight: 700, color: '#7dd3fc' }}>
                      等待他家出牌 / 自家摸牌（当前{' '}
                      {snapshot.analysis.currentShanten <= 0
                        ? '听牌'
                        : `${snapshot.analysis.currentShanten}向听`}
                      ，有效进张 {snapshot.analysis.waitingUkeire?.totalCount ?? 0} 枚）
                    </div>
                    {snapshot.analysis.waitingUkeire &&
                    snapshot.analysis.waitingUkeire.tiles.length > 0 ? (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        {snapshot.analysis.waitingUkeire.tiles.map((u) => (
                          <div
                            key={u.tileId}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              background: 'rgba(15,23,42,0.7)',
                              padding: '4px 8px',
                              borderRadius: 6,
                              border: '1px solid rgba(148,163,184,0.16)',
                            }}
                          >
                            <TileBadge tile={u.tileId} size="sm" />
                            <span style={{ fontWeight: 700, fontSize: 12 }}>×{u.remaining}</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div style={{ fontSize: 12, color: '#64748b' }}>暂无剩余有效进张</div>
                    )}
                  </div>
                )
              )}
            </div>
          </div>
      )}

      {/* Diagnostic Logs */}
      <div className="card-panel" style={{ padding: '10px 14px' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            cursor: 'pointer',
          }}
          onClick={() => setLogsExpanded((v) => !v)}
        >
          <span style={{ fontSize: 12, fontWeight: 700, color: '#94a3b8', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Terminal size={13} />
            实时抓包诊断日志（最近 {proxyStatus.recentLogs.length} 条 · 已同步落盘）
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              className="btn"
              style={{ padding: '2px 8px', fontSize: 11 }}
              onClick={(e) => {
                e.stopPropagation();
                void window.quehunAPI?.openLiveLogsDir();
              }}
              title="打开持久化诊断日志目录 (%APPDATA%\\quehun-assistant\\logs)"
            >
              <FolderOpen size={12} />
              打开日志目录
            </button>
            {logsExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </div>
        </div>
        {logsExpanded && (
          <div
            style={{
              marginTop: 8,
              background: '#090e13',
              borderRadius: 8,
              padding: '8px 10px',
              maxHeight: 150,
              overflowY: 'auto',
              fontFamily: 'Consolas, monospace',
              fontSize: 11.5,
              color: '#94a3b8',
              lineHeight: 1.55,
            }}
          >
            {proxyStatus.recentLogs.length === 0 ? (
              <div>暂无抓包日志。点击上方「打开中文网页服 / 日服 / 国际服」后，这里会实时显示内置窗口网关连接与解码记录。</div>
            ) : (
              proxyStatus.recentLogs.map((line, i) => <div key={i}>{line}</div>)
            )}
          </div>
        )}
      </div>
    </div>
  );
};
