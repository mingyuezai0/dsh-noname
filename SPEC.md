# dsh-noname · 接口契约（Host / Client / Library 共用）

本文件是 Host 半（`index.js`）、Client 半（`client.js`）、参考库（`library/reference.json`）三方唯一的契约来源。
改接口先改这里。

## 0. 常量

| 项 | 值 |
| --- | --- |
| 包名 / loader 行 id / client module id | `dsh-noname` |
| 主面板 key（`main` 槽） | `dsh-noname` |
| 侧栏入口 id（`sidebar.panellist` 槽） | `dsh-noname` |
| HTTP 前缀 | `/dsh-noname/api` |
| 数据目录（插件自身状态） | `$DSH_HOME/dsh-noname` |
| locale 命名空间 | `dsh-noname` |
| 工作区内三个文件夹 | `收藏` / `历史记录` / `制作中` |
| 历史记录上限 | 30 条（超出删最旧） |

面板 id 用 `ctx.layout.selectPanel('dsh-noname')` 可主动切到本面板。

## 1. 文件布局

```
dsh-noname/
  package.json           # name=dsh-noname, dsh.bundle.patch, dsh.client
  cordis.patch.yml       # insert: - id: dsh-noname  name: dsh-noname
  index.js               # Host 半（route + 生成 + 记录 + agent 工具）
  client.js              # Client 半（侧栏入口 + 主面板）
  library/reference.json # 参考库（随包分发）
library/pitfalls.json  # 易错库（与参考库并列分发）
  library/summary.md     # 参考库的人读摘要
  scripts/selftest.mjs   # Host 半纯函数自测
  scripts/router-test.mjs # 整条路由自测
  scripts/packkeys-check.mjs # 包 index.js 键名检查
  scripts/boot-smoke.mjs # dist 包无浏览器冒烟测试
  docs/DETAIL.md
  locale/en.json  locale/zh.json
  icon.svg
  README.md
```

## 2. 参考库 `library/reference.json`

```jsonc
{
  "version": 1,
  "generatedAt": "2026-12-09T..Z",
  "source": {
    "root": "D:\\deepseek project\\无名杀\\noname",
    "packs": [{ "id": "standard", "skills": 120 }],
    "filesScanned": 64,
    "skillsTotal": 7000,
    "withDescription": 6600
  },
  "categories": [
    {
      "id": "lock",              // 见下表
      "name": "锁定技",
      "kind": "marker | mechanic",  // marker = 官方类别标记, mechanic = 代码结构归纳
      "summary": "一句话定义 + 什么时候该用",
      "design": ["制作想法 1", "制作想法 2"],
      "api": ["forced: true", "不可取消 / 不触发选择"],
      "count": 1234,
      "examples": [
        { "skill": "jianxiong", "name": "奸雄", "pack": "standard",
          "description": "当你受到伤害后，你可以获得对你造成伤害的牌。",
          "code": "jianxiong: {\n\ttrigger: {...}\n}", "note": "为什么它是范例" }
      ]
    }
  ],
  "index": [
    { "id": "jianxiong", "name": "奸雄", "pack": "standard", "cats": ["trigger"],
      "desc": "当你受到伤害后，……", "len": 812, "file": "character/standard/skills/jianxiong.js" }
  ],
  "snippets": { "core": [ { "title": "...", "code": "..." } ] }
}
```

类别 id 固定集合（`cats` 与 UI 勾选项一一对应）：

| id | 中文 | 判定来源 |
| --- | --- | --- |
| `normal` | 普通技 | 面板默认项：描述里没有官方类别标记、也不归入下面任何结构类别 |
| `lock` | 锁定技 | 描述含「锁定技」或代码 `forced: true` + 无选择 |
| `zhu` | 主公技 | 描述含「主公技」或 `zhuSkill: true` |
| `awake` | 觉醒技 | 描述含「觉醒技」或 `skillAnimation` + `mark` + `init` |
| `limited` | 限定技 | 描述含「限定技」或 `mark` + `usable` + 不可重置 |
| `convert` | 转换技 | 描述含「转换技」或 `toggle` / `round` 状态切换 |
| `mission` | 使命技 | 描述含「使命技」或 `mark` + 成功/失败分支 |
| `hidden` | 隐匿技 | 描述含「隐匿技」或 `isUnseen` / `hiddenSkill` |
| `formation` | 阵法技 | 描述含「阵法技」或 `formation` / `frequent` 的阵法 |
| `persist` | 持恒技 | 描述含「持恒技」或 `persistSkill` / `equipSkill` 常驻 |
| `derivation` | 衍生技 | `derivation` 字段或描述「衍生技」 |
| `trigger` | 触发技 | 有 `trigger` 字段 |
| `active` | 主动技 | 有 `enable`（phaseUse / chooseToUse / chooseToRespond） |
| `phase` | 阶段技 | `enable: 'phaseUse'` + `usable` 计数 |
| `global` | 全局技 | `trigger: { global: ... }`（引擎里没有 `global: true` 这种字段，全部用全局触发声明） |
| `equip` | 装备技 | `equipSkill: true` |

补充约定：

- 类别由**描述开头的官方标记串**（`锁定技，…` / `主公技，限定技。…`）优先判定，其次才看代码字段；排除式描述（「所有不为锁定技、限定技、觉醒技的技能」）不算标记。
- 一个技能可以有多个类别；`cats: []` 表示纯被动或纯展示技能（约 1.5%），这类技能只在用户没勾类别时参与相似度匹配，不参与类别匹配。
- `phase` 是 `active` 的子集（`enable: 'phaseUse'` + `usable`），所以 `cats sum > index.length`。
- **`normal`（普通技）是面板的默认选项**，含义是「没有官方标记」：与任何其它类别同时出现时以其它类别为准（Host 会把它剔掉）。它只用于 UI 与参考库统计，不写进生成代码。

### 2.1 参考库 v2（细分版）

在 v1 结构上增加三个字段，Host 会用到 `categories` / `subcategories` / `matrix` / `codes` / `index` / `snippets`：

```jsonc
{
  "version": 2,
  "generatedAt": "…",
  "source": { "root": "…", "packs": [...], "filesScanned": 66, "skillsTotal": 5887, "withDescription": 5390, "codes": 2000 },
  "categories": [ /* 16 个，含 normal；每个 10 个范例 */ ],
  "subcategories": [
    { "id": "draw", "name": "摸牌", "kind": "effect", "summary": "…", "count": 812,
      "examples": [ { "skill", "name", "pack", "description", "code", "note" } ] }   // 每个 5 个
  ],
  "matrix": [
    { "event": "damageEnd", "name": "受到伤害后", "count": 371,
      "tags": { "draw": 42, "discard": 31 }, "examples": [ /* 3 个 */ ] }
  ],
  "codes": { "<技能id>": "<源码全文>" },
  "index": [ { "id", "name", "pack", "cats": [], "tags": [], "event": "damageEnd", "desc", "len", "file" } ],
  "snippets": { "core": [ { "title", "code", "source" } ] }   // ≥28 段（当前 35）
}
```

实测规模：16 类 × 10 范例、40 个子类 × 5 范例、60 行矩阵、2000 段源码、35 段公共写法，`reference.json` 约 8 MB，构建约 4 秒。

- `subcategories.kind`：`effect`（效果动词：摸牌/弃牌/伤害/回复/判定/获得/视为使用/翻倍…）、`trigger`（时机：受伤后/使用牌后/阶段…）、`structure`（代码结构：多阶段/轮流/连锁/子技能…）。
- `matrix` 是「时机 × 效果」的写法索引，用于生成前查「这个时机通常怎么写」。
- `codes` 让 Host 在源码目录不可用时也能返回真实代码。

## 2.5 易错库 `library/pitfalls.json`

与参考库并列的第二份数据：参考库教「怎么写」，易错库教「别怎么写」。内容全部来自真实事故（报错信息、根因、修法），
由 `scripts/build-pitfalls.mjs` 生成并在构建时校验（重复 id、分类不存在、正则编译失败都会让构建失败）。

```jsonc
{
  "version": 1,
  "generatedAt": "ISO",
  "source": "这些坑的来源说明",
  "categories": [{ "id": "event", "name": "事件与触发时机", "summary": "...", "count": 9 }],
  "entries": [{
    "id": "event-after-suffix",            // 稳定 id，测试与工具按它取条目
    "category": "event",                   // 必须是 categories 里的 id
    "title": "触发名带 After，但 event.name 不带",
    "severity": "fatal",                   // fatal | high | medium | low
    "symptom": "现象：永远不触发",
    "rootCause": "根因：触发登记名与事件名不是一回事",
    "wrong": "错误写法",                    // 源码片段
    "right": "正确写法",                    // 源码片段
    "check": ["event\\.name\\s*===?\\s*[\"'][A-Za-z]+After[\"']"],  // 自检正则
    "tags": ["cardsDiscardAfter", "标记"]   // 检索关键词
  }]
}
```

- `check` 只用于「排序 + 体检」：命中说明这段代码很可能踩了这个坑；条目描述的是*要求*而非 bug 时（例如 `marktext`），命中只是提示，不应当作错误。
- 检索打分：`description` 与 `tags`/`title`/`symptom`/`rootCause` 的 bigram 重合 + `tags` 关键词命中 + `code` 正则命中（权重最高）。
- 条数要求：`selftest` 断言 ≥ 40 条、≥ 8 类、分类计数与条目数一致、关键条目可被检索（含 `install-skill-id-collision`、`install-pack-group-key`、`character-zhu-per-skill` 与「序号式技能 id」「武将级 isZhugong 误判」的代码体检）。

### 技能 id 命名契约（`normalizeForm`）

- id 形如 `<包名>_<武将拼音>_<技能拼音>`，例：`mingyue_liuchen_qinwang`。
- 中文技能名过 `idSafe` 会成空串，此时用 `sk<hash>` 兜底，**绝不退回 `skill1`/`skill2`**——同一个包被多个武将共用，序号必然撞车。
- 单条技能可传 `pinyin: string[]`，让 id 保持可读（`勤王` → `qinwang`）。
- 优化（`/optimize`）沿用来源记录的 `ids.skills`，不会改名。

## 3. HTTP API（全部 JSON，除 `/portrait` 返回 PNG）

统一响应：成功 `{ ok: true, ... }`；失败 HTTP 4xx/5xx + `{ ok: false, error: "人话" }`。
鉴权沿用 `connection.requestRejection(req)`；`connection` 缺失时视为拒绝。

### GET `/dsh-noname/api/state`
```jsonc
{
  "ok": true,
  "workspace": { "path": "D:\\...", "ready": true,
                 "counts": { "working": 1, "history": 3, "favorites": 2 } },
  "nonameRoot": "D:\\deepseek project\\无名杀\\noname",
  "nonameFound": true,
  "library": { "version": 1, "generatedAt": "...", "skillsTotal": 7000,
               "categories": [{ "id": "trigger", "name": "触发技", "count": 3200 }] },
  "pitfalls": { "version": 1, "total": 51,
                "categories": [{ "id": "event", "name": "事件与触发时机", "count": 9, "summary": "..." }] },
  "model": { "provider": "agent2api", "model": "deepseek-v4.1-flash", "label": "...", "maxTokens": 256000, "maxTokensSource": "model" },
  "pluginVersion": "1.1.0",
  "records": [ RecordMeta ]
}
```
`workspace.ready === false` 时 UI 必须只显示「选择工作区」引导页。

约束：**每个武将最多一个 `zhu`（主公技）**，`isZhugong` 由它推导；多出来的 zhu 会被 Host 丢弃并保留其余类别。

### RecordMeta
```jsonc
{ "id": "20261209-abc123", "name": "试验武将", "title": "无名杀·自制",
  "sex": "male", "sexCustom": "", "group": "qun", "hp": 4, "maxHp": 4, "hujia": 0,
  "status": "working | history | favorite",
  "skillCount": 1, "skills": ["试验"], "portrait": true,
  "generator": "ai | template",
  "version": "1.0",          // 仅插件内使用，不写进任何生成文件
  "iteration": 0,            // 0 = 首版，n = 第 n 次优化
  "parentId": null,          // 上一版 id
  "parentVersion": null,     // 上一版的版本号（有 basedOnVersion 时给出）
  "rootId": "20261209-abc123",
  "createdAt": "ISO", "updatedAt": "ISO" }
```

### 版本与「优化」
- 每条记录都有 `version`（`1.0`、`1.1`…）。优化一次 = 由模型在当前文件上修 bug 与逻辑，**写成一条新记录**，`version` 次版本 +1、`iteration` +1、`parentId` 指向来源，旧记录原样保留（回退就是打开旧版本）。
- 只能优化 `history` / `favorite` 的记录（`working` 会被拒绝：先「完成」）。
- 历史记录上限 30 **只统计首版**（`iteration === 0`）；同一条血脉的版本最多保留 12 个（`VERSION_LIMIT`），保证新代码更差时总能退回上一版。
- 版本号是插件内部记账：**不允许出现在 character.js / skill.js / translate.js / index.js / pinyin.js 里**。

### GET `/packs`
列出源码里的武将包，供「添加到包」下拉使用：
`{ ok, nonameRoot, nonameFound, suggested: "diy", packs: [{ id, title, count, generated }] }`。
`suggested` 固定为 `diy`（没有 DIY 时退化为空字符串）。`generated` 为真表示该目录带着本插件历史版本写下的 `_dsh-noname.json` 标记，仅供展示用。

### POST `/install` `{ "id", "packId"?: string, "portraitJpeg"?: string, "overwrite"?: boolean }`
- 只装进**源码里已有**的包：`packId` 省略时用记录自己的包；该包不存在（或包名不合法）时落回 `diy`，并在 `steps` 里说明。没有 `diy` 也不存在时返回 400。从不新建包目录，也不改 `game/package.js`。
- 追加：把角色 / 技能 / 文案 / 拼音分别拼进该包的对象字面量里，改动前把原文件备份到 `dsh-noname/backups/<时间>-<包名>/`；追加后做括号与「能否编译」双重校验，任一失败就整体还原并报错。同一个角色 id 已存在时直接报错；`overwrite: true` 时先按 id 删旧条目再追加。
- **同步构建产物**：构建过的无名杀加载的是 `dist/`，所以同样的条目会按 `const characters / skills / translates / pinyins` 四张表拼进 `dist/character/<包名>.js`（先备份、后校验，不能编译就保持原样），结果写进 `steps` 与 `distSynced`。没有 `dist/character/<包名>.js` 时只提示。
- 立绘写两份：`apps/core/image/character/<角色id>.jpg` 与 `dist/image/character/<角色id>.jpg`（存在 `dist/image` 时）。
- 返回 `{ ok, packDir, charId, packageRegistered, distSynced, steps, backupDir, mode: "append"|"overwrite", packId }`。

### POST `/context` `{ "id"?: string, "form"?: Form, "compress"?: boolean, "hint"?: string }`
Host 用**真正会发出去的提示词**估算大小，供面板显示与「压缩上下文」使用：
`{ ok, kind: "generate"|"optimize", compressed, chars, tokens, systemTokens, userTokens, parts: [{ name, chars, tokens }], maxTokens }`。
`id` 给了就按该记录的优化提示词算，否则按 `form` 的生成提示词算；`compress` 为真时去掉参考范例并把文件注释/空行压掉。

### POST `/optimize` `{ "id": "<来源记录id>", "hint"?: string, "autoInstall"?: boolean, "overwrite"?: boolean, "packId"?: string, "compress"?: boolean }`
`compress` 让这一轮从第一枪就用压缩后的提示词；`overwrite` 表示结果直接覆盖安装（同 id 就地替换）。模型可以只返回这一轮改过的文件，没出现的文件沿用上一版。
与 `/generate` 一样**立即返回任务**（`{ ok, job: JobBrief }`，`job.kind === 'optimize'`），用 `GET /job?id=` 取结果。
`hint` 留空表示让模型自查。结果是 `GenerateResult` 加 `version`、`parentId`；`record.status` 继承来源（收藏里的优化结果仍在收藏）。
`packId` 省略时用记录自己的包（面板默认就这样传），不会被装进别的包去。
模型只给这一轮改过的文件时，**没给的文件一律沿用上一版**（不会用模板补齐）；每个沿用的文件都会写一条「这一轮没有改动，沿用上一版」的警告。
`skill.js` 里若某个技能的 `cost` 引用了只在该技能 `content` 中声明的 `skillId`，`inspectFile` 会直接判为不可用并要求重写——这种写法运行时会 `ReferenceError: skillId is not defined`。
没有可用模型时直接 400，不会用模板重写。

### POST `/workspace` `{ "path": "D:\\..." }`
创建 `收藏/历史记录/制作中`，写入设置；源码目录未设置时会顺带探测一次。返回
`{ ok, workspace, nonameRoot, nonameFound, records }`。

### POST `/detect` `{ "path"?: string }`
在给定目录（默认当前工作区）周边探测无名杀源码（只探有限的几个位置，不扫盘）。命中就写进设置：
`{ ok, found: "D:/.../noname" | "", candidates: [...], nonameRoot, nonameFound }`。

### GET `/models`
`{ ok, providers: [{ id, name, models: [{ id, name }] }], selected, effective, defaultModel }`。
`selected` 是本插件自己选的模型（null = 跟随 DSH 默认），`effective` 是实际会用的路由。

### POST `/settings` `{ "nonameRoot"?: string, "model"?: {provider,model} | null }`
返回 `{ ok, nonameRoot, model }`。`model: null` 表示回到跟随 DSH 默认模型。

### GET `/state`（补充字段）
`nonameRoot`、`nonameFound`、`model`（实际生效的路由）、`usage`
（`{ calls, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, lastUpdated, hitRate }`，
`hitRate` 为缓存命中率百分比）、`draft`、`draftPortrait`、`jobs`（仅 running）。

### GET `/library?category=trigger&limit=8`
返回 `{ ok, categories: [...], examples: [...] }`；`category` 省略时只返回分类目录。
`GET /library?skill=<id>` 返回单个技能全文 `{ ok, skill: {...} }`。

### POST `/match` `{ "description": "...", "categories": ["lock"], "limit": 5 }`
只做匹配不做生成：`{ ok, matches: [ { id, name, pack, description, score, code } ] }`。

### GET `/pitfalls`（易错库，与参考库并列）
- `GET /pitfalls` → `{ ok, version, total, categories: [{ id, name, count, summary }], entries: [] }`
- `GET /pitfalls?category=event` → 该分类条目 `{ ok, categories, category, entries: [Pitfall] }`
- `GET /pitfalls?id=<条目id>` → `{ ok, categories, entry: Pitfall }`

```jsonc
// Pitfall
{ "id": "event-after-suffix", "category": "event", "title": "触发名带 After，但 event.name 不带",
  "severity": "fatal | high | medium | low",
  "symptom": "技能永远不触发……", "rootCause": "……",
  "wrong": "错误写法源码", "right": "正确写法源码",
  "check": ["用于自检的正则"], "tags": ["检索关键词"] }
```

### POST `/pitfalls/match` `{ "description"?: string, "code"?: string, "limit"?: 6 }`
按描述（bigram 相似 + 关键词）或代码（条目自带正则命中）排序：`{ ok, matches: [Pitfall & { score }] }`。

### GET `/pitfalls` 之外的约定
生成（`/generate`）与优化（`/optimize`）会自动把与本次技能描述最相关的易错条目写进提示词的「易错清单」小节；
不压缩时最多 6 条，压缩时 3 条；命中记录写进 `analysis.pitfalls`。

### POST `/generate` `{ "form": Form, "portraitDataUrl"?: string }`
**立即返回任务，不等生成**：`{ ok: true, job: JobBrief }`。生成在 Host 后台跑，面板关掉/切页/刷新都不影响；
面板用 `GET /job?id=` 轮询，回到页面时用 `state.jobs` 重新接上。

**一次只做一个**：已经有一个后台任务在跑、或 `制作中/` 里还躺着一条记录时，这个接口同步返回 `409`，`error` 里点名那条草稿；面板据此把「生成」按钮置灰。`runGenerate` 自己也有一道同样的检查，工具调用（`noname_forge_generate`）走这条。

生成结果写入 `制作中/<id>/`（`record.json`、五个 `.js`、可选 `portrait.png`），完成后任务里带完整结果：

```jsonc
// JobBrief
{ "id": "job-xxx", "status": "running|done|error|cancelled", "stage": "matching|generating|writing",
  "name": "武将名", "startedAt": "ISO", "recordId": "20261209-abc123" | null,
  // 模型流式返回的 reasoning（面板「制作中」页原样显示），超长只留尾部 24000 字
  "thinking": "先看技能描述，再按类别找范例…", "thinkingChars": 34 }

// GET /job?id=  →  { ok, job: JobBrief & { error: string|null, result: GenerateResult|null } }

// GenerateResult（done 时的 result）
{ "ok": true, "id": "20261209-abc123", "pruned": ["被裁掉的最旧记录名"],
  "record": RecordMeta,
  "analysis": { "categories": ["lock"], "matches": [{ "id", "name", "pack", "score" }],
                "notes": ["…"], "generator": "ai|template" },
  "files": { "character.js": "…", "skill.js": "…", "translate.js": "…", "index.js": "…", "pinyin.js": "…" },
  "warnings": ["…"],
  "usage": { "inputTokens", "outputTokens", "cacheReadTokens", … } | null,  // 本次调用
  "usageTotal": { "calls", "inputTokens", "outputTokens", "cacheReadTokens", "hitRate", … }, // 累计
  "installed": { "packDir", "charId", "packageRegistered", "distSynced", "steps": ["…"] } | null }
```

### GET `/thinking?id=<记录id>` → `{ ok, id, name, chars, thinking }`

那条记录保存的本轮思考过程（生成或优化时累计的 `reasoning`）。「制作中」标签页在没有正在跑的任务时用它回看最新一条制作中记录；没有内容时返回空串，不是错误。

### GET `/jobs` → `{ ok, jobs: [JobBrief] }`（含已结束的最近 12 条）

### POST `/cancel` `{ "id": "<jobId>" }` → `{ ok, job: JobBrief }`；只有显式取消或 10 分钟超时会中止。

### 草稿（半填的表单）

| 接口 | 作用 |
| --- | --- |
| `GET /draft` | `{ ok, draft: Form|null, portrait: boolean }` |
| `POST /draft` `{ "form": Form|null }` | 存/清半填表单；生成成功时 Host 自动清空 |
| `POST /draft/clear` | 清表单与草稿立绘 |
| `GET /draft/portrait` | 草稿立绘 PNG 字节流 |
| `POST /draft/portrait` `{ "dataUrl" }` | 存草稿立绘（≤8 MB） |

`GET /state` 里也带 `draft`、`draftPortrait`、`jobs`（仅 running），面板首屏一次拿全。


### GET `/record?id=<id>`
`{ ok, record: RecordMeta, files: { "skill.js": "..." }, portrait: true, analysis }`

### POST `/record/file` `{ "id", "name", "content" }`
覆盖保存单个文件，返回 `{ ok, updatedAt }`。

### POST `/record/portrait` `{ "id", "dataUrl": "data:image/png;base64,..." }`
写入 `portrait.png`（限 8 MB），返回 `{ ok, bytes, width, height }`。

### GET `/portrait?id=<id>` → `image/png` 字节流。

### POST `/record/status` `{ "id", "status": "working|history|favorite" }`
在三个文件夹间移动目录；`history` 超 30 条删最旧。返回 `{ ok, record, counts }`。

### POST `/record/delete` `{ "id" }` → 递归删除目录，返回 `{ ok, counts }`。

### POST `/install` `{ "id", "packName"?: string }`
把记录装进无名杀：`<nonameRoot>/apps/core/character/<pack>/` 写 `index.js/character.js/skill.js/translate.js/pinyin.js`，
`<nonameRoot>/apps/core/image/character/<charId>.jpg` 写立绘（PNG→jpg 由浏览器端先转好再上传，Host 只落盘），
并在 `<nonameRoot>/apps/core/game/package.js` 的 `character` 表插入 `pack: "中文包名"`（幂等）。
返回 `{ ok, packDir, charId, packageRegistered, steps: [...] }`。

### POST `/open-folder` `{ "id" }` → `{ ok }`（用 `explorer` 打开记录目录，尽力而为）。

## 4. Form（生成入参）

```jsonc
{
  "name": "试验武将",
  "prefix": "SP",                 // 可选前缀
  "pinyin": ["shi","yan","wu","jiang"], // 可选，空则 Host 用声母表兜底
  "names": "试验|武将",           // 可选，姓氏类技能用
  "sex": "male",                  // male | female | double | none | custom
  "sexCustom": "",                // sex=custom 时的自由文本（写进 record 备注）
  "group": "qun",                 // wei|shu|wu|qun|jin|shen|key|custom
  "groupCustom": "",
  "hp": 4,
  "maxHp": 4,
  "hujia": 0,
  "isZhugong": false,             // 已废弃：现在由技能里的 zhu 类别推导（旧记录仍兼容）
  "packName": "shiyan",           // 包名（小写字母），留空则 Host 用拼音生成
  "autoInstall": false,           // 生成后自动装进探测到的无名杀目录
  "skills": [
    { "name": "试验", "description": "出牌阶段限一次，你可以弃置一张牌，然后摸两张牌。",
      "categories": ["active", "phase"], "audio": 2 }
  ]
}
```

## 5. Client 半契约

```js
window.__ModuleLoader__.load({
  id: 'dsh-noname',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        /* 注册 locale、注入 CSS、注册 main + sidebar.panellist 两个槽 */
      },
    };
  },
});
```

- `main` 注册：`ctx.slots.inject('main', () => ctx.slots.register({ name:'main', key:'dsh-noname', locale:'dsh-noname', inject: () => ({ locale: ctx.locale }) }, Page))`
- 侧栏：`ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name:'sidebar.panellist', id:'dsh-noname', order: 35, locale:'dsh-noname', label: () => t('panel') }, PanelIcon))`
- 样式只用主题 token `--dsw-alias-*`；不 `require` 任何 `@deepseek-ai/*` 运行包；不写 `document.body`。
- 全部文案走 `ctx.locale.register('dsh-noname', { zh, en })` + `ctx.locale.bind('dsh-noname')`。
- 选工作区目录：`ctx.uiWorkspace.pickDirectory()`（需要 `inject: ['slots','locale','uiWorkspace']`）。
- 所有请求 `fetch('/dsh-noname/api/...')`；失败把 `error` 原样显示。

## 6. Agent 工具

四个工具与路由共用同一份实现（`apply()` 里的闭包），不是第二套逻辑：

| 工具 | 参数 | 落到哪个实现 |
| --- | --- | --- |
| `noname_forge_state` | 无 | `statePayload()` |
| `noname_forge_library` | `category` / `skill` / `description` / `categories` / `limit` | `loadLibrary()`、`codeFromSource()`、`matchSkills()` |
| `noname_forge_generate` | 表单字段 + `workspace`（首次使用时必填） | `runGenerate()` |
| `noname_forge_records` | `action: list/get/status/delete`、`id`、`status` | `listRecords` / `findRecord` / `moveRecord` / `rmSync` |

工具返回纯文本（`output.schema.type = 'string'`），便于对话里直接阅读。
