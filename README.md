# 克劳德的书房（Claude Live2D Study）

克劳德（Claude）是一位住在维多利亚古典书房里的 2.5D 互动虚拟陪伴角色。打开网页即可与她对话：界面呈现简体中文与可选日语字幕，语音默认使用正宗微软 Edge 日语女声神经语音（`ja-JP-NanamiNeural`），立绘会实时呼吸、眨眼、跟随视线与指针，并根据真实音频波形驱动嘴型同步。

本项目已完整架构为 **纯 Cloudflare Workers + Static Assets + D1** 独立应用，零第三方托管依赖、适配 Cloudflare 免费额度，支持一条命令部署并绑定自定义域名（线上示例：[https://claude.ourforever.org](https://claude.ourforever.org)）。未配置任何大模型密钥时，内置书房本地中日双语对话与记忆引擎，开箱即可互动。

---

## 1.1 版互动指南

| 操作 | 角色反应 |
| --- | --- |
| 轻点头顶 | 低头、眨眼，发梢跟着轻摆 |
| 按住头发半秒，或左右滑动 | 闭眼、顺着手势歪头，松开后回正 |
| 按住左脸或右脸向外拖动 | 对应侧眯眼，脸颊随手指移动并在松开后回弹 |
| 轻点任一侧肩膀 | 轻轻耸肩回应 |

鼠标和触屏都能用。对话框上方有三个快捷按钮，也能用键盘聚焦后按回车。互动会显示短台词，正在朗读时不会插话。动作结束后的一分钟内，下一条聊天消息会附带最后一个动作的类型。试着问她「我刚才做了什么？」。动作本身不会生成一条聊天记录，正常问答仍会保存。

进入「设置 → 声音与模型」，可选自然、轻柔、轻快三种语气，点「试听」比较。内置日语合成会随表情调整节奏和音调，浏览器解码后缩短冗长的静音段，并根据实际播放波形驱动嘴型。自定义 TTS 保留服务端自己的语气与节奏。

### Live2D 模型

默认的克劳德由仓库里的六张 WebP 立绘和 WebGL 网格驱动。原生 Cubism 舞台在桌面端的「Live2D 示例」或手机的「设置」里打开，默认预览 Haru。Pixi 和显示插件由 npm 安装并按需加载，Cubism Core 从 Live2D 官方站加载，示例模型从原有 CDN 加载。

仓库没有克劳德的 `.moc3`。如果已有可发布的 Cubism 模型，可将完整导出目录放入 `public/live2d/claude/`，保留纹理和动作的相对路径。在项目根目录创建 `.env.local`，加入以下配置并重新构建。

```env
VITE_LIVE2D_MODEL=/live2d/claude/claude.model3.json
```

手势优先参考模型自带的 Head 或 Face 区域。模型缺少相应表情参数时，能显示的动作会有所不同。

## 核心功能

- **2.5D 互动立绘舞台**：WebGL 网格渲染 6 套像素级对齐的透明底差分立绘（平静、眨眼、张嘴、开心、害羞、鼓嘴），背景与人物带有自然视差；另附可选 Live2D 示例开关（Haru 官方样本）。
- **自然待机与互动**：正弦呼吸、身体轻晃、发丝延迟摆动；随机眨眼（2.5–5.5 秒，偶发双眨眼）；指针/触摸驱动弹簧阻尼转头与视线跟随。
- **正宗日语女声与真实波形嘴型**：
  - 服务端 Worker 原生实现微软 Edge TTS（`Sec-MS-GEC v2` + Workers Outbound WebSocket），默认 `ja-JP-NanamiNeural`（七海），设置内可切换 `ja-JP-MayuNeural`（真夕）与 `ja-JP-AoiNeural`（葵，免费接口不可用时自动回退七海）。
  - 前端使用 Web Audio API（`AudioContext` + `AnalyserNode`）按真实音频振幅驱动 `claude_talk.webp` 嘴部叠加；`/api/tts` 不可用时平滑回退至浏览器 `ja-JP` 女声。
  - 支持在设置中接入自定义外部 TTS 接口（Irodori TTS、VOICEVOX 或 OpenAI 兼容 `/v1/audio/speech`）。
- **动作微调面板**：可折叠玻璃面板支持调节缩放、位置、视线灵敏度、张嘴幅度、转头范围、眨眼速度、呼吸晃动，以及五种情绪即时试演，配置保存于 `localStorage`。
- **情绪反馈与昼夜书房**：
  - 每次回复携带 `neutral / happy / shy / pout / thinking` 情绪与对应粒子/特效。
  - 根据本地时间自动切换白天（06:00–16:59）、黄昏（17:00–19:29）、夜晚（19:30–05:59）三套同视角维多利亚书房背景与氛围粒子，也可手动切换。
- **人设定制与 D1 独立记忆库**：
  - 数据持久化存储在 Cloudflare D1（SQLite），按访客 Cookie（`claude_vid`）隔离，支持自定义名字、性格、喜好、称呼、补充提示词。
  - 支持对话自动提取记忆、手动增删改查记忆与清空聊天记录。

---

## 技术栈

- **前端**：Vite 6 + React 19 + TypeScript + WebGL / Canvas 2D + Web Audio API
- **后端**：Cloudflare Workers（TypeScript，单文件 ESM 打包）
- **静态资源**：Cloudflare Workers Static Assets（`ASSETS` 绑定）
- **数据库**：Cloudflare D1（SQLite）
- **语音合成**：Cloudflare Workers 原生 Edge TTS WebSocket 客户端（零 Node.js 依赖）

---

## 目录结构

```text
claude-live2d-study/
├── index.html                  # 页面入口与中文字体加载
├── package.json                # 脚本与依赖
├── vite.config.ts              # Vite 前端构建与本地 /api 代理
├── wrangler.jsonc              # Cloudflare Workers + Assets + D1 + 域名配置
├── .env.example                # 环境变量示例（不含真实密钥）
├── migrations/
│   └── 0001_init.sql           # D1 数据库表结构（personas / memories / messages）
├── public/
│   ├── favicon.ico
│   └── assets/                 # 6 张克劳德差分 WebP + 3 张昼夜书房 WebP + rig_metadata.json
└── src/
    ├── main.tsx                # React 挂载入口
    ├── styles/globals.css      # 视觉小说风格响应式界面样式
    ├── components/
    │   ├── CompanionApp.tsx    # 主舞台、对话气泡、微调与记忆/人设/设置抽屉
    │   └── Live2DSample.tsx    # 可选 Live2D 样本预览
    ├── lib/                    # 前后端共享逻辑（渲染器、粒子、语音播放、情绪、双语兜底、记忆提取）
    └── worker/
        ├── index.ts            # Worker 路由（/api/* 与 ASSETS 静态托管）
        ├── store.ts            # D1 数据访问层
        ├── edgeTts.ts          # Workers 原生 Edge 日语神经语音客户端
        ├── llm.ts              # OpenAI 兼容对话接口封装
        ├── safeFetch.ts        # 外部 URL 安全校验（仅 HTTPS，防 SSRF）
        ├── owner.ts            # 访客 Cookie 隔离
        └── http.ts             # JSON 响应、同源校验与限流
```

---

## 本地开发

使用 Node.js 22.19+ 或 24。

```bash
# 1. 安装依赖
npm ci

# 类型检查与自动测试
npm run typecheck
npm test

# 2. 初始化本地 D1 数据库
npm run db:migrate:local

# 3. 可选：配置本地环境变量（留空也可直接用内置对话）
cp .env.example .dev.vars

# 4. 启动后端 Worker（默认 http://127.0.0.1:8787）
npm run dev:worker

# 5. 另开终端启动前端开发服务（http://127.0.0.1:5173，自动代理 /api）
npm run dev
```

---

## 一键部署到 Cloudflare Workers

```bash
# 1. 登录 Cloudflare（首次）
npx wrangler login

# 2. 如需创建新 D1 数据库（把返回的 database_id 填入 wrangler.jsonc）
npx wrangler d1 create claude-study-db

# 3. 首次建表或有新迁移时执行，1.1 版不涉及表结构变化
npm run db:migrate

# 4. 构建前端与 Worker 并发布
npm run deploy
```

如需在云端默认接入 OpenAI 兼容大模型（例如 DeepSeek、Gemini OpenAI 兼容代理或 OpenAI 官方），可通过 Wrangler Secret 注入，无需写进代码：

```bash
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put OPENAI_BASE_URL   # 可选，例如 https://api.openai.com/v1
npx wrangler secret put OPENAI_MODEL      # 可选，例如 gpt-6-luna
```

也可以不配服务端 Secret，直接在网页右上角「设置」抽屉里填写你自己的 Base URL、API Key 和模型名（仅保存在当前浏览器）。

---

## 替换立绘与背景素材

所有立绘与背景均位于 `public/assets/`：

- 角色差分（透明底 WebP，由原始 PNG 以 q95 高质量转换，建议保持同分辨率与像素对齐）：`claude_neutral.webp`、`claude_blink.webp`、`claude_talk.webp`、`claude_happy.webp`、`claude_shy.webp`、`claude_pout.webp`
- 书房背景：`bg_day.webp`、`bg_dusk.webp`、`bg_night.webp`
- 眼部/嘴部混合区域与呼吸锚点：`rig_metadata.json`

替换后重新执行 `npm run deploy` 即可生效。
