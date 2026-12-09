# 无名杀技能参考库 · 人读摘要（v2 细分版）

> 由 `scripts/build-library.mjs` 扫描 `D:\deepseek project\无名杀\noname` 自动生成（2026-12-09T07:01:04.255Z）。
> 27 个包 / 66 个技能文件 / 5887 条技能定义，其中 5390 条有 `_info` 描述；机器可读版本见 `library/reference.json`（v2，16 类 / 40 个细分标签 / 时机矩阵 60 行 / 源码 2000 条 / 片段 35 段 / 索引 5887 条）。
> 本文件里的每个数字都取自同一份 JSON，重跑脚本会同步刷新。

## 一、分类目录（16 类）

| 类别 | id | kind | 数量 | 一句话 | 典型范例 |
| --- | --- | --- | ---: | --- | --- |
| 普通技 | `normal` | default | 4241 | 普通技 = 没有官方标记，靠 trigger/enable 决定结构。描述里不写「锁定技／限定技／觉醒技」这类前缀，代码里照样可能是触发技或主动技；引擎不特殊处理，所有限制都靠自己写 filter/content。 | 救陷(dcctjiuxian)、风影(dcfengying)、示烈(dcshilie) |
| 锁定技 | `lock` | marker | 2295 | 描述含「锁定技」或 forced:true 且没有 enable/usable 的选择入口；效果强制生效，玩家不能选择是否发动，只能被动承受。做「这个人一定会这样做」的性格化技能时首选。 | 豹变(baobian)、佛宗(dcfozong)、融火(dcsbronghuo) |
| 主公技 | `zhu` | marker | 109 | 描述含「主公技」或 zhuSkill:true；只有该角色的主公身份才完整生效，通常让同势力角色响应，形成「主公—臣子」的配合。 | 拒谏(dcjujian)、天承(dcsbtiancheng)、豪首(starhaoshou) |
| 觉醒技 | `awake` | marker | 119 | 描述含「觉醒技」或代码带 juexingji:true（旧写法为 init + mark + skillAnimation）；条件满足时一次性永久变身（加体力上限、换技能、加技能）。 | 谋逞(moucheng)、背水(beishui)、仇决(choujue) |
| 限定技 | `limited` | marker | 346 | 描述含「限定技」或代码带 limited:true（旧写法为 mark + usable 且不可重置）；一局只能发动有限次（多为 1 次），威力大、时机要自己把握。 | 诏缚(xinzhaofu)、砥贤(dcdixian)、许身(xinfu_xushen) |
| 转换技 | `convert` | marker | 79 | 描述含「转换技」或代码带 zhuanhuanji:true（旧写法为 toggle 状态切换）；同一个技能有两个面（阳/阴），每次发动后在两面之间切换，写法上就是读状态再翻转。 | 奋钺(olfenyue)、成略(nzry_chenglve)、审时(nzry_shenshi) |
| 使命技 | `mission` | marker | 24 | 描述含「使命技」或代码带 dutySkill:true；技能分「使命」与「结局」两段，达成条件走成功分支、失败条件走失败分支，通常伴随换技能。 | 焚心(twfenxin)、秘备(twmibei)、威命(mbweiming) |
| 隐匿技 | `hidden` | marker | 17 | 描述含「隐匿技」或 hiddenSkill / isUnseen；技能在暗置（未亮将）时以另一套规则运作，亮将后失效或转化。 | 避召(nsbizhao)、高陵(gaoling)、韬隐(taoyin) |
| 阵法技 | `formation` | marker | 308 | 描述含「阵法技」，或在代码里用 formation / frequent 表达的阵法类频繁触发；围绕站位、攻击范围、相邻关系做持续效果。源码里这类技能多以 frequent:true 的频繁触发实现。 | 祈禳(qirang)、潜袭(reqianxi)、华衣(dchuayi) |
| 持恒技 | `persist` | marker | 73 | 描述含「持恒技」或 persistSkill / equipSkill 常驻；技能一旦获得就长期存在，不随回合或阶段消失，典型是装备技。 | 无回(lxwuhui)、决进(lxjuejin)、蘸金(olzhanjin) |
| 衍生技 | `derivation` | marker | 400 | 描述含「衍生技」或有 derivation 字段；由主技能派生出来的子技能，玩家不能直接获得，只在特定条件下临时挂上。 | 许身(xinfu_xushen)、奋恚(dcfenhui)、肃身(dcsbsushen) |
| 触发技 | `trigger` | mechanic | 4710 | 有 trigger 字段：监听某个时机（phaseZhunbeiBegin / damageEnd / useCard …）后决定是否发动。数量最多的一类，几乎所有武将都至少有一个。 | 悲歌(beige)、备战(beizhan)、蚕食(bmcanshi) |
| 主动技 | `active` | mechanic | 1513 | 有 enable 字段：玩家主动点击发动，常见 enable:'phaseUse'（出牌阶段）、'chooseToUse'（当作使用牌）、'chooseToRespond'（当作打出牌）。 | 精械(xinfu_jingxie)、救陷(dcctjiuxian)、砥贤(dcdixian) |
| 阶段技 | `phase` | mechanic | 743 | enable:'phaseUse' 且带 usable 计数：出牌阶段限一次/每回合一次的标准写法，是无名杀里最常见的主动技形态。 | 救陷(dcctjiuxian)、极威(dcjiwei)、示烈(dcshilie) |
| 全局技 | `global` | mechanic | 1850 | 技能不属于某个角色，而是对任意角色的同一时机生效（如任意角色受伤后、任意回合结束后）。引擎里没有 `global: true` 这个字段，全局技一律用 `trigger: { global: "..." }` 表达，本库按后者统计。 | 悲歌(beige)、兵祸(binghuo)、承诏(chengzhao) |
| 装备技 | `equip` | mechanic | 69 | 有 equipSkill:true：技能绑定在装备牌上，装备在场上时才生效，离场即失效。 | 蘸金(olzhanjin)、冲应神符(gx_chongyingshenfu)、水波剑(pyzhuren_club) |

说明：`marker` 类（lock/zhu/awake/limited/convert/mission/hidden/formation/persist/derivation）按官方描述标记或对应代码字段判定；`mechanic` 类（trigger/active/phase/global/equip）按代码结构归纳；`default` 类（normal）是面板默认项，表示描述里没有官方标记。
一个技能可同时属于多个类别，因此各类别数量之和 ≥ 技能总数；`index` 中只命中 `normal`、没有任何结构或官方标记的展示型技能 86 条。

## 二、细分标签（effect / trigger / structure）

| 标签 | id | kind | 数量 | 什么时候用它 |
| --- | --- | --- | ---: | --- |
| 摸牌 | `draw` | effect | 1782 | 要补手牌、放大摸牌收益就写 player.draw；它是资源型技能最常用的入口，也能一次摸多张。 |
| 弃牌 | `discard` | effect | 1067 | 要削对手手牌/装备，或让发动者付出弃牌代价，用 chooseToDiscard（自己）/ discardPlayerCard（别人）。 |
| 造成伤害 | `damage` | effect | 455 | 要直接扣血就走 player.damage；带属性/来源的伤害必须传 nature 与 cards，否则后续加成与传导会算错。 |
| 回复体力 | `recover` | effect | 520 | 救人、续航用 player.recover；记得在 filter 里挡住已满体力的目标，避免白发动。 |
| 失去体力 | `loseHp` | effect | 434 | 做代价或纯负面用 loseHp（不可闪避、不走伤害结算），与 damage 的语义完全不同。 |
| 获得牌 | `gain` | effect | 1129 | 把牌拿到手（含从弃牌堆、他人区域）用 gain/gainPlayerCard，和「摸牌」的触发链不一样。 |
| 视为使用 | `useCard` | effect | 818 | 要让技能「当作使用一张牌」，用 viewAs + enable:'chooseToUse'，或在结算里直接 .useCard。 |
| 判定 | `judge` | effect | 177 | 需要用判定牌做随机结果时写 player.judge，并把判定牌与结果一起带进后续分支。 |
| 标记 | `mark` | effect | 1143 | 要记账（层数/次数/一次性）用 addMark/setMark，配 mark:true 才会显示在武将牌上。 |
| 翻面 | `flip` | effect | 111 | 翻面（跳过下个回合）用 player.turnOver()，多半和强制/负面效果搭配。 |
| 横置 | `link` | effect | 66 | 铁索连环的横置/重置用 player.link()，注意之后属性伤害会沿横置链传导。 |
| 拼点 | `pindian` | effect | 134 | 拼点用 chooseToCompare（旧文档叫 pindian），赢/没赢在 result 的 winner 里分支。 |
| 移动牌 | `moveCard` | effect | 372 | 把牌在区域间搬运用 give/moveCard；注意目标区域与可见性（give 会让对方知道你给了什么）。 |
| 改体力上限 | `changeMaxHp` | effect | 276 | 觉醒/变身常改上限：gainMaxHp、loseMaxHp，注意体力与上限要同步处理（否则出现 0/0 的怪状态）。 |
| 获得技能 | `addSkill` | effect | 1823 | 临时/永久能力用 addSkill、addTempSkill；必须给失效时机，否则会残留成幽灵技能。 |
| 失去技能 | `loseSkill` | effect | 520 | 变身、失效、结算完收回技能用 removeSkill，配合 mark 防止重复调用。 |
| 额外回合 | `extraTurn` | effect | 62 | 额外回合/插入阶段用 insertPhase 或 gainNextTurn；它改的是回合序列，注意与回合开始事件的连锁。 |
| 重铸 | `recast` | effect | 87 | 重铸（弃一张换一张，不进入弃牌堆触发）用 recast，多与装备/牌堆检索搭配。 |
| 检索牌堆 | `searchDeck` | effect | 321 | 从牌堆找特定牌用 get.cardPile（找不到返回 undefined，必须判空），凭空造牌用 game.createCard。 |
| 交换手牌 | `exchange` | effect | 40 | 交换手牌/装备用 swapHandcards、swapEquip；交换会同时改变两边的牌区，触发顺序要留意。 |
| 受伤后 | `damageEnd` | trigger | 438 | 「当你受到伤害后」是最常见的防御触发点，用 damageEnd 才能拿到最终伤害值。 |
| 造成伤害后 | `damageSource` | trigger | 268 | 「你造成伤害后」用 source: 'damageSource'，注意属性伤害与铁索传导也会走到这里。 |
| 用牌后 | `useCardAfter` | trigger | 360 | 「你使用牌后」用 useCardAfter；此时牌已结算完，适合追加效果。 |
| 成为目标时 | `useCardToTargeted` | trigger | 236 | 「当你成为牌的目标时」用 useCardToTargeted，可改判、取消目标或提前给牌。 |
| 准备阶段开始 | `phaseZhunbeiBegin` | trigger | 405 | 准备阶段开始时做资源积累、持续伤害或状态检查，是回合内第一枪。 |
| 结束阶段开始 | `phaseJieshuBegin` | trigger | 430 | 结束阶段开始时做收尾：弃牌、给牌、结算本回合的账。 |
| 出牌阶段开始 | `phaseUseBegin` | trigger | 291 | 出牌阶段开始时给一次性增益/限制，例如本阶段杀无距离限制。 |
| 失去牌后 | `loseAfter` | trigger | 387 | 「当你失去牌后」用 loseAfter，注意区分弃置/被拿/使用，靠 trigger.type 判断。 |
| 获得牌后 | `gainAfter` | trigger | 288 | 「当你获得牌后」用 gainAfter，可做二次转化或记录花色。 |
| 判定后 | `judgeEnd` | trigger | 41 | 「判定后」改写判定结果或按花色结算，是判定流的第二段。 |
| 濒死与死亡 | `dying` | trigger | 349 | 濒死/死亡时触发（dying、dyingAfter、die），做救援、遗言、亡语与离场结算。 |
| 轮次开始 | `roundStart` | trigger | 97 | 每轮开始（roundStart）结算的全局节奏技能，用来刷新「每轮限一次」的资源。 |
| 登场 | `enterGame` | trigger | 226 | 登场/换将时（enterGame）初始化标记、给初始牌，属于一次性开局钩子。 |
| 分阶段结算 | `multiStage` | structure | 235 | 一次发动要分几步、每一步都要重新问一次目标或选择时，用 `.step()` 链式分段（或 step 计数），别把 content 写成一大坨。 |
| 连锁触发 | `chain` | structure | 90 | 技能再触发技能（useSkill/_trigger）时要防递归、理清结算顺序，否则容易死循环或重复结算。 |
| 子技能 | `subSkill` | structure | 2190 | 主技能挂 subSkill：装备、变身、临时能力都用它，技能随来源进出自动挂载/卸载。 |
| 团队光环 | `teamAura` | structure | 784 | 对同势力或整队持续生效要写 global 触发 + group/座位过滤，作用域必须显式写死。 |
| 多选项 | `choice` | structure | 1394 | 「选择一项」用 chooseControl / chooseButton / chooseBool，选项文案与 AI 排序都要写。 |
| 代价+效果 | `costThenContent` | structure | 1337 | 有代价的触发技一律拆 cost（做选择）与 content（出结果），中间用 event.result 传参。 |
| 计数记录 | `storageCounter` | structure | 468 | 要跨回合累计（层数/次数/进度）用 storage 或 mark；读写要成对，清理时机要写清楚。 |

`effect` = 效果动词（写「做什么」），`trigger` = 触发时机（写「什么时候」），`structure` = 代码结构（写「怎么组织」）。同一个技能可命中多个标签，`index[].tags` 就是这份标签表里的 id 数组。

## 三、时机矩阵摘录（event × effect）

| 时机 | event | 技能数 | 高频效果（top 6） |
| --- | --- | ---: | --- |
| 受到伤害后 | `damageEnd` | 438 | draw(186)、addSkill(135)、mark(117)、discard(99)、gain(88)、recover(55) |
| 使用牌时 | `useCard` | 431 | addSkill(204)、draw(197)、mark(130)、discard(87)、loseSkill(85)、gain(84) |
| 结束阶段开始时 | `phaseJieshuBegin` | 430 | draw(171)、addSkill(134)、discard(94)、gain(86)、mark(71)、useCard(52) |
| 准备阶段开始时 | `phaseZhunbeiBegin` | 405 | draw(134)、addSkill(127)、gain(83)、mark(80)、discard(73)、changeMaxHp(66) |
| 失去牌后（异步） | `loseAsyncAfter` | 369 | draw(153)、addSkill(143)、gain(108)、mark(81)、discard(61)、loseSkill(51) |
| 使用牌后 | `useCardAfter` | 360 | addSkill(195)、draw(141)、mark(104)、useCard(102)、gain(101)、loseSkill(72) |
| 失去牌后 | `loseAfter` | 300 | draw(126)、addSkill(121)、gain(100)、mark(63)、discard(56)、loseSkill(38) |
| 出牌阶段开始时 | `phaseUseBegin` | 291 | addSkill(172)、draw(97)、gain(81)、mark(79)、discard(65)、useCard(45) |
| 获得牌后 | `gainAfter` | 288 | draw(137)、addSkill(113)、gain(67)、mark(66)、discard(52)、loseSkill(35) |
| 造成伤害后 | `damageSource` | 268 | addSkill(122)、draw(115)、mark(68)、gain(58)、discard(54)、useCard(49) |
| 阶段结束时 | `phaseEnd` | 263 | addSkill(117)、draw(96)、mark(76)、loseSkill(67)、gain(59)、discard(44) |
| 回合开始前 | `phaseBefore` | 242 | mark(87)、addSkill(85)、draw(66)、gain(62)、searchDeck(57)、discard(30) |
| 登场时 | `enterGame` | 226 | mark(81)、addSkill(78)、draw(64)、gain(62)、searchDeck(57)、discard(29) |
| 指定目标后 | `useCardToPlayered` | 220 | addSkill(93)、draw(82)、discard(65)、gain(39)、mark(31)、loseSkill(25) |
| 装备后 | `equipAfter` | 210 | draw(106)、addSkill(89)、gain(54)、mark(46)、discard(43)、searchDeck(31) |
| 回合开始时 | `phaseBegin` | 185 | addSkill(82)、draw(67)、mark(60)、gain(40)、loseSkill(36)、discard(31) |
| 伤害结算前 | `damageBegin1` | 184 | addSkill(91)、mark(58)、draw(45)、discard(36)、loseSkill(33)、gain(29) |
| 牌加入扩展包后 | `addToExpansionAfter` | 175 | draw(93)、addSkill(70)、gain(39)、discard(36)、mark(36)、searchDeck(24) |

完整矩阵共 60 行，见 `reference.json → matrix`；每行含 3 个范例（skill / pack）。

## 四、每类制作要点

### 普通技（`normal`，4241 条）

- 先定结构再写文案：有 trigger 就是触发技、有 enable 就是主动技；官方标记只影响面板分类，不改变引擎行为。
- 没有标记就不会被特殊处理（不 forced、不会一次耗尽、不会被折叠），发动条件、次数上限、失效时机都要自己写。
- 描述开头别写「锁定技，…」这类字样：一旦带官方标记就会被判成带标记类别，Host 会把它从 normal 里剔掉。
- 普通技是兜底类，与 trigger／active／phase／global／equip 同时命中时以那些结构类别为准，normal 只做统计与面板默认项。
- 关键字段：`无官方标记前缀` · `trigger / enable 决定结构` · `filter + cost + content` · `normal 与结构类共存时被剔除`

### 锁定技（`lock`，2295 条）

- 锁定技没有「你可以」，所以不要写 cost 里的可取消选择，直接 content 生效即可。
- 把限制写成 filter（何时生效），把结果写成 content（生效什么），不要在一个函数里混着判断。
- 负面锁定技要有补偿：用 mark 记录代价，或让队友/目标获得收益，避免纯亏。
- 注意 forced:true 与全局技的搭配：global 锁定的触发点会对所有角色的同一时机生效，务必在 filter 里区分 event.player。
- 关键字段：`forced: true` · `trigger: { player: "phaseJieshuBegin" }` · `filter(event, player) 返回布尔` · `async content(event, trigger, player)` · `无 cost / 无 usable`

### 主公技（`zhu`，109 条）

- zhuSkill:true 只是标记，真正的强度控制在 filter 里的势力判断（player.group === "qun"）。
- 经典套路是「询问同势力角色是否打出一张牌」，用 chooseToRespond 加 ai 值排序。
- 主公技最好有非主公身份的弱化版本，避免整包强度只挂在主公身上。
- 用 logTarget 记录响应者，回放与录像里能看清谁响应了。
- 关键字段：`zhuSkill: true` · `filter 里用 player.group / target.group 限定势力` · `chooseToRespond({ prompt, filterCard })` · `logTarget: "player"` · `content 里用 event.result 取响应结果`

### 觉醒技（`awake`，119 条）

- 觉醒技 = 触发技 + juexingji:true + init（加技能/改上限）+ skillAnimation（演出），mark 只用于记录已觉醒。
- 用 player.awakenSkill(event.name) / storage 记录已觉醒，init 里 addSkill 后立刻刷新界面。
- 觉醒条件要能被玩家主动推进（掉血、弃牌、存活轮数），否则容易永远不亮。
- 觉醒后旧技能通常要 removeSkill，或写成 subSkill 用 enable 开关。
- 关键字段：`juexingji: true` · `init(player, skill) { player.addSkill(...) }` · `skillAnimation: true` · `player.awakenSkill(event.name)` · `player.loseMaxHp / addSkills`

### 限定技（`limited`，346 条）

- 限定技的「一次性」靠 limited:true（或旧写的 mark:true + usable）保证，发动后引擎会记录已用尽。
- 把「是否已发动」写进 filter，避免玩家在已发动状态下还能点。
- 限定技通常配 skillAnimation 做演出，并在 translate 的 _info 里写清「限一次」。
- 数值可以激进：一次清场、一次群体回复，但要有明确的发动时机限制（回合内/濒死时）。
- 关键字段：`mark: true` · `usable: 1` · `limited: true` · `player.markSkill / unmarkSkill` · `skillAnimation: true`

### 转换技（`convert`，79 条）

- 状态用 player.storage 或 mark 存一个 1/2，content 里读它决定走哪条分支，最后用 changeZhuanhuanji 翻面。
- 两个面的强度要对等，否则玩家只会用强的那一面（或故意不发动来锁面）。
- 用 get.prompt2 或 intro.content 让技能显示当前面，玩家才知道现在是什么状态。
- 翻转后要 markSkill/updateMark 刷新界面，否则 UI 与实际状态不一致。
- 关键字段：`zhuanhuanji: true` · `changeZhuanhuanji(player, skill)` · `player.storage[id] 存 1/2` · `marktext 显示当前面` · `get.prompt2 动态提示`

### 使命技（`mission`，24 条）

- 使命技要有两个明确的判定点：成功条件与失败条件，都用 trigger + filter 写清楚。
- 成功/失败分支各自 init 或 addSkill，把「结局技能」写成 subSkill 或衍生技（derivation）。
- 失败分支不要做成纯惩罚，给一个次优结局，否则玩家体验是「不敢用技能」。
- 使命技的 _info 要写清成败条件，玩家否则根本不知道自己在完成什么。
- 关键字段：`dutySkill: true` · `mark: true 记录阶段` · `trigger 里判定成功/失败` · `derivation 声明衍生技` · `player.addSkill / removeSkill`

### 隐匿技（`hidden`，17 条）

- 隐匿技靠 player.isUnseen() / hasHiddenSkill 判断当前是否暗置，两套逻辑写在一个 content 里分支。
- 暗置期给隐蔽收益（看牌、偷牌），亮将后给公开收益，形成节奏差。
- 注意与 character.js 的 isUnseen 字段配合，角色本身要标暗置。
- translate 里要写 _info，否则技能在列表里不可见（lib.filter.skillDisabled）。
- 关键字段：`player.isUnseen(0) / isUnseen(2)` · `hiddenSkill: true` · `character.js 的 isUnseen` · `trigger + filter 分支` · `mark: true 记录已亮将`

### 阵法技（`formation`，308 条）

- 阵法类技能要围绕「位置」写：get.distance、next/previous、player.getNext() 决定谁吃到效果。
- 频繁触发（frequent:true）适合做小额度、可重复的阵法收益，别给一次性大爆发。
- 效果作用域要显式：game.filterPlayer() 里再按距离/座位过滤，别默认全场。
- 阵法技最好有「破阵」反制口子（如目标离开范围即失效），否则会变成静态数值。
- 关键字段：`frequent: true` · `formation: true（若版本支持）` · `get.distance(player, target)` · `player.getNext() / next` · `game.filterPlayer(...)`

### 持恒技（`persist`，73 条）

- 常驻效果优先用 equipSkill:true 或 subSkill 挂在装备/标记上，避免反复 addSkill/removeSkill。
- 持恒技的 filter 要能处理「技能在但条件不满足」的静默情况，不要报错。
- 用 marktext 或 mark 让玩家看到当前常驻状态。
- 移除条件要写清楚（装备离场、标记清空），否则会残留成幽灵技能。
- 关键字段：`equipSkill: true` · `persistSkill: true` · `marktext 描述状态` · `player.hasSkill 判断` · `onremove / removeSkill 清理`

### 衍生技（`derivation`，400 条）

- 衍生技用 derivation 声明来源，UI 会把它折叠在主技能下面，不要单独写进角色 skills。
- 临时挂载用 player.addTempSkill(id, "phaseUse") 并指定失效时机。
- 衍生技的 id 建议 `<主技能id>_<用途>`，方便排查与 translate 对应。
- 衍生技也要写 _info，否则在技能详情里显示为空。
- 关键字段：`derivation: "主技能id"` · `player.addTempSkill(id, event)` · `subSkill 内定义` · `translate 里同步 _info` · `removeSkill 清理`

### 触发技（`trigger`，4710 条）

- 三段式：trigger 定时机、cost 做选择、content 出结果。cost 里用 event.result 传参给 content。
- 时机要挑准：Begin 早于结算，End 晚于结算；damageEnd 才能拿到最终伤害值。
- filter 尽量只做布尔判断，把开销大的计算（get.attitude、get.damageEffect）放进 cost 的 set 里缓存。
- 多个时机用数组：trigger: { player: ["phaseZhunbeiBegin", "damageEnd"] }。
- 关键字段：`trigger: { player: "damageEnd" }` · `async cost(event, trigger, player) { event.result = ... }` · `async content(event, trigger, player)` · `filter(event, player)` · `forced: true 表示不可取消`

### 主动技（`active`，1513 条）

- 主动技的最小骨架是 enable + usable + filter + async content，四件套缺一不可用。
- chooseToUse/chooseToRespond 类要写 viewAs 或 filterCard，让引擎知道这张「虚拟牌」长什么样。
- content 里第一件事通常是 player.logSkill(id)（或由 logTarget 代劳），否则没有技能语音与日志。
- ai: { order, result } 决定 AI 什么时候用，不写 AI 就基本不会主动发动。
- 关键字段：`enable: "phaseUse"` · `usable: 1` · `filter(event, player)` · `async content(event, trigger, player)` · `ai: { order: 1, result: { player: 1 } }`

### 阶段技（`phase`，743 条）

- 「出牌阶段限一次」= enable:'phaseUse' + usable:1；「每回合限一次」要在 filter 里再加回合判断。
- usable 计数在回合结束时由引擎重置，需要跨回合累计就用 mark 自己记。
- filter 里同时判断资源与目标合法性，避免玩家点开后发现「没有合法目标」。
- prompt/prompt2 决定按钮文案，写清代价与收益，AI 与玩家都靠它判断。
- 关键字段：`enable: "phaseUse"` · `usable: 1` · `filter 判断 countCards / hasUseTarget` · `prompt2 按钮文案` · `content 里 await player.chooseToDiscard(...).forResult()`

### 全局技（`global`，1850 条）

- 全局技要极其克制：它会改变所有角色的结算，写错就是全服 bug。
- filter 里务必排除自身重复触发（event.player !== player 或加 mark 防重）。
- 常与 trigger 的 global 时机（phaseAfter / useCardAfter）搭配，注意递归触发。
- 把影响面写进 _info：玩家需要知道这条规则一直存在。
- 关键字段：`trigger: { global: "phaseAfter" }` · `filter 里判断 event.player` · `game.filterPlayer()` · `mark: true 防重`

### 装备技（`equip`，69 条）

- 装备技写成 equipSkill:true，并把主逻辑放进 subSkill，随装备进出自动挂载/卸载。
- 攻击范围、距离修正常用 get.attackRange / get.distance 的钩子，而不是改角色属性。
- 装备技的 filter 要考虑「装备在判定区/被弃置」的瞬间状态，避免读到已离场的牌。
- 多个装备技叠加时要防止数值重复计算（用 mark 记一次）。
- 关键字段：`equipSkill: true` · `subSkill 挂主逻辑` · `player.getEquip(slot)` · `get.attackRange / get.distance 钩子` · `onlose / removeSkill 清理`

## 五、公共写法片段（reference.json → snippets.core）

| # | 片段 | 来源技能 |
| ---: | --- | --- |
| 1 | 主动技骨架（enable:'phaseUse' + usable + filter + async content） | xianding/mansi |
| 2 | 触发技骨架（trigger + async cost + async content） | sp2/zhongjie |
| 3 | 锁定技写法（forced:true，无 cost 无选择） | extra/baonu |
| 4 | 觉醒技写法（juexingji + init + skillAnimation + 触发条件） | sp/moucheng |
| 5 | 限定技写法（limited / mark 记录已发动，不可重复） | yijiang/xinzhaofu |
| 6 | 主公技写法（zhuSkill:true + filter 限定势力） | refresh/reqinwang |
| 7 | 转换技写法（zhuanhuanji + changeZhuanhuanji 翻面） | shenhua/nzry_zhenliang |
| 8 | 使命技写法（dutySkill 成功 / 失败双分支） | tw/twchuhai |
| 9 | 隐匿技写法（hiddenSkill / isUnseen 暗置分支） | diy/nsbizhao |
| 10 | 阵法技写法（frequent:true + 位置/距离作用域） | refresh/retuntian |
| 11 | 持恒技写法（equipSkill 常驻 + subSkill 挂载） | offline/lxjuejin |
| 12 | 衍生技写法（derivation 声明来源 + 临时挂载） | diy/nspojian |
| 13 | 装备技写法（equipSkill:true + subSkill 主逻辑） | xianding/pyzhuren_club |
| 14 | 全局触发写法（trigger: { global: ... }） | extra/baonu |
| 15 | 摸牌（player.draw） | newjiang/kangli |
| 16 | 弃牌（chooseToDiscard / discardPlayerCard） | refresh/rezhiyu |
| 17 | 造成伤害（player.damage + nature） | tw/twzhouzu |
| 18 | 回复体力（player.recover） | sp2/zhongjie |
| 19 | 判定（player.judge + result） | shenhua/beige |
| 20 | 获得牌（gain / gainPlayerCard） | refresh/rezhiyu |
| 21 | 视为使用（viewAs + enable:'chooseToUse'） | xianding/dcsbxianshi |
| 22 | 拼点（chooseToCompare） | mobile/scsyaozhuo |
| 23 | 翻面（player.turnOver） | shenhua/oldniepan |
| 24 | 横置（player.link） | shenhua/oldniepan |
| 25 | 改体力上限（gainMaxHp / loseMaxHp） | diy/nspojian |
| 26 | 获得技能（addSkill / addTempSkill） | standard/stdkuangfu |
| 27 | 失去技能（removeSkill） | sp2/dcshizhao |
| 28 | 额外回合 / 插入阶段（insertPhase / gainNextTurn） | tw/twhunyou |
| 29 | 牌堆检索（get.cardPile / createCard） | yijiang/daiyan |
| 30 | 多选项（chooseControl / chooseButton） | shenhua/nzry_yili |
| 31 | 子技能（subSkill + 主技能挂载） | standard/stdkuangfu |
| 32 | 重铸（recast） | sp2/xinfu_bijing |
| 33 | 交换手牌 / 装备（swapHandcards / swapEquip） | xianding/dcherong |
| 34 | 连锁触发（useSkill 让子技能再触发） | xianding/dcjiwei |
| 35 | logSkill / get.prompt2 / ai:{order,result} | xianding/dcsbjielu |

## 六、常见坑

- 别把 `trigger` 写成 `trigger: "damageEnd"`：必须是对象 `{ player: "damageEnd" }`，作用域不能省。
- `cost` 里忘了 `event.result` 赋值，`content` 里拿到的永远是 undefined。
- `filter` 里做重计算（get.attitude、get.damageEffect）会让 AI 卡顿；放进 cost 的 set 里缓存。
- 锁定技里写 `usable`：引擎不会再问「是否发动」，usable 只会让日志变乱。
- 限定技/觉醒技用 `player.storage` 记状态却不清理，复活/换将后状态残留。
- `addTempSkill` 不写失效时机，技能永久残留，重开一局还在。
- `removeSkill` 前不判断 `hasSkill`，对不存在的技能调用会报错。
- `player.damage` 不传 `cards`，导致「受到伤害的牌」相关技能永远拿不到牌。
- `player.recover` 不判「已受伤」，满血目标也进结算，日志出现 0 回复。
- `chooseToDiscard` 忘了 `.forResult()`，await 出来的是事件不是结果。
- `player.draw` 忘了 `await`，后续结算读到空数组。
- 全局技（`trigger: { global: ... }`）里不排除自己，`event.player === player` 时被重复触发。
- `judge` 里改写 `trigger.judge` 后没有同步 `result.card`，展示与结算不一致。
- 拼点用 `chooseToCompare` 后只读 `bool`，忘了 `result.winner`，平点分支丢失。
- `mark` 用了但不写 `marktext`，玩家看不到层数，体验为「技能没反应」。
- `mark: true` 与 `marktext` 同时缺失时，`addMark` 的数量在 UI 上完全不可见。
- 转换技不用 `changeZhuanhuanji` 手动改 `player.storage`，引擎不知道翻面，两面会卡死。
- `viewAs` 返回的对象缺 `name`，虚拟牌在日志里显示为 undefined。
- `enable: "chooseToUse"` 没写 `filterCard`/`selectCard`，玩家可以无限点。
- `subSkill` 里的子技能写了 `_info` 但主技能没 `derivation`，UI 折叠错位。
- `equipSkill` 的 filter 读到已离场的装备牌，`player.getEquip` 返回 undefined 后崩溃。
- 主公技只写 `zhuSkill: true` 而 filter 里不判势力，非主公也吃满效果。
- `inherit` 技能里重复声明 `trigger`，与父技能时机冲突导致双触发。
- 多选项用 `chooseControl` 时不写 `ai` 的 control 排序，AI 永远选第一项。
- `loseHp` 当成伤害用：它不触发伤害相关技能，也不吃伤害加成，语义完全不同。
- `gainMaxHp` 后不同步 `hp`，出现「体力 > 上限」或「0/0」的异常状态。
- `insertPhase` 不判重（同一回合多次插入），阶段顺序会乱。
- 在 `content` 里直接改 `player.hp`，绕过 recover/damage，相关触发全部丢失。
- `storage` 用字符串键与数字键混用，`player.storage[id]` 读到旧值。
- `frequent: true` 的阵法技没有距离/座位过滤，等于给全场发牌。
- 描述里写「锁定技」但代码没 `forced: true`，玩家会以为不能取消，实际每次都要点。
- `_info` 与 `_info_<mode>` 同时存在时只改一处，双将模式下描述不一致。
- 技能 id 与 `translate.js` 的键不一致（大小写/下划线），描述显示为空。

## 七、怎么用这份库

- 按类别查范例：`categories[i].examples[]`（16 类 × 10 条，含完整 `code` 与 `note`）。
- 按写法查细分：`subcategories[i].examples[]`（effect / trigger / structure 三类共 40 个标签 × 5 条）。
- 按时机查写法：`matrix[]`（某个触发时机下最常搭配哪些效果，附 3 个范例）。
- 按源码查实现：`codes[<skillId>]` 是逐字源码，源码目录不可用时也能读。
- 按 id 查索引：`index[]`（id / name / pack / cats / tags / event / desc / len / file）。
- 写新技能的顺序：先定 `cats` 与 `event` → 抄同 `tags` 的 `snippets.core` 片段 → 用 `codes` 对一遍真实实现 → 自查「常见坑」。
