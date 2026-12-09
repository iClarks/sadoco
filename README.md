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

模型 API Key 仍然只存在浏览器里（BYOK），不会上传。短信登录没有启用：当前 Railway 项目没有配置短信。

## 系统密钥已关闭

上游 GitHub Pages 构建可以把系统 DeepSeek key 和图库 key 打进前端包。公网站点不能这样做。生产构建**不读取**这些构建期变量，所以即使构建环境里有它们，也不会进客户端包。没有系统 key 时，必须在「设置」里填写自己的 key 才能生成。背景图默认走免 key 的 Openverse。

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

容器启动时会确保上面三张表存在；改名前的旧表会先被原样改名。不需要单独的后端平台，也不需要把模型 key 配进服务。

## 技术栈

Vite + TypeScript、reveal.js、vite-plugin-pwa、IndexedDB，外加一个 Node 静态/账号服务（`server/`）和 Postgres。路由仍是 hash（`#/library`、`#/login`）。Vite `base` 是 `/`。
