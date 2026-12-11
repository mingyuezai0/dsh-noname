# 更新日志

## v1.5.5

### 修复：战绝使用后双方没有摸牌

根因是**`subSkill` 里的 `trigger` 默认不会注册**。引擎的 `addSkillTrigger` 调用 `game.expandSkills(skills)` 时没传 `subSkill=true`，只有 `group` 字段会被展开。所以战绝原有写法：

```js
subSkill: { draw: { trigger: { player: "useCardAfter" }, ... } }
```

`mingyue_liuchen_zhanjue_draw` 虽然进 `lib.skill`，但永远收不到触发，摸牌自然不发生。

改成官方（`potqizhou` 同款）写法：子技能仍写在 `subSkill`，但父技能必须显式 `group` 挂载：

```js
group: ["<父id>_draw", "<父id>_fail", "<父id>_reset"],
subSkill: { draw: { ... }, fail: { ... }, reset: { ... } }
```

`draw` 的 filter 也一并修正为 `event.skill === "<战绝id>"`（原来比的是旧 id）。

### 死志拆分出「烈心」

- **死志**（觉醒技）：进入濒死时回复至 1 体力、获得 3 点护甲，然后 `addSkills("...liexin")` 获得烈心。不再含决斗伤害逻辑。
- **烈心**（独立锁定技）：`damageSource` + `card.name === "juedou"` + 对其他角色造成伤害 → 摸 X（已损失体力值），每回合限两次（`roundStart` 清零，标记「烈」显示次数）。
- 角色初始技能表仍是三项；烈心靠觉醒获得（`ids.owned` 控制，避免开局自带）。

### 「界」前缀

生成的 `translate.js` 现在写**带前缀的显示名** + `_prefix` 键：

```js
mingyue_liuchen: "界刘谌",
mingyue_liuchen_prefix: "界",
```

引擎 `slimNameHorizontal` 会把前缀拆出来交给 `get.prefixSpan` 渲染：`lib.namePrefix` 里有的前缀（界/谋/武/乐/神/族/晋…）自动用游戏自带图标配色，没有的退化为白色单字。`completeGeneratedPack` 补名字时也会带上前缀并补 `_prefix`。

### 本机数据

界刘谌已重装：`viewAs=juedou`、subSkill 正确 group 挂载、烈心独立、立绘 `.jpg`+`.png` 双份、显示名「界刘谌」。

### 验证

新增 `tools/check-engine-sim.mjs` 复刻引擎 `finishSkill` + `expandSkills`，断言 7 个子技能注册成功、4 条 group 能展开、战绝 draw 内容给双方摸牌；`selftest` / `router-test` / `packkeys-check` / `boot-smoke` 全绿。

## v1.5.4

### 修复：战绝「此模式下不可用」、勤王不显示、立绘缺失

三条都是真机上暴露的，根因各不相同：

1. **战绝显示「此模式下不可用」** —— `viewAs: { name: "duel" }`。引擎 `loadCharacter` 里有
   `if (!lib.card[info.viewAs.name]) { deleteSkill(...) }`，卡牌键对不上就把整条技能删掉、
   描述改成「此模式下不可用」。**卡牌表用的是拼音键：决斗 `juedou`、杀 `sha`、闪 `shan`、
   桃 `tao`、无懈可击 `wuxie`**。已改成 `juedou`，新增 `viewAsCardIssues()` 校验：
   安装/生成时直接拦下不存在的卡牌键（有源码时读 `card/*.js` 的真实键表，无源码时退回英文名黑名单）。

2. **勤王「直接没有」** —— 这不是 bug，是规则：`player.js` 在 addSkill 时过滤
   `info.zhuSkill && !this.isZhu2()`，**主公技只有在该玩家是主公时才出现**。
   `character.isZhugong` 只是「能进主公选将池」的标记，不等于这一局你是主公。
   如果你希望某个技能人人都能用，就不要给它 `zhuSkill: true`。

3. **立绘缺失** —— 记录里的 `portrait.png` 是 PNG，但安装只按 `.jpg` 命名；且上次修复脚本
   直接调 `appendToExistingPack` 绕过了 `installRecord` 的写立绘段。现在按真实格式命名
   （JPEG→`.jpg`，PNG→`.png`），同时额外写一份 `.jpg` 兼容引擎默认查找，`dist/image` 也同步。

### 易错库 63 条

新增 `api-viewas-card-key`（fatal）、`api-zhu-skill-hidden`（medium）、
`install-portrait-ext`（medium），描述与代码两条路都能命中。

### 本机数据

刘谌已按完整安装流程重装：`viewAs` 改成 `juedou`、立绘写入 `image/character/` 与
`dist/image/character/`（`.jpg` + `.png` 各一份）。

## v1.5.3

### 修复：主公技判定用了武将级标记

`synthesizeSkill` 里写的是：

```js
const isZhu = cats.includes('zhu') || form.isZhugong;
```

`form.isZhugong` 是**武将级**标记（表示「这个武将带主公技」），`zhuSkill: true` 是**技能级**字段。用武将级标记遍历技能，会让整套技能都带上 `zhuSkill: true` —— 刘谌的「勤王」是主公技没错，但「战绝」（普通技）和「死志」（觉醒技）也被一起标成了主公技。

改成只认技能自己勾的 `zhu` 类别：

```js
const isZhu = cats.includes('zhu');   // 武将级 isZhugong 由「有任意 zhu 技能」推导，不反过来用
```

### 易错库 60 条

新增 `character-zhu-per-skill`（high），按描述与代码两条路都能命中；`selftest` 增加对应检索与代码体检断言。

### 核实（本机）

明月扩展里已装的刘谌本来就是对的（`勤王 zhu=true`、`战绝 zhu=false`、`死志 zhu=false`，源码与 `dist` 一致），这次修的是**生成路径**——下次生成带主公技的武将不会再污染其它技能。

## v1.5.2

### 修复：「界刘谌」安装失败（技能 id 撞车）

根因是两处缺陷叠加，都是这次真机装第二个武将时暴露的：

1. **技能 id 用序号兜底**。中文技能名过 `idSafe` 会被过滤成空串，旧逻辑兜底成 `skill1/skill2`，于是同一个包（`mingyue`）里：
   - 张辽「突袭」「夺锐」→ `mingyue_skill1`、`mingyue_skill2`
   - 刘谌「勤王」「战绝」「死志」→ 又是 `mingyue_skill1`、`mingyue_skill2`、`mingyue_skill3`
   装刘谌时报「包里已经有技能 mingyue_skill1」。

   现在技能 id 一律写成 `<包名>_<武将拼音>_<技能拼音>`（`mingyue_liuchen_qinwang`），中文转不出英文时用名字哈希兜底，**绝不退回序号**。`normalizeForm` 也接受单条技能的 `pinyin` 字段，让 id 保持可读。

2. **追加安装不原子**。旧顺序是先写 `character.js`、再检查技能 id 冲突；抛错时不回滚，于是角色进了包、技能没进——那个武将在游戏里是空壳。现在所有会失败的检查都在写文件之前做完，报错信息也点明「可能是双方技能 id 撞车」。

3. **分组名重复**。每条记录都会把自己的 `<包名>_default: "XX组"` 写进 translate，追加时逐行拼进目标包就成了 duplicate key，后一个静默覆盖前一个（分组名会变成最后安装那个武将）。现在追加 translate/pinyin 时只跳过 `<目标包名>_default`，并且同名 key 先删再写，重复安装不会累积。

### 数据修复（本机）

明月扩展里的张辽、刘谌已按新方案重建技能 id 并重新安装；`translate.js` 里重复的 `mingyue_default` 合并为一条「明月组」；`dist/character/mingyue.js` 同步。

### 易错库 59 条

新增三条（都可按描述与代码命中）：`install-skill-id-collision`（fatal）、`install-append-atomic`（fatal）、`install-pack-group-key`（high）。

### 提示词

`CONVENTIONS` 新增第 15 条：技能 id 必须全局独特，明确禁止 `skill1`/`skill2` 这类序号命名，并给出 `<包名>_<武将拼音>_<技能拼音>` 的正确写法与示例。

## v1.5.1

### 面板细节调整

1. **「添加到包」挪到「自动安装到游戏」勾选框右边**，且只有勾选后才可用（不自动安装就不需要选包）；武将信息中栏因此变成三行「名称 / 前缀 / 拼音」。
2. **武将信息三栏间距统一为 16px**，标签、输入框、下拉与势力/性别选块的字号一并调大（标签 13.5px、输入 14px、高度 32px）。
3. **删掉「查相似范例」**，以及页头「一句技能描述，长成能跑的武将包。」和「最多 6 张；技能名留空时按描述自动起名。」两句提示；`/match` 接口保留给 agent 工具用。
4. **技能行重新配比**：技能名与官方类别输入框同宽（150px）同高（30px），描述框比原来短三分之一。
5. **收藏页改成每行三个的宫格**（原来是每行一个的宽卡片），卡片高度仍固定、文字单行省略，删除仍是 3 秒确认。

## v1.5.0

### 面板重排

1. **「制作中」单独成页**：标签栏变成 `制作 · 制作中 · 历史记录 · 收藏 · 库`，制作中夹在制作与历史之间；页内不再套一层「制作中（n）」标题。**同一个工作区只允许一个制作中的武将**：已有草稿时「生成」按钮置灰并说明原因，接口对新生成直接返回 409（同时只允许一个后台任务在跑）。
2. **「收藏」改固定宫格**：卡片按 200px 定宽排成宫格、高度固定，名字/属性一律单行省略；删除确认改成贴在卡片底部的固定高度条，不会再被文字撑开变形。**收藏里的删除要等 3 秒**（按钮上倒数「{sec} 秒后可确认」）才可点。
3. **武将信息左中右三栏**：左立绘框，中间「名称 / 前缀 / 拼音 / 添加到包」四行，右边「性别」「势力」「体力值 + 体力上限 + 护甲（同一行）」三行。
4. **「自动安装到游戏」改成勾选**：生成页与优化面板的安装开关都换成原生复选框，名字从「生成后自动安装到无名杀」改为「自动安装到游戏」。
5. **「库」一页显示完**：取消参考库/易错库的子页切换，左边参考库、右边易错库并排；进页面时两边各自自动打开第一个分类。
6. **立绘与武将信息并列**：左边只有立绘框，点开才是旋转/缩放/拖动/取景的弹窗，点「完成」才回写；只打开弹窗不会覆盖已有立绘。
7. **技能一行到底**：`# · 技能名 · 官方类别 · 技能描述 · 删除` 同一行排列，技能表上方有一行列名。

### 「制作中」能看见 AI 的思考过程

- Host 在流式调用里收集 `reasoning-delta`（`StreamChunk` 的一种）并按模型的原样累积；`/job` 的返回值多了 `thinking` / `thinkingChars`，面板每秒轮询时把它渲染成可展开的思考块（等宽、自动跟到末尾）。
- 跑完后再打开「制作中」，会读取最新一条制作中记录里保存的同一段思考（`record.thinking`，超长只留尾部 24000 字），并通过新接口 `GET /thinking?id=` 取回。
- 生成与优化两条路径都会记录；模型不返回 reasoning 时显示「这一轮没有思考内容」。

### 易错库 56 条

按谋张辽那一轮的事故补了三条：`install-pack-default`（安装目标取记录自己的包，不要取面板默认值）、`character-prefix-display`（加前缀只改 translate 显示名，别再叠 prefix）、`verify-cost-stub`（装前用桩对象跑一遍 cost/content）。

## v1.4.2

### 修复：一次「只改显示名」的优化把技能实现冲成了桩代码

给谋张辽的名字加「谋」，模型这一轮只回了 `translate.js`，插件却把没返回的 `character.js / skill.js / index.js / pinyin.js` 用**模板**补齐，于是四个「摸一张牌」的桩替换掉了原实现，进游戏一发动就报 `ReferenceError: skillId is not defined`。

- `generateFiles` 的合并改成：优化路径缺的文件**不写回**（交给上层沿用上一版）；只有生成路径才用模板兜底。警告也随之改成「这一轮没给 X，沿用上一版」。
- 模板的 `cost` 原来写 `get.prompt2(skillId)`，而 `skillId` 只在 `content` 里声明——两个方法各自是独立作用域，必然取不到。模板改用字符串字面量。
- 新增 `costScopeIssues()`：逐行扫描每个技能的 `cost` 块，发现引用了该块里没声明的 `skillId` 就让 `inspectFile('skill.js', …)` 直接报错（生成会重试，优化会明确失败，不会把必崩的代码装进游戏）。
- 面板「优化」提交的包从「包选择器的默认值（diy）」改成**记录自己的包**：之前每次优化都会把武将装进 DIY，即使记录属于明月扩展。
- 易错库 **53 条**：新增 `api-cost-scope-skillid`（fatal），并把 `prompt-partial-files` 升级为 fatal、写清这次的真实症状。

### 数据修复（本机）

谋张辽被桩代码覆盖的那一版已按上一版实现恢复，重装进「明月扩展」；DIY 里残留的谋张辽与其文案/拼音/分组一并清掉，DIY 重新变空。

## v1.4.1

### 修复：安装写了源码，游戏却读 dist

构建过的无名杀运行时加载的是 `dist/character/<包名>.js`，而插件只把武将拼进 `apps/core/character/<包名>/`，再打印一句「需要用启动器重建」。结果就是**安装步骤全绿、进游戏一个人都没有**。

- 安装现在会把角色 / 技能 / 文案 / 拼音**同步进 `dist/character/<包名>.js`** 的同名四张表（`characters` / `skills` / `translates` / `pinyins`），改前备份、改后校验，不能编译就整份保持原样；`/install` 多返回 `distSynced`。
- 立绘同时写 `image/character/` 与 `dist/image/character/`——`dist/image` 是独立文件，不是软链。
- `overwrite` 在 dist 侧同样按 id 先删后加，不会出现两条同名定义。
- 顺手修掉两条易错库口径：`install-dist-rebuild` 改成「必须自己同步 dist」，`install-sort-js` 改成「`characterSort` 只决定分组，不决定武将是否存在」（之前把它当成了「列表看不到」的根因）。

### 易错库 52 条

新增 `install-pack-exists`（指定包必须先确认 `character/<包>/character.js` 存在，否则要说明回落 DIY），并把 `install-dist-rebuild` 升为 fatal。

## v1.4.0

### 新增「易错库」，与参考库并列

把这一路真实踩过的坑（报错信息、根因、错误写法、正确写法、自检正则）整理成结构化数据 `library/pitfalls.json`：**10 类 / 51 条**。

| 分类 | 条数 | 典型事故 |
| --- | --- | --- |
| 事件与触发时机 | 9 | `cardsDiscardAfter` 触发时 `event.name` 是 `cardsDiscard`；`getGlobalHistory("cardsDiscard")` 键不存在；`useCardToPlayer` 没有 `event.target`；`damageBegin4` 才是减伤时机 |
| 标记与显示 | 7 | 标记必须由带 `marktext` 的技能持有；标记牌的字来自 `<id>_bg`；`mark: true` 才常显；数量要自己封顶；`addMark(..., false)` 会吞日志 |
| 角色技能表与派生 | 5 | 派生技写进 `character.skills` → 开局自带（狂澜那次真因）；觉醒后 filter 必须失效；`characterSort` 不登记就看不到 |
| 计数与状态 | 6 | 按弃牌堆总量计数必须记基线；逐张去重打在牌上；重算式幂等；觉醒只执行一次 |
| 引擎 API 与字段 | 6 | 没有 `nullifiedTargets`；`cardimage` 必须是卡牌键；`index.js` 键名 `pinyin` 会崩 `loadCharacter` |
| 安装与文件拼接 | 6 | 补逗号、translate 一行一条、覆盖按 id 删旧、改源码要重建 `dist`、浏览器强刷、`sort.js` 登记 |
| 提示词与模型输出 | 4 | 范例不能照抄、输出截断、部分文件沿用上一版、JSON 裸换行 |
| 动画与展示 | 2 | `skillAnimation` 每次触发都播动画；`nopop` 与 `charlotte` |
| 卡牌与静态数据 | 2 | 图片键与卡牌键分离；`_info` / `_bg` 成对 |
| 验证与定位方法 | 4 | 桩对象跑技能、先日志后改码、核对服务器实际文件、先定位假条件 |

接入三处：

- **生成与优化提示词**自动附带「易错清单」：按技能描述与现有代码检索，不压缩时 6 条、压缩时 3 条；命中记入 `analysis.pitfalls`；
- **面板**新增「库」页，参考库与易错库左右并列：参考库点分类看范例，易错库点分类看条目，条目可展开症状 / 根因 / 正误写法 / 自检正则；
- **agent 工具** `noname_forge_pitfalls`：列分类、取条目、按描述或代码检索（代码命中条目自带正则，说明很可能踩了该坑）。

配套：`scripts/build-pitfalls.mjs` 生成并校验（重复 id / 分类不存在 / 正则编译失败直接失败）；`selftest` 断言 ≥40 条、≥8 类、分类计数一致、关键条目可检索；`router-test` 覆盖 `/pitfalls`、`/pitfalls?category=`、`/pitfalls?id=`、`/pitfalls/match`。

## v1.3.0

### 狂澜的「锦囊牌无效」只针对其他人
- `subSkill.null` 的 `filter` 增加判定：`if (!event.player || event.player === player) return false;` —— 体力为一时，**自己的**无中生有 / 桃园结义之类照常结算，只有**其他人**对你使用的锦囊才会被取消。
- 描述同步改成：「当你体力值为一时，**其他人使用的**锦囊牌对你无效」。

### 桩验证
```
别人用锦囊(体力1) → true
自己用锦囊(体力1) → false
别人用延时锦囊    → true
别人用杀          → false
别人用锦囊(体力2) → false
```

### 数据
- 记录 **V2.5**（`20261210020000-v25xun`）。

## v1.2.9

### 狂澜只在「真的要掉血」时扣策
- 触发时机确认：`damageBegin4` 在**出闪之后**（引擎 `sha` 的 `content` 里 `chooseShan()` → 成功就 `setUnhurtResult()`，失败才 `target.damage()`），所以正常流程是「先询问技能 / 出闪 → 判定受到伤害 → 才轮到狂澜」。
- 新增过滤：`Number(event.num) > 0`，本次伤害已经被减到 0 或本来就无效时不再扣策。
- 扣策前写日志：`狂澜：弃置三个「策」，令此伤害-1`，方便核对它到底在什么时候触发。

### 数据
- 记录 **V2.4**（`20261210015000-v24xun`）。

## v1.2.8

### 觉醒动画不再「每次操作都弹」
- 根因：技能对象上的 `skillAnimation: true` 会让引擎在**每次触发**时都播动画（`trySkillAnimate`），而奇策挂了好几个触发点（phaseBegin / phaseEnd / damageEnd / useCardAfter / cardsDiscardAfter），所以一操作就弹。
- 现在把 `skillAnimation` / `animationColor` 从技能对象上删掉，改在**觉醒分支里手动播一次**：
  `player.$skill(lib.translate["dnmvp4b_skill1"] || "奇策", true, "orange", "main")`，外面包 try/catch，失败不影响结算。
- 觉醒后引擎本身也会通过 `disableSkill(skill + "_awake")` 关掉奇策的触发，与 `storage.dnmvp4b_awakened` 形成双保险。

### 数据
- 记录 **V2.3**（`20261210014000-v23xun`）。

## v1.2.7

### 锦囊计数改成逐张事件累加（全场、去重、只认锦囊）
- 触发：`global: ["cardsDiscardAfter", "loseAfter"]`，`lose` 只在「进入弃牌堆」时计数。
- 每张牌用 `card.__dnmvp4b_counted` 打标，**同一张牌经 lose + cardsDiscard 两个事件只算一次**；`get.type(card)` 只接受 `trick` / `delay`，基本牌、装备牌不加。
- 任何人（包括对手）弃锦囊都算，延时锦囊也算。
- 去掉了「按弃牌堆现有张数」的兜底，之前它会因弃牌堆里的历史牌而虚高。

### 觉醒只播一次动画
- `content` 开头 `if (player.storage.dnmvp4b_awakened) return;`，配合 `filter` 双重拦截，觉醒动画不会再反复弹。

### 关于「12 张牌」
- 摸 12 张是**狂澜**的结算（弃掉最后一个「策」时：回满体力 + 摸 12 张），不是觉醒奖励。觉醒本身只有：减一点体力上限 + 获得狂澜。
- 想要「觉醒时也摸 12 张」的话，说一声我加一行。

### 桩验证
```
init → 策 3
弃 1 锦囊 + 1 基本 → 策 4（基本不计）
同牌再走 lose 事件 → 策 4（不重复）
延时锦囊 → 策 5
基本牌两张 → 策 5（不变）
觉醒：第一次 awaken=1，第二次 awaken=0，filter=false
```

### 数据
- 记录 **V2.2**（`20261210013000-v22xun`）。

## v1.2.6

### 真正的原因：角色开局就带着「狂澜」
- 角色技能表一直是 `["dnmvp4b_skill1", "dnmvp4b_skill2", "dnmvp4b_ce"]`——**开局就有狂澜**。于是：
  - 奇策的 `filter` 里那句 `!player.hasSkill("dnmvp4b_skill2")` 开局即为假 → 重算一次都没跑 → 「策」永远是 3；
  - 狂澜开局就生效，第一次受伤就扣掉 3 个「策」→ 触发「弃掉最后一个策：回满血 + 摸 12 张」→ 看着像“直接觉醒/获得 12 张牌”。
- 现在角色开局只带 **奇策 + 策标记**：`skills: ["dnmvp4b_skill1", "dnmvp4b_ce"]`；狂澜通过觉醒 `addSkills` 获得。
- 狂澜再加双保险：`filter` 要求 `player.storage.dnmvp4b_awakened`，没觉醒绝不生效。
- 记录新增 `ids.owned`（角色实际拥有的技能）与 `ids.skills`（要替换的定义）分离，覆盖安装不会把派生技能塞回角色身上。

### 桩验证（用真实 skill.js 跑）
```
init → 策 3, skills: dnmvp4b_skill1,dnmvp4b_ce
开局 filter：奇策 true / 狂澜 false
弃牌堆 2 张锦囊 → 策 5（日志：弃牌堆锦囊 2 张 → 策 ×5）
9 张 + 已受伤 → 策 12 → awaken / loseMaxHp / addSkills dnmvp4b_skill2
觉醒后 filter：奇策 false / 狂澜 true
```

### 数据
- 记录 **V2.1**（`20261210011500-v21xun`）。

## v1.2.5

### 修「没弃牌就觉醒」：加弃牌堆基线
- 上一版按弃牌堆里**已有**的锦囊总数算策。如果武将是在中途（或已有大量弃牌的对局）拿到这套技能，重算一上来就是 12 → 立刻觉醒。这就是你看到的「没锦囊进弃牌堆就觉醒」。
- 现在 `init` 会记下当时的数量 `player.storage.dnmvp4b_base`，之后只算**新增**的锦囊：`策 = min(3 + (现在弃牌堆锦囊 - base), 12)`。中途加入 → base=20 → 仍是 3 策，不会瞬觉。
- 每次重算都会写日志：`奇策：弃牌堆锦囊 N 张 → 策 ×M`，数字对不对一眼可查。

### 觉醒与失效
- 觉醒仍需「已受伤 + 12 策」→ `loseMaxHp()` + `addSkills("dnmvp4b_skill2")` + `storage.dnmvp4b_awakened = true`；
- 觉醒后 `filter` 直接 false，奇策不再给策。

### 桩验证
```
init（弃牌堆 0）→ 策 3，base 0
弃牌堆 3 张锦囊 → 策 6（日志：弃牌堆锦囊 3 张 → 策 ×6）
弃牌堆 9 张 + 已受伤 → 策 12 → awaken / loseMaxHp / addSkills
觉醒后 filter → false
中途加入（弃牌堆已有 20 张）→ base 20 → 策 3
```

### 数据
- 记录 **V2.0**（`20261210005500-v20xun`）。

## v1.2.4

### 找到「策」数量永远是 3 的真正原因
- 上一版用 `game.getGlobalHistory("cardsDiscard")` 数牌。这个引擎的 `_status.globalHistory` 里只有 `cardMove / useCard / changeHp / everything / custom` 五个键，**没有 `cardsDiscard`**，取到的永远是 `undefined` → 数量恒为 3，看起来“不增加”。
- 现在直接数**弃牌堆里实际存在的锦囊牌**：遍历 `ui.discardPile.childNodes`，用 `lib.card[node.name].type` 判断 `trick` / `delay`，`策 = min(3 + 张数, 12)`。重算幂等，触发几次都不会算错。

### 觉醒条件与失效
- 觉醒仍要求「已受伤 + 12 策」，触发后 `loseMaxHp()` 掉体力上限、`addSkills("dnmvp4b_skill2")` 拿到狂澜，并写 `player.storage.dnmvp4b_awakened = true`。
- **觉醒后奇策彻底失效**：`filter` 同时检查 `hasSkill("dnmvp4b_skill2")` 与 `storage.dnmvp4b_awakened`，不再获得新的「策」。
- 之前看到的「摸 12 张」不是觉醒，是狂澜扣掉最后一个「策」时的设计结算（回满血 + 摸 12）。

### 桩验证
- 弃牌堆 4 张锦囊 → `策 = 7`；9 张 → `策 = 12` 并依次执行 `awaken / loseMaxHp / addSkills`；觉醒后 `filter → false`。

### 数据
- 记录 **V1.9**（`20261210004000-v19xun`）。

## v1.2.3

### 「策」不再靠累加，改成按弃牌堆历史重算
- 之前是「有锦囊进弃牌堆就 `addMark(+1)`」，依赖那条触发一定命中；实测在游戏里命中不了，所以数量不动。
- 现在改成**幂等重算**：`奇策` 挂 `global: ["cardsDiscardAfter", "useCardAfter"]` + `player: ["phaseBegin", "phaseEnd", "damageEnd"]`，任一触发都会用 `game.getGlobalHistory("cardsDiscard")` 数一遍弃牌堆里的锦囊牌，把「策」直接设成 `3 + 张数`（封顶 12）。重复触发不会多算，漏一次也会在下个时机自动补齐。
- `init` 依然在角色装载时先给 3 个并打日志；满 12 且已受伤时自动觉醒。
- 桩验证：历史里有 4 张锦囊 → `策 = 7`；再触发一次数值不变。

### 数据
- 记录 **V1.8**（`20261210002500-v18xun`）。

## v1.2.2

### 「策」改成 init 钩子发放，不再依赖任何触发事件
- 之前三「策」写在一个 `global: gameStart / phaseBefore` 的触发里，实测**这条触发根本没进**（没有日志、没有标记），所以一直看不到数字。
- 现在改为技能对象的 `init(player)` 钩子——引擎在**角色技能装载时**必然调用它：直接写 `player.storage.dnmvp4b_ce = 3`、打一条「获得了【策】×3（奇策）」日志、再 `player.markSkill("dnmvp4b_ce")`。带 `player.storage.dnmvp4b_start` 去重，只发一次。
- 「锦囊牌进弃牌堆」的触发保留，并**同时兼容 `cardsDiscard` 与 `cardsDiscardAfter` 两种事件名**（不同版本引擎写法不同）。
- 我直接从运行中的服务器抓了 `http://127.0.0.1:8089/character/diy.js` 校验：里面确实已经包含 `init(player)`、`获得了`、`phaseBefore` 等新代码——所以你那边务必 **Ctrl+F5 强制刷新**（普通刷新可能吃到缓存），再重开一局。

### 数据
- 记录 **V1.7**（`20261210001000-v17xun`）：`diy` 里谋荀攸的最新版本（奇策 / 狂澜 / 策标记），四个记录文件都通过语法检查。

## v1.2.1

### 「策」标记现在真的会显示数量
- 标记牌上的字取自 `lib.translate[<技能id>_bg]`，而 `_bg` 只有在引擎处理 `marktext` 时才会自动生成。现在 translate.js 里同时写死 `dnmvp4b_ce: "策"` 与 `dnmvp4b_ce_bg: "策"`，不再依赖自动推导。
- `addMark` 的第三参数不再传 `false`（那会吞掉日志）：游戏日志里会看到「获得了三个【策】」，加没加上一眼就能确认。
- `mark: true` + `intro.markcount` 封顶 12，武将牌上显示 策1…策12；`addMark` 本身也封顶到 12。

### 「多了一个狂澜」
- 原因：为了让「体力为一时锦囊牌对你无效」生效，之前把 `dnmvp4b_skill2_null` 当成独立技能挂进了角色技能表，技能栏就多出一行。
- 现在收进 `dnmvp4b_skill2.subSkill.null`，引擎自动隐藏，技能栏只留奇策 / 狂澜。

### 生成提示补充
- 标记类技能：`nopop/mark/marktext/intro.markcount` + translate 里写 `<id>` 和 `<id>_bg`，加完标记再 `markSkill`。
- 附加效果一律放 `subSkill`，不要列进 `character.js` 的 skills。

### 顺手修
- 工作区里 3 条旧记录（V1.4/V1.5/V1.6）的 `skill.js`、`translate.js` 存在逗号缺失（历史脚本拼装导致），已按游戏包里现有内容重写，全部通过语法检查；安装逻辑本来会补逗号，所以之前安装没受影响。

## v1.2.0

### 参考库只当参考，不许整段照抄
- 生成提示词新增两条硬规则：①范例只用来学结构和 API，具体逻辑必须按「技能描述」自己写，只有描述几乎一致或只差数值（张数 / 体力 / 次数）时才可直接沿用；②`trigger` 的 `xxxAfter` 只是登记名，`event.name` 没有后缀（`cardsDiscardAfter` → `"cardsDiscard"`、`loseAfter` → `"lose"`），取牌用 `event.getd?.() ?? event.cards`。
- 生成后新增**照抄检测**：把每个技能块与命中的范例做 8 字 shingle 覆盖率比较，≥ 0.72 且技能描述与范例不同 → 判定为照抄，带着原因自动重写一次；仍照抄就写进结果告警（面板与工具输出都能看到）。
- `smellWarnings` 新增两条：`event.name === "xxxAfter"`（永远不成立）、`trigger.nullifiedTargets`（本引擎没有该字段）。

### 修「策」标记不显示数量、锦囊进弃牌堆不涨
- 根因：触发声明写的是 `cardsDiscardAfter`，但引擎里**事件的 `name` 是 `cardsDiscard`**（`After` 只是触发登记名），原 `filter` 拿 `event.name === "cardsDiscardAfter"` 判断，永远为 false；开局三策又只依赖 `phaseBefore`。
- 现在：`global: ["gameStart", "cardsDiscardAfter"]` + `player: ["enterGame", "damageEnd"]`，`filter`/`content` 按真实事件名分支；每次 `addMark` 之后显式 `player.markSkill("dnmvp4b_ce")`；`intro.markcount` 封顶 12（武将牌上显示 策1…策12）；`addMark` 本身也封顶到 12。
- 记 V1.5（`20261209234500-v15xun`）并覆盖安装进 `diy`。逻辑用桩对象跑过：`gameStart` → +3、`cardsDiscard`（2 张锦囊）→ +2、满 12 且受伤 → 觉醒、体力为 1 的锦囊 → `trigger.cancel()`。

## v1.1.9

### 修 谋荀攸 运行时崩溃（`trigger.nullifiedTargets is undefined`）
- 狂澜「锦囊牌对你无效」原来写的是 `trigger.nullifiedTargets.add(player)`，这个引擎根本没有该字段。改用引擎自己的写法：`trigger: { target: "useCardToBefore" }` + `trigger.cancel()`（对照 `zhichi2` 的实现）。
- 拆成独立技能 `dnmvp4b_skill2_null`（`charlotte: true` 隐藏），狂澜觉醒后自动携带，不影响技能栏显示。

### 修「策」标记不显示 / 不增加
- 标记持有技能补上 `mark: true`，标记才会真的画在武将牌上并显示数字。
- 起始三「策」不再只依赖 `phaseBefore`：改挂 `player: "enterGame"` + `global: "phaseBefore"`（`game.phaseNumber === 0`），并用 `player.storage.dnmvp4b_start` 去重，保证开局一定能拿到三枚、且只拿一次。
- 「锦囊牌进弃牌堆」的触发从 `cardsDiscard` 改成引擎里真在用的 `cardsDiscardAfter`，牌在 `event.cards`。

### 生成侧防复发
- `CONVENTIONS` 新增两条硬规则：让牌无效必须 `target: "useCardToBefore"` + `trigger.cancel()`（不要写 `nullifiedTargets`）；标记类效果必须放在带 `nopop/mark/marktext/intro` 的隐藏技能里，用 `addMark/countMark/removeMark` 读写。
- `smellWarnings` 新增两条告警：代码里出现 `nullifiedTargets`；用了 `addMark` 却没有任何 `marktext`（标记不会显示）。

### 游戏数据
- `diy` 的谋荀攸更新到 **V1.4**（记录 `20261209231500-v14xun`，基于 V1.3）：技能为奇策 / 狂澜 / 狂澜·无效 / 策标记，已覆盖安装，V1.2、V1.3 保留可回退。

## v1.1.8

### 输出上限默认取「模型允许的最高」
- 插件不再固定写 16000：先问模型（`llm.resolveModelInfo().defaultMaxTokens`）拿它声明的最大输出，按这个值申请输出预算；问不到才退回插件默认 32000。
- 路由若拒绝这个上限（`max_tokens` 之类报错），自动降到 32000 重试一次，并把结果记进这次运行的说明里。
- `DSH_NONAME_MAX_TOKENS` 仍可强制覆盖。
- `noname_forge_state` 与 `/state` 现在会显示「输出上限：N tokens（模型声明的最大输出 / 插件默认 / 环境变量）」，面板的上下文行也变成 `上下文 ≈ N / 输出上限 M tokens`。
- 当前实测：`deepseek-account/deepseek-flash` 声明 **256000** tokens 输出上限，插件已按这个额度申请。

### 优化会保住「看不见的技能」
- 优化时角色 id、技能 id 一律沿用记录里的原值，不会再被表单重新推导成新 id（否则覆盖安装会变成多一个同名武将）。
- 模型只改部分技能时，上一版里它没写到的技能（例如持有「策」标记的隐藏技能）会被补回 `skill.js`，不再因为「这轮没动它」而消失。
- 记录的 `character.js` 会自动补齐 `skills` 列表，保证隐藏技能也挂在角色身上。

### 装进包后会登记到武将分组
- 新增 `sort.js` 处理：安装时把武将加进该包的 `characterSort`（默认 `<包名>_default` 组）并补上分组名——不加这一步，武将虽然在 `lib.character` 里，但游戏武将列表里看不到。
- 覆盖安装同样会补，已有条目不会重复追加。

## v1.1.7

### 「输出被截断（达到输出上限）」怎么处理
- 优化不再要求模型把五个文件全写一遍：提示词明确说「只输出这一轮真正改过的文件」，没出现的文件沿用上一版。这直接砍掉了大部分输出量。
- 重试真的会变小：第一次被截断后，重试按「去掉参考范例 + 去掉代码注释与空行」重建提示词；最后一次尝试只要求输出 `skill.js`（技能都在这里）。
- 失败信息带上可执行建议：提示勾「压缩上下文」、把「这一轮要修的点」写具体，或（路由允许时）用 `DSH_NONAME_MAX_TOKENS` 调高输出上限（默认 16000）。

### 上下文长度显示 + 主动压缩
- 生成表单底部新增「上下文 ≈ N tokens」和「压缩上下文」开关；优化卡片里同样一行，并显示这一轮会发的提示词大小。
- 压缩做的事：去掉参考范例与写法片段、把现有文件的注释/空行压掉（token 大约少三成，实测荀攸那套 3053 → 2094）。
- 新接口 `POST /context`：Host 用真正会发出去的提示词估算大小，返回总量、system/user 拆分、按文件或按范例的明细、以及 `maxTokens`。

### 修
- `addObjectEntries` 在上一段以字符串 / 数字 / 数组结尾时漏补逗号（覆盖安装 translate.js 会报「追加后无法编译」）。
- 记录里 `translate.js` / `pinyin.js` 最后一条没有尾逗号时，多行拼接会生成非法 JS。

## v1.1.6

### 覆盖旧武将代码
- 优化面板加了一个开关「覆盖旧武将代码（直接覆盖安装）」：勾上后这次优化的结果会直接覆盖安装到所选包（默认 DIY），同 id 的旧武将代码被就地替换，改动前的文件照样备份到 `dsh-noname/backups/<时间>-<包名>-overwrite/`。
- 结果页新增「覆盖安装」按钮，单条记录也能一键覆盖，不必勾优化开关。
- 覆盖的实现：先按记录里的角色 id / 技能 id / 文案键 / 拼音键删掉目标包里的旧条目，再追加新条目，所以每个 id 始终只有一条；不勾覆盖时仍然按「同 id 已存在就报错」处理。
- Agent 工具 `noname_forge_records` 的 `install` / `optimize` 也支持 `overwrite`。

### 修
- `translate.js` / `pinyin.js` 最后一条没有尾逗号时，拼接后会出现 `Unexpected identifier`（多行追加/覆盖时报「追加后无法编译」）：现在读取记录时会补齐逗号，拼接时也会按最后一个有效字符补逗号。
- `addObjectEntries` 原来只在上一段以 `}` 结尾时补逗号，遇到字符串、数字、数组结尾会漏。

### 游戏数据（顺带）
- `diy` 里谋荀攸的「策」改为标记：独立隐藏技能 `dnmvp4b_ce` 持有 `marktext` / `intro`，奇策与狂澜读写同一枚标记，觉醒后标记不丢。
- 用覆盖安装把新版谋荀攸写回 `diy`，并保存为记录 V1.2（V1.0 → V1.1 → V1.2 可逐版回退）。

## v1.1.5

### 只往已有的包里加，默认 DIY
- 「添加到包」下拉只列游戏侧边栏里**已经有的**包，默认 `diy`（DIY）；去掉了「新建包…」和自定义包名输入。
- 安装改成**只追加**：把武将写进选中包的 `character.js / skill.js / translate.js / pinyin.js`，不动 `game/package.js`，也不会再建 `apps/core/character/<新包>/` 这种目录（多出来的包会在游戏侧边栏多一栏）。
- 选中的包在源码里不存在时落回 `diy`，并在安装步骤里说明；连 `diy` 都没有才报错。同一个角色 id 已存在时直接报错而不是重复追加。
- 自动安装（生成后自动装）走同一条路，默认落进 DIY。

### 参考库
- 仍是完整版：26 个包、5885 条技能定义、5388 条带描述；面板不再提供「重建参考库」（1.1.4 已移除），参考库随包分发。

## v1.1.4

### 修「游戏直接起不来」（`loadCharacter` 崩溃）
- 根因：装进游戏的包里 `index.js` 返回的键写成了 `pinyin`（单数），而引擎 `init/loading.ts` 的 `loadCharacter` 会按返回对象的每个键去 `lib` 里找同名表（`Character`/`Skill`/`Translate`/`Pinyins`…）。`lib.pinyin` 不存在 → `lib[key][key2] == null` 直接抛异常，整个游戏卡在 `加载内容失败`。
- `index.js` 现在会被检查并按引擎键名自动改正（`pinyin → pinyins`、`characters → character`、`skills → skill`、`translates → translate`），改过的文件会在结果里注明；仍有引擎不认识的键会拦住并说明原因，不再写进游戏。
- 安装时（覆盖或追加）也会检查目标包 `index.js` 的键名并就地改正，备份照旧。
- `translate.js` 缺武将名、`pinyin.js` 是 `"名字": []`、角色没把已生成的技能挂到 `skills` 上，这三类「能过校验但游戏里看不到 / 搜不到」的问题现在会被兜住：检查阶段拦下，安装阶段自动补齐。

### 新增两个自检脚本
- `node scripts/packkeys-check.mjs [源码目录…]`：扫所有武将包（`apps/core/character/*/index.js` 与 `dist/character/*.js`），报出 `loadCharacter` 会崩的键名。
- `node scripts/boot-smoke.mjs [dist 目录]`：把 `dist/character/*.js` 用桩 `noname` 跑一遍，按 `loadCharacter` 的逻辑合并进 `lib`，再用真实数据交叉检查武将名、技能、拼音；有问题直接非 0 退出。

### 参考库
- 参考库恢复为完整版：扫描 `原版无名杀\noname`（26 个包、5885 条技能定义、5388 条带描述），16 类别 ×10 范例、40 子类 ×5、60 行时机矩阵、2000 段缓存代码、35 段公共写法。
- 移除面板上的「重建参考库」按钮与对应接口：参考库随包分发，生成时不需要本机源码目录。`scripts/build-library.mjs` 一并删除。
- `scripts/selftest.mjs` 的索引规模断言改成 `>= 5000`，与实际引擎技能数量对齐。

## v1.1.3

### 修「生成完游戏里看不到」
- **技能描述带换行时 `translate.js` 会生成 `Unterminated string constant`**，整包构建直接失败（`pnpm build` 报错、`dist` 里没有新武将）。现在描述、技能名、称号统一按 JS 字符串转义（`\n` `\t` `\"` `\\`）。
- `inspectFile` 增加「能否解析」门槛：括号平衡但语法错的文件（例如少了逗号、字符串里带裸换行）不再被接受，模型返回的文件同样拦下。
- 安装步骤会检查 `dist/character/<包名>.js`：如果游戏跑的是构建产物、里面还没有这个武将，会明确提示用启动器 `[2]`/`[3]` 重建，或改用 `[1]` 开发模式。

### 修「侧边栏版本没更新」
- 面板显示的版本号原来在模块加载时读一次，链接目录升级后进程仍报旧值；改为按 `package.json` 的 mtime 懒读，升级后立刻显示新版本。

## v1.1.2

### 生成后能真的在游戏里找到
- 新增「添加到包」下拉：自动读取无名杀源码里的武将包（标题 / id / 角色数），**默认 DIY**，也可以选其它已有包或新建包。
- 装进已有包时不再覆盖整包，而是把角色、技能、文案、拼音**追加到该包自己的文件里**，并先备份到 `dsh-noname/backups/<时间>-<包名>/`。
- 追加后会检查括号平衡，并用编译校验兜底：少了逗号这类「括号正确但语法错」的情况会被拦下并自动还原。
- 安装结果会提示：需要刷新/重开游戏，并在「菜单 → 武将」里确认该包已开启。

### 修
- 生成时写进 `character.js` 的逗号与缩进：多技能追加时补上条目分隔符，缩进不再叠加。
- `extractTopLevelEntry` 现在也认空格缩进的技能（模型偶尔用两空格）。
- 生成失败的三种原因分开报告：`输出被截断` / `空回复` / `校验失败（哪个文件、什么问题）`；重试时自动缩小提示词，并把原始回复存到 `dsh-noname/last-reply.txt`。

## v1.1.1

### 拼音留空由 AI 自动补全
- 表单不填拼音时，生成前会先让模型识别人名读音（姓氏多音字按姓氏读法，如 单 shan / 曾 zeng / 解 xie / 查 zha / 区 ou），结果缓存到 `dsh-noname/pinyin-cache.json`。
- 角色 id 因此变成可读的 `包名_拼音`（例如 `qingdeng_qingdengke`），`pinyin.js` 也不再是占位。
- 识别失败时仍退回哈希 id，并保留「未填写拼音」的提示。

### 模型回复容错（修「模型输出无法通过校验」）
- 修复两类最常见的坏 JSON：字符串里的裸换行/制表符、尾逗号。
- 模型忽略 JSON 指令、改用分文件代码块时，也能按 `character.js / skill.js / …` 的围栏抓取。
- 回复里混了解释文字时，从正文中提取第一个完整 JSON 对象。
- 失败时告警写清「哪个文件、什么问题」，并把原始回复存到 `dsh-noname/last-reply.txt` 便于复查；日志里同样记录。

### 源码目录探测
- 支持 `<项目>/noname` 这种嵌套布局（如 `明月杀\noname`、`原版无名杀\noname`），并优先选已构建（带 `dist`）的那份。
- 显式传入的目录就是搜索范围，不再回落到进程工作目录，避免误认到无关的 checkout。

### 其它
- 角色表里 `names` 写成数组时给出告警（引擎要的是 `姓|名` 字符串）。
- 生成进度新增「正在识别拼音」阶段。

## v1.1.0

### 参考库 v2（细分三层）
- 扫描 27 个武将包、5887 个技能，产物 8.06 MB，构建约 4 秒、结果确定。
- **16 个类别**（新增「普通技」），每类 10 个带源码范例。
- **40 个细分标签**：效果 20（摸牌 / 弃牌 / 伤害 / 获得牌 / 视为使用 / 判定 / 标记 / 加技能 …）、时机 13（受伤后 / 用牌后 / 准备阶段 / 结束阶段 / 濒死 …）、结构 7（子技能 / 团队光环 / 多选项 / 代价+效果 …）。
- **60 行时机矩阵**：某时机下常见效果分布 + 代表写法。
- 缓存 **2000 段**真实源码与 **35 段**公共写法；源码目录不可用时也能取到引擎原文。
- 匹配改为「类别 + 标签 + 描述相似度」，支持按标签、按时机单独查范例。

### 界面
- 名称 / 前缀 / 拼音 / 包名 合并为一行四列；输入框长度减半。
- 技能种类改为下拉：默认「普通技」，展开可多选其余 15 种，每项显示参考库技能数。
- 「主公技载体」开关移除，改由「主公技」类别驱动，且每个武将最多一个主公技。
- 底部操作条：`生成武将`（大号）+ `生成后自动安装`（胶囊开关）+ `清空表单`。
- 立绘取景框缩到 210×280；缩放/旋转只能用滑块拖动，取消滚轮缩放。
- 头部显示插件版本与参考库规模，不再显示生成时间。

### 功能
- **版本迭代与回退**：历史/收藏里的武将可「优化」，模型在现有代码上修 bug 与逻辑，生成带 `V1.x` 的新记录，旧版保留；版本号只存在于面板，不写进生成文件。30 条上限只统计首版，并保护仍有版本的血脉。
- **后台任务**：生成与优化在 Host 侧运行，切页、收起面板、刷新都不中断，回来自动接上进度；可显式取消。
- **草稿**：生成成功后自动清空；半填表单与裁好的立绘自动保存，下次打开恢复。
- **模型切换与用量**：可为插件单独选模型；显示累计 token、缓存命中率与生成次数。
- **无名杀目录**：选中工作区时自动探测源码目录，也可手动「选择目录」；支持「生成后自动安装」并登记 `game/package.js`。
- **agent 工具**：`noname_forge_state` / `noname_forge_library` / `noname_forge_generate` / `noname_forge_records`（含 `optimize`）。

### 修复
- `api()` 带 body 的请求此前按 GET 发送，导致「删除记录」「打开文件夹」直接抛 `Request with GET/HEAD method cannot have body`。
- 取消生成只断开前端请求、Host 仍会落盘并提示「已取消」。
- 制作中的记录在面板里没有列表入口，草稿不可达。
- 自定义性别被静默降级；取消收藏会把草稿顶进历史记录并占用 30 条配额。
