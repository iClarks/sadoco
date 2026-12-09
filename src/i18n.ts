// Lightweight UI internationalization. The *deck content* language follows the
// user's topic (handled by the model); this only translates the app chrome.
//
// Usage: `t('nav.home')`. Missing keys fall back to the key itself, so an
// untranslated string is obvious in dev. `setLang` persists the choice and
// fires a `langchange` event that the shell listens to for a full re-render.

export type Lang = 'zh' | 'en'

const STORAGE_KEY = 'ui-lang'

function detectInitial(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'zh' || saved === 'en') return saved
  } catch {
    /* ignore */
  }
  // Default to Chinese; only auto-pick English for clearly non-Chinese locales.
  const nav = typeof navigator !== 'undefined' ? navigator.language || '' : ''
  return /^zh/i.test(nav) || !nav ? 'zh' : 'en'
}

let lang: Lang = detectInitial()

export function getLang(): Lang {
  return lang
}

export function setLang(next: Lang): void {
  if (next === lang) return
  lang = next
  try {
    localStorage.setItem(STORAGE_KEY, next)
  } catch {
    /* ignore */
  }
  document.documentElement.lang = next === 'zh' ? 'zh-CN' : 'en'
  window.dispatchEvent(new CustomEvent('langchange'))
}

export function toggleLang(): void {
  setLang(lang === 'zh' ? 'en' : 'zh')
}

interface Entry {
  zh: string
  en: string
}

// Keep keys namespaced by screen. English strings should read naturally, not
// be literal transliterations.
const DICT: Record<string, Entry> = {
  // App shell / nav
  'app.name': { zh: 'SayDoCo', en: 'SayDoCo' },
  'nav.home': { zh: '首页', en: 'Home' },
  'nav.library': { zh: '我的课件', en: 'My Decks' },
  'nav.settings': { zh: '设置', en: 'Settings' },
  'nav.login': { zh: '登录', en: 'Log in' },
  'nav.register': { zh: '注册', en: 'Sign up' },
  'nav.logout': { zh: '退出', en: 'Log out' },
  'nav.primary': { zh: '主导航', en: 'Primary' },
  'lang.toggle': { zh: 'EN', en: '中文' },
  'lang.toggleTitle': { zh: 'Switch to English', en: '切换到中文' },

  // Common
  'common.cancel': { zh: '取消', en: 'Cancel' },
  'common.confirm': { zh: '确定', en: 'OK' },
  'common.back': { zh: '返回', en: 'Back' },
  'common.save': { zh: '保存', en: 'Save' },
  'common.loading': { zh: '加载中…', en: 'Loading…' },
  'common.gotIt': { zh: '知道了', en: 'Got it' },
  'common.close': { zh: '关闭', en: 'Close' },
  'common.retry': { zh: '重试', en: 'Retry' },
  'common.next': { zh: '下一步 →', en: 'Next →' },
  'common.prevStep': { zh: '← 上一步', en: '← Back' },
  'common.skip': { zh: '跳过', en: 'Skip' },
  'common.moveUp': { zh: '上移', en: 'Move up' },
  'common.moveDown': { zh: '下移', en: 'Move down' },
  'unit.pages': { zh: '页', en: 'slides' },
  'unit.min': { zh: '分钟', en: 'min' },

  // Structure step
  'struct.loading': { zh: '正在理解需求、规划整体结构…', en: 'Understanding your goal and planning the structure…' },
  'struct.failed': { zh: '结构生成失败', en: 'Structure generation failed' },
  'struct.keepOne': { zh: '至少保留一个部分', en: 'Keep at least one part' },
  'struct.partTitle': { zh: '部分标题', en: 'Part title' },
  'struct.partPages': { zh: '这一部分的页数', en: 'Slides in this part' },
  'struct.partBrief': { zh: '这一部分讲什么（可选）', en: 'What this part covers (optional)' },
  'struct.headPre': { zh: '先确认整体结构 · ', en: 'Confirm the structure · ' },
  'struct.headPost': { zh: ' 个部分', en: ' parts' },
  'struct.headSub': {
    zh: '确认每个部分的主要内容、时长和页数。各部分时长加起来等于你选的分享时长；改页数不会改这个时长。',
    en: 'Confirm what each part covers, how long it is, and how many slides it gets. The parts add up to the length you chose; changing the page count does not change that length.',
  },
  'struct.partMinutes': { zh: '这一部分的时长', en: 'Minutes in this part' },
  'struct.shareLocked': { zh: '（各部分时长之和，等于你选的分享时长）', en: '(parts add up to the length you chose)' },
  'struct.autoTime': {
    zh: '还没指定分享时长，旁边的时间按页数估算。指定时长后，各部分会配平到那个长度。',
    en: 'No share length yet, so the time beside each part is estimated from the page count. Choose a length and the parts will add up to it.',
  },
  'struct.reallocate': { zh: '按原文重新分配', en: 'Reallocate from your text' },
  'struct.totalPre': { zh: '全篇约 ', en: 'About ' },
  'struct.totalMid': { zh: ' 页 · ', en: ' slides · ' },
  'struct.totalPost': { zh: '（含封面 / 结束页）', en: ' total (incl. cover / closing)' },
  'struct.understandLabel': { zh: '我的理解', en: 'My understanding' },
  'struct.understandPlaceholder': {
    zh: '用一句话描述你想要的课件（讲给谁、目的、重点）',
    en: 'Describe the deck in one line (audience, goal, focus)',
  },
  'struct.purposeLabel': { zh: '这份课件是', en: 'This deck is' },
  'purpose.teach': { zh: '教会一件事', en: 'A lesson' },
  'purpose.explain': { zh: '把事情讲明白', en: 'An explanation' },
  'purpose.persuade': { zh: '说服对方', en: 'A pitch' },
  'purpose.report': { zh: '汇报结论', en: 'A report' },
  'purpose.story': { zh: '讲一个故事', en: 'A story' },
  'struct.audienceLabel': { zh: '讲给谁', en: "Who it's for" },
  'struct.audiencePh': {
    zh: '例如：初二学生、新员工、投资人',
    en: 'e.g. 8th graders, new hires, investors',
  },
  'struct.outcomeLabel': { zh: '讲完要达到', en: 'After this, they should' },
  'struct.outcomePh': {
    zh: '能做什么、决定什么，或记住什么',
    en: 'What they can do, decide, or remember',
  },
  'struct.mustLabel': { zh: '必须讲到', en: 'Must include' },
  'struct.mustPh': {
    zh: '用顿号或逗号分开，例如：实验步骤、对照实验',
    en: 'Comma-separated, e.g. the steps, a worked example',
  },
  'struct.avoidLabel': { zh: '不要写', en: "Don't include" },
  'struct.avoidPh': {
    zh: '用顿号或逗号分开，例如：数学推导、竞品',
    en: 'Comma-separated, e.g. the derivation, competitors',
  },
  'struct.deckTitle': { zh: '课件标题', en: 'Deck title' },
  'struct.deckSubtitle': { zh: '副标题（可选）', en: 'Subtitle (optional)' },
  'struct.richLabel': {
    zh: '生成更丰富的内容（正文 / 要点，而不只是提纲框架）',
    en: 'Generate richer content (prose / bullet points, not just an outline)',
  },
  'struct.addPart': { zh: '添加一个部分', en: 'Add a part' },
  'struct.adjustPlaceholder': {
    zh: '想怎么调整结构?(可选:合并前两部分 / 加一个案例部分 / 更偏实操…)',
    en: 'How should the structure change? (optional: merge parts 1-2 / add a case-study part…)',
  },
  'struct.regen': { zh: '重新规划', en: 'Re-plan' },
  'struct.next': { zh: '下一步：逐环节细化 →', en: 'Next: detail each part →' },

  // Shared errors / toasts
  'err.noKey': { zh: '请先在「设置」中填写 API Key', en: 'Add an API key in Settings first' },
  'err.noKeyShort': { zh: '该服务尚未配置 API Key', en: 'This provider has no API key yet' },
  'err.noTopic': { zh: '请先输入一句话主题', en: 'Type a one-line topic first' },
  'err.notConfigured': { zh: '尚未配置 API Key，请先在「设置」中填写。', en: 'No API key configured yet — add one in Settings.' },
  'err.invalidDeck': { zh: '模型返回的内容不是有效的课件结构，请重试。', en: 'The model’s response wasn’t a valid deck. Please retry.' },
  'err.invalidNotes': { zh: '模型返回的讲稿无法解析，请重试。', en: 'The model’s script response couldn’t be parsed. Please retry.' },
  'err.modelError': { zh: '模型返回错误', en: 'The model returned an error' },
  'err.httpPrefix': { zh: '请求失败（HTTP {status}）：', en: 'Request failed (HTTP {status}): ' },
  'err.http401': {
    zh: 'API Key 无效或没有权限——请到「设置」检查密钥。',
    en: 'Invalid or unauthorized API key — check it in Settings.',
  },
  'err.http404': {
    zh: '接口地址或模型名不存在——请检查设置里的 Base URL 与模型。',
    en: 'Endpoint or model not found — check the base URL and model in Settings.',
  },
  'err.http429': {
    zh: '请求太频繁或额度不足——稍等片刻再试。',
    en: 'Rate-limited or out of quota — wait a moment and retry.',
  },
  'err.quotaExceeded': {
    zh: '今天的免费额度已经用完（每人每天 100,000 token，北京时间 0 点重置，输入、输出和思考都计入）。登录并把你自己的 API Key 保存到 SayDoCo 账号后，就可以不限额继续生成。',
    en: "Today's free quota is used up (100,000 tokens per person per day, resetting at midnight Beijing time; input, output, and reasoning all count). Log in and save your own API key on your SayDoCo account to keep generating without this limit.",
  },
  'err.defaultUnavailable': {
    zh: '免费生成暂不可用。请在「设置」里填写你自己的 API Key。',
    en: 'Free generation is unavailable right now. Add your own API key in Settings.',
  },
  'err.http5xx': {
    zh: '模型服务端出错——稍后重试即可。',
    en: 'The model service errored — try again shortly.',
  },
  'err.noJson': { zh: '模型没有返回有效的 JSON', en: 'The model did not return valid JSON' },
  'err.offline': { zh: '当前离线，请联网后重试。', en: 'You are offline — reconnect and retry.' },
  'err.viewCrashed': { zh: '这个页面打不开', en: 'This screen failed to open' },
  'db.saveFailed': {
    zh: '保存失败：浏览器存储空间不足或被限制，这次修改没有存下来',
    en: 'Save failed: browser storage is full or restricted — this change was not stored',
  },
  'sw.updateReady': { zh: '新版本已就绪', en: 'A new version is ready' },
  'sw.reload': { zh: '刷新更新', en: 'Reload to update' },
  'sw.later': { zh: '稍后', en: 'Later' },
  'err.network': {
    zh: '请求未能完成(浏览器只报了网络 / CORS 错误)。常见两种原因:① API Key 无效或账户无额度——密钥被拒时,若对方的错误响应缺少 CORS 头,浏览器会把真正的 401 藏起来、只显示网络/CORS 错误,请到「设置」核对 Key、确认账户已绑支付/有余额;② 你的网络无法直连该服务(如 api.openai.com 在中国大陆常需代理/VPN,或被浏览器插件/防火墙拦截)。可先用免 Key、可直连的 DeepSeek,或核对 Key 后重试。',
    en: 'The request didn’t complete (the browser only reports a network/CORS error). Two common causes: (1) an invalid API key or no account balance — when a key is rejected and the error response lacks CORS headers, the browser hides the real 401 and shows only a network/CORS error, so check your key and billing in Settings; (2) your network can’t reach the endpoint directly (e.g. api.openai.com often needs a proxy/VPN in mainland China, or is blocked by an extension/firewall). Try the built-in DeepSeek (no key) or fix the key and retry.',
  },

  // Generating overlay
  'gen.title': { zh: '正在生成课件…', en: 'Generating your deck…' },
  'gen.subtitle': { zh: '「{topic}」 · 共 {n} 页', en: '“{topic}” · {n} slides' },
  'gen.connecting': { zh: '正在连接模型…', en: 'Connecting to the model…' },
  'gen.failed': { zh: '生成失败', en: 'Generation failed' },
  'gen.pageProgress': { zh: '已生成 {x} / {n} 页', en: 'Generated {x} / {n} slides' },
  'gen.pageCount': { zh: '已生成 {x} 页…', en: 'Generated {x} slides…' },
  'gen.quickNote': { zh: '「{topic}」 · 快速模式,页面实时揭幕 ↓', en: '“{topic}” · quick mode, pages appear live ↓' },
  'gen.segmentFailed': { zh: '第 {i} 批生成失败', en: 'Batch {i} failed' },
  'gen.retrySegment': { zh: '只重试这一批（已完成的批次保留）', en: 'Retry this batch only (finished batches stay)' },
  'gen.batchProgress': {
    zh: '第 {b}/{m} 批 · 已生成 {x}/{n} 页',
    en: 'Batch {b}/{m} · {x}/{n} slides',
  },
  'gen.saveFailed': { zh: '课件已生成，但存入本地课件库失败', en: 'The deck was generated but could not be saved to your library' },
  'gen.saveFailedHint': {
    zh: '通常是浏览器存储空间不足或站点数据被限制。清理空间后点「重新保存」——不会重新生成，也不再计费。',
    en: 'Usually the browser’s storage is full or site data is restricted. Free some space and tap “Save again” — nothing is regenerated or billed.',
  },
  'gen.retrySave': { zh: '重新保存', en: 'Save again' },
  'gen.backToOutline': { zh: '返回大纲', en: 'Back to outline' },
  'planCheck.done': { zh: '全部批次已写完', en: 'All batches are written' },
  'planCheck.title': { zh: '对照总体规划', en: 'Checked against the plan' },
  'planCheck.lead': {
    zh: '对照你确认过的计划看了这四项。课件和讲稿都没有被改。',
    en: 'These four checks compare the deck with the plan you confirmed. Nothing was rewritten.',
  },
  'planCheck.parts': { zh: '部分是否齐全', en: 'Parts all present' },
  'planCheck.duration': { zh: '时长是否仍是分享时长', en: 'Share length unchanged' },
  'planCheck.must': { zh: '必讲点是否还在', en: 'Must-include points still there' },
  'planCheck.script': { zh: '讲稿是否被改写', en: 'Script rewritten' },
  'planCheck.pass': { zh: '通过', en: 'Pass' },
  'planCheck.fail': { zh: '未通过', en: 'Not passed' },
  'planCheck.na': { zh: '不适用', en: 'Not applicable' },
  'planCheck.open': { zh: '打开课件', en: 'Open the deck' },

  // Home
  'home.kicker': { zh: 'SayDoCo · AI 课件', en: 'SayDoCo · AI decks' },
  'home.motto': {
    zh: '说到做到，做不到就早说。',
    en: "Say what you will Do, and Communicate the moment you know you can't.",
  },
  'auth.loginTitle': { zh: '登录 SayDoCo', en: 'Log in to SayDoCo' },
  'auth.registerTitle': { zh: '注册 SayDoCo', en: 'Create a SayDoCo account' },
  'auth.loginLead': {
    zh: '登录后，课件会保存在你的账号里，换一台浏览器也能打开。不登录也可以在这台浏览器里生成。',
    en: 'Log in to keep decks on your account and open them in another browser. You can still generate on this browser without an account.',
  },
  'auth.registerLead': {
    zh: '用邮箱注册。生成课件仍使用你自己的模型 API Key，密钥只留在这台浏览器里，不会上传。',
    en: 'Register with email. Generation still uses your own model API key. That key stays in this browser and is never uploaded.',
  },
  'auth.email': { zh: '邮箱', en: 'Email' },
  'auth.password': { zh: '密码', en: 'Password' },
  'auth.password2': { zh: '再输入一次密码', en: 'Confirm password' },
  'auth.submitLogin': { zh: '登录', en: 'Log in' },
  'auth.submitRegister': { zh: '注册', en: 'Create account' },
  'auth.needAccount': { zh: '还没有账号？', en: 'No account yet?' },
  'auth.haveAccount': { zh: '已经有账号？', en: 'Already have an account?' },
  'auth.invalid': { zh: '邮箱或密码不正确', en: 'Incorrect email or password' },
  'auth.emailTaken': { zh: '这个邮箱已经注册过了', en: 'That email is already registered' },
  'auth.invalidEmail': { zh: '请填写有效的邮箱', en: 'Enter a valid email address' },
  'auth.weakPassword': { zh: '密码至少 8 位', en: 'Use at least 8 characters' },
  'auth.mismatch': { zh: '两次输入的密码不一致', en: 'The two passwords do not match' },
  'auth.rate': { zh: '尝试太频繁，请稍后再试', en: 'Too many attempts. Try again later.' },
  'auth.unavailable': { zh: '账号服务暂时不可用', en: 'Account service is temporarily unavailable' },
  'auth.failed': { zh: '没有完成，请重试', en: 'Something went wrong. Try again.' },
  'auth.syncFailed': { zh: '已登录，但有部分课件没能同步', en: 'Signed in, but some decks could not sync' },
  'lib.guestHint': {
    zh: '未登录时课件只保存在这台浏览器。',
    en: 'Until you log in, decks stay in this browser only.',
  },
  'lib.synced': {
    zh: '已登录 {email}，课件会同步到你的账号。',
    en: 'Signed in as {email}. Decks sync to your account.',
  },
  'home.quick': { zh: '快速生成', en: 'Quick generate' },
  'home.quickHint': {
    zh: '按你写的主题直接成片；主题越具体，课件越接近你想要的',
    en: 'Straight to a deck from what you wrote — the more specific, the closer it lands',
  },
  'home.custom': { zh: '逐步定制', en: 'Step-by-step' },
  'home.customHint': {
    zh: '先对齐听众和必讲点，再确认结构与逐页大纲',
    en: 'Lock the audience and must-haves, then confirm the structure and outline',
  },
  'home.draftTitle': { zh: '有未完成的课件草稿', en: 'Unfinished deck draft' },
  'home.draftResume': { zh: '继续制作', en: 'Resume' },
  'home.draftDiscard': { zh: '丢弃', en: 'Discard' },
  'home.titlePre': { zh: '一句话，生成', en: 'One line becomes a ' },
  'home.titleHi': { zh: '精美课件', en: 'beautiful deck' },
  'home.subtitle': {
    zh: '输入主题，或贴上提纲和讲稿。先确认内容规划和各部分的时长、页数，再分批生成。',
    en: 'Type a topic, or paste an outline or script. Confirm the plan and each part’s time and pages, then generate in batches.',
  },
  'home.generateHint': {
    zh: '先判断准备程度，确认内容规划后再分批生成（Ctrl/⌘ + Enter）',
    en: 'Check how ready you are, confirm the plan, then generate in batches (Ctrl/⌘ + Enter)',
  },
  'home.placeholder': {
    zh: '例如：给初二讲光合作用，重点是对照实验',
    en: 'e.g. Photosynthesis for 8th grade, focus on the control',
  },
  'home.field.theme': { zh: '配色', en: 'Theme' },
  'home.field.duration': { zh: '分享时长', en: 'Length' },
  'home.field.tone': { zh: '语气', en: 'Tone' },
  'home.sample': { zh: '看示例', en: 'View sample' },
  'home.generate': { zh: '生成课件', en: 'Generate' },
  'home.examplesLabel': { zh: '试试这些主题：', en: 'Try a topic:' },
  'home.shuffle': { zh: '换一批', en: 'Shuffle' },
  'home.voice': { zh: '语音输入主题（再点一次结束）', en: 'Speak your topic (tap again to stop)' },
  'home.voiceFailed': {
    zh: '语音识别不可用或出错了，请改用键盘输入。',
    en: 'Speech recognition failed — please type instead.',
  },
  'home.paste': { zh: '粘贴剪贴板内容', en: 'Paste from clipboard' },
  'home.materialSummary': { zh: '带上你的素材 / 提纲（可选）', en: 'Add your material / outline (optional)' },
  'home.materialPlaceholder': {
    zh: '粘贴工作总结、数据、会议记录或课件提纲——素材中的数字与事实会被优先引用且保真；若含提纲，课件结构将沿用它。',
    en: 'Paste notes, data, meeting minutes or an outline — its facts are quoted faithfully, and an embedded outline defines the deck structure.',
  },
  'home.materialUpload': { zh: '从文件导入', en: 'Import a file' },
  'home.materialParsing': { zh: '解析中…', en: 'Parsing…' },
  'home.materialParsed': { zh: '已提取 {n} 字。', en: 'Extracted {n} characters.' },
  'home.materialTruncated': { zh: '内容较长，已截取前 8000 字。', en: 'Long content — kept the first 8000 characters.' },
  'home.materialUnsupported': { zh: '暂只支持 txt / md / pdf / docx 文件。', en: 'Only txt / md / pdf / docx files are supported.' },
  'home.materialEmptyFile': { zh: '这个文件里没有提取到文字。', en: 'No text could be extracted from this file.' },
  'home.materialParseFailed': { zh: '文件解析失败——可以打开文件复制文字后粘贴过来。', en: 'Parsing failed — open the file and paste the text instead.' },
  'home.materialNeedsNetwork': {
    zh: '解析 PDF / Word 需要联网一次下载解析器——请联网后重试，或复制文字粘贴过来。',
    en: 'Parsing PDF / Word needs a one-time download of the parser — reconnect and retry, or paste the text instead.',
  },
  'home.materialHint': {
    zh: '最多 8000 字。文件在本机解析，素材只随本次生成发送给你配置的模型，不会上传到任何服务器。',
    en: 'Up to 8000 characters. Files are parsed on-device; material goes only to your configured model — never uploaded to a server.',
  },
  'home.briefLegend': { zh: '猜到的课件意图', en: 'Guessed brief' },
  'home.briefHint': {
    zh: '生成前可以改。确认内容规划时会带上这里的听众、必讲点和不要写的内容。',
    en: 'Edit before generating. The content plan keeps the audience, must-haves, and exclusions you set here.',
  },
  'home.briefReset': { zh: '按主题重猜', en: 'Re-guess' },
  'home.briefNoAudience': { zh: '听众未指定', en: 'audience not set' },
  'home.briefNoMust': { zh: '无必讲点', en: 'no must-haves' },
  'home.avoidLabel': { zh: '不要写', en: "Don't include" },
  'home.avoidPh': { zh: '例如：数学推导', en: 'e.g. the derivation' },
  'home.pasteEmpty': { zh: '剪贴板是空的。', en: 'The clipboard is empty.' },
  'home.pasteFailed': {
    zh: '无法读取剪贴板——请长按输入框手动粘贴。',
    en: 'Couldn’t read the clipboard — long-press the box to paste manually.',
  },
  'home.recent': { zh: '最近的课件', en: 'Recent decks' },
  'home.viewAll': { zh: '查看全部 →', en: 'View all →' },

  // Tone options
  'tone.auto': { zh: '自动', en: 'Auto' },
  'tone.pro': { zh: '专业严谨', en: 'Professional' },
  'tone.lively': { zh: '轻松活泼', en: 'Casual' },
  'tone.academic': { zh: '学术深入', en: 'Academic' },
  'tone.minimal': { zh: '极简克制', en: 'Minimal' },

  // Theme options (home — with a style hint)
  'home.theme.auto': { zh: '自动配色', en: 'Auto color' },
  'home.theme.aurora': { zh: '极光（科技）', en: 'Aurora (Tech)' },
  'home.theme.ink': { zh: '水墨（简约）', en: 'Ink (Minimal)' },
  'home.theme.sunrise': { zh: '暖阳（人文）', en: 'Sunrise (Humanities)' },
  'home.theme.forest': { zh: '森林（自然）', en: 'Forest (Nature)' },
  'home.theme.noir': { zh: '深邃（高级）', en: 'Noir (Premium)' },
  'home.theme.sand': { zh: '砂纸（温暖）', en: 'Sand (Warm)' },
  'home.theme.rose': { zh: '玫瑰（明艳）', en: 'Rose (Vivid)' },

  // Library
  'lib.searchPlaceholder': { zh: '搜索课件标题…', en: 'Search deck titles…' },
  'lib.sort.updated': { zh: '最近修改', en: 'Last modified' },
  'lib.sort.created': { zh: '最近创建', en: 'Recently created' },
  'lib.sort.title': { zh: '名称', en: 'Name' },
  'lib.noMatch': { zh: '没有匹配的课件', en: 'No matching decks' },
  'lib.noMatchHint': { zh: '试试换个关键词。', en: 'Try a different keyword.' },
  'lib.emptyTitle': { zh: '还没有课件', en: 'No decks yet' },
  'lib.emptyHint': {
    zh: '回到首页，输入一句话就能生成第一份精美课件。',
    en: 'Head to the home page — one line generates your first deck.',
  },
  'lib.emptyCta': { zh: '去创建', en: 'Create one' },
  'lib.action.edit': { zh: '编辑', en: 'Edit' },
  'lib.action.rename': { zh: '重命名', en: 'Rename' },
  'lib.action.copy': { zh: '复制', en: 'Duplicate' },
  'lib.action.delete': { zh: '删除', en: 'Delete' },
  'lib.renamePrompt': { zh: '重命名课件：', en: 'Rename deck:' },
  'lib.renamed': { zh: '已重命名', en: 'Renamed' },
  'lib.copied': { zh: '已复制', en: 'Duplicated' },
  'lib.copyFailed': { zh: '复制失败', en: 'Duplicate failed' },
  'lib.deleteConfirm': {
    zh: '删除「{title}」？此操作不可撤销。',
    en: 'Delete “{title}”? This cannot be undone.',
  },
  'lib.deleted': { zh: '已删除', en: 'Deleted' },
  'lib.readError': { zh: '读取失败', en: 'Failed to load' },
  'lib.readErrorHint': { zh: '无法读取本地课件库。', en: 'Could not read the local deck library.' },
  'lib.backup': { zh: '备份', en: 'Back up' },
  'lib.restore': { zh: '恢复', en: 'Restore' },
  'lib.backupHint': {
    zh: '把整个课件库导出为一个文件妥善保存;换设备或清缓存后可用「恢复」导回。',
    en: 'Export your whole library to a file; use “Restore” to bring it back after clearing data or switching devices.',
  },
  'lib.restoreHint': { zh: '从备份文件恢复课件', en: 'Restore decks from a backup file' },
  'lib.backupEmpty': { zh: '还没有课件可备份', en: 'No decks to back up yet' },
  'lib.backupDone': { zh: '已备份 {n} 份课件', en: 'Backed up {n} decks' },
  'lib.restoreDone': { zh: '已恢复 {n} 份课件', en: 'Restored {n} decks' },
  'lib.restoreFailed': { zh: '恢复失败:不是有效的备份文件', en: 'Restore failed: not a valid backup file' },
  'lib.restoreOverwrite': {
    zh: '备份里有 {n} 份课件比你库里的版本更旧，恢复会覆盖你之后的修改。要覆盖吗？（取消 = 跳过这些，只恢复其余的）',
    en: '{n} deck(s) in the backup are older than the copies in your library; restoring would overwrite your later edits. Overwrite? (Cancel skips them and restores the rest.)',
  },
  'lib.restoreDoneSkipped': { zh: '已恢复 {n} 份课件，跳过 {s} 份更新的', en: 'Restored {n} decks, skipped {s} newer' },

  // Guided create wizard
  'guided.pickModel': { zh: '选择生成模型', en: 'Choose a model' },
  'guided.pickModelSub': {
    zh: '「{topic}」——先确认用哪个模型生成，可随时在「设置」里更改。',
    en: '“{topic}” — pick the model to generate with; you can change it anytime in Settings.',
  },
  'guided.systemKeyHint': {
    zh: 'DeepSeek 由系统提供、<b>免填 Key</b> 可直接开始；其它模型需填你自己的 API Key。生图模型也需自备 Key，否则只能生成文本型课件。',
    en: 'DeepSeek is provided by the system — <b>no key needed</b> to start. Other models require your own API key. Image models also need your own key, otherwise decks are text-only.',
  },
  'guided.freeHint': {
    zh: '未填写自己的 Key 时，SayDoCo 用 DeepSeek 免费生成，每人每天 100,000 token（北京时间 0 点重置）。登录并保存自己的 Key 后不受这个限额限制。',
    en: 'Without your own key, SayDoCo generates with DeepSeek for free: 100,000 tokens per person per day (resets at midnight Beijing time). Log in and save your own key to remove that limit.',
  },
  'guided.willUseAccount': {
    zh: '将使用你账号里保存的 Key · {model}（不占免费额度）',
    en: 'Will use the key saved on your account · {model} (not counted against the free quota)',
  },
  'guided.service': { zh: '服务', en: 'Provider' },
  'guided.openaiCompat': { zh: 'OpenAI 兼容', en: 'OpenAI-compatible' },
  'guided.preset': { zh: '预设', en: 'Preset' },
  'guided.model': { zh: '模型', en: 'Model' },
  'guided.thinking': { zh: '思考', en: 'Thinking' },
  'guided.thinkingLabel': { zh: '思考模式（更深入，稍慢）', en: 'Thinking mode (deeper, a bit slower)' },
  'guided.bg': { zh: '背景图', en: 'Backgrounds' },
  'guided.bgLabel': { zh: '为每页自动配一张淡背景图', en: 'Add a subtle background image to each slide' },
  'guided.moreSettings': { zh: '更多设置', en: 'More settings' },
  'guided.start': { zh: '开始 →', en: 'Start →' },
  'guided.bgNote.own': {
    zh: '将用你的 Unsplash / Pexels 服务搜图（画质更好）。',
    en: 'Will search via your Unsplash / Pexels account (better quality).',
  },
  'guided.bgNote.system': {
    zh: '将用系统提供的<b>高清 Unsplash 图库</b>配图（免填 Key）。',
    en: 'Will use the system’s <b>high-res Unsplash library</b> (no key needed).',
  },
  'guided.bgNote.openverse': {
    zh: '默认用免费的 Openverse 图库（免 Key）。想更精致可用 <b>Unsplash / Pexels</b>——去官网免费申请 API Key，再到「更多设置」里填写。',
    en: 'Uses the free Openverse library by default (no key). For nicer images, use <b>Unsplash / Pexels</b> — get a free API key on their site and add it under “More settings”.',
  },
  'guided.willUseSystem': {
    zh: '将使用 SayDoCo 免费 DeepSeek · {model}（每日 100,000 token）',
    en: 'Will use SayDoCo free DeepSeek · {model} (100,000 tokens a day)',
  },
  'guided.willUse': { zh: '将使用 {host} 上的 {model}', en: 'Will use {model} on {host}' },
  'guided.warnNoKey': {
    zh: '⚠ 该服务尚未配置 API Key，请点「更多设置」填写后再生成。',
    en: '⚠ No API key for this provider yet — add one under “More settings”.',
  },
  'guided.qTitle': { zh: '先对准你心里的那份课件', en: 'Aim this at the deck you have in mind' },
  'guided.qSub': {
    zh: '先补上会改变这份课件的信息。下一步是确认内容规划，还不会写页面。',
    en: 'Fill in what would change this deck. Next you confirm the content plan — no slides are written yet.',
  },
  'guided.qOptimizing': { zh: '正在按主题优化建议…', en: 'Tailoring suggestions to your topic…' },
  'guided.skipToStructure': { zh: '跳过提问，确认内容规划', en: 'Skip questions and confirm the plan' },
  'guided.qCustom': { zh: '补充说明（可选）', en: 'Add a note (optional)' },

  'ready.A': { zh: '还没定要讲什么', en: 'Not sure what to share yet' },
  'ready.B': { zh: '目前只有一个主题', en: 'Only a topic so far' },
  'ready.C': { zh: '已有提纲', en: 'Outline already written' },
  'ready.D': { zh: '已有课件说明和讲稿', en: 'Brief and script already written' },
  'ready.A.do': {
    zh: '先一起收窄场合、听众和对方要带走的东西。确认内容规划之后才分成部分。',
    en: 'Narrow the occasion, the audience, and what they should leave with. Parts come only after you confirm the plan.',
  },
  'ready.B.do': {
    zh: '补上听众和目的。不会把一个词扩成一份通用目录。',
    en: 'Add the audience and the goal. A topic word is not turned into a generic contents page.',
  },
  'ready.C.do': {
    zh: '沿用你的提纲顺序，只核对并分配时长和页数，不另起一份目录。',
    en: 'Your outline’s order stays. This step only checks it and assigns time and pages.',
  },
  'ready.D.do': {
    zh: '内容已经定了。这里只切分和分配，生成时按你的讲稿写，不改成另一套说法。',
    en: 'The content is fixed. This only slices and assigns. Slides follow your script.',
  },
  'plan.title': { zh: '确认内容规划', en: 'Confirm the content plan' },
  'plan.confirm': { zh: '确认，去分部分', en: 'Confirm and split into parts' },
  'plan.topic': { zh: '主题', en: 'Topic' },
  'plan.topicPh': { zh: '这次到底要讲什么', en: 'What this share is actually about' },
  'plan.main': { zh: '主要内容', en: 'Main content' },
  'plan.mainPh': {
    zh: '这次要讲什么、什么不讲。已有提纲或讲稿时，这里只核对，不重新写。',
    en: 'What this share covers, and what it leaves out. An outline or script is checked here, not rewritten.',
  },
  'plan.needTitle': { zh: '先写上这次要讲的主题，再确认规划。', en: 'Write the topic for this share before confirming the plan.' },
  'plan.duration': { zh: '分享时长按你选的 {m} 分钟，确认后分到各个部分。', en: 'The {m} minutes you chose will be split across the parts after this.' },
  'plan.durationAuto': {
    zh: '首页还没指定分享时长。各部分会按页数估算时间，不会另外规定一堂课有多长。',
    en: 'No share length on the home page yet. Part times are estimated from the page count, and that estimate does not set how long the share is.',
  },
  'batch.heading': { zh: '生成批次', en: 'Generation batches' },
  'batch.sub': {
    zh: '按当前模型，一次大约写 {size} 页，共 {n} 批。批次不跨部分。不用再点确认。',
    en: 'This model writes about {size} slides per call, {n} calls in all. A batch stays inside one part. No extra confirmation.',
  },
  'batch.item': { zh: '第 {i} 批 · {part} · 第 {from}–{to} 页 · {main}', en: 'Batch {i} · {part} · slides {from}–{to} · {main}' },
  'batch.note': {
    zh: '某一批失败时只重试那一批，已经完成的批次保留。',
    en: 'If a batch fails, only that batch is retried. Finished batches stay.',
  },
  'batch.untitled': { zh: '未命名部分', en: 'Untitled part' },

  // Viewer / player
  'reh.button': { zh: '练习模式（按讲稿估时逐页排练）', en: 'Rehearse (per-page timing from the script)' },
  'reh.on': {
    zh: '练习模式已开启——按讲稿估算全篇约 {t}。每页超时会变色提醒，再点一次结束并查看小结。',
    en: 'Rehearsal on — the script suggests about {t} total. Pages turn red when over budget; click again for the recap.',
  },
  'reh.total': { zh: '累计', en: 'Total' },
  'reh.summaryTitle': { zh: '排练小结', en: 'Rehearsal recap' },
  'reh.summaryTotal': { zh: '总用时 {a}（预计 {b}）', en: 'Total {a} (estimated {b})' },
  'reh.over': { zh: '超时', en: 'over' },
  'imp.button': { zh: '导入 PPTX', en: 'Import PPTX' },
  'imp.hint': {
    zh: '把已有的 PowerPoint 转成本工具课件(文字/要点/备注),转完可继续编辑',
    en: 'Convert an existing PowerPoint into an editable deck (text, bullets, notes)',
  },
  'imp.start': { zh: '正在解析 PPTX…', en: 'Parsing the PPTX…' },
  'imp.done': { zh: '已导入 {n} 页,版式为自动识别——可在编辑器里调整。', en: 'Imported {n} pages (layouts auto-detected) — adjust in the editor.' },
  'imp.doneTitle': { zh: '已导入 {n} 页', en: '{n} slides imported' },
  'imp.choiceHint': {
    zh: '直接编辑保持原样；「AI 重构」会把这份课件的内容与结构作为素材，重新生成一份更精炼、版式更合理的新课件（原导入件保留在课件库，不受影响）。',
    en: 'Edit keeps it as-is. “AI rebuild” feeds its content & structure to the generator as material and produces a NEW, tighter deck — the imported one stays in your library untouched.',
  },
  'imp.rebuild': { zh: 'AI 重构（推荐）', en: 'AI rebuild (recommended)' },
  'imp.editAsIs': { zh: '直接编辑', en: 'Edit as-is' },
  'imp.failed': { zh: 'PPTX 导入失败,请确认文件完好。', en: 'PPTX import failed — please check the file.' },
  'imp.notPptx': { zh: '这不是有效的 .pptx 文件。', en: 'Not a valid .pptx file.' },
  'imp.noSlides': { zh: '文件里没有可导入的页面。', en: 'No importable slides in this file.' },
  'imp.untitledPage': { zh: '未命名页', en: 'Untitled page' },
  'home.templates': { zh: '从模板开始', en: 'Start from a template' },
  'home.templatesHint': {
    zh: '培训 / 汇报 / 发布 / 课堂等场景骨架，选一个直接改',
    en: 'Scenario skeletons (training / report / launch / lesson) — pick one and edit',
  },
  'tpl.title': { zh: '课件模板库', en: 'Deck templates' },
  'tpl.subtitle': {
    zh: '每个模板都是一套经过打磨的场景结构：页面编排、写作提示、讲法备注都备好了——选一个，把占位提示换成你的内容。',
    en: 'Each template is a polished scenario structure — page flow, writing prompts and speaking notes included. Pick one and replace the placeholders with your content.',
  },
  'tpl.use': { zh: '用这个模板', en: 'Use template' },
  'tpl.created': { zh: '已从「{name}」创建课件，开始编辑吧。', en: 'Deck created from “{name}” — start editing.' },
  'viewer.timerTitle': { zh: '已用时间（点击归零）', en: 'Elapsed time (click to reset)' },
  'viewer.notes': { zh: '演讲者备注', en: 'Speaker notes' },
  'viewer.overview': { zh: '总览 (O)', en: 'Overview (O)' },
  'viewer.overviewShort': { zh: '幻灯总览', en: 'Slide overview' },
  'viewer.editDeck': { zh: '编辑课件', en: 'Edit deck' },
  'viewer.print': { zh: '导出 PDF / 打印', en: 'Export PDF / Print' },
  'viewer.fullscreen': { zh: '全屏 (F)', en: 'Fullscreen (F)' },
  'viewer.fullscreenShort': { zh: '全屏', en: 'Fullscreen' },
  'viewer.shortcuts': { zh: '快捷键', en: 'Shortcuts' },
  'viewer.help.title': { zh: '播放快捷键', en: 'Playback shortcuts' },
  'viewer.help.nav': { zh: '上一页 / 下一页', en: 'Previous / Next' },
  'viewer.help.speaker': { zh: '演讲者视图（备注 + 计时）', en: 'Speaker view (notes + timer)' },
  'viewer.help.esc': { zh: '退出全屏 / 总览', en: 'Exit fullscreen / overview' },
  'viewer.help.mobile': { zh: '手机：左右滑动翻页，横屏更清晰', en: 'Phone: swipe to flip; landscape is clearer' },
  'viewer.noNote': { zh: '本页没有备注', en: 'No notes for this slide' },
  'viewer.notFound': { zh: '课件不存在', en: 'Deck not found' },
  'viewer.notFoundHint': { zh: '它可能已被删除。', en: 'It may have been deleted.' },
  'viewer.loadError': { zh: '加载失败', en: 'Failed to load' },
  'viewer.rotate.title': { zh: '横屏观看更清晰', en: 'Landscape looks better' },
  'viewer.rotate.sub': {
    zh: '把手机横过来，课件会铺满屏幕；左右滑动翻页。',
    en: 'Turn your phone sideways to fill the screen; swipe to flip.',
  },
  'viewer.rotate.dismiss': { zh: '仍要竖屏播放', en: 'Play in portrait anyway' },
  'viewer.prev': { zh: '上页', en: 'Prev' },
  'viewer.next': { zh: '下页', en: 'Next' },
  'viewer.notesShort': { zh: '备注', en: 'Notes' },
  'viewer.moreShort': { zh: '更多', en: 'More' },
  'viewer.seeSlides': { zh: '看幻灯片', en: 'View slides' },
  'viewer.seeRead': { zh: '阅读', en: 'Read' },
  'viewer.group.play': { zh: '播放', en: 'Play' },
  'viewer.group.ai': { zh: 'AI', en: 'AI' },
  'viewer.group.export': { zh: '导出', en: 'Export' },
  'viewer.group.share': { zh: '分享', en: 'Share' },
  'key.title': { zh: '填写模型 Key', en: 'Add a model key' },
  'key.hint': {
    zh: 'Key 只保存在这台浏览器里，保存后继续刚才的生成。自定义地址仍在完整设置里。',
    en: 'The key stays in this browser. Saving continues the generation you just started. Custom endpoints remain in full settings.',
  },
  'key.field': { zh: 'API Key', en: 'API key' },
  'key.save': { zh: '保存并继续', en: 'Save and continue' },
  'key.more': { zh: '完整设置', en: 'Full settings' },
  'key.need': { zh: '请粘贴 API Key', en: 'Paste an API key' },
  'viewer.exportHtml': { zh: '导出独立 HTML(可离线播放)', en: 'Export standalone HTML (plays offline)' },
  'viewer.exportHtmlDone': {
    zh: '已导出独立 HTML —— 双击即可离线播放(照片背景需联网,抽象背景离线可见)。',
    en: 'Standalone HTML exported — double-click to play offline (photo backgrounds need a connection; abstract ones work offline).',
  },
  'viewer.presenter': { zh: '演讲者视图 (S)', en: 'Presenter view (S)' },
  'viewer.exportPptx': { zh: '导出 PPTX(可在 PowerPoint / WPS 中编辑)', en: 'Export PPTX (editable in PowerPoint)' },
  'viewer.exportPptxStart': { zh: '正在生成 PPTX…(嵌入配图可能需要几秒)', en: 'Building the PPTX… (embedding images may take a few seconds)' },
  'viewer.exportPptxDone': {
    zh: '已导出 PPTX——文字与形状均可在 PowerPoint / WPS 中直接编辑。',
    en: 'PPTX exported — text and shapes are fully editable in PowerPoint.',
  },
  'viewer.exportPptxFailed': { zh: 'PPTX 导出失败,请重试。', en: 'PPTX export failed — please retry.' },
  'style.button': { zh: '换风格（主题一键换装）', en: 'Restyle (swap the whole look)' },
  'style.title': { zh: '换一套风格', en: 'Pick a style' },
  'style.hint': {
    zh: '一键换装：配色、字体气质、抽象背景全套跟随，内容不变。',
    en: 'One click swaps palette, type flavor and abstract backgrounds — content untouched.',
  },
  'style.applied': { zh: '已换装为「{name}」。', en: 'Restyled to “{name}”.' },
  'style.mine': { zh: '我的风格', en: 'My styles' },
  'style.new': { zh: '新建风格', en: 'New style' },
  'style.newTitle': { zh: '自定义一套风格', en: 'Create a custom style' },
  'style.name': { zh: '名称', en: 'Name' },
  'style.bg': { zh: '背景色', en: 'Background' },
  'style.accent': { zh: '强调色', en: 'Accent' },
  'style.accent2': { zh: '次强调色', en: 'Accent 2' },
  'style.serif': { zh: '衬线标题（更书卷气）', en: 'Serif titles (bookish)' },
  'style.preview': { zh: '预览', en: 'Preview' },
  'style.saveApply': { zh: '保存并应用', en: 'Save & apply' },
  'style.delete': { zh: '删除这套风格', en: 'Delete this style' },
  'share.button': { zh: '分享（链接内含课件，无需服务器）', en: 'Share (deck travels inside the link)' },
  'share.title': { zh: '分享这份课件', en: 'Share this deck' },
  'share.hint': {
    zh: '课件已压缩进链接本身——不经过任何服务器。对方打开即可播放并可保存副本；配图背景会在对方设备上自动补齐。',
    en: 'The deck is compressed into the link itself — no server involved. Openers can play it and keep a copy; backgrounds re-fill on their device.',
  },
  'share.building': { zh: '正在生成链接…', en: 'Building the link…' },
  'share.copy': { zh: '复制', en: 'Copy' },
  'share.copied': { zh: '链接已复制。', en: 'Link copied.' },
  'share.tooBigForQr': {
    zh: '内容较多，二维码装不下——请直接复制链接分享。',
    en: 'Too much content for a QR code — copy the link instead.',
  },
  'share.unsupported': {
    zh: '当前浏览器不支持压缩 API，无法生成分享链接。',
    en: 'This browser lacks the compression API — share links are unavailable.',
  },
  'share.failed': { zh: '生成分享链接失败，请重试。', en: 'Failed to build the share link — please retry.' },
  'share.saveCopy': { zh: '保存到我的课件库', en: 'Save to my library' },
  'share.savedCopy': { zh: '已保存副本到课件库。', en: 'A copy was saved to your library.' },
  'share.makeOwn': { zh: '我也要做一份', en: 'Make my own' },
  'rw.button': { zh: '用 AI 改写当前页（保持版式）', en: 'AI-rewrite this slide (keeps the layout)' },
  'rw.title': { zh: 'AI 改写第 {n} 页', en: 'AI rewrite — slide {n}' },
  'rw.hint': {
    zh: '说一句想怎么改，AI 会保持版式重写这一页的内容，改完立即生效、可撤销。',
    en: 'Say how to change it — AI rewrites this slide keeping the layout; applies live, undoable.',
  },
  'rw.placeholder': {
    zh: '例如：更口语化 / 补一个真实案例 / 精简到三条要点',
    en: 'e.g. friendlier tone / add a real example / cut to three bullets',
  },
  'rw.go': { zh: '改写', en: 'Rewrite' },
  'rw.again': { zh: '再改一轮', en: 'Rewrite again' },
  'rw.busy': { zh: '正在改写…', en: 'Rewriting…' },
  'rw.done': { zh: '已改写并保存。', en: 'Rewritten and saved.' },
  'rw.undo': { zh: '撤销本次改写', en: 'Undo this rewrite' },
  'rw.undone': { zh: '已撤销。', en: 'Reverted.' },
  'refine.button': { zh: '一键精修（按质量硬指标扫描全篇，只重写有问题的页）', en: 'Refine pass (scan for quality issues, rewrite only flagged pages)' },
  'refine.title': { zh: '一键精修', en: 'Refine pass' },
  'refine.found': {
    zh: '按质量硬指标扫描：{n} 页共 {m} 处可修问题（容量超限 / 漏掉必讲点 / 标签式要点 / 备注缺失）。AI 将只重写这些页，其余不动，可整体撤销。',
    en: 'Mechanical scan: {m} issue(s) on {n} page(s) — capacity overruns, dropped must-include points, label-like bullets, missing notes. Only flagged pages get rewritten; fully undoable.',
  },
  'refine.clean': { zh: '全篇通过质量硬指标检查，没有需要精修的页 ✓', en: 'Every page passes the mechanical checks — nothing to refine ✓' },
  'refine.go': { zh: '开始精修 {n} 页', en: 'Refine {n} page(s)' },
  'refine.busy': { zh: '正在精修第 {i}/{n} 页…（已改完的页即时生效）', en: 'Refining page {i}/{n}… (finished pages apply live)' },
  'refine.done': { zh: '完成：改写 {x} 页，跳过 {y} 页（失败的页保持原样）。', en: 'Done: {x} rewritten, {y} skipped (failures keep the original).' },
  'refine.undoAll': { zh: '全部撤销', en: 'Undo all' },
  'ge.button': { zh: '整册 AI 修改（一句话指令，先出计划再执行）', en: 'Whole-deck AI edit (plan first, then apply)' },
  'ge.title': { zh: '整册 AI 修改', en: 'Whole-deck AI edit' },
  'ge.hint': {
    zh: '说一个全篇性的修改要求（改写文字、删除页、调整顺序、新增页、更换版式都可以），AI 先给出逐页计划，你确认后才执行，可整体撤销。',
    en: 'Give one deck-wide instruction — rewrite text, drop / reorder / add pages, or switch layouts. AI proposes a per-page plan first; nothing happens until you confirm. Fully undoable.',
  },
  'ge.placeholder': {
    zh: '例如：整体更口语化 / 砍到 8 页以内 / 在方案页后加一页风险应对 / 把要点页改成时间线版式',
    en: 'e.g. friendlier tone throughout / cut to 8 slides / add a risk page after the proposal / turn the bullets page into a timeline',
  },
  'ge.planBtn': { zh: '生成修改计划', en: 'Draft the plan' },
  'ge.replan': { zh: '重新计划', en: 'Re-plan' },
  'ge.planning': { zh: '正在通读全篇、规划修改…', en: 'Reading the deck and drafting a plan…' },
  'ge.planReady': { zh: '确认计划后开始执行；也可修改指令重新计划。', en: 'Confirm to apply, or tweak the instruction and re-plan.' },
  'ge.noOps': { zh: 'AI 认为没有页面需要为这个要求修改——试试更具体的指令。', en: 'The plan came back empty — try a more specific instruction.' },
  'ge.run': { zh: '执行 {n} 项修改', en: 'Apply {n} change(s)' },
  'ge.actDrop': { zh: '删除这一页', en: 'Drop this page' },
  'ge.actMove': { zh: '移到第 {to} 页', en: 'Move to position {to}' },
  'ge.addHead': { zh: '{a}之后 · 新增一页', en: 'New page after {a}' },
  'ge.actRelayout': { zh: '换版式为「{layout}」', en: 'Switch layout to “{layout}”' },
  'ge.ignored': {
    zh: '（另有 {n} 项操作不被允许，已忽略：封面/结束页受保护）',
    en: ' ({n} disallowed op(s) ignored — cover/end pages are protected)',
  },
  'ge.allIgnored': {
    zh: '计划里的操作都不被允许（封面/结束页不可删除/移动/换版式）——换个说法试试。',
    en: 'Every planned op was disallowed (cover/end pages can’t be dropped, moved or re-laid-out) — try rephrasing.',
  },
  'ge.aborted': {
    zh: '已中止：{k} 项修改已生效（可全部撤销），其余未执行。',
    en: 'Stopped: {k} change(s) already applied (undo available); the rest were not run.',
  },
  'ge.doneV3': {
    zh: '完成：改写 {x} 页，换版式 {r} 页，新增 {a} 页，删除 {d} 页，移动 {m} 页，跳过 {y} 页。',
    en: 'Done: {x} rewritten, {r} re-laid-out, {a} added, {d} dropped, {m} moved, {y} skipped.',
  },
  'share.systemShare': { zh: '分享到…', en: 'Share…' },
  'share.saveImage': { zh: '保存图片', en: 'Save image' },
  'share.cardAlt': { zh: '课件分享卡片（含二维码）', en: 'Deck share card (with QR code)' },
  'share.cardHint': {
    zh: '也可以把这张卡片图发给朋友——长按识别二维码即可观看。',
    en: 'Or send this card image — long-press the QR code to open the deck.',
  },
  'viewer.narrate': {
    zh: '语音讲解（朗读每页讲稿，读完自动翻页）',
    en: 'Narrated auto-play (reads each page’s script, then advances)',
  },
  'viewer.narrateOn': {
    zh: '语音讲解已开启——朗读讲稿并自动翻页，再点一次停止。',
    en: 'Narration on — the script is read aloud and pages auto-advance. Click again to stop.',
  },
  'viewer.narrateOff': { zh: '语音讲解已停止。', en: 'Narration stopped.' },
  'viewer.narrateEnd': { zh: '讲解完毕——全篇已放映结束。', en: 'Narration finished — the deck played through.' },
  'viewer.narrateNoTts': {
    zh: '当前浏览器不支持语音合成，无法语音讲解。',
    en: 'This browser has no speech synthesis — narration is unavailable.',
  },
  'viewer.genNotes': {
    zh: '生成演讲稿（AI 为每页写可直接照读的逐字稿）',
    en: 'Write speaker script (AI writes read-aloud notes for every page)',
  },
  'viewer.genNotesStart': {
    zh: '正在撰写演讲稿…每页都会有一段可直接照读的讲稿',
    en: 'Writing the speaker script — every page gets read-aloud-ready notes…',
  },
  'viewer.genNotesConfirm': {
    zh: '部分页面已有较长的备注，重新生成会覆盖它们。继续？',
    en: 'Some pages already have long notes; regenerating will overwrite them. Continue?',
  },
  'viewer.genNotesDone': {
    zh: '演讲稿已写好并保存——备注面板、演讲者视图和 PPTX 导出里都能看到。',
    en: 'Speaker script ready and saved — see it in the notes panel, presenter view and PPTX export.',
  },
  'viewer.genNotesFailed': {
    zh: '演讲稿生成失败，已写好的页面已保存，请重试。',
    en: 'Script generation failed — pages already written were saved. Please retry.',
  },
  'viewer.more': { zh: '更多工具', en: 'More tools' },
  'viewer.stepMode': { zh: '逐条播放(点击逐条浮现要点)', en: 'Step mode (reveal points one by one)' },
  'viewer.stepOn': { zh: '逐条播放已开启:翻页键先逐条浮现要点', en: 'Step mode on: next reveals points one by one' },
  'viewer.stepOff': { zh: '逐条播放已关闭:每页内容整页呈现', en: 'Step mode off: each page shows in full' },
  'viewer.presenterBlocked': {
    zh: '演讲者视图被浏览器拦截了 —— 请允许本站弹出窗口后重试。',
    en: 'The presenter window was blocked — allow pop-ups for this site and try again.',
  },

  // Presenter (speaker) view
  'presenter.title': { zh: '演讲者视图', en: 'Presenter view' },
  'presenter.current': { zh: '当前页', en: 'Current' },
  'presenter.next': { zh: '下一页', en: 'Next up' },
  'presenter.notes': { zh: '本页备注', en: 'Speaker notes' },
  'presenter.noNote': { zh: '本页没有备注', en: 'No notes for this slide' },
  'presenter.upNext': { zh: '接下来:', en: 'Up next:' },
  'presenter.atEnd': { zh: '已是最后一页', en: 'Last slide' },
  'presenter.reset': { zh: '计时归零', en: 'Reset' },
  'presenter.prev': { zh: '‹ 上一页', en: '‹ Previous' },
  'presenter.nextBtn': { zh: '下一页 ›', en: 'Next ›' },

  // Deck default text
  'deck.thanks': { zh: '谢谢观看', en: 'Thank you' },
  'struct.newPart': { zh: '新部分', en: 'New part' },

  // Layout names
  'layout.cover': { zh: '封面', en: 'Cover' },
  'layout.section': { zh: '章节分隔', en: 'Section' },
  'layout.bullets': { zh: '要点', en: 'Bullets' },
  'layout.twoCol': { zh: '两栏对照', en: 'Two columns' },
  'layout.bigNumber': { zh: '大数字', en: 'Big number' },
  'layout.stats': { zh: '数据卡组', en: 'Stat cards' },
  'layout.quote': { zh: '金句', en: 'Quote' },
  'layout.comparison': { zh: '对比卡片', en: 'Comparison' },
  'layout.timeline': { zh: '时间线', en: 'Timeline' },
  'layout.code': { zh: '代码', en: 'Code' },
  'layout.imageText': { zh: '图文', en: 'Image + text' },
  'layout.end': { zh: '结束', en: 'Closing' },

  // Outline (per-part) step
  'outline.crumb': { zh: '环节 {i} / {n}', en: 'Step {i} / {n}' },
  'outline.detailing': { zh: '正在细化：{title}', en: 'Detailing: {title}' },
  'outline.detailingSub': { zh: '约 {pages} 页 · 逐页规划中，实时显示 ↓', en: '~{pages} slides · planning page by page, live ↓' },
  'outline.partFailed': { zh: '这一环节生成失败', en: 'This part failed to generate' },
  'outline.stepNth': { zh: '第 {i} 步 / 共 {n} 步', en: 'Step {i} of {n}' },
  'outline.coverTitle': { zh: '封面页', en: 'Cover slide' },
  'outline.coverSub': { zh: '确认课件封面', en: 'Confirm the cover' },
  'outline.endTitle': { zh: '结束页', en: 'Closing slide' },
  'outline.endSub': { zh: '确认收尾页', en: 'Confirm the closing slide' },
  'outline.partN': { zh: '第 {n} 部分 · {title}', en: 'Part {n} · {title}' },
  'outline.partSub': { zh: '约 {pages} 页 · 确认这一环节', en: '~{pages} slides · confirm this part' },
  'outline.addPage': { zh: '添加一页', en: 'Add a slide' },
  'outline.adjustPlaceholder': {
    zh: '想怎么调整这一环节？（可选：多举例 / 精简为要点 / 换个切入角度…）',
    en: 'How should this part change? (optional: more examples / trim to bullets / new angle…)',
  },
  'outline.prevPart': { zh: '← 上一环节', en: '← Previous part' },
  'outline.regenPart': { zh: '重新生成本环节', en: 'Regenerate this part' },
  'outline.nextOverview': { zh: '确认，看总览 →', en: 'Confirm, see overview →' },
  'outline.nextPart': { zh: '确认，下一环节 →', en: 'Confirm, next part →' },
  'outline.keepOnePage': { zh: '至少保留一页', en: 'Keep at least one slide' },
  'outline.pickLayout': { zh: '选择版式', en: 'Choose layout' },
  'outline.rowTitle': { zh: '这一页讲什么？', en: 'What’s on this slide?' },
  'outline.rowBrief': { zh: '要点 / 内容简述（可选）', en: 'Key point / brief (optional)' },
  'outline.ovPre': { zh: '整份大纲总览 · 共 ', en: 'Full outline · ' },
  'outline.ovPost': { zh: ' 页', en: ' slides' },
  'outline.ovSub': {
    zh: '按环节分类，点标题左侧箭头可折叠；可增删部分、在某环节内加页，或用「去修改」/「上一步」回到逐环节修改。满意后再生成完整课件。',
    en: 'Grouped by part — collapse with the arrow. Add/remove parts, add slides within a part, or use “Edit” / “Back” to revisit a part. Generate the full deck when you’re happy.',
  },
  'outline.foldTitle': { zh: '折叠 / 展开', en: 'Collapse / expand' },
  'outline.goEdit': { zh: '去修改', en: 'Edit' },
  'outline.delPart': { zh: '删除此部分', en: 'Delete this part' },
  'outline.addPageHere': { zh: '在此环节加一页', en: 'Add a slide here' },
  'outline.ovPrev': { zh: '← 上一步（逐环节修改）', en: '← Back (edit by part)' },
  'outline.ovGenerate': { zh: '生成课件 →', en: 'Generate deck →' },
  'outline.backStep': { zh: '← 返回上一步', en: '← Back a step' },
  'outline.exitConfirm': {
    zh: '退出向导？当前进度已保存为草稿，可回首页「继续制作」。',
    en: 'Exit the wizard? Your progress is saved as a draft — resume from Home.',
  },

  // Settings
  'settings.systemNotice': {
    zh: '默认使用 <b>系统提供的 DeepSeek（{model}）</b>——免填 API Key，开箱即用。想用 Claude / OpenAI / Gemini 等其它模型，请在下方填写你自己的 API Key。<br>生图模型需自备 API Key；未提供时只能生成文本型课件。',
    en: 'Uses the <b>system-provided DeepSeek ({model})</b> by default — no API key needed. To use Claude / OpenAI / Gemini and others, add your own API key below.<br>Image models need your own key; without one, decks are text-only.',
  },
  'settings.presets': { zh: '快速预设', en: 'Quick presets' },
  'settings.presetsHint': {
    zh: '一键填好 base URL 与模型；再填入对应服务的 API Key 并保存即可。',
    en: 'Fills the base URL and model in one click; then add that provider’s API key and save.',
  },
  'settings.provider': { zh: '模型服务', en: 'Provider' },
  'settings.baseUrl': { zh: 'API Base URL', en: 'API base URL' },
  'settings.apiKey': { zh: 'API Key', en: 'API key' },
  'settings.apiKeyPlaceholder': { zh: '粘贴你的 API Key', en: 'Paste your API key' },
  'settings.apiKeyHint': {
    zh: '仅保存在本机浏览器（localStorage），只会发送给你上面填写的服务地址。',
    en: 'Stored only in your browser (localStorage) and sent only to the endpoint above.',
  },
  'settings.customModel': { zh: '输入自定义模型 ID', en: 'Enter a custom model ID' },
  'settings.customOption': { zh: '自定义…', en: 'Custom…' },
  'settings.modelHint': {
    zh: '从常见模型中选择；如需其它模型请选「自定义…」自行填写。',
    en: 'Pick a common model; choose “Custom…” to enter any other model ID.',
  },
  'settings.thinkingMode': { zh: '思考模式', en: 'Thinking mode' },
  'settings.thinkingLabel': { zh: '开启思考 / 推理（更深入，但更慢）', en: 'Enable thinking / reasoning (deeper, but slower)' },
  'settings.thinkingHint': {
    zh: '仅对支持思考模式的模型生效，如 DeepSeek（deepseek-flash / deepseek-v4-pro）。',
    en: 'Only applies to models that support it, e.g. DeepSeek (deepseek-flash / deepseek-v4-pro).',
  },
  'settings.bgImages': { zh: '页面背景图', en: 'Slide backgrounds' },
  'settings.bgLabel': { zh: '自动为每页配一张相关的淡背景图', en: 'Add a subtle, relevant background image to each slide' },
  'settings.bgHint.system': {
    zh: '默认已由<b>系统提供的高清图库（Unsplash）</b>配图——开箱即用、免填 Key。若填入你自己的 Unsplash / Pexels Key，则优先用你的。',
    en: 'Backed by the <b>system’s high-res library (Unsplash)</b> by default — no key needed. Add your own Unsplash / Pexels key to use it instead.',
  },
  'settings.bgHint.openverse': {
    zh: '默认用免费的 <b>Openverse</b> 图库搜索（CC 授权、<b>无需 Key</b>、开箱即用）。想要更高画质/更贴合，可填下面任一图片 Key（有则优先用 Unsplash）——<b>Unsplash / Pexels 都可去官网免费申请 API Key</b>。',
    en: 'Uses the free <b>Openverse</b> library by default (CC-licensed, <b>no key</b>). For higher quality, add an image key below (Unsplash is preferred if set) — <b>both Unsplash and Pexels offer free API keys</b>.',
  },
  'settings.bgHint.tail': {
    zh: '背景很淡、不干扰阅读，右下角会标注图片来源。',
    en: ' Backgrounds are faint and unobtrusive; the source is credited in the corner.',
  },
  'settings.unsplashPlaceholder': { zh: 'Unsplash Access Key（可选）', en: 'Unsplash Access Key (optional)' },
  'settings.pexelsPlaceholder': { zh: 'Pexels API Key（可选）', en: 'Pexels API Key (optional)' },
  'settings.pixabayPlaceholder': { zh: 'Pixabay API Key（可选，免署名可商用）', en: 'Pixabay API Key (optional, no attribution)' },
  'settings.bgMode.photo': { zh: '照片', en: 'Photos' },
  'settings.bgMode.abstract': { zh: '抽象生成', en: 'Abstract' },
  'settings.bgMode.photoNote': {
    zh: '从图库搜真实照片(Unsplash / Pexels / Pixabay / Openverse,自动挑)。',
    en: 'Search real stock photos (Unsplash / Pexels / Pixabay / Openverse, auto-picked).',
  },
  'settings.bgMode.abstractNote': {
    zh: '按主题 + 主题色生成抽象图案——免联网、免版权、秒出、每页不同。无需 Key。',
    en: 'Generate an abstract pattern from the theme colors — offline, no license, instant, unique per slide. No key needed.',
  },
  'settings.imgKeyHint': {
    zh: '这些是「图片搜索」Key，仅用于给页面配背景照片，只存本机。',
    en: 'These are image-search keys, used only to fetch slide backgrounds, stored locally.',
  },
  'settings.abstractStyle': { zh: '图案风格', en: 'Pattern style' },
  'settings.abstractStyleHint': {
    zh: '「自动」按课件主题挑一种,全篇统一;也可指定一种。',
    en: '“Auto” picks one per deck (consistent throughout); or choose a specific style.',
  },
  'settings.abstractStyle.auto': { zh: '自动(按主题挑选)', en: 'Auto (per deck)' },
  'settings.abstractStyle.blobs': { zh: '柔光色块', en: 'Soft blobs' },
  'settings.abstractStyle.mesh': { zh: '渐变网格', en: 'Gradient mesh' },
  'settings.abstractStyle.grid': { zh: '网格线', en: 'Grid' },
  'settings.abstractStyle.dots': { zh: '圆点阵', en: 'Dots' },
  'settings.abstractStyle.waves': { zh: '波浪', en: 'Waves' },
  'settings.abstractStyle.rays': { zh: '斜纹光束', en: 'Diagonal rays' },
  'settings.imageGen': { zh: 'AI 配图（图像生成，可选）', en: 'AI illustrations (image generation, optional)' },
  'settings.imageGenHint': {
    zh: '配置任意 OpenAI 兼容的图像生成接口（OpenAI DALL·E、SiliconFlow 等），编辑器里即可为每页生成定制插图。费用走你自己的 API。',
    en: 'Point at any OpenAI-compatible image endpoint (OpenAI DALL·E, SiliconFlow…) to generate per-page illustrations from the editor. Billed to your own API.',
  },
  'settings.imageGenBase': { zh: '接口地址,如 https://api.openai.com/v1', en: 'Base URL, e.g. https://api.openai.com/v1' },
  'settings.imageGenKey': { zh: 'API Key', en: 'API key' },
  'settings.imageGenModel': { zh: '模型,如 gpt-image-2.6-sunburst', en: 'Model, e.g. gpt-image-2.6-sunburst' },
  'settings.branding': { zh: '署名信息（人 / 单位 / Logo）', en: 'Branding (presenter / org / logo)' },
  'settings.brandingHint': {
    zh: '填一次作为全局默认，新课件自动带上；每份课件也可在编辑器里单独覆盖。日期默认用生成当天。会显示在封面/结束页与每页角落。',
    en: 'Set once as a global default for new decks; each deck can override it in the editor. Date defaults to the generation day. Shown on the cover/closing and in each slide’s corner.',
  },
  'settings.presenter': { zh: '演示者 / 姓名', en: 'Presenter / name' },
  'settings.org': { zh: '单位 / 组织', en: 'Organization' },
  'settings.logoUrl': { zh: 'Logo 图片网址（或点右侧上传）', en: 'Logo image URL (or upload →)' },
  'settings.upload': { zh: '上传', en: 'Upload' },
  'settings.corsNotice': {
    zh: '只保存在这台设备上的 Key 由浏览器直接发给服务商，部分第三方端点可能因 CORS 拦下。保存到 SayDoCo 账号的 Key，以及免费 DeepSeek，都由服务器代为调用。',
    en: 'A key kept only on this device is sent to the provider by the browser, and some endpoints block that (CORS). Keys saved on your SayDoCo account, and free DeepSeek, are called through the SayDoCo server.',
  },
  'settings.freeNotice': {
    zh: '没有自己的 Key 时，SayDoCo 用 DeepSeek 免费生成，每人每天 100,000 token（北京时间 0 点重置，输入、输出和思考都计入）。登录后把 Key 保存到账号，即可在其他设备使用，并且不受这个限额限制。',
    en: 'Without your own key, SayDoCo generates with DeepSeek for free: 100,000 tokens per person per day (resets at midnight Beijing time; input, output, and reasoning all count). Log in and save a key on your account to use it on other devices without this limit.',
  },
  'settings.quotaLeft': {
    zh: '今日还剩 {remaining} / {limit} token。',
    en: '{remaining} / {limit} free tokens left today.',
  },
  'settings.saveAccount': {
    zh: '把这个模型的 Key 保存到我的 SayDoCo 账号（跨设备，不占免费额度）',
    en: 'Save this model key on my SayDoCo account (other devices, no free-quota limit)',
  },
  'settings.accountSaved': {
    zh: '账号里已保存此服务的 Key（尾号 {last4}）。输入框留空则继续用账号里的 Key。',
    en: 'A key for this provider is saved on your account (ending {last4}). Leave the field blank to keep using it.',
  },
  'settings.accountPlaceholder': {
    zh: '已保存在账号（尾号 {last4}），留空则继续使用',
    en: 'Saved on your account (ending {last4}); leave blank to keep it',
  },
  'settings.accountRemoved': { zh: '已从账号移除这个 Key', en: 'Removed this key from your account' },
  'settings.removeAccountKey': { zh: '从账号移除', en: 'Remove from account' },
  'settings.accountSaveFailed': {
    zh: 'Key 没有保存到账号，请稍后再试',
    en: 'The key was not saved to your account. Try again shortly.',
  },
  'settings.loginToSave': {
    zh: '登录后可以把模型 Key 保存到账号，换设备也能用，并且不受每日免费额度限制。',
    en: 'Log in to save model keys on your account. They follow you to other devices and are not limited by the daily free quota.',
  },
  'settings.save': { zh: '保存设置', en: 'Save settings' },
  'settings.reset': { zh: '恢复默认', en: 'Reset to defaults' },
  'settings.note.anthropic': {
    zh: 'Claude（Anthropic）。浏览器直连 api.anthropic.com（已带浏览器直连标头）。',
    en: 'Claude (Anthropic). Connects directly to api.anthropic.com from the browser (with the direct-access header).',
  },
  'settings.note.openai': {
    zh: 'OpenAI 兼容端点。base URL 可改为 Gemini / DeepSeek / 通义千问 / 智谱 / Grok / Mistral / OpenRouter 等兼容服务；模型名填对应服务的模型 ID。',
    en: 'OpenAI-compatible endpoint. Change the base URL to Gemini / DeepSeek / Qwen / GLM / Grok / Mistral / OpenRouter, etc.; set the model to that provider’s model ID.',
  },
  'settings.keyOptional': { zh: '可留空 —— DeepSeek 由系统提供', en: 'Optional — DeepSeek is system-provided' },
  'settings.keyCovered': {
    zh: '留空则使用 SayDoCo 的免费 DeepSeek（每日 100,000 token）。填入并保存你自己的 Key 后，不再受这个限额限制。',
    en: "Leave blank to use SayDoCo's free DeepSeek (100,000 tokens a day). Save your own key and that daily limit no longer applies.",
  },
  'settings.switchedTo': { zh: '已切到 {label}，填好 API Key 后记得保存', en: 'Switched to {label} — add the API key and save' },
  'settings.logoTooBig': { zh: 'Logo 图片太大，请用小于 ~900KB 的图片', en: 'Logo image is too large — use one under ~900KB' },
  'settings.saved': { zh: '设置已保存', en: 'Settings saved' },
  'settings.pendingTitle': { zh: '继续生成「{topic}」', en: 'Continue “{topic}”' },
  'settings.pendingHint': {
    zh: '主题已保留。填好当前服务的 API Key，点此回到刚才的生成。',
    en: 'Your topic is kept. Add this provider’s API key, then return to the generation you started.',
  },
  'settings.pendingHintReady': {
    zh: '主题已保留。点此回到刚才的生成。',
    en: 'Your topic is kept. Continue the generation you started.',
  },
  'settings.pendingGo': { zh: '保存并继续 →', en: 'Save and continue →' },
  'settings.resetDone': { zh: '已恢复默认（未保存）', en: 'Reset to defaults (not yet saved)' },

  // Editor
  'ed.title': { zh: '编辑课件', en: 'Edit deck' },
  'ed.backToLibrary': { zh: '← 返回课件库', en: '← Back to library' },
  'ed.subtitle': { zh: '副标题', en: 'Subtitle' },
  'ed.theme': { zh: '配色主题', en: 'Theme' },
  'ed.name': { zh: '姓名', en: 'Name' },
  'ed.org': { zh: '单位', en: 'Org' },
  'ed.date': { zh: '日期', en: 'Date' },
  'ed.datePlaceholder': { zh: '如 2026-07-05', en: 'e.g. 2026-07-05' },
  'ed.logoPlaceholder': { zh: '图片网址，或点上传', en: 'Image URL, or upload' },
  'ed.addSlide': { zh: '添加一页', en: 'Add slide' },
  'ed.play': { zh: '播放', en: 'Play' },
  'ed.unsaved': { zh: '未保存', en: 'Unsaved' },
  'ed.saved': { zh: '已保存', en: 'Saved' },
  'ed.newSlide': { zh: '新的一页', en: 'New slide' },
  'ed.newBullet': { zh: '要点一', en: 'Point one' },
  'ed.newCard': { zh: '新方案', en: 'New option' },
  'ed.newStep': { zh: '新步骤', en: 'New step' },
  'ed.writeInstruction': { zh: '先写下想怎么改这一页', en: 'Describe how to change this slide first' },
  'ed.rewriting': { zh: 'AI 重写中…', en: 'Rewriting…' },
  'ed.rewritten': { zh: '已重写这一页', en: 'Slide rewritten' },
  'ed.rewriteFailed': { zh: '重写失败：', en: 'Rewrite failed: ' },
  'ed.pageGone': { zh: '这一页已被删除，AI 结果已丢弃', en: 'That page was deleted — the AI result was discarded' },
  'ed.f.imgBullets': { zh: '要点（无正文时显示）', en: 'Bullets (shown when body is empty)' },
  'ed.aiRewrite': { zh: 'AI 重写本页', en: 'AI rewrite' },
  'ed.bgDisabled': { zh: '已在「设置」里关闭了背景图', en: 'Backgrounds are turned off in Settings' },
  'ed.noImage': { zh: '没找到合适的图片，换个说法或稍后再试', en: 'No suitable image found — try different wording or later' },
  'ed.bgChanged': { zh: '已换背景图', en: 'Background changed' },
  'ed.bgFailed': { zh: '换背景图失败，请稍后再试', en: 'Failed to change background — try again later' },
  'ed.bgOn': { zh: '🖼 已配背景图（很淡）', en: '🖼 Background set (subtle)' },
  'ed.bgOff': { zh: '未配背景图', en: 'No background' },
  'ed.bgRefresh': { zh: '换背景图', en: 'Change background' },
  'ed.bgRemove': { zh: '移除背景', en: 'Remove background' },
  'ed.instructPlaceholder': {
    zh: '想怎么改这一页的内容？（例如：换成更具体的例子、语气更活泼、补一个数据…）',
    en: 'How should this slide change? (e.g. a more concrete example, livelier tone, add a stat…)',
  },
  'ed.addCard': { zh: '添加一张卡片', en: 'Add a card' },
  'ed.addStep': { zh: '添加一步', en: 'Add a step' },
  'ed.f.eyebrow': { zh: '小标签', en: 'Eyebrow' },
  'ed.f.title': { zh: '标题', en: 'Title' },
  'ed.f.closing': { zh: '结束语', en: 'Closing line' },
  'ed.f.closingSub': { zh: '收尾副标题', en: 'Closing subtitle' },
  'ed.f.pageTitle': { zh: '页标题', en: 'Slide title' },
  'ed.f.pageTitleOpt': { zh: '页标题（可选）', en: 'Slide title (optional)' },
  'ed.f.bullets': { zh: '要点（每行一条）', en: 'Bullets (one per line)' },
  'ed.f.note': { zh: '讲者备注 / 讲稿', en: 'Speaker note / script' },
  'ed.genImg': { zh: 'AI 配图', en: 'AI illustration' },
  'ed.genImgTitle': {
    zh: '用图像生成模型为本页定制一张背景插图（需在设置中配置图像生成 API）',
    en: 'Generate a custom background illustration for this page (configure an image API in Settings)',
  },
  'ed.genImgNoKey': {
    zh: '尚未配置图像生成 API——请到「设置 → AI 配图」填写 OpenAI 兼容的图像接口与密钥。',
    en: 'No image-generation API configured — add an OpenAI-compatible endpoint and key in Settings → AI illustrations.',
  },
  'ed.genImgStart': { zh: '正在生成配图…通常需要 10~30 秒', en: 'Generating the illustration… usually 10–30s' },
  'ed.genImgDone': { zh: 'AI 配图已应用到本页。', en: 'AI illustration applied to this page.' },
  'ed.genImgFailed': { zh: 'AI 配图生成失败', en: 'Image generation failed' },
  'ed.f.value': { zh: '关键数字', en: 'Key number' },
  'ed.f.stats': { zh: '数据卡(每行:数值|说明)', en: 'Stat cards (per line: value|label)' },
  'ed.imgQuery': { zh: '配图关键词(英文)', en: 'Image keywords (English)' },
  'ed.pickBg': { zh: '选一张背景:', en: 'Pick a background:' },
  'ed.undoRewrite': { zh: '撤销重写', en: 'Undo rewrite' },
  'ed.rewriteUndone': { zh: '已还原重写前的内容。', en: 'Restored the pre-rewrite content.' },
  'ed.leaveConfirm': {
    zh: '有未保存的修改,确定离开吗?',
    en: 'You have unsaved changes — leave anyway?',
  },
  'ed.f.caption': { zh: '说明', en: 'Caption' },
  'ed.f.quote': { zh: '金句', en: 'Quote' },
  'ed.f.author': { zh: '出处', en: 'Attribution' },
  'ed.f.body': { zh: '正文（支持 Markdown）', en: 'Body (Markdown supported)' },
  'ed.f.language': { zh: '语言', en: 'Language' },
  'ed.f.code': { zh: '代码', en: 'Code' },
  'ed.f.leftHeading': { zh: '左栏标题', en: 'Left heading' },
  'ed.f.leftBullets': { zh: '左栏要点', en: 'Left bullets' },
  'ed.f.rightHeading': { zh: '右栏标题', en: 'Right heading' },
  'ed.f.rightBullets': { zh: '右栏要点', en: 'Right bullets' },
  'ed.f.cardTitle': { zh: '卡片标题', en: 'Card title' },
  'ed.f.pointsPerLine': { zh: '每行一条要点', en: 'One point per line' },
  'ed.f.stepLabel': { zh: '阶段 / 步骤', en: 'Stage / step' },
  'ed.f.stepText': { zh: '说明（可选）', en: 'Description (optional)' },
  'ed.tone.neutral': { zh: '中性', en: 'Neutral' },
  'ed.tone.positive': { zh: '正面', en: 'Positive' },
  'ed.tone.negative': { zh: '反面', en: 'Negative' },

  // Short theme labels (editor / outline / structure pickers)
  'theme.aurora': { zh: '极光', en: 'Aurora' },
  'theme.ink': { zh: '水墨', en: 'Ink' },
  'theme.sunrise': { zh: '暖阳', en: 'Sunrise' },
  'theme.forest': { zh: '森林', en: 'Forest' },
  'theme.noir': { zh: '深邃', en: 'Noir' },
  'theme.sand': { zh: '砂纸', en: 'Sand' },
  'theme.rose': { zh: '玫瑰', en: 'Rose' },
}

export function t(key: string): string {
  const e = DICT[key]
  if (!e) return key
  return e[lang]
}

/** Register more entries (per-screen dictionaries live next to their screens is
 * also fine, but we keep them centralized here). */
export function addEntries(entries: Record<string, Entry>): void {
  Object.assign(DICT, entries)
}
