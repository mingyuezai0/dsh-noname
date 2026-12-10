# 无名杀武将工坊（dsh-noname）

在 DSH 里把一句技能描述做成能跑的无名杀武将包：填表 → 选立绘 → 生成五个文件 → 收藏 / 删除 / 一键装进无名杀。

- 左侧栏新增一个「武将工坊」入口，主面板是一整页工坊。
- 参考库：把无名杀引擎 27 个武将包的技能代码按官方类别 + 效果/时机/结构三层标签归纳，含代码精华与制作要点，供生成前检索。
- 易错库（与参考库并列）：把开发里真实踩过的坑按 10 类归纳——症状、根因、错误写法、正确写法、自检正则；生成与优化的提示词会自动带上相关条目，`noname_forge_pitfalls` 工具也能按描述/代码检索。
- 技能种类：默认「普通技」，点开下拉可选主公技、锁定技、觉醒技等 16 种；选主公技即自动成为主公技载体（每将最多一个）。
- 「添加到包」：默认 DIY，也可选其它已有包，武将追加进该包并自动备份；不会新建包。
- 拼音可以留空：生成前会先让模型按人名读法补全（姓氏多音字也照顾），角色 id 就是 `包名_拼音`。
- 生成：先匹配相似范例，再让当前默认模型照范例模仿；没有可用模型时用内置分类模板拼出同样五个文件。
- 记录：工作区里 `制作中 / 历史记录 / 收藏` 三个文件夹，历史最多保留最近 30 条，可收藏、可删除。
- 版本：历史/收藏里的记录可以「优化」，每轮生成一条新记录并显示 `V1.x`，旧版本保留可回退。
- 生成是后台任务：离开面板、切页、刷新都不会打断，回来自动接上；填到一半的表单会存成草稿。
- 立绘：上传后可拖动、缩放、旋转，选 3:4 区域裁成 600×800。

## 安装

**从源码目录（推荐）**

```
git clone https://github.com/mingyuezai0/dsh-noname.git
Plugins → Add plugin → 选择 dsh-noname 目录
```

**从 release 包**

到 [Releases](https://github.com/mingyuezai0/dsh-noname/releases) 下载 `dsh-noname-1.1.0.tgz`，解压后把其中的 `package/` 目录当作插件目录安装（或把它作为 `file:` 依赖加进 profile）。

安装后在左侧栏出现入口；首次打开必须选一个工作区文件夹（插件会在里面建三个子文件夹）。

## 目录

```
dsh-noname/
  index.js                  Host 半：路由 + 生成 + 记录 + agent 工具
  client.js                 Client 半：侧栏入口与主面板
  library/reference.json    参考库（随包提供，离线生成）
  library/summary.md        参考库人读摘要
  library/pitfalls.json     易错库（与参考库并列：症状/根因/正误写法/自检正则）
  scripts/build-pitfalls.mjs 易错库构建脚本（校验条目与正则后写出 JSON）
  scripts/selftest.mjs      Host 半纯函数自测
  scripts/router-test.mjs   整条路由自测
  scripts/packkeys-check.mjs 包 index.js 键名检查（防 loadCharacter 崩溃）
  scripts/boot-smoke.mjs    dist 武将包无浏览器启动冒烟测试
  docs/DETAIL.md            插件详情页正文
  SPEC.md                   Host / Client / 参考库三方接口契约
```

## 自测

```powershell
# 纯函数：表单 → 五个文件 → node --check → 求值校验
node scripts/selftest.mjs

# 整条路由（无浏览器）：state → 选工作区 → 生成 → 立绘 → 状态流转 →
# 30 条上限 → 安装到临时无名杀目录 → 删除 → 错误处理
node scripts/router-test.mjs

# 已装进游戏的包是否会让 loadCharacter 崩溃
node scripts/packkeys-check.mjs "D:\deepseek project\无名杀\明月杀\noname"
```

## 面板里的操作

| 位置 | 做什么 |
| --- | --- |
| 顶部 | 换工作区、看参考库/易错库规模、看当前模型 |
| 制作 | 左中右三栏（立绘 / 名称·前缀·拼音·包 / 性别·势力·体力）；技能名·类别·描述一行一条；「自动安装到游戏」是勾选框 |
| 制作中 | 单独一页：AI 思考过程（可展开）+ 那一个还没完成的武将（同一时间只允许一个） |
| 库 | 一页显示完：左边参考库（按类别看真实范例），右边易错库（按类别看事故：症状 / 根因 / 正误写法 / 自检正则） |
| 生成结果 | 文件树 + 代码查看器、分析结论（命中范例 / 类别 / 易错条目 / 提示）、保存改动 |
| 历史记录 / 收藏 | 卡片列表；收藏是固定大小宫格，删除要等 3 秒确认；继续编辑、收藏 / 取消收藏、删除、打开文件夹 |
| 记录操作 | 完成存入历史（超过 30 条自动删最旧）、收藏、删除、安装到无名杀 |
| 立绘弹窗 | 点立绘框打开：拖动取景、滑块缩放/旋转，点「完成」才回写；只是打开不会覆盖已有立绘 |

## agent 工具

装好后对话里可直接用：

- `noname_forge_state` — 工作区、记录、参考库、易错库、模型状态
- `noname_forge_library` — 列类别、看范例、按 id 取源码、按描述检索相似技能
- `noname_forge_pitfalls` — 列易错分类、看某类条目、按 id 取详情、按描述/代码检索相关坑
- `noname_forge_generate` — 用表单生成一套武将包
- `noname_forge_records` — 列出 / 读取 / 改状态 / 删除记录

## 边界

- 只在用户选定的工作区里落盘；不使用网络，只调用你已配置的模型路由。
- 「安装到无名杀」会写 `<nonameRoot>/apps/core/character/<包名>/` 下的角色/技能/文案/拼音，并把**同样的条目同步进** `<nonameRoot>/dist/character/<包名>.js`（构建过的游戏加载的是 `dist`，只改源码永远看不到）；立绘同时写 `image/character/<角色id>.jpg` 与 `dist/image/character/<角色id>.jpg`。不新建包、不改 `game/package.js`；装完到「菜单 → 武将」确认该包已开启，再刷新页面。
- 参考库随包分发；源码目录缺失时仍可生成，只是匹配拿不到引擎全文，退化为参考库里的范例代码。
