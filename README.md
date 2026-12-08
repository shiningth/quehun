# 雀魂四麻牌效与 AI 复盘助手 (`quehun-assistant`)

[![GitHub Downloads](https://img.shields.io/github/downloads/shiningth/quehun/total?label=Downloads&color=blue)](https://github.com/shiningth/quehun/releases/tag/latest)

> [!IMPORTANT]
> **不支持 Steam 客户端，仅支持雀魂网页版登录。**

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

## 使用教程

### 1. 下载与安装（Windows）

前往仓库的 [Releases · Latest Build](https://github.com/shiningth/quehun/releases/tag/latest) 页面下载最新版本：

- **安装版**：`quehun-assistant-0.1.0-win-x64-setup.exe`（支持自定义安装路径，自动创建桌面快捷方式）
- **便携版**：`quehun-assistant-0.1.0-win-x64-portable.exe`（免安装，双击直接运行）

> **提示**：由于未配置商业代码签名证书，首次运行若弹出 Windows SmartScreen 提示“未知发布者”，点击 **“更多信息” → “仍要运行”** 即可。

---

### 2. 牌谱复盘

1. 打开软件默认进入 **「牌谱复盘」** 页面（已自带 2 局内置示例牌谱可直接体验）。
2. 可通过顶部按钮导入自己的对局：
   - `导入本地牌谱 (.mjai/.json)`
   - `导入雀魂牌谱链接`
   - `粘贴牌谱文本`
3. 选择 **复盘视角** 与具体局数，使用 `上一巡` / `下一巡` 或 `跳到下一恶手` 快速定位关键决策点。
4. 右侧面板会展示各打牌候选的 **向听数、进张数、好型率、放铳率与净 EV 排序**；点击 `AI 精讲当前巡`、`整局复盘总结` 或单手下方的 `AI 教练讲解这一手` 即可生成中文复盘解析。

---

### 3. 牌效攻防沙盒

1. 在左侧导航栏切换到 **「牌效攻防沙盒」**。
2. 可直接点击顶部的预设场景按钮快速推演：
   - `一向听良形抉择`
   - `对家立直攻防抉择`
   - `副露鸣牌判断（役牌/断幺）`
   - `吃牌组合对比（1,3万 vs 3,4万）`
3. 也可自定义输入 **手牌（MPSZ 格式，`0` 代表赤 5）**、**宝牌指示牌**、**他家牌河（现物参考）**、**可选鸣牌来张**、**巡目**、**剩余山牌** 及立直状态，点击 `立即计算攻防 EV` 实时查看最优切牌与鸣牌对比。

---

### 4. 实机监听与迷你置顶模式

- **注意**：实机监听**不支持 Steam 版雀魂客户端**，仅支持通过**网页版登录**雀魂进行监听与解析。
- 在 **「实机监听」** 中可开启内嵌网页游戏/本地代理监听，自动识别场次（牌谱回放 / 人机练习场 / 友人场 / 段位场）并实时解析牌桌状态。
- 点击右上角的 **`迷你置顶模式`** 可切换为轻量悬浮窗，方便小屏对照查看推荐打牌。

---

### 5. 引擎与策略设置（Mortal + LLM 教练）

在左侧导航栏打开 **「引擎与设置」**：

- **安全合规与场次启用策略**：按对局类型独立开关实时提示（默认在段位场禁用）。
- **段位场次与攻防策略权重**：调整目标段位、打法倾向以及 Mortal 与数学 EV 的融合比例。
- **LLM 教练模型配置**：
  - **在线 API**：支持 OpenAI 兼容接口（填入 Base URL、API Key 与模型名称即可）。
  - **本地离线模型**：支持 **Ollama**，可在界面中自动检测本地服务并拉取模型。
- **Mortal AI 引擎**：内置 `onnxruntime-node` 推理支持，可挂载或下载 Mortal ONNX 模型，与本地 EV 算法融合评分。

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

## 使用的模型

### 1. 麻将决策 AI（Mortal 深度强化学习）
- **Mortal-S42 v4 ONNX（内置推荐，约 42 MB）**：默认通过 `onnxruntime-node` 本地推理，无需额外安装 Python 或外部运行器，支持在设置页从 Hugging Face（`xzhe121/Mortal-S42-onnx`）或国内镜像（`hf-mirror.com`）一键下载 `mortal-s42-v4.onnx`。
- **Mortal 298k PyTorch 权重（可选外部运行）**：支持挂载 `mortal_298k.pth`（`VoidShine/mortal-298k`）或自定义 `.onnx` / `.pth` / `.pt` 模型文件。

### 2. AI 教练复盘（大语言模型）
- **在线 OpenAI 兼容 API**：默认预设 `ds-flash-4.1`（Base URL：`https://api.deepseek.com/v1`），可自由配置为任意 OpenAI 兼容服务（如 DeepSeek、OpenAI 等）。
- **本地离线 Ollama**：默认预设 `qwen2.5:7b`（`http://127.0.0.1:11434/v1`），支持在界面中自动检测本地 Ollama 服务并拉取或切换其他模型。

---

## 技术栈

- **桌面框架**：Electron 36 + `electron-builder`
- **前端界面**：React 19 + TypeScript + Vite 6 + `lucide-react`
- **本地推理与网络**：`onnxruntime-node`、`http-mitm-proxy`、`protobufjs`
- **测试框架**：Vitest 3

---

## 源码开发与本地打包（开发者）

> 普通用户请直接前往 [Releases · Latest Build](https://github.com/shiningth/quehun/releases/tag/latest) 下载 `.exe` 运行，无需配置以下开发环境。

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
