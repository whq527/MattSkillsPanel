import { promptSharedSections, promptTemplateText } from './prompt-overrides.mjs';

// Snapshot of the Chinese templates from:
// dsh-mattpocock-skills-deck/config/prompts/ticket-creation.yaml
// (newWayfinder v31, newSpec v7, newBugWayfinder v18, newBugFields fragment),
// The exact user-provided setupRun prompt is kept as a literal below.
// config/prompts/shared-sections.yaml (firstPrinciples, investigation,
// sharedTools); entry card copy is from config/copy/cards.yaml
// and the appended requirement prefix is from config/copy/word.yaml.
//
// The user-level extension cannot depend on the reference checkout being
// present. When updating these literals, sync the named source versions and
// every referenced shared section, then verify the assembled Chinese output.

const SHARED = Object.freeze({
  firstPrinciples: '从第一性原理出发。',
  investigation: `## 调查（建议先查后问）
- [ ] 建议先阅读本票正文、评论及仓内相关内容后再提问。
- [ ] 建议优先复用仓内既有相关笔记（查找与存放均循仓内习惯），复用时仅记录路径与一句话结论，不粘贴全文。
- [ ] 确认已找到的既有笔记无法回答本次问题后，再按 /research 规则新查一次，并用一句话说明不适用的原因，新笔记路径回填至正文。
- [ ] 提问前用一句话说明已查阅范围。`,
  sharedTools: `## 工具
- [ ] issue 相关操作优先使用 deck_ 开头的工具处理，如果deck_工具异常，根据当前工作区选择合适方式处理。
- [ ] 及时使用 deck_issue_report 工具上报处理过、处理中的 issue 编号。
- [ ] 每轮回复收尾时先判断一次：用户接下来几乎一定会做什么？想得到就调用 suggest_next_steps 给出 2~4 条最可能被他选中的做法；这一轮在等用户拍板时，其中一条把每题的推荐答案列好；想不到就不调用。`,
});

const WAYFINDER = `/wayfinder
请帮我处理一个需求（严格遵循 wayfinder 技能规则）。

{{shared:firstPrinciples}}

仓库（已自动填入当前工作区）：{repo}

{{shared:investigation}}

## 并行与串行
- [ ] 画 map、定 sub-issue 时，就把各个 sub-issue 之间的并行与串行关系一次想清楚：能同时开工、互不等待的是并行，不用另外标注——并行就是彼此之间不连 blockedBy 边；必须等前一个办完才能开工的才是串行，后一个的 blockedBy 指着前一个。
- [ ] 串行只留在真有先后要求的地方：后一个要用前一个的结论、共用同一组文件或接口、合拢会打架的，先串行；各自独立、合拢不打架的，才并行。

## 收尾
- [ ] 结束前先把各个 sub-issue 的并行与串行关系再查一遍：blockedBy 是否不多不少、串行链条有没有断开或绕圈、并行的 sub-issue 是否真能同时开工；对不上的先把边改对。
- [ ] 再把这次讨论的结论告诉用户：建了新 map 就写明编号，并说清哪些 sub-issue 并行、哪些串行、谁等谁；没建成就写明下一步。

{{shared:sharedTools}}`;

const SPEC = `/grill-with-docs
请帮我讨论一个需求（严格遵循 grill-with-docs 技能规则）。

{{shared:firstPrinciples}}

仓库（已自动填入当前工作区）：{repo}

{{shared:investigation}}

## 讨论收尾（下面这些动作由用户手动执行，不要替用户做）
- [ ] 讨论结束、结论对齐后，提醒用户手动执行一次 /to-spec，把结论生成规格 issue。
- [ ] 在规格 issue 生成后，再提醒用户手动执行一次 /to-tickets，把规格 issue 拆成实施 issue。

{{shared:sharedTools}}`;

const BUG = `/wayfinder
请帮我新增一个 BUG 单（按 wayfinder 技能规则处理）。

{{shared:firstPrinciples}}

仓库：{repo}
新建的单子必须带上 bug 标签；如果还没有经过诊断，同时带上 needs-triage 标签。远端后端按原生标签方式打标签，本地 Markdown 后端在正文加标签行（例如 Labels: bug, needs-triage）。


## 澄清
- [ ] 有假设先用 grilling 澄清，不默认；已给的不重问；四项全空时不建单、先回问报告人，有现象但字段不全则建单并标 needs-info

{{shared:investigation}}

## 查重
- [ ] 收齐「实际」后，扫一遍工具能看见的全部 BUG 单：先调 deck_issue_list（state=open、labels=['bug']、limit=200）一次取全，再调一次（state=closed、labels=['bug']、limit=200）一次取全；看返回的编号、标题、标签和更新时间，不要只看前几条。
- [ ] 这两次是全扫，不要用关键词搜索代替：同一个问题可能用完全不同的说法描述，关键词会漏。
- [ ] 标题像的再调 deck_issue_get 看正文；工具回执说清单可能不全时，把这句记下来。
- [ ] 有命中时不要自己先下结论：把最多 3 张候选（编号、标题、像在哪里）列给报告人，问一句「这些是不是同一个问题」，等到回答再决定。
- [ ] 报告人确认是同一问题、旧单还开着：不建新单，在旧单下评论补充这次的现象和复现步骤；旧单不关闭。
- [ ] 报告人确认是同一问题、旧单已关闭：按回归处理，建新单并在正文写明「回归：原单 #编号」，关联旧单。
- [ ] 报告人确认不是，或没有命中：建新单，正文写明看过的候选和报告人的回答。
- [ ] 报告人不确定：把旧单链接发给报告人再看一眼；仍不能判断时按新建处理并关联候选、标 needs-info。
- [ ] 两次扫描与查重记录是建单的前置条件：缺任何一步，先补完再建单；工具本身报错时，把错误写进查重记录再建单。

## 查重记录
- [ ] 新单正文固定加一节「## 查重记录」，没有命中也要写；按实际查重过程填，不要编造。
- [ ] 扫描：查了哪些状态与标签、各拿到多少张；工具说清单可能不全，就写在这里。
- [ ] 命中：候选的编号与标题；没有就写「无」。
- [ ] 报告人确认：报告人怎么回答的。
- [ ] 结论：新建 / 关联哪张旧单 / 按回归新建。

## 自查
- [ ] 逐项核对无遗漏；查重记录已写进正文（或已在旧单评论）；结束前写明真实状态

{{shared:sharedTools}}`;

const BUG_FIELDS = `\n\n下面四项是帮报告人把情况说清楚的提示，不是四道必答题：知道多少写多少，说不清的可以空着。
四项全空时先回问报告人，不要替他编；只答出一部分时照常建单，缺的地方标 needs-info。

实际（看到了什么现象；知道影响范围就一并写上）：
期望（原本预期是什么样；和实际看到的差异写清楚）：
复现步骤（能说清前置条件和场景就先写，再按编号步骤写；只是偶发的话写下大概频率）：
环境信息（知道的话写上 OS 版本、软件版本、运行环境）：`;

const SETUP = `/setup-matt-pocock-skills

初始化本仓库配置（技能套件已安装；本命令仅记录 issue tracker / 标签词汇 / 文档路径，不安装、不克隆任何技能）：
1. 按技能流程选择 issue tracker：本仓库为本地文件 → 提议 Local markdown，由用户确认；
2. 初始化时按 setup-matt-pocock-skills 技能自身流程执行（issue tracker 选择 Local markdown；triage 标签保留默认五角色）；后续打标签严格遵循技能规则，不额外强制任何标签；
3. 完成后核对技能真实产物：docs/agents/issue-tracker.md + triage-labels.md + domain.md 及 AGENTS.md 的 ## Agent skills 块；再复查环境检查（setup 变绿）。本仓库的域文档布局已在初始化时与用户确认为 single-context（一个仓库共用一份根目录的 GLOSSARY.md，架构决定放 docs/adr/）：请把 single-context 这一句结论写进 docs/agents/domain.md，并让 AGENTS.md 的 ## Agent skills 块里 Domain docs 那一行也用这同一个词（技能要求的写法是「一行布局摘要 ＋ See docs/agents/domain.md」）；本次初始化不创建 GLOSSARY-MAP.md 与各子项目的 GLOSSARY.md，留到第一次真正写下词条时再建。如果这个仓库里已经有旧名的 CONTEXT.md 或 CONTEXT-MAP.md（新版技能只认 GLOSSARY.md 与 GLOSSARY-MAP.md），请把它们改名为 GLOSSARY.md 与 GLOSSARY-MAP.md，并把 docs/agents/domain.md 里写着旧名的地方一起改过来。

本次已选后端：Markdown — 生成 docs/agents/issue-tracker.md 时，把技能自带的本地模板（issue-tracker-local.md）逐字复制过去，模板里每一句做法说明都保持原样，不改写、不省略、不追加；仓库里票与规格的文件格式和位置，一律以这份模板为唯一依据。建票、认领、改状态这些动作仍然用 deck 工具执行，但它们写出来的文件要与模板完全一致。生成完读回这份文档，逐句核对与模板逐字相同。`;

const REQUIREMENT_PREFIX = '需求描述：';

export const SHARED_SECTIONS = SHARED;
export const COPY_PROMPT_TEMPLATES = Object.freeze({
  newWayfinder: `${WAYFINDER}\n\n${REQUIREMENT_PREFIX}`,
  newSpec: `${SPEC}\n\n${REQUIREMENT_PREFIX}`,
  newBugWayfinder: `${BUG}${BUG_FIELDS}`,
  setupRun: SETUP,
});

const SHARED_CYCLE_GUARD_LIMIT = 8;

export function expandShared(source, sections = SHARED) {
  let current = String(source);
  for (let depth = 0; depth < SHARED_CYCLE_GUARD_LIMIT; depth += 1) {
    if (!current.includes('{{shared:')) return current;
    current = current.replace(/\{\{shared:([A-Za-z][A-Za-z0-9]*)\}\}/g, (marker, name) => {
      if (!Object.prototype.hasOwnProperty.call(sections, name)) {
        throw new Error(`提示词缺少公共片段：${name}`);
      }
      return sections[name];
    });
  }
  throw new Error('公共片段互相引用形成环；已停止复制。');
}

function expandRepo(source, root) {
  const repo = String(root).replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').trim();
  if (!repo) throw new Error('当前没有可用于提示词的已确认项目目录。');
  if (!source.includes('{repo}')) throw new Error('提示词缺少仓库占位符。');
  return source.replaceAll('{repo}', () => repo);
}

function assertExpanded(source) {
  if (/\{\{shared:|\{[A-Za-z][A-Za-z0-9]*\}/.test(source)) {
    throw new Error('提示词仍含未展开的公共片段或占位符；已停止复制。');
  }
  return source;
}

function buildRepositoryPrompt(template, root, shared) {
  if (!root) throw new Error('请先选择或手动输入项目目录，再复制提示词。');
  return assertExpanded(expandRepo(expandShared(template, shared), root));
}

export function buildCopyPrompt(kind, root, configuration) {
  const template = promptTemplateText(configuration, kind, COPY_PROMPT_TEMPLATES[kind]);
  const shared = promptSharedSections(configuration, SHARED);
  if (['newWayfinder', 'newSpec', 'newBugWayfinder'].includes(kind)) {
    return buildRepositoryPrompt(template, root, shared);
  }
  if (kind === 'setupRun') {
    return assertExpanded(expandShared(template, shared));
  }
  throw new Error('未知提示词类型；未复制任何内容。');
}

export const ENTRY_CARD_COPY = Object.freeze({
  title: '这条需求，你现在能说清要做什么吗？',
  explore: {
    title: '探索地图',
    state: '目标大而模糊',
    body: '想清楚了要做什么，没想清楚细节，也没想清楚做到什么程度。',
  },
  implementation: {
    title: '实施地图',
    state: '目标明确清晰',
    body: '要做什么、细节和做到什么程度都想清楚了，还没写成规格。',
  },
});
