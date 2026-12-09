# SayDoCo — 项目记忆

产品名 **SayDoCo**。公开地址是 **https://saydoco.com** 与 **https://www.saydoco.com**
（`AUTH_URL=https://saydoco.com`）。代码来自 ppt2html-v3：Vite + TypeScript + reveal.js
+ IndexedDB + 浏览器 BYOK，再加上 `server/` 的邮箱密码登录和课件同步。

- 部署目标是 Railway 项目 **`saydoco`** 的服务 **`saydoco`**（apex / www）。不要把本应用部署到 **`saydoco-v1`**。
  `saydoco-v1` 是冻结的旧 Next.js 应用，钉在 `ab1a8a3`，站点是 https://v1.saydoco.com。
- 不要 force-push、删除或改写 `claude/prd-code-implementation-1obd5h`。
- 系统模型 key 与图库 key **不得**打进客户端包。免费 DeepSeek 只在服务端用 `DEEPSEEK_API_KEY`，并按北京时间每人每天 100,000 token 限额。用户自己的 key 不占这个额度。
- 详细产品说明见 `README.md`。上游开发史见 `docs/DEVLOG.md`。

## 开发约定

- 在功能分支上改，用普通 push。不要 `--force` / `--force-with-lease` 改默认分支。
- `npm test` 与 `npm run build` 必须通过。构建环境里不要注入模型 key。

## 无头验证方法(已验证可用的固定配方)

```js
import pw from '/opt/node22/lib/node_modules/playwright/index.js'   // CJS default import
const { chromium } = pw
// 删除代理环境变量,否则连不上本地 dev server
for (const k of ['HTTP_PROXY','HTTPS_PROXY','http_proxy','https_proxy','ALL_PROXY','all_proxy','NO_PROXY','no_proxy']) delete process.env[k]
chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', args: ['--no-proxy-server'] })
```

- dev server:`npm run dev`（Vite 5173，账号 API 8787）。默认 DeepSeek key 只在服务端读 `DEEPSEEK_API_KEY`，不要注入构建期 `VITE_` 模型 key。
- mock LLM:settings 里把 openai.baseUrl 指到 `location.origin+'/fake-llm'`,
  `page.route('**/fake-llm/**')` 返回 SSE:
  `data: {"choices":[{"delta":{"content":"..."}}]}\n\ndata: [DONE]\n\n`。
- 种数据:直接 `indexedDB.open('ppt2html')` 往 `decks` store put;settings 走
  `localStorage['ppt2html.settings.v1']`。
- PDF 页数:`page.pdf()` 后数 `/\/Type[\s]*\/Page[^s]/g`。
- PPTX 检查:python zipfile 解包看 slide XML;LibreOffice(需 `apt-get install libreoffice-impress`)
  转 PDF + `pdftoppm`(poppler-utils)逐页目检;python-pptx 可做严格解析。
- TTS 测试:`Object.defineProperty(window,'speechSynthesis',{value:stub})`
  (直接赋值无效,speechSynthesis 是只读访问器)。
- mock 非流式调用(requestText,如澄清/单页改写):`page.route` 返回 JSON
  `{"choices":[{"message":{"content":"..."}}]}`(不是 SSE)。
- 无头 Chromium 的坑:纯 CJK 的 blob 下载文件名会报成 "download"(环境 locale 问题,
  非产品 bug);新起浏览器实例 = 全新 IndexedDB。
- Playwright `browser.newPage()` 每次新建**隔离 context**(IndexedDB 不共享)——
  多页共用种子数据必须 `browser.newContext()` 后 `context.newPage()`。
- 新版 Chrome **原生同时暴露无前缀 `SpeechRecognition` 与 `webkitSpeechRecognition`**——
  语音测试桩必须两个名字都 defineProperty 覆盖,否则应用拿到原生实现静默失败。
- 无头 locale 是 en-US:UI 语言检测会正确返回 'en',断言"语言跟随"需先
  `localStorage.setItem('ui-lang','zh')` 再 reload。
- Bash 里 `pkill -f 'vite --port …'` 会匹配到自己的命令行把 shell 杀掉(exit 144),
  用 `pkill -f '[v]ite --port …'` 防自匹配——但若同一条复合命令里还写了
  `npx vite --port …`,外层 shell 的命令行仍会被匹配连坐:**pkill 单独放一条命令**。
- **容器/会话重开 = 仓库重新克隆,未提交改动全部丢失**(node_modules 也没了,先
  `npm ci`)。功能验证通过就立刻提交推送,别把提交压到审查之后。

## 架构地图(按功能找文件)

- **类型契约**:`src/types.ts`(Deck/Slide/12 种 layout/StatItem/Branding/Outline/Structure)
- **LLM**:`src/llm/client.ts`(streamText/tokenLimit:DeepSeek≤8192、o*/gpt-5/gpt-6 用
  max_completion_tokens;httpError 本地化)、`prompt.ts`(DECK_SCHEMA_GUIDE,三条生成路径共用;
  contextBlock 含**素材注入**块——保真引用+提纲沿用两规则,MATERIAL_MAX_CHARS=8000)、
  `outline.ts`(结构→分部→分段生成,completeSlides 增量 JSON 解析)、`clarify.ts`(有素材时改问缺口)、
  `edit.ts`(单页改写)、`notes.ts`(演讲稿逐字稿,批量 6 页/次)、`settings.ts`
  (本机 BYOK 仍直连;没有本机 key 时走 `/api/llm/chat`。免费 DeepSeek 用服务端
  `DEEPSEEK_API_KEY`,北京时间每日 100,000 token,见 `server/llm.mjs` 与 `server/quota.mjs`。
  登录用户可把模型 key 加密存在账号上,代理调用且不占额度。imageGen 仍是本机 key)
- **渲染**:`src/render/renderDeck.ts`、`layouts.ts`、`normalize.ts`、`fit.ts`、
  `semanticIcons.ts`(33 个语义图标)、`slides.css`、`themes.css`(7 主题)、
  `customTheme.ts`(自定义主题:色板按 WCAG 对比度推导全套 CSS 变量 + 归一化/校验)、
  `preview.ts`(缩略图/单页预览,感知 customTheme)
- **播放**:`src/player/player.ts`(mountPlayer/PlayerHandle/步进模式)、`presenter.ts`
  (演讲者视图)、`narrate.ts`(TTS 语音讲解自动放映)、`player.css`
- **UI**:`src/ui/home.ts`(快速/逐步双入口 + 素材框/语音输入/剪贴板粘贴)、`guided.ts`+`outline.ts`
  (向导,prefetch/草稿续作)、`generating.ts`(分段成稿+胶片墙)、`viewer.ts`(播放页全部工具,
  Wake Lock 防熄屏)、`rewritePanel.ts`(播放页单页 AI 改写浮层,原地换 .s 块不重挂播放器)、
  `refinePanel.ts`(一键精修:lib/quality 机械定位→只重写不达标页)、`globalEditPanel.ts`
  +`llm/globalEdit.ts`(整册指令:先出逐页计划再执行;v3 五操作 rewrite/drop/move/
  add/relayout,`recomposeSlides` 删→移→插一次重组;`edit.ts` 的 relayoutSlide/
  generateNewSlide 供其调用)、
  `editor.ts`(逐页编辑/AI 改写/候选图/AI 配图)、`settings.ts`、`stylePicker.ts`
  (换风格画廊:7 内置 + 我的风格)、`sharePanel.ts`(分享+二维码+卡片图+系统分享)
- **质量**:`src/lib/quality.ts`(机械质量检查:容量/锚点/观点句/备注,与 prompt §8、
  `scripts/eval/score.mjs` 三方同一契约,改一处同步三处);`scripts/eval/`(评测器,
  `npm run eval`,--mock/--local/golden 三模式,--baseline 出 Δ,详见其 README)
- **图片**:`src/images/search.ts`(Unsplash/Pexels/Pixabay/Openverse 混合+候选)、
  `abstract.ts`(7 族抽象 SVG 背景)、`genai.ts`(OpenAI 兼容图像生成,BYOK)
- **导出**:`src/export/standalone.ts`(单文件 HTML)、`pptx.ts`(可编辑 PPTX,
  pptxgenjs 动态 import)
- **分享**:`src/lib/share.ts`(deflate→base64url→`#/s/` 路由,data: 背景剥离,
  customTheme 入口 sanitize)、`src/lib/shareCard.ts`(canvas 自绘 1080×1440 竖版
  分享卡片:色板封面+二维码,文案跟随课件语言;`themePalette` 从 abstract.ts 取平面色板)
- **素材**:`src/lib/extractText.ts`(txt/md/docx/pdf 本机解析,mammoth/pdfjs 懒加载
  且被 workbox globIgnores 排除出离线包)、`materialSlice.ts`(长素材>3000 字按环节
  词面切片,结构规划保全量)、`deckMaterial.ts`(deck→提纲式素材,导入件 AI 重构用)
- **其他**:`src/lib/lang.ts`(CJK 检测,课件语言跟随)、`highlight.ts`(零依赖代码高亮)、
  `draft.ts`(向导草稿 24h)、`styles.ts`(我的风格 localStorage 库)、`i18n.ts`(全部文案 zh/en)

## 已知坑(踩过、修过,别再踩)

- **pptxgenjs**:多 run 段落 + 原生 bullet 表达不了(外层 bullet 只落第一个 run,
  后续 run 输出非法段中 buNone 或拆段)→ 圆点用强调色文本 run 手绘(`bulletRuns`);
  `addImage rounding:true` 是**椭圆裁剪**不是圆角,别用。
- **CSS `[hidden]`**:已全局加 `[hidden]{display:none!important}`,因为 `.btn` 等的
  display 会压过 UA 规则(示例课件的编辑按钮曾因此常年可见)。
- **bgCssUrl**:data URI 必须单引号包裹(`url('...')`,内部 `'`→`%27`),双引号会把
  style 属性截断。
- **DeepSeek**:thinking 模式不支持 response_format:json_object(会返回空)。
  V4 0813 官方最大输出 384K(`client.ts` 的 DeepSeek 钳制已从 8192 放宽,快速模式
  单次整册调用不再被截断);向导的分段生成仍保留——理由是分段重试/逐页揭幕/
  质量不摊薄,不是 token 上限。
- **编辑器 collectSlide**:carry-over 模式——没有表单控件的字段必须显式从 prev 带过来,
  否则保存即丢(note 字段曾因此在非 bullets 版式上静默丢失)。
- **分享链接**:二维码容量 ~2.9K 字符;data: URI 背景必须剥离(QR_MAX_CHARS 在 share.ts)。
- **自定义主题**:任何进入渲染的色值必须先 `normalizeHex`/`sanitizeCustomTheme`——
  分享链接/localStorage 的畸形色值会让 parseHex 抛错致白屏、PPTX 出 NaN 颜色;
  亮/暗判定用 WCAG 对比度(取黑/白文字对比更高者),别用 `luminance>0.5`(高饱和中
  亮度色会选错);CSS 与 PPTX 两条推导共用同一判定,别各写一套。用户可输入的风格名
  进 innerHTML 必须 `escapeHtml`(存储型自 XSS)。
- **打印/PDF**:reveal.css 自带 `@media print { html:not(.print-pdf) … !important }` 纸质
  打印块,比 player.css 更具体,会把每页压成 auto 高、60/20 内边距、pt 字号、div 全变
  block——打印期间必须给 `<html>` 挂 `print-pdf`(viewer beforeprint 已做);应用外壳
  `.view` 的居中/内边距和 reveal `.aria-status` 1px 活区也要在打印块里清掉(PR #77)。
- **导出/演讲者视图**:body/html 需带 `.player` 类,否则 `--font-body`/`--pos`/`--neg`
  (只在 `.player` 里定义)不解析——曾导致导出件字体退化。
- 系统模型 key 与图库 key 不得重新打进客户端构建。免费生成走服务端代理；没有 `DEEPSEEK_API_KEY` 且用户也没填 key 时不能生成。
- **abstract.ts 的 SVG 无 width/height 属性**(只有 viewBox)——canvas drawImage
  栅格化跨浏览器不可靠,分享卡片因此在 canvas 上自绘背景而非贴 SVG。
- **播放页原地改单页**:只换 section 里的 `.s` 块 + `aside.notes`,别重挂播放器
  (会丢所有 onSlideChange 回调);换完 `reveal.sync()`(步进 fragments)+ `fitSlide`。
  **仅限版式不变的改写**——`data-layout`/章节鬼影/Part 角标/全幅背景层都在挂载期按
  版式烘焙进 section,换版式必须走 `applyStructure`→`remountPlayer`(viewer 的
  onSlide 注册表会把回调重接线;位置按幻灯片身份恢复)。
- **DeepSeek 官方 API 只收别名模型 ID**(`deepseek-v4-pro` 等,已自动指向最新
  0813),不收带日期 ID。别硬编码日期后缀。
- **hash-fragment 分享链接无法做 OG 富预览**(内容不经服务器)——分享卡片图就是
  预览的替代方案,别再尝试动态 OG。
- **deck.material 是 local-only 契约**(PR #70 用户已认可):share.ts 的 portable()
  是显式字段白名单,material 绝不能加入;导出同样不得携带。

## 功能全景(截至 PR #73,全部已上线)

生成:引导问答(1~2 问)→ 结构确认 → 分部大纲 → 分段成稿(胶片墙揭幕/断段重试/
草稿续作/预取);快速一次成稿模式;单页 AI 改写(可撤销);**课件模板库**
(`#/templates`,6 场景骨架:培训/汇报/发布/课堂/复盘/提案,占位即写作指导);
**导入 PPTX**(课件库入口,JSZip+DOMParser 启发式映射版式,备注全带)。
内容:12 版式、语义图标、stats 数据卡、代码高亮、**加粗**强调、CJK/英文自适应、
演讲稿逐字稿(批量后置生成)。
播放:reveal.js、逐条步进、语音讲解自动放映(TTS)、演讲者视图、位置记忆、打印适配、
**练习模式**(按讲稿估时逐页排练:4 字/秒·2.5 词/秒,80% 预警/超时变红,小结报告)。
视觉:7 内置主题 + 自定义主题「我的风格」(自选底色/双强调色/衬线,按亮度推导全套色,
可一键换装、跨课件复用,全链路生效)、抽象 SVG 背景 7 族、照片背景(4 源+候选挑选)、AI 配图(BYOK)。
导出/分享:独立 HTML、PDF 打印、可编辑 PPTX(备注/主题色/背景全带)、
无后端链接分享+二维码+保存副本、**分享卡片图**(canvas 竖版 PNG 含二维码,
微信可长按)+ 系统分享(navigator.share 带文件)+ 接收端「我也要做一份」CTA。
移动(会话四新增):Wake Lock 播放防熄屏、主题语音输入(Web Speech,双前缀)、
剪贴板一键粘贴(素材框展开时定向素材框)、播放页单页 AI 改写(原地生效可撤销)。
素材注入:统一素材框(≤8000 字)——数字/事实保真优先引用,含提纲则结构沿用,
流经全部生成路径;有素材时澄清问题改问缺口;草稿自动携带;**文件导入**
(txt/md/docx/pdf 本机解析);长素材按环节切片下发(结构规划保全量);
**导入件 AI 重构**(导入 PPTX 后可把旧课件当素材重新生成,原件保留);
**讲稿引用素材**(deck.material 本地持久化,逐字稿优先引用素材事实)。
AI 修改三层(播放页,persistable 门禁):单页改写(#58)→ 一键精修(#62,机械
定位只修不达标页)→ 整册指令(#63 页内改写;#68 v2 加删除页/调整顺序——
两阶段执行,结构变动走 remountPlayer 重挂+onSlide 注册表重接线;#72 v3 加
新增页(凭空生成,携带素材)/更换版式;#73 审查修复:换版式强制重挂、空页/回声
防护、end 锚点钳制、中止可撤销、错误可见、按身份回位、计划列表本地化);均可撤销。
质量度量:`npm run eval` 评测器(golden 16 主题/本地模板/评分器自测,--baseline 出 Δ)。

## 补充坑(PR14–16 踩到的)

- **marked/CommonMark emphasis 边界**:`**` 紧邻标点(尤其方括号)会解析失败、
  星号原样漏出——写入渲染文案前可用 `mdInline` 自检(输出仍含 `**` 即失败)。
- **PPTX 占位符几何**:占位符的 a:off/a:ext 常只存在 slideLayout 里,slide XML
  没坐标——导入判断双栏不能只靠位置,要用「双 body 占位符」语义。
- **Vite 新依赖首次动态 import** 会触发 optimize+整页 reload(纯 dev 现象,
  prod 无);无头测试首跑会因此中断,重跑即可。

## 候选方向(未做)

1. 多语言课件一键翻译(整套 deck 翻译为另一语言)——用户曾明确跳过,勿擅自开工
2. golden set 真实基线:用户本机 EVAL_LLM_KEY 跑第一份,之后 prompt 迭代对 Δ
3. 全项目高标准审计(2026-09 用户要求,workflow 32 审查者 × 逐条对抗验证)的
   修复批次——报告出来后按"安全/数据 → 常见路径 bug → UX/a11y → 可维护性"分 PR 落地

已完成(曾在候选里):自定义主题=PR #49;课件模板库=PR #52;导入 PPTX=PR #53;
练习模式=PR #54;分享卡片/系统分享/接收端 CTA=PR #56;移动三件套=PR #57;
播放页 AI 改写=PR #58;素材注入 v1=PR #59;质量评测器=PR #61;一键精修=PR #62;
整册 AI 修改=PR #63;素材 v2 文件导入+切片=PR #65;导入件 AI 重构=PR #66;
整册修改 v2 删页/调序=PR #68;讲稿引用素材=PR #70;整册修改 v3 新增页/换版式=PR #72
(+#73 审查修复)。

节奏照旧:实现→build→无头验证→草稿 PR→等合并→重置分支→下一个。
