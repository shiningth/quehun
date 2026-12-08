# 雀魂四麻牌效与 AI 复盘助手 (`quehun-assistant`)

基于 Electron + React + TypeScript 构建的日本立直麻将（四人麻将）牌效分析、攻防 EV 评估与 AI 复盘桌面助手。

> **免责声明**：本项目仅供麻将牌理学习、牌谱复盘与技术研究使用，默认在段位场禁用实时辅助策略，请遵守各游戏平台的用户协议。

---

## 界面预览

### 牌谱复盘工作区
![牌谱复盘工作区](./docs/screenshots/replay-workspace.png)

### 牌效与攻防沙盒
![牌效与攻防沙盒](./docs/screenshots/sandbox-ev.png)

### 引擎与策略设置（Mortal / LLM 教练）
![引擎与策略设置](./docs/screenshots/settings-engines.png)

---

## 核心功能

- **牌效与攻防 EV 引擎（`src/core/`）**
  - **向听与进张分析**：精确计算各打牌选择的向听数（一般形 / 七对子 / 国士无双）、一阶进张数、二阶平均进张及好型率。
  - **攻防期望值（EV）评估**：综合剩余牌山、立直/副露对手的安全度与放铳率、打点期望与和牌概率，输出净 EV 排序及立直/默听（Dama）对比建议。
  - **鸣牌决策辅助**：针对吃、碰、杠提供局面分析卡片。
- **Mortal AI 引擎融合（`electron/mortalOnnxEngine.ts` / `electron/mortalEngine.ts`）**
  - 支持通过 `onnxruntime-node` 加载本地 Mortal ONNX 模型进行推理，或对接外部 Mortal 可执行程序。
  - 支持自定义 Mortal 权重，将 AI 评分与本地 EV 模型融合展示。
- **AI 教练复盘（`electron/llmCoach.ts` / `electron/ollamaManager.ts`）**
  - 支持在线 OpenAI 兼容接口（如 DeepSeek 等）与本地离线 **Ollama**。
  - 结合当前牌河、副露、向听与 EV 差值，自动生成中文复盘解析与恶手诊断。
- **MJAI 牌谱复盘与本地代理抓包（`electron/proxyManager.ts` / `src/core/liqiDecoder.ts`）**
  - 支持导入标准 MJAI 格式牌谱逐帧复盘，自带示例牌谱与手牌沙盒推演。
  - 内置本地 MITM 代理与雀魂 `liqi` Protobuf 协议解码器，可将对局数据实时转换为 MJAI 事件流，并支持按场景（复盘 / 人机 / 友人房 / 段位场）配置安全策略。
- **双模式桌面界面（`src/renderer/`）**
  - **完整工作区（FullWorkspace）**：手牌沙盒、牌谱播放器、切牌详情、AI 教练面板与设置中心。
  - **悬浮迷你窗（MiniOverlay）**：轻量置顶窗口，便于小屏对照查看推荐打牌。

---

## 技术栈

- **桌面框架**：Electron 36 + `electron-builder`
- **前端界面**：React 19 + TypeScript + Vite 6 + `lucide-react`
- **本地推理与网络**：`onnxruntime-node`、`http-mitm-proxy`、`protobufjs`
- **测试框架**：Vitest 3

---

## 快速开始

### 环境要求

- **Node.js** 18+（建议 20 LTS / 22 LTS）
- **Windows x64**（内置 `启动助手.bat` 与 Windows 打包配置）

### 安装依赖

```bash
npm install
```

### 开发模式

```bash
npm run dev
```

### 编译与启动

```bash
npm run build
npm run start
```

或直接在 Windows 下双击根目录的 [`启动助手.bat`](./启动助手.bat)，脚本会自动检查编译产物并启动应用。

### 运行测试与类型检查

```bash
npm run typecheck
npm test
```

### 打包 Windows 安装包 / 便携版

```bash
npm run dist:win
```

打包产物将输出至 `release/` 目录（已加入 `.gitignore`）。

---

## 目录结构

```text
quehun/
├── electron/               # Electron 主进程、代理抓包、Mortal 推理与 LLM 教练
│   ├── main.ts             # 主进程入口与 IPC 通信
│   ├── preload.ts          # 渲染进程桥接
│   ├── proxyManager.ts     # 本地 MITM 代理与 WebSocket 捕获
│   ├── mortalOnnxEngine.ts # Mortal ONNX 本地推理引擎
│   ├── mortalEngine.ts     # 外部 Mortal 进程封装
│   ├── llmCoach.ts         # OpenAI 兼容 / Ollama 复盘教练
│   └── ...
├── src/
│   ├── core/               # 纯 TypeScript 麻将核心算法（向听/进张/安全度/EV/解码）
│   ├── renderer/           # React UI（FullWorkspace、MiniOverlay、牌面 SVG 资源等）
│   └── shared/             # 共享类型定义与 MJAI 数据结构
├── tests/                  # Vitest 单元测试
├── build/                  # 应用图标等打包资源
├── 启动助手.bat             # Windows 一键编译启动脚本
└── package.json
```
