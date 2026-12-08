# 课件质量评测（prompt 回归）

改 `DECK_SCHEMA_GUIDE`（或任何生成 prompt）之前先跑基线，改完再跑一次对比——
让质量迭代看得见增减，而不是凭手感。

## 三种模式

```bash
npm run eval -- --mock     # 评分器自测（内置好/坏 fixture，秒级，无网络）
npm run eval -- --local    # 给内置示例课件 + 6 个模板打分（零 API，含实测溢出）
EVAL_LLM_KEY=sk-... npm run eval            # golden set（16 个固定主题）
EVAL_LLM_KEY=sk-... npm run eval -- --briefs
                                            # 12 条冻结 brief，按书面 key 打分
EVAL_LLM_KEY=sk-... npm run eval -- --briefs --confirm-key
                                            # 同一批 brief，但把 key 锁成意图
                                            # （等于用户在首页改过并确认猜测）
```

真实生成走和「快速生成」同一条路：先 `prepareOptions`（带上意图），再
`generateDeckSpec`。默认 DeepSeek（`EVAL_LLM_BASE` / `EVAL_LLM_MODEL` 可换任意
OpenAI 兼容端点）。Key 只从环境变量读取，绝不落盘。`--only id1,id2` 跑子集；
`--no-render` 跳过浏览器实测溢出；`--baseline <某次 scores.json>` 在报告里输出
逐指标 Δ。

每份生成的课件旁会写 `decks/<id>.intent.json`，即这次真正送进 prompt 的意图。

## 指标

决策用这些（看 Δ，不看绝对值）：

- **必讲命中率**：书面 key（没有 key 时用推断出的意图）里每个字符串，是否作为子串出现在非封面页。只写在封面上不算。
- **排除违规**：avoid 字符串出现在课件任意位置的次数。
- **用途不符**（启发式）：teach 没有练习类页面；report 的第一个章节像「什么是 / 定义」；persuade 没有请求。explain / story 不判。
- **结构合规**、**容量违规**、**实测溢出**：回归护栏。页数对冻结 brief 用 key 里的 `pageBand`。
- **观点句率**、版式多样性、imageQuery、讲稿覆盖、不配平 `**`、语言错配：仍记录。

诊断，**不要拿来优化**：

- **锚点率**：内容页里出现数字的比例。编造一个「87%」会抬高它。Phase 1 放宽要点字数、拿掉「记忆点配额」之后，这个数下降是预期。

本地编辑计数（不上传）：`localStorage['ppt2html.editCounters.v1']`，记结构卡改动、环节提纲改动、预取作废、精修点击、改写点击。给「要不要合并分部大纲」留证据，没有第三方统计。

## 产物

`scripts/eval/results/<时间戳-模式>/`：`decks/*.json`（原始课件）、
`decks/*.intent.json`（本次 prompt 用的意图）、`scores.json`（机器可读，供
`--baseline`）、`report.md`（人读）。冻结 brief 在 `scripts/eval/briefs.mjs`。
结果目录已 gitignore；要保留的基线请刻意提交。

Playwright 从环境解析：优先 `PLAYWRIGHT_MODULE`，其次项目内 `playwright`，
再次沙箱路径；浏览器可用 `PW_CHROME` 指定。
