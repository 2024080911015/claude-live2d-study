# 克劳德的书房（Claude Live2D Study）

克劳德（Claude）是一位住在维多利亚古典书房里的高贵大小姐：举止优雅、略带傲娇，内心却很温柔。她是 2.5D 互动虚拟陪伴角色。打开网页即可与她对话：界面呈现简体中文与可选日语字幕，语音默认使用正宗微软 Edge 日语女声神经语音（`ja-JP-NanamiNeural`），立绘会实时呼吸、眨眼、跟随视线与指针，并根据真实音频波形驱动嘴型同步。

本项目由两部分组成：

- **Cloudflare Worker 后端**：统一使用服务端 `OPENAI_API_KEY` 调用 OpenAI，负责身份校验、内容审核、额度与花费熔断，以及 D1 记忆库。
- **静态前端**：可部署在 [https://claude.ourforever.org](https://claude.ourforever.org)，也可打包成 zip 上传到 **Bilibili Toy（B 站 Toy）**。Toy 页面通过 CORS 访问同一套后端。玩家不能填写 API Key 或自定义模型地址。

未配置大模型密钥、云端失败、额度用尽或预算熔断时，内置书房本地中日双语对话与记忆引擎会自动接手，玩家可以继续互动。

---

## 1.1 版互动指南

| 操作 | 角色反应 |
| --- | --- |
| 轻点头顶 | 低头、眨眼，发梢跟着轻摆 |
| 按住头发半秒，或左右滑动 | 闭眼、顺着手势歪头，松开后回正 |
| 按住左脸或右脸向外拖动 | 对应侧眯眼，脸颊随手指移动并在松开后回弹 |
| 轻点任一侧肩膀 | 轻轻耸肩回应 |

鼠标和触屏都能用。对话框上方有三个快捷按钮，也能用键盘聚焦后按回车。互动会显示短台词，正在朗读时不会插话。动作结束后的一分钟内，下一条聊天消息会附带最后一个动作的类型。试着问她「我刚才做了什么？」。动作本身不会生成一条聊天记录，正常问答仍会保存。

进入「设置」，可选自然、轻柔、轻快三种语气，点「试听」比较。内置日语合成会随表情调整节奏和音调，浏览器解码后缩短冗长的静音段，并根据实际播放波形驱动嘴型。

### Live2D 模型

默认的克劳德由仓库里的六张 WebP 立绘和 WebGL 网格驱动。Toy 包不加载第三方 CDN。若已有可发布的 Cubism 模型，可将完整导出目录放入 `public/live2d/claude/`，并把 Cubism Core 放到 `public/live2d/live2dcubismcore.min.js`。在项目根目录创建 `.env.local`：

```env
VITE_LIVE2D_MODEL=./live2d/claude/claude.model3.json
```

---

## 核心功能

- **2.5D 互动立绘舞台**：WebGL 网格渲染 6 套像素级对齐的透明底差分立绘，背景与人物带有自然视差。
- **自然待机与互动**：正弦呼吸、身体轻晃、发丝延迟摆动；随机眨眼；指针/触摸驱动弹簧阻尼转头与视线跟随。
- **正宗日语女声与真实波形嘴型**：服务端 Worker 原生实现微软 Edge TTS，默认 `ja-JP-NanamiNeural`。`/api/tts` 不可用时平滑回退至浏览器 `ja-JP` 女声。
- **统一云端对话**：前端只请求自有 Cloudflare 后端；后端只使用服务器上的 OpenAI 密钥。
- **B 站 Toy 身份与记忆隔离**：通过 Toy SDK 获取身份令牌，服务端校验后按 `playerId` 隔离记忆、对话和本地缓存。
- **内容安全**：前端先做敏感词预过滤，Toy 内再走 `checkInputSafety`；后端在调用大模型前拦截违规输入，并对模型回复再审一次。可用 `EXTRA_BLOCKED_KEYWORDS` 追加词条。
- **额度与花费保护**：按玩家/全局的每日次数、并发上限和总花费上限进行持久化控制。
- **本地对话兜底**：云端任何失败都会自动切换本地陪伴模式，并给出轻量提示。

---

## 技术栈

- **前端**：Vite 6 + React 19 + TypeScript + WebGL / Canvas 2D + Web Audio API
- **后端**：Cloudflare Workers（TypeScript）
- **静态资源**：Cloudflare Workers Static Assets（`ASSETS` 绑定）
- **数据库**：Cloudflare D1（SQLite）
- **额度存储**：Durable Object `QuotaGate`，可选 KV `QUOTA_KV`
- **语音合成**：Cloudflare Workers 原生 Edge TTS WebSocket 客户端

---

## 目录结构

```text
claude-live2d-study/
├── index.html                  # 页面入口，并加载 B 站 Toy SDK
├── package.json
├── vite.config.ts              # 相对路径构建，便于 Toy 子目录托管
├── wrangler.jsonc              # Workers + Assets + D1 + KV + Durable Objects
├── wrangler.toml               # 同上，便于按文档创建绑定
├── .env.example
├── migrations/0001_init.sql
├── scripts/pack-toy.mjs        # 将 dist 打成 Toy 上传 zip
├── public/assets/
└── src/
    ├── lib/toyBridge.ts        # Toy SDK 桥接，业务代码不直接调用 window.toy
    ├── lib/api.ts              # CORS fetch 与身份令牌
    ├── lib/localChat.ts        # 前端本地对话兜底
    └── worker/
        ├── index.ts
        ├── cors.ts
        ├── toyAuth.ts
        ├── moderation.ts
        └── quota.ts
```

---

## 本地开发

使用 Node.js 22.19+ 或 24。

```bash
npm ci
npm run typecheck
npm test

npm run db:migrate:local
cp .env.example .dev.vars

# 终端 1：后端 Worker（默认 http://127.0.0.1:8787）
npm run dev:worker

# 终端 2：前端（http://127.0.0.1:5173，自动代理 /api）
npm run dev
```

本地 `.dev.vars` 可将 `ALLOW_DEV_BYPASS=true`。生产环境必须保持 `false` 或不设置。

---

## 部署 Cloudflare 后端

先创建额度用的 KV 与确认 Durable Object 迁移，再写入密钥。

```bash
npx wrangler login

# 如需新建 D1
npx wrangler d1 create claude-study-db

# 创建额度 KV，把返回的 id / preview_id 填进 wrangler.jsonc 与 wrangler.toml
npx wrangler kv namespace create QUOTA_KV
npx wrangler kv namespace create QUOTA_KV --preview

npm run db:migrate

npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put OPENAI_BASE_URL          # 可选，默认 https://api.openai.com/v1
npx wrangler secret put OPENAI_MODEL             # 可选，默认 gpt-6-luna
npx wrangler secret put BILI_TOY_JWKS_URL        # Toy JWT 公钥地址
# 或者：
npx wrangler secret put BILI_TOY_VERIFY_URL      # 官方回源校验地址
npx wrangler secret put BILI_TOY_ISSUER          # 可选
npx wrangler secret put BILI_TOY_AUDIENCE        # 可选

npm run deploy
```

### 必需或常用的环境变量 / 绑定

| 名称 | 类型 | 说明 |
| --- | --- | --- |
| `OPENAI_API_KEY` | Secret | 唯一上游密钥。客户端传来的 key / base URL / model 一律丢弃 |
| `OPENAI_BASE_URL` | Secret 或 var | 可选，默认官方 OpenAI |
| `OPENAI_MODEL` | Secret 或 var | 可选，默认 `gpt-6-luna` |
| `OPENAI_MODERATION_MODEL` | var | 默认 `omni-moderation-latest` |
| `BILI_TOY_JWKS_URL` | Secret 或 var | 用 Web Crypto 校验 Toy JWT |
| `BILI_TOY_VERIFY_URL` | Secret 或 var | 官方回源校验；JWKS 失败时使用 |
| `BILI_TOY_ISSUER` / `BILI_TOY_AUDIENCE` | var | 配置后会校验 `iss` / `aud` |
| `ALLOWED_ORIGINS` | var | 额外 CORS 来源，逗号分隔 |
| `ALLOW_DEV_BYPASS` | var | 仅本地开发可为 `true` |
| `DAILY_USER_LIMIT` | var | 每位玩家每日云端对话次数，默认 30，按 UTC+8 自然日重置 |
| `DAILY_GLOBAL_LIMIT` | var | 全局每日次数，默认 2000 |
| `MAX_CONCURRENT_PER_USER` | var | 每位玩家并发，默认 1 |
| `MAX_CONCURRENT_GLOBAL` | var | 全局并发，默认 20 |
| `MAX_TOTAL_SPEND_USD` | var | 总花费上限，默认 10 |
| `INPUT_COST_PER_1M_USD` / `OUTPUT_COST_PER_1M_USD` | var | 按 token 估算花费 |
| `EXTRA_BLOCKED_KEYWORDS` | var | 可选。逗号或换行分隔的追加敏感词，写入 Cloudflare 后无需改代码即可生效 |
| `DB` | D1 | 人设、记忆、对话，按服务端 `playerId` 隔离 |
| `QUOTA` | Durable Object | 额度、并发租约、花费累计 |
| `QUOTA_KV` | KV | 无 Durable Object 时的持久化后备 |
| `LLM_RELAY` | Durable Object | 美国节点转发官方 OpenAI 请求 |
| `ASSETS` | Static Assets | 托管前端 |

后端 CORS 默认允许 `https://www.bilibili.com`、`https://m.bilibili.com`、`https://*.bilibili.com`、`https://claude.ourforever.org` 以及本地开发源。预检请求返回 `GET, POST, PUT, PATCH, DELETE, OPTIONS` 与 `Content-Type, Authorization, X-Toy-Identity-Token`。

Toy 请求必须携带 `Authorization: Bearer <token>` 或 `X-Toy-Identity-Token`。服务端校验 `exp`，并从已验证声明生成 `playerId`（例如 `bili:<sub>`），不信任客户端自报的用户 ID。

对话接口在额度用尽时返回 `429` 与 `DAILY_USER_LIMIT` / `DAILY_GLOBAL_LIMIT`，预算用尽时返回 `503` 与 `BUDGET_EXCEEDED`。前端收到这些状态后会自动改走本地对话。

---

## 构建并上传 Bilibili Toy 静态包

Toy 运行在 `https://www.bilibili.com/toy/<slug>/`，因此前端使用相对路径，并在构建时把 API 指到 Cloudflare 后端。

```bash
# 如后端不是默认域名，先设置：
# export VITE_API_BASE_URL=https://claude.ourforever.org

npm ci
npm run build:toy
```

产物是仓库根目录的 `claude-study-toy.zip`，里面是 `dist/` 的静态文件。上传到 B 站 Toy 发布页即可。

打包约定：

- `index.html` 的 `<head>` 引入官方 SDK：`//s1.hdslb.com/bfs/seed/toy/app/sdk/toy-sdk.js`
- 除该 SDK 外，Toy 包不加载其他外部 CDN 脚本
- 不包含 `<a target="_blank">` 或 `window.open` 外链
- 不提供玩家自定义 API Key、接口地址或第三方登录
- 不提供自建昵称/头像；Toy 内称呼使用 SDK 返回的 B 站昵称
- 玩家在 Toy 内发送文本前会调用 `toy.checkInputSafety`
- 前端、本地对话和后端共用敏感词合规过滤；政治、领导人、色情暴恐等话题会以角色口吻拒绝，且不会把这类请求发给大模型

前端请求会设置 `mode: "cors"`，并附带身份令牌。同一套前端部署在 `https://claude.ourforever.org` 时默认走同域 `/api`。

在 Toy 创作中心需要开通「外部服务访问」，页面才能请求自有后端并调用 `getIdentityToken()`。

---

## 替换立绘与背景素材

所有立绘与背景均位于 `public/assets/`：

- 角色差分：`claude_neutral.webp`、`claude_blink.webp`、`claude_talk.webp`、`claude_happy.webp`、`claude_shy.webp`、`claude_pout.webp`
- 书房背景：`bg_day.webp`、`bg_dusk.webp`、`bg_night.webp`
- 眼部/嘴部混合区域与呼吸锚点：`rig_metadata.json`

替换后重新构建即可。
