# SayDoCo

输入一句话主题，AI 编排结构与版式，生成一份 HTML 课件，并在浏览器里像 PPT 一样播放。界面、播放器、主题和生成流程来自 [ppt2html-v3](https://github.com/clarkyu/ppt2html-v3)（Vite + TypeScript，无框架，reveal.js，IndexedDB，浏览器内 BYOK）。

公开站点是 **https://saydoco.com**，同时提供 **https://www.saydoco.com**。界面上的名字是 SayDoCo。仓库是 `iClarks/saydoco`，包名是 `saydoco`，Railway 项目和服务名是 `saydoco`。域名是 saydoco.com。

## 部署到哪里

| 站点 | Railway 服务 | 跑什么 |
| --- | --- | --- |
| https://saydoco.com 与 https://www.saydoco.com | 现有服务 **`saydoco`** | 本分支的 v3 应用（合并进默认分支后由该服务发布） |
| https://v1.saydoco.com | 独立服务 **`saydoco-v1`** | 冻结的旧 Next.js 应用，钉在 `claude/prd-code-implementation-1obd5h` 的提交 `ab1a8a3` |

不要把本应用接到 `saydoco-v1`，也不要改 v1 的域名或提交钉扎。不要改 apex / www 的 DNS。不要 force-push 或改写 `claude/prd-code-implementation-1obd5h`。

`AUTH_URL` 在生产环境必须是 **`https://saydoco.com`**。www 与 apex 共用登录态。v1 只属于旧应用。

## 账号

邮箱 + 密码注册和登录。会话是 **HttpOnly** cookie（`saydoco_session`），在 saydoco.com 与 www.saydoco.com 之间共享（`Domain=saydoco.com`），不放进 localStorage。改状态的请求必须来自当前页面的源，因此 v1 上的旧站不能代发登录或改课件。浏览器里如果还留着改名前的会话 cookie，服务会继续收下，直到那枚 cookie 过期，并在同一次响应里写下 `saydoco_session`，已经登录的人不会被登出。退出登录时两枚 cookie 都会清掉。

不登录也可以生成课件，结果留在这台浏览器的 IndexedDB。登录后，课件会同步到 Postgres 的表 `saydoco_accounts` / `saydoco_sessions` / `saydoco_decks`。容器启动时，若库里还是改名前的表、且新表还不存在，会 `ALTER TABLE ... RENAME` 原样改名，不删行。这些表不改旧 Next.js 应用的 `users`、`decks`、`otp_codes`。

只保存在这台浏览器里的模型 Key 仍由浏览器直接调用（BYOK），不会上传。登录后也可以把 Claude 和 OpenAI 兼容接口的 Key 保存到账号：服务端用 AES-256-GCM 加密后写入 `saydoco_model_keys`，页面只看到尾号，调用由服务器代理，不占免费额度。短信登录没有启用：当前 Railway 项目没有配置短信。

## 免费 DeepSeek

没有自己的 Key 时，访客和已登录用户都走服务器上的默认 DeepSeek。Key 只从服务环境变量 `DEEPSEEK_API_KEY` 读取，生产构建不读取 `VITE_DEEPSEEK_API_KEY`，包里没有这把 Key。服务器只把它发给 `api.deepseek.com`。

免费额度是每人每天 **100,000** token，输入、输出和思考 token 一起计算。一天从 **北京时间 0 点**（Asia/Shanghai）起算。未登录的人用 HttpOnly cookie `saydoco_vid` 区分（库里只存哈希）；已登录但没保存自己的 Key 的人按账号计。额度用尽时页面会说明，并提示登录后保存自己的 Key 即可取消限额。正在进行的最后一次请求可以略微超出，下一次会被拒绝。

图库系统 key 仍然不打进客户端。背景图默认走免 key 的 Openverse。图像生成仍用用户自己的 Key，留在本机。

## 本地运行

```bash
npm install
cp .env.example .env
docker compose -f docker-compose.dev.yml up -d
npm run dev        # 页面 http://localhost:5173 ，账号 API 在 8787，由 Vite 反代
npm test
npm run build      # 类型检查 + 生产构建到 dist/
npm start          # 用 $PORT（默认 8080）同时提供静态站和 /api
```

本地 `.env` 里的 `AUTH_URL` 保持 `http://localhost:5173`，浏览器才会收下 cookie。生产服务 `saydoco` 上改为 `https://saydoco.com`。本地库的用户、密码和库名都是 `saydoco`。若本机还有改名前创建的 Postgres 数据卷，删掉该卷再 `up`；生产环境的 `DATABASE_URL` 不用改，也不会因此丢数据。

## Railway

服务 **`saydoco`**（已绑定 saydoco.com 与 www.saydoco.com）使用本仓库的 `Dockerfile`。进程监听 Railway 注入的 `PORT`（常见为 8080）。健康检查是 `GET /health`。

在 **`saydoco`** 上设置（不要设到 `saydoco-v1`）：

| 变量 | 值 |
| --- | --- |
| `AUTH_URL` | `https://saydoco.com` |
| `AUTH_SECRET` | `openssl rand -base64 32`，只放在 Railway，不提交 |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
| `NODE_ENV` | `production` |
| `PGSSL` | 仅当连接串自己没有 `sslmode` 时才需要 |
| `DEEPSEEK_API_KEY` | 只放在服务 `saydoco` 上。免费生成用的 DeepSeek key，不要加 `VITE_` 前缀，不要设到 `saydoco-v1` |

容器启动时会确保账号、课件、额度（`saydoco_quota`）和加密模型 Key（`saydoco_model_keys`）这几张表存在；改名前的旧表会先被原样改名。轮换 `AUTH_SECRET` 后，已保存的模型 Key 无法解密，需要用户重新保存。没有 `DEEPSEEK_API_KEY` 时免费生成关闭，仍可使用自己的 Key。

## 技术栈

Vite + TypeScript、reveal.js、vite-plugin-pwa、IndexedDB，外加一个 Node 静态/账号服务（`server/`）和 Postgres。路由仍是 hash（`#/library`、`#/login`）。Vite `base` 是 `/`。
