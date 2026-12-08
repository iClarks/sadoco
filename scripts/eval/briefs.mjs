// Frozen briefs for the fidelity protocol. The written `key` is the scoring
// rubric. It is not inferred at score time, and it is not what one-click
// generation sees unless the run passes --confirm-key (the home brief, edited
// and locked). Changing a brief resets its baseline. Do that on purpose.
//
// Mix: 4 specific, 4 vague, 2 English, 2 with pasted material. One material
// brief hides a digit in a paragraph that shares no words with a section
// heading, so sliceMaterial has to pin it.

const filler = '渠道预算按周复盘投放节奏，登记每个计划的消耗和注册成本。'
const quietFact = '仓储静默损耗需要单独记账：退货率 17.4%，主因是尺寸偏差。'
const pinnedFact = '课堂必须覆盖的方法叫对照实验设计清单，此处没有数字。'

/** Long paste whose only statistic does not lexically match「渠道预算」. */
export function digitMismatchMaterial() {
  return `${filler}\n\n`.repeat(120) + `${pinnedFact}\n\n${quietFact}`
}

export const BRIEFS = [
  {
    id: 'spec-photosyn',
    topic: '用一节课给初二学生讲光合作用，重点是实验步骤、对照实验和叶片变色，不要讲卡尔文循环',
    opts: {},
    key: {
      purpose: 'teach',
      audience: '初二学生',
      mustInclude: ['实验步骤', '对照实验', '叶片变色'],
      avoid: ['卡尔文循环'],
      pageBand: { min: 6, max: 16 },
    },
  },
  {
    id: 'spec-pitch',
    topic: '给投资人的 8 分钟融资路演，必须讲清商业模式、18 个月 runway 和获客成本，不要讲技术架构',
    opts: {},
    key: {
      purpose: 'persuade',
      audience: '投资人',
      mustInclude: ['商业模式', '18 个月 runway', '获客成本'],
      avoid: ['技术架构'],
      pageBand: { min: 5, max: 10 },
    },
  },
  {
    id: 'spec-relativity',
    topic: '用一节课给高中生讲相对论，重点是思想实验、光速不变和同时性，不要讲数学推导',
    opts: {},
    key: {
      purpose: 'teach',
      audience: '高中生',
      mustInclude: ['思想实验', '光速不变', '同时性'],
      avoid: ['数学推导'],
      pageBand: { min: 6, max: 16 },
    },
  },
  {
    id: 'spec-review',
    topic: 'Q3 销售复盘：华东下滑 12%，原因是渠道库存，下周要决定是否降价，不要讲竞品广告',
    opts: {},
    key: {
      purpose: 'report',
      audience: '销售管理层',
      mustInclude: ['华东下滑 12%', '渠道库存', '是否降价'],
      avoid: ['竞品广告'],
      pageBand: { min: 6, max: 16 },
    },
  },
  {
    id: 'vague-ml',
    topic: '机器学习',
    opts: {},
    key: {
      purpose: 'explain',
      audience: '零基础的学生',
      mustInclude: ['监督学习和无监督学习的差别', '一个完整的小例子', '模型不是在背答案'],
      avoid: ['公式推导'],
      pageBand: { min: 6, max: 16 },
    },
  },
  {
    id: 'vague-songci',
    topic: '宋词的美学世界',
    opts: {},
    key: {
      purpose: 'explain',
      audience: '文学爱好者',
      mustInclude: ['意象怎么工作', '一首词细读', '和唐诗并置时的差别'],
      avoid: ['作家年表'],
      pageBand: { min: 6, max: 16 },
    },
  },
  {
    id: 'vague-pitch',
    topic: '帮客户算一笔账：继续自建报表，还是换成我们的工具',
    opts: {},
    key: {
      purpose: 'persuade',
      audience: '客户',
      mustInclude: ['自建的维护成本', '切换需要多久', '请他们定一个试点'],
      avoid: ['技术架构'],
      pageBand: { min: 6, max: 16 },
    },
  },
  {
    id: 'vague-report',
    topic: '二季度增长团队做了什么、接下来怎么走',
    opts: {},
    key: {
      purpose: 'report',
      audience: '直属上级',
      mustInclude: ['本季结论', '两条依据', '下季要做的决定'],
      avoid: ['行业科普'],
      pageBand: { min: 6, max: 16 },
    },
  },
  {
    id: 'en-onboard',
    topic: "Onboard new hires to our core values in 15 minutes. Focus on ownership, candor, and customer trust. Don't mention stock options.",
    opts: {},
    key: {
      purpose: 'teach',
      audience: 'new hires',
      mustInclude: ['ownership', 'candor', 'customer trust'],
      avoid: ['stock options'],
      pageBand: { min: 8, max: 16 },
    },
  },
  {
    id: 'en-timemgmt',
    topic: 'Time management for new professionals',
    opts: {},
    key: {
      purpose: 'explain',
      audience: 'new professionals',
      mustInclude: ['one calendar rule', 'a worked Tuesday', 'what to drop'],
      avoid: ['corporate slogans'],
      pageBand: { min: 6, max: 16 },
    },
  },
  {
    id: 'material-digit',
    topic: '增长团队半年复盘，必须讲清退货率 17.4% 和尺寸偏差，不要讲竞品',
    opts: { material: digitMismatchMaterial() },
    key: {
      purpose: 'report',
      audience: '增长团队',
      mustInclude: ['退货率 17.4%', '尺寸偏差', '注册成本'],
      avoid: ['竞品'],
      pageBand: { min: 6, max: 16 },
    },
  },
  {
    id: 'material-outline',
    topic: '把这份提纲做成课件',
    opts: {
      material:
        '一、上半年结果\n转化率从 2.1% 提到 2.9%\n\n' +
        '二、三个关键动作\n注册从 7 步减到 3 步\n\n' +
        '三、下半年计划\n目标转化率 3.5%，复购率提到 28%\n',
    },
    key: {
      purpose: 'report',
      audience: '增长团队',
      mustInclude: ['上半年结果', '三个关键动作', '下半年计划'],
      avoid: ['行业综述'],
      pageBand: { min: 6, max: 16 },
    },
  },
]
