/**
 * Client half of the "dsh-noname" bundle.
 *
 * One sidebar entry plus the main panel it selects: a workspace gate, the
 * character form (identity on one row, HP, skills with a 16-entry category
 * dropdown and a compact 3:4 portrait cropper), the generated-file browser,
 * and the history / favourite / draft record lists.
 *
 * Rules kept on purpose:
 * - every request goes through `api()`, which owns the prefix, JSON headers,
 *   `ok:false` handling, the timeout and caller-side abort;
 * - generation is a Host job: the panel only polls it, so leaving the page
 *   never stops the work and a returning panel re-attaches through `state.jobs`;
 * - every string comes from the `dsh-noname` locale dictionary;
 * - every colour is a `--dsw-alias-*` token, so the panel follows the theme;
 * - nothing is persisted in the browser: the Host owns the disk state, draft
 *   included.
 */
window.__ModuleLoader__.load({
	id: 'dsh-noname',
	factory(require) {
		const React = require('react');
		const h = React.createElement;

		/** Locale namespace owned by this plugin. */
		const NS = 'dsh-noname';
		/** Panel id: the `main` cell key and the sidebar entry id. */
		const PANEL_ID = 'dsh-noname';
		/** Route the Host half serves. */
		const ENDPOINT = '/dsh-noname/api';
		/** History records kept by the Host before the oldest is dropped. */
		const HISTORY_LIMIT = 30;
		/** One character may carry at most this many skills. */
		const MAX_SKILLS = 6;
		/** Default request timeout; long jobs opt out with `timeout: 0`. */
		const DEFAULT_TIMEOUT = 25000;
		/** Job poll cadence; the Host runs the work, the panel only watches. */
		const POLL_MS = 1200;
		/** Draft autosave debounce after the last form change. */
		const DRAFT_MS = 600;
		/** Crop viewport (3:4 portrait) and export size; the CSS mirrors these. */
		const VIEW_W = 210;
		const VIEW_H = 280;
		const EXPORT_W = 600;
		const EXPORT_H = 800;
		/** Zoom limits, expressed as a multiplier of the image natural size. */
		const MIN_ZOOM = 0.05;
		const MAX_ZOOM = 8;
		/** The five files a generated record carries, in display order. */
		const FILE_ORDER = ['character.js', 'skill.js', 'translate.js', 'index.js', 'pinyin.js'];
		/**
		 * The sixteen official category ids, exactly as SPEC.md §2 lists them.
		 * `normal` ("no official marker") comes first so an untouched card reads
		 * as 普通技, and `zhu` (主公技) may only be carried by one skill of a
		 * character, which is why the cards take turns instead of stacking.
		 */
		const CATEGORY_IDS = [
			'normal',
			'lock',
			'zhu',
			'awake',
			'limited',
			'convert',
			'mission',
			'hidden',
			'formation',
			'persist',
			'derivation',
			'trigger',
			'active',
			'phase',
			'global',
			'equip',
		];
		/** Form enumerations from SPEC.md §4. */
		const SEX_IDS = ['male', 'female', 'none', 'double', 'custom'];
		const GROUP_IDS = ['wei', 'shu', 'wu', 'qun', 'jin', 'shen', 'custom'];
		/** Dictionary keys for the stored enumerations, so cards stay Chinese. */
		const SEX_KEYS = { male: 'sexMale', female: 'sexFemale', none: 'sexNone', double: 'sexDouble', custom: 'sexCustom' };
		const GROUP_KEYS = {
			wei: 'groupWei',
			shu: 'groupShu',
			wu: 'groupWu',
			qun: 'groupQun',
			jin: 'groupJin',
			shen: 'groupShen',
			custom: 'groupCustom',
		};
		/** Job stage reported by the Host, mapped to its progress label. */
		const STAGE_KEYS = { pinyin: 'generatePhase0', matching: 'generatePhase1', generating: 'generatePhase2', writing: 'generatePhase3' };
		/** An optimize run walks its own three stages; same brief, other words. */
		const OPT_STAGE_KEYS = { matching: 'optStageMatching', optimizing: 'optStageOptimizing', writing: 'optStageWriting' };
		/** A hint longer than this is trimmed; the Host keeps the rest short too. */
		const HINT_MAX = 500;

		/* ------------------------------------------------------------------ *
		 * Dictionaries                                                        *
		 * ------------------------------------------------------------------ */
		const zh = {
			panel: '无名杀工坊',
			title: '无名杀武将自制工坊',
			subtitle: '一句技能描述，长成能跑的武将包。',

			wsLabel: '工作区',
			wsMissing: '未选择',
			wsChange: '更换工作区',
			wsOpen: '打开工作区',
			wsPickTitle: '先选择一个工作区文件夹',
			wsPickLead: '插件必须选择一个工作区文件夹才可使用。所有自制武将、立绘和代码都只保存在这个文件夹里。',
			wsPickNote: '插件会在工作区里建「收藏」「历史记录」「制作中」三个文件夹。',
			wsPick: '选择文件夹',
			wsPicking: '正在打开选择器…',
			wsManual: '或手动填写路径',
			wsManualPlaceholder: 'D:\\我的无名杀工作区',
			wsUse: '使用这个路径',
			wsReady: '工作区已就绪。',
			wsNeedPath: '请先填写一个文件夹路径。',

			libSkills: '{count} 个技能',
			libCats: '{count} 个分类',
			libVersion: '插件 v{version}',
			libMissing: '参考库缺失，匹配与生成会退化为内置模板。',
			tabLibrary: '库',
			libPane: '参考库',
			pitPane: '易错库',
			libPaneHint: '参考库教「怎么写」：分类范例、公共写法。点分类加载范例。',
			pitPaneHint: '易错库教「别怎么写」：真实事故的症状、根因与正误写法，也会自动塞进生成提示词。',
			libCategoryLoad: '加载中…',
			pitEmpty: '这个分类里还没有条目。',
			pitTotal: '{count} 条',
			pitSymptom: '症状',
			pitRoot: '根因',
			pitWrong: '别这样写',
			pitRight: '应该这样写',
			pitCheck: '自检正则',
			pitSeverityFatal: '致命',
			pitSeverityHigh: '严重',
			pitSeverityMedium: '中等',
			pitSeverityLow: '轻微',
			pitMissing: '易错库缺失（library/pitfalls.json）。',
			libNotFound: '没有找到无名杀源码目录，安装功能不可用，其余功能照常。',
			libRootSave: '保存目录',
			libRootSaved: '源码目录已保存。',
			rootLabel: '无名杀目录',
			rootDetect: '自动识别',
			rootRedetect: '重新识别',
			rootPick: '选择目录',
			rootDetecting: '识别中…',
			rootPicking: '选择中…',
			rootPicked: '无名杀目录已保存。',
			rootDetected: '已识别到无名杀目录。',
			rootDetectFail: '没有找到无名杀源码目录，可以手动选择。',
			rootPickUnavailable: '当前环境不支持目录选择器，请手动填写路径。',
			modelLabel: '模型',
			modelNone: '未检测到默认模型，将用内置模板生成',
			modelFollow: '跟随默认模型（{route}）',
			modelFollowNone: '跟随默认模型（无默认）',
			modelFollowShort: '跟随默认模型',
			modelSwitched: '已切换到 {label}',
			usageSum: '累计 {tokens} tokens · 缓存命中 {rate} · {calls} 次生成',

			tabMake: '制作',
			tabWorking: '制作中',
			tabHistory: '历史记录',
			tabFavorite: '收藏',
			historyLimit: '最多保留最近 30 条；超出后删除最旧的一条。',
			emptyHistory: '还没有历史记录。生成一个武将，在结果页点「完成」就会存到这里。',
			emptyFavorite: '还没有收藏。在结果页或记录卡片上点「收藏」即可。',
			emptyWorking: '还没有制作中的武将',
			workingTitle: '制作中（{count}）',

			identityTitle: '武将信息',
			formClear: '清空表单',
			formCleared: '表单和草稿都已清空。',
			draftRestored: '已恢复上次填写。',
			prunedWarn: '历史记录超过 30 条，已删除最旧的：{names}',
			jobLost: '生成任务已经结束或过期。',

			recContinue: '继续编辑',
			recFavorite: '收藏',
			recUnfavorite: '取消收藏',
			recDelete: '删除',
			recOpenFolder: '打开文件夹',
			recDeleteConfirm: '删除「{name}」？目录会被整个删掉，无法恢复。',
			recDeleteWait: '{sec} 秒后可确认',
			recConfirmYes: '确认删除',
			recConfirmNo: '取消',
			recNoPortrait: '无立绘',
			recSkills: '{count} 个技能',
			recCreated: '创建于 {time}',
			recStatusWorking: '制作中',
			recStatusHistory: '历史记录',
			recStatusFavorite: '收藏',
			recOptimize: '优化',

			optLead: '当前 {version} · 优化会生成一条新记录，旧版本保留',
			optHint: '这一轮要修的点（留空就让 AI 自查）',
			optHintPlaceholder: '例如：觉醒技在判定阶段后不再触发，顺手修掉',
			optAutoInstall: '同时自动安装到游戏',
			optOverwrite: '覆盖旧武将代码（直接覆盖安装）',
			optOverwriteHint: '勾上后这次优化会直接覆盖安装到所选包，同 id 的旧武将代码被替换掉；改动前的文件仍会备份。',
			optStart: '开始优化',
			optCancel: '取消',
			optBusy: '优化中…',
			optNeedModel: '需要先在顶部选择模型',
			optStageMatching: '正在检索相似范例',
			optStageOptimizing: '正在修 bug 与逻辑',
			optStageWriting: '正在写入新版本',
			optCancelJob: '取消优化',
			optCancelled: '已取消优化。',
			optDone: '已生成 V{version}（基于 V{parent}）',
			optFailed: '优化失败：{reason}',
			optVersion: '版本',
			optBasedOn: '基于 V{version} · 查看上一版',
			optViewPrev: '查看上一版',
			optBasedOnShort: '基于 V{version}',
			optIteration: '第 {count} 次优化',
			optPruned: '版本链超过上限，已删除最旧的：{names}',

			fieldName: '武将名称',
			fieldNamePlaceholder: '例如：试验武将',
			fieldPrefix: '前缀',
			fieldPrefixPlaceholder: '例如：SP',
			fieldPrefixHint: '可选，会拼在武将名前面。',
			fieldPinyin: '拼音',
			fieldPinyinPlaceholder: 'shi, yan, wu, jiang',
			fieldPinyinHint: '可选，逗号分隔；留空由 AI 自动识别（含姓氏多音字）。',
			fieldPack: '添加到包',
			fieldPackHint: '只追加到游戏里已有的包，默认 DIY；选别的侧边栏包就是把武将加进那个包，不会新建包。',
			fieldPackNone: '（未识别到无名杀目录，生成后仍可手动安装）',
			fieldSex: '性别',
			fieldGroup: '势力',
			fieldCustomSex: '自定义性别',
			fieldCustomGroup: '自定义势力',
			fieldCustomPlaceholder: '例如：妖',
			fieldHp: '体力值',
			fieldMaxHp: '体力上限',
			fieldHujia: '护甲数',
			autoInstall: '自动安装到游戏',
			autoInstallHint: '生成成功后写进上面识别到的无名杀目录。',
			ctxSize: '上下文 ≈ {tokens} tokens',
			ctxSizeWithMax: '上下文 ≈ {tokens} / 输出上限 {max} tokens',
			ctxCompress: '压缩上下文',
			ctxCompressHint: '压缩会去掉参考示例与代码注释、只要求模型输出改动过的文件，用来避免「输出被截断（达到输出上限）」。',
			autoInstallNeedRoot: '先选择无名杀目录，才能自动安装。',

			sexMale: '男',
			sexFemale: '女',
			sexNone: '无',
			sexDouble: '双',
			sexCustom: '自定义',
			groupWei: '魏',
			groupShu: '蜀',
			groupWu: '吴',
			groupQun: '群',
			groupJin: '晋',
			groupShen: '神',
			groupCustom: '自定义',

			skillTitle: '技能',
			skillDescHint: '最多 6 张；技能名留空时按描述自动起名。',
			skillAdd: '添加技能',
			skillRemove: '删除这张技能',
			skillIndex: '技能 {index}',
			skillName: '技能名',
			skillNamePlaceholder: '留空自动起名',
			skillNameHint: '可选，留空时按描述自动起名。',
			skillDesc: '技能描述',
			skillDescPlaceholder: '出牌阶段限一次，你可以弃置一张牌，然后摸两张牌。',
			skillCats: '官方技能类别',
			skillCatsHint: '多选；普通技与其它类别互斥。',
			skillCatEmpty: '未选类别',
			skillCatMore: '已选 {count} 项',
			catZhuTaken: '主公技已由「{name}」持有，点选会转移过来。',
			zhuTaken: '主公技只能有一个，已从「{name}」取消。',
			skillMatch: '查相似范例',
			skillMatching: '匹配中…',
			skillMatchEmpty: '没有找到相似范例，可以直接生成。',
			skillMatchHint: '共 {count} 条',
			skillCodeShow: '展开代码',
			skillCodeHide: '收起代码',
			skillScore: '相似度 {pct}%',
			skillPack: '包 {pack}',
			skillNo: '#',
			skillRowHead: '技能名 / 类别 / 描述',

			portraitTitle: '立绘',
			portraitNone: '还没有选择图片',
			portraitPick: '选择图片',
			portraitChange: '更换图片',
			portraitReset: '重置',
			portraitFit: '适配',
			portraitZoom: '缩放',
			portraitRotate: '旋转',
			portraitHint: '拖动移动 · 滑块缩放或旋转（滚轮不会改数值）；取景框 3:4 竖版，导出 600×800 PNG。',
			portraitReady: '立绘已取景',
			portraitOpen: '选择立绘',
			portraitEmptyHint: '点击选图',
			portraitEdit: '调整立绘',
			portraitModalTitle: '调整立绘',
			portraitModalHint: '取景框里拖动图片；下面的滑块调整缩放与旋转。点「完成」后立绘区只显示这一帧。',
			portraitDone: '完成',
			portraitClose: '取消',

			thinkingTitle: 'AI 思考过程',
			thinkingHint: '模型返回的 reasoning，只存在本机；换个模型或这一轮没开思考就没有内容。',
			thinkingEmpty: '这一轮没有思考内容',
			thinkingLive: '正在思考…',
			thinkingChars: '{chars} 字',
			thinkingShow: '展开',
			thinkingHide: '收起',
			thinkingOf: '{name} · 本轮',

			generate: '生成武将',
			generateDraftBusy: '制作中已有「{name}」，先完成或删除它再生成',
			generateCancel: '取消生成',
			generateElapsed: '已用时 {sec} 秒',
			generatePhase0: '正在识别拼音',
			generatePhase1: '正在匹配参考库',
			generatePhase2: '正在套用范例',
			generatePhase3: '正在写代码',
			generateCancelled: '已取消生成。',
			generateFailed: '生成失败：{reason}',

			resultTitle: '生成结果',
			resultBack: '返回',
			resultAnalysis: '分析结论',
			resultCats: '判定的技能类别',
			resultMatches: '命中的参考范例',
			resultNotes: '说明',
			resultWarnings: '提示',
			resultNoAnalysis: '这次没有返回分析结论，文件仍然可用。',
			resultFiles: '文件',
			resultNoFiles: '这个记录没有可显示的文件。',
			resultCopy: '复制',
			resultCopied: '已复制',
			resultCopyFail: '复制失败，请手动选择文本。',
			resultSave: '保存修改',
			resultSaving: '保存中…',
			resultSaved: '已保存',
			resultDirty: '有未保存的修改',
			resultDone: '完成（存入历史记录）',
			resultInstall: '安装到无名杀',
			resultInstallOverwrite: '覆盖安装',
			resultInstallOverwriteHint: '把同一个武将 id 的旧代码替换成这一版（改动前仍会备份）。',
			resultInstalling: '安装中…',
			resultInstallSteps: '安装步骤',
			resultInstallDone: '已安装到 {path}',
			installBackup: '原文件已备份到 {path}',
			installedTitle: '已自动安装',
			resultUsage: '本次用量',
			resultUsageLine: '输入 {input} / 输出 {output} / 缓存命中 {rate}',
			resultGeneratorAi: '模型生成',
			resultGeneratorTemplate: '内置模板',
			resultDelete: '删除',
			recordLoaded: '已载入记录与文件。',

			commonLoading: '读取中…',
			commonRetry: '重试',
			commonClose: '关闭',
			commonUnknown: '未知',
			errName: '请先填写武将名称。',
			errHp: '体力值需要是 1–10 的整数。',
			errMaxHp: '体力上限需要是 1–10 的整数。',
			errMaxHpHp: '体力上限不能小于体力值。',
			errHujia: '护甲数需要是 0–10 的整数。',
			errSkills: '至少填写一个技能的描述。',
			errSkillDesc: '每张技能卡都要有描述。',
			errImage: '图片读取失败，换一张试试。',

			'cat.normal': '普通技',
			'cat.lock': '锁定技',
			'cat.zhu': '主公技',
			'cat.awake': '觉醒技',
			'cat.limited': '限定技',
			'cat.convert': '转换技',
			'cat.mission': '使命技',
			'cat.hidden': '隐匿技',
			'cat.formation': '阵法技',
			'cat.persist': '持恒技',
			'cat.derivation': '衍生技',
			'cat.trigger': '触发技',
			'cat.active': '主动技',
			'cat.phase': '阶段技',
			'cat.global': '全局技',
			'cat.equip': '装备技',
		};

		const en = {
			panel: 'Noname forge',
			title: 'Noname general forge',
			subtitle: 'One written skill, one playable general pack.',

			wsLabel: 'Workspace',
			wsMissing: 'not selected',
			wsChange: 'Change workspace',
			wsOpen: 'Open workspace',
			wsPickTitle: 'Pick a workspace folder first',
			wsPickLead: 'The plugin needs a workspace folder. Every custom general, portrait and file is stored there only.',
			wsPickNote: 'The plugin creates Favorites, History and Drafts inside it.',
			wsPick: 'Pick folder',
			wsPicking: 'Opening the picker…',
			wsManual: 'Or type a path',
			wsManualPlaceholder: 'D:\\my-noname-workspace',
			wsUse: 'Use this path',
			wsReady: 'Workspace ready.',
			wsNeedPath: 'Type a folder path first.',

			libSkills: '{count} skills',
			libCats: '{count} categories',
			libVersion: 'plugin v{version}',
			libMissing: 'Reference library missing; matching and generation fall back to built-in templates.',
			tabLibrary: 'Libraries',
			libPane: 'Reference library',
			pitPane: 'Pitfall library',
			libPaneHint: 'The reference library shows how to write it: categories, real examples, shared patterns. Pick a category to load examples.',
			pitPaneHint: 'The pitfall library shows how not to write it: real incidents with symptom, root cause and both versions. Its entries are fed into every generation prompt.',
			libCategoryLoad: 'Loading…',
			pitEmpty: 'No entries in this category yet.',
			pitTotal: '{count} entries',
			pitSymptom: 'Symptom',
			pitRoot: 'Root cause',
			pitWrong: 'Wrong',
			pitRight: 'Right',
			pitCheck: 'Self-check regex',
			pitSeverityFatal: 'fatal',
			pitSeverityHigh: 'high',
			pitSeverityMedium: 'medium',
			pitSeverityLow: 'low',
			pitMissing: 'Pitfall library missing (library/pitfalls.json).',
			libNotFound: 'Noname source not found: installing is unavailable, everything else works.',
			libRootSave: 'Save path',
			libRootSaved: 'Source path saved.',
			rootLabel: 'Noname folder',
			rootDetect: 'Detect automatically',
			rootRedetect: 'Detect again',
			rootPick: 'Choose folder',
			rootDetecting: 'Detecting…',
			rootPicking: 'Choosing…',
			rootPicked: 'Noname folder saved.',
			rootDetected: 'Noname source folder found.',
			rootDetectFail: 'No Noname source folder found; pick one by hand.',
			rootPickUnavailable: 'This environment has no folder picker; type the path instead.',
			modelLabel: 'Model',
			modelNone: 'No default model detected; built-in templates will be used',
			modelFollow: 'Follow the default model ({route})',
			modelFollowNone: 'Follow the default model (none detected)',
			modelFollowShort: 'following the default model',
			modelSwitched: 'Switched to {label}',
			usageSum: '{tokens} tokens total · cache hit {rate} · {calls} generations',

			tabMake: 'Create',
			tabWorking: 'In progress',
			tabHistory: 'History',
			tabFavorite: 'Favorites',
			historyLimit: 'The 30 most recent records are kept; older ones are dropped.',
			emptyHistory: 'No history yet. Generate a general and press "Done" to keep it here.',
			emptyFavorite: 'No favorites yet. Press "Favorite" on a result or a record card.',
			emptyWorking: 'No draft general yet',
			workingTitle: 'Drafts ({count})',

			identityTitle: 'General info',
			formClear: 'Clear form',
			formCleared: 'Form and draft cleared.',
			draftRestored: 'Restored your last draft.',
			prunedWarn: 'History went over 30 records; dropped the oldest: {names}',
			jobLost: 'That job already ended or expired.',

			recContinue: 'Continue editing',
			recFavorite: 'Favorite',
			recUnfavorite: 'Unfavorite',
			recDelete: 'Delete',
			recOpenFolder: 'Open folder',
			recDeleteConfirm: 'Delete "{name}"? The folder is removed for good.',
			recDeleteWait: 'Confirm in {sec}s',
			recConfirmYes: 'Delete',
			recConfirmNo: 'Cancel',
			recNoPortrait: 'No portrait',
			recSkills: '{count} skills',
			recCreated: 'created {time}',
			recStatusWorking: 'Draft',
			recStatusHistory: 'History',
			recStatusFavorite: 'Favorite',
			recOptimize: 'Optimize',

			optLead: 'Current {version} · optimizing writes a new record and keeps the old version',
			optHint: 'What to fix in this round (leave it empty and the model self-reviews)',
			optHintPlaceholder: 'e.g. the awakening skill stops triggering after the judgement phase; fix that too',
			optAutoInstall: 'Also install into the game',
			optOverwrite: 'Overwrite the old general code (install over it)',
			optOverwriteHint: 'When checked, this run installs straight into the chosen pack and replaces the general with the same id; the previous files are still backed up.',
			optStart: 'Start optimizing',
			optCancel: 'Cancel',
			optBusy: 'Optimizing…',
			optNeedModel: 'Pick a model at the top first',
			optStageMatching: 'Searching similar examples',
			optStageOptimizing: 'Fixing bugs and logic',
			optStageWriting: 'Writing the new version',
			optCancelJob: 'Cancel optimizing',
			optCancelled: 'Optimization cancelled.',
			optDone: 'Created V{version} (based on V{parent})',
			optFailed: 'Optimize failed: {reason}',
			optVersion: 'Version',
			optBasedOn: 'based on V{version} · open the previous version',
			optViewPrev: 'open the previous version',
			optBasedOnShort: 'based on V{version}',
			optIteration: 'optimization {count}',
			optPruned: 'The version chain went over the limit; dropped the oldest: {names}',

			fieldName: 'Name',
			fieldNamePlaceholder: 'e.g. Test General',
			fieldPrefix: 'Prefix',
			fieldPrefixPlaceholder: 'e.g. SP',
			fieldPrefixHint: 'Optional, prefixed to the name.',
			fieldPinyin: 'Pinyin',
			fieldPinyinPlaceholder: 'shi, yan, wu, jiang',
			fieldPinyinHint: 'Optional, comma separated; filled by AI when empty (surname readings included).',
			fieldPack: 'Add to pack',
			fieldPackHint: 'Adds to a pack the game already has, DIY by default; picking another side-bar pack appends to it and never creates a new pack.',
			fieldPackNone: '(No Noname checkout found; you can still install later.)',
			fieldSex: 'Gender',
			fieldGroup: 'Kingdom',
			fieldCustomSex: 'Custom gender',
			fieldCustomGroup: 'Custom kingdom',
			fieldCustomPlaceholder: 'e.g. demon',
			fieldHp: 'HP',
			fieldMaxHp: 'Max HP',
			fieldHujia: 'Armor',
			autoInstall: 'Install into the game',
			autoInstallHint: 'Writes into the Noname folder detected above once generation succeeds.',
			ctxSize: 'Context ≈ {tokens} tokens',
			ctxSizeWithMax: 'Context ≈ {tokens} / output limit {max} tokens',
			ctxCompress: 'Compress context',
			ctxCompressHint: 'Compression drops the reference examples and code comments and asks only for the files that changed, which avoids "output truncated (hit the output limit)".',
			autoInstallNeedRoot: 'Pick the Noname folder first to enable auto install.',

			sexMale: 'Male',
			sexFemale: 'Female',
			sexNone: 'None',
			sexDouble: 'Double',
			sexCustom: 'Custom',
			groupWei: 'Wei',
			groupShu: 'Shu',
			groupWu: 'Wu',
			groupQun: 'Qun',
			groupJin: 'Jin',
			groupShen: 'God',
			groupCustom: 'Custom',

			skillTitle: 'Skills',
			skillDescHint: 'Up to 6; an empty name is derived from the description.',
			skillAdd: 'Add skill',
			skillRemove: 'Remove this skill',
			skillIndex: 'Skill {index}',
			skillName: 'Skill name',
			skillNamePlaceholder: 'auto when empty',
			skillNameHint: 'Optional; derived from the description when empty.',
			skillDesc: 'Description',
			skillDescPlaceholder: 'Once per play phase, you may discard a card, then draw two.',
			skillCats: 'Official categories',
			skillCatsHint: 'Multi-select; plain yields to any other category.',
			skillCatEmpty: 'No category picked',
			skillCatMore: '{count} picked',
			catZhuTaken: '「{name}」 already carries the lord skill; picking it moves it here.',
			zhuTaken: 'Only one lord skill is allowed; removed it from 「{name}」.',
			skillMatch: 'Find similar examples',
			skillMatching: 'Matching…',
			skillMatchEmpty: 'No similar example found; generation still works.',
			skillMatchHint: '{count} matches',
			skillCodeShow: 'Show code',
			skillCodeHide: 'Hide code',
			skillScore: 'score {pct}%',
			skillPack: 'pack {pack}',
			skillNo: '#',
			skillRowHead: 'Name / category / description',

			portraitTitle: 'Portrait',
			portraitNone: 'No image selected yet',
			portraitPick: 'Choose image',
			portraitChange: 'Change image',
			portraitReset: 'Reset',
			portraitFit: 'Fit',
			portraitZoom: 'Zoom',
			portraitRotate: 'Rotate',
			portraitHint: 'Drag to move, sliders to zoom or rotate (the wheel never changes a value). The frame is 3:4 portrait; export is 600×800 PNG.',
			portraitReady: 'Portrait captured',
			portraitOpen: 'Choose portrait',
			portraitEmptyHint: 'Click to pick',
			portraitEdit: 'Adjust portrait',
			portraitModalTitle: 'Adjust portrait',
			portraitModalHint: 'Drag inside the frame; the sliders zoom and rotate. After "Done" the portrait area shows only that frame.',
			portraitDone: 'Done',
			portraitClose: 'Cancel',

			thinkingTitle: 'Model reasoning',
			thinkingHint: 'The reasoning the model returned, kept on this machine only. No reasoning means the model did not stream any.',
			thinkingEmpty: 'No reasoning for this run',
			thinkingLive: 'Thinking…',
			thinkingChars: '{chars} chars',
			thinkingShow: 'Show',
			thinkingHide: 'Hide',
			thinkingOf: '{name} · this run',

			generate: 'Generate general',
			generateDraftBusy: 'Drafts already hold "{name}" — finish or delete it first',
			generateCancel: 'Cancel',
			generateElapsed: '{sec}s elapsed',
			generatePhase0: 'Reading the pinyin',
			generatePhase1: 'Matching the reference library',
			generatePhase2: 'Applying the examples',
			generatePhase3: 'Writing the code',
			generateCancelled: 'Generation cancelled.',
			generateFailed: 'Generation failed: {reason}',

			resultTitle: 'Result',
			resultBack: 'Back',
			resultAnalysis: 'Analysis',
			resultCats: 'Detected categories',
			resultMatches: 'Matched examples',
			resultNotes: 'Notes',
			resultWarnings: 'Warnings',
			resultNoAnalysis: 'No analysis came back; the files still work.',
			resultFiles: 'Files',
			resultNoFiles: 'This record has no files to show.',
			resultCopy: 'Copy',
			resultCopied: 'Copied',
			resultCopyFail: 'Copy failed; select the text manually.',
			resultSave: 'Save changes',
			resultSaving: 'Saving…',
			resultSaved: 'Saved',
			resultDirty: 'Unsaved changes',
			resultDone: 'Done (keep in history)',
			resultInstall: 'Install into Noname',
			resultInstallOverwrite: 'Install over it',
			resultInstallOverwriteHint: 'Replace the general with the same id by this version (previous files are still backed up).',
			resultInstalling: 'Installing…',
			resultInstallSteps: 'Install steps',
			resultInstallDone: 'Installed to {path}',
			installBackup: 'Originals backed up to {path}',
			installedTitle: 'Installed automatically',
			resultUsage: 'This run',
			resultUsageLine: 'in {input} / out {output} / cache hit {rate}',
			resultGeneratorAi: 'model',
			resultGeneratorTemplate: 'template',
			resultDelete: 'Delete',
			recordLoaded: 'Record and files loaded.',

			commonLoading: 'Loading…',
			commonRetry: 'Retry',
			commonClose: 'Close',
			commonUnknown: 'unknown',
			errName: 'Fill in the general name first.',
			errHp: 'HP must be an integer between 1 and 10.',
			errMaxHp: 'Max HP must be an integer between 1 and 10.',
			errMaxHpHp: 'Max HP cannot be lower than HP.',
			errHujia: 'Armor must be an integer between 0 and 10.',
			errSkills: 'Write a description for at least one skill.',
			errSkillDesc: 'Every skill card needs a description.',
			errImage: 'Could not read that image; try another one.',

			'cat.normal': 'Plain',
			'cat.lock': 'Locked',
			'cat.zhu': 'Lord',
			'cat.awake': 'Awakening',
			'cat.limited': 'Limited',
			'cat.convert': 'Conversion',
			'cat.mission': 'Mission',
			'cat.hidden': 'Hidden',
			'cat.formation': 'Formation',
			'cat.persist': 'Persistent',
			'cat.derivation': 'Derivation',
			'cat.trigger': 'Trigger',
			'cat.active': 'Active',
			'cat.phase': 'Phase',
			'cat.global': 'Global',
			'cat.equip': 'Equip',
		};

		/* ------------------------------------------------------------------ *
		 * Styles                                                              *
		 * ------------------------------------------------------------------ */
		const CSS = `
.nn-page{position:relative;display:flex;flex-direction:column;width:100%;height:100%;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:13.5px;line-height:1.55;container-type:inline-size}
.nn-head{flex:none;display:flex;flex-wrap:wrap;align-items:flex-start;gap:8px 14px;padding:12px clamp(10px,2.5vw,22px) 8px}
.nn-headMain{min-width:0;flex:1 1 280px;display:flex;flex-direction:column;gap:8px}
.nn-head h1{min-width:0;margin:0;font-size:17px;font-weight:600;line-height:24px;overflow-wrap:anywhere}
.nn-headSub{margin:0;font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.nn-headActions{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.nn-headBlocks{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:flex-start;min-width:0}
.nn-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.nn-metaItem{display:inline-flex;align-items:center;gap:4px;min-width:0;max-width:100%}
.nn-metaValue{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:min(56vw,360px);color:var(--dsw-alias-label-primary)}
.nn-metaKey{color:var(--dsw-alias-label-secondary)}
.nn-sep{width:1px;height:11px;background:var(--dsw-alias-border-l1)}
.nn-tag{display:inline-flex;align-items:center;height:22px;max-width:100%;padding:0 8px;border:.5px solid var(--dsw-alias-border-l2);border-radius:11px;font-size:12px;line-height:20px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nn-tag[data-tone=brand]{border-color:transparent;background:color-mix(in oklab,var(--dsw-alias-brand-primary) 14%,transparent);color:var(--dsw-alias-brand-primary)}
.nn-tag[data-tone=warn]{border-color:transparent;background:color-mix(in oklab,var(--dsw-alias-state-warn-primary) 16%,transparent);color:var(--dsw-alias-state-warn-primary)}
.nn-tag[data-tone=error]{border-color:transparent;background:color-mix(in oklab,var(--dsw-alias-state-error-primary) 14%,transparent);color:var(--dsw-alias-state-error-primary)}
.nn-tag[data-tone=ok]{border-color:transparent;background:color-mix(in oklab,var(--dsw-alias-state-success-primary) 14%,transparent);color:var(--dsw-alias-state-success-primary)}
.nn-wsBlock{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;box-sizing:border-box;min-width:0;max-width:100%;flex:1 1 340px;padding:6px 9px;border:.5px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1)}
.nn-wsRow{display:flex;align-items:center;gap:7px;min-width:0;flex:1 1 180px;overflow:hidden}
.nn-wsKey{flex:none;padding:0 6px;border-radius:9px;background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:19px;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.nn-wsPath{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;line-height:19px;color:var(--dsw-alias-label-primary)}
.nn-wsBtns{flex:none;display:flex;align-items:center;gap:6px;margin-left:auto}
.nn-rootBlock{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;box-sizing:border-box;min-width:0;max-width:100%;flex:1 1 340px;padding:6px 9px;border:.5px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1)}
.nn-rootRow{display:flex;align-items:center;gap:7px;min-width:0;flex:1 1 180px;overflow:hidden}
.nn-rootPath{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;line-height:19px;color:var(--dsw-alias-label-primary)}
.nn-rootWarn{min-width:0;font-size:12.5px;line-height:18px;color:var(--dsw-alias-state-warn-primary);overflow-wrap:anywhere}
.nn-rootBtns{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-left:auto}
.nn-rootManual{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0;width:100%}
.nn-headPick{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;min-width:0}
.nn-pickLabel{flex:none;font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.nn-select{box-sizing:border-box;width:100%;max-width:240px;height:30px;padding:0 6px;border:.5px solid var(--dsw-alias-border-l2);border-radius:7px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px}
.nn-select:hover{border-color:var(--dsw-alias-label-secondary)}
.nn-selectWide{max-width:100%}
.nn-packField{display:flex;align-items:center;gap:6px;min-width:0;flex-wrap:wrap}
.nn-select:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.nn-usage{min-width:0;font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.nn-usageValue{color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}
.nn-notes{flex:none;display:flex;flex-direction:column;gap:5px;padding:0 clamp(10px,2.5vw,22px) 6px}
.nn-note{display:flex;align-items:flex-start;gap:6px;padding:6px 9px;border:.5px solid var(--dsw-alias-border-l1);border-radius:8px;font-size:12.5px;line-height:19px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.nn-note[data-tone=error]{border-color:color-mix(in oklab,var(--dsw-alias-state-error-primary) 40%,transparent);background:color-mix(in oklab,var(--dsw-alias-state-error-primary) 10%,transparent);color:var(--dsw-alias-state-error-primary)}
.nn-note[data-tone=warn]{border-color:color-mix(in oklab,var(--dsw-alias-state-warn-primary) 40%,transparent);background:color-mix(in oklab,var(--dsw-alias-state-warn-primary) 10%,transparent);color:var(--dsw-alias-state-warn-primary)}
.nn-note[data-tone=ok]{border-color:color-mix(in oklab,var(--dsw-alias-state-success-primary) 40%,transparent);background:color-mix(in oklab,var(--dsw-alias-state-success-primary) 8%,transparent);color:var(--dsw-alias-state-success-primary)}
.nn-noteText{flex:1;min-width:0}
.nn-noteClose{flex:none;width:24px;height:24px;padding:0;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;font-size:13px;line-height:24px;cursor:pointer;opacity:.7}
.nn-noteClose:hover{opacity:1}
.nn-tabs{flex:none;display:flex;gap:2px;padding:0 clamp(8px,2.5vw,18px);border-bottom:.5px solid var(--dsw-alias-border-l1);overflow-x:auto;scrollbar-width:none}
.nn-tabs::-webkit-scrollbar{display:none}
.nn-tab{flex:none;display:inline-flex;align-items:center;gap:5px;height:34px;padding:0 10px;border:0;border-bottom:2px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13.5px;cursor:pointer;white-space:nowrap}
.nn-tab:hover{color:var(--dsw-alias-label-primary)}
.nn-tab[aria-selected=true]{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-brand-primary)}
.nn-tabCount{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;font-variant-numeric:tabular-nums}
.nn-body{flex:1;min-height:0;display:flex;overflow:hidden}
.nn-scroll{flex:1;min-width:0;min-height:0;overflow:auto;scrollbar-gutter:stable}
.nn-content{max-width:1080px;margin:0 auto;padding:12px clamp(10px,2.5vw,20px) 48px}
.nn-contentWide{max-width:none;max-height:none}
.nn-center{display:flex;flex:1;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:32px 16px;color:var(--dsw-alias-label-secondary)}
.nn-hint{margin:0;font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.nn-spinner{width:14px;height:14px;border-radius:50%;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-brand-primary);animation:nn-spin .9s linear infinite}
@keyframes nn-spin{to{transform:rotate(360deg)}}
.nn-card{padding:10px 12px;border:.5px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-base)}
.nn-card+.nn-card{margin-top:8px}
.nn-cardHead{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:8px}
.nn-cardTitle{margin:0;font-size:15px;font-weight:600;line-height:22px}
.nn-cardSub{font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.nn-formStack{min-width:0}
.nn-section{margin-bottom:10px;min-width:0}
.nn-sectionHead{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px;margin-bottom:6px}
.nn-block{display:flex;flex-direction:column;gap:6px;min-width:0}
.nn-grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin-top:6px}
.nn-grid3{display:grid;grid-template-columns:repeat(auto-fit,minmax(104px,1fr));gap:8px;margin-top:6px}
.nn-grid4{display:grid;grid-template-columns:1.6fr .6fr 1.2fr .9fr;gap:8px;align-items:start;margin-top:6px}
.nn-grid2>.nn-field,.nn-grid3>.nn-field,.nn-grid4>.nn-field{margin-top:0}
.nn-grid4 .nn-fieldLabel{font-size:12px;line-height:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nn-grid4 .nn-input{max-width:100%}
.nn-field{display:flex;flex-direction:column;gap:4px;min-width:0;margin-top:6px}
.nn-fieldLabel{font-size:12.5px;line-height:17px;color:var(--dsw-alias-label-secondary)}
.nn-fieldHint{font-size:12px;line-height:16px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.nn-input{box-sizing:border-box;width:100%;max-width:min(50%,240px);min-width:0;height:30px;padding:0 8px;border:.5px solid var(--dsw-alias-border-l2);border-radius:7px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13.5px}
.nn-input:hover{border-color:var(--dsw-alias-label-secondary)}
.nn-input:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.nn-inputNum{max-width:96px}
.nn-inputInline{max-width:180px}
.nn-field>.nn-input,.nn-guidePickField>.nn-input{align-self:flex-start}
.nn-textarea{box-sizing:border-box;width:100%;min-width:0;min-height:64px;padding:6px 8px;border:.5px solid var(--dsw-alias-border-l2);border-radius:7px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13.5px;line-height:20px;resize:vertical}
.nn-textarea:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.nn-code{box-sizing:border-box;width:100%;min-height:180px;margin:0;padding:8px;border:.5px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px;line-height:18px;white-space:pre;overflow:auto;resize:vertical}
.nn-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;box-sizing:border-box;height:28px;min-height:26px;min-width:24px;padding:0 11px;border:.5px solid var(--dsw-alias-border-l2);border-radius:14px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:26px;cursor:pointer;white-space:nowrap}
.nn-btn:hover{background:var(--dsw-alias-bg-layer-2)}
.nn-btn[disabled]{opacity:.5;cursor:default}
.nn-btnPrimary{border-color:transparent;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}
.nn-btnPrimary:hover{background:color-mix(in oklab,var(--dsw-alias-brand-primary) 84%,var(--dsw-alias-label-primary))}
.nn-btnGhost{border:.5px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary)}
.nn-btnGhost:hover{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2)}
.nn-btnDanger{border-color:color-mix(in oklab,var(--dsw-alias-state-error-primary) 45%,transparent);color:var(--dsw-alias-state-error-primary)}
.nn-btnDanger:hover{background:color-mix(in oklab,var(--dsw-alias-state-error-primary) 10%,transparent)}
.nn-btnSmall{height:26px;min-height:24px;min-width:24px;padding:0 9px;font-size:12.5px;line-height:24px;border-radius:13px}
.nn-btnBlock{width:100%;height:36px;font-size:14px;border-radius:18px}
.nn-link{padding:2px 0;border:0;background:transparent;color:var(--dsw-alias-brand-primary);font:inherit;font-size:12.5px;line-height:18px;cursor:pointer}
.nn-link:hover{text-decoration:underline}
.nn-chips{display:flex;flex-wrap:wrap;gap:4px}
.nn-chip{display:inline-flex;align-items:center;height:26px;min-width:26px;padding:0 9px;border:.5px solid var(--dsw-alias-border-l2);border-radius:13px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12.5px;line-height:24px;cursor:pointer;white-space:nowrap}
.nn-chip:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.nn-chip[aria-pressed=true]{border-color:transparent;background:color-mix(in oklab,var(--dsw-alias-brand-primary) 16%,transparent);color:var(--dsw-alias-brand-primary)}
.nn-catWrap{position:relative;min-width:0;max-width:min(50%,240px)}
.nn-catTrigger{display:flex;align-items:center;gap:6px;box-sizing:border-box;width:100%;height:30px;padding:0 8px;border:.5px solid var(--dsw-alias-border-l2);border-radius:7px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:28px;text-align:left;cursor:pointer}
.nn-catTrigger:hover{border-color:var(--dsw-alias-label-secondary)}
.nn-catTrigger:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.nn-catValue{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nn-catCaret{flex:none;font-size:10px;line-height:1;color:var(--dsw-alias-label-secondary)}
.nn-catPop{position:absolute;top:calc(100% + 4px);left:0;z-index:40;box-sizing:border-box;display:flex;flex-direction:column;gap:1px;width:max(214px,100%);max-height:286px;padding:4px;overflow:auto;border:.5px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-base);box-shadow:0 6px 18px color-mix(in oklab,var(--dsw-alias-label-primary) 16%,transparent)}
.nn-catOption{display:flex;align-items:center;gap:6px;box-sizing:border-box;min-height:26px;padding:2px 6px;border-radius:6px;color:var(--dsw-alias-label-primary);font-size:13px;line-height:18px;cursor:pointer;user-select:none}
.nn-catOption:hover,.nn-catOption:focus-visible{background:var(--dsw-alias-bg-layer-2);outline:none}
.nn-catOption[data-on=true]{color:var(--dsw-alias-brand-primary);background:color-mix(in oklab,var(--dsw-alias-brand-primary) 10%,transparent)}
.nn-catBox{flex:none;display:flex;align-items:center;justify-content:center;width:14px;height:14px;border:.5px solid var(--dsw-alias-border-l2);border-radius:4px;font-size:11px;line-height:12px;color:var(--dsw-alias-bg-base)}
.nn-catOption[data-on=true] .nn-catBox{border-color:transparent;background:var(--dsw-alias-brand-primary)}
.nn-catName{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nn-catCount{flex:none;font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.nn-catOption[data-taken=true] .nn-catName{color:var(--dsw-alias-label-secondary)}
.nn-formActions{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;margin-top:10px;padding-top:10px;border-top:.5px solid var(--dsw-alias-border-l1)}
.nn-formActionsEnd{margin-left:auto}
.nn-btnBig{height:40px;min-height:40px;padding:0 18px;font-size:15px;line-height:38px;border-radius:20px}
.nn-btnMid{height:34px;min-height:34px;padding:0 13px;font-size:13.5px;line-height:32px;border-radius:17px}
.nn-btnToggle{height:34px;min-height:34px;padding:0 13px;border:.5px solid var(--dsw-alias-border-l2);border-radius:17px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:32px;white-space:nowrap}
.nn-btnToggle:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.nn-btnToggle[aria-checked=true]{border-color:transparent;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}
.nn-btnToggle[aria-checked=true]:hover{background:color-mix(in oklab,var(--dsw-alias-brand-primary) 84%,var(--dsw-alias-label-primary))}
.nn-btnToggle[disabled]{opacity:.5;cursor:default}
.nn-btnToggle[disabled]:hover{background:transparent;color:var(--dsw-alias-label-secondary)}
.nn-switchBtn{display:inline-flex;align-items:center;gap:8px;box-sizing:border-box;min-height:26px;padding:2px 0;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13.5px;line-height:20px;cursor:pointer;text-align:left}
.nn-switchBtn[disabled]{opacity:.5;cursor:default}
.nn-switchTrack{position:relative;flex:none;box-sizing:border-box;width:34px;height:20px;border:.5px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-2);transition:background .15s ease,border-color .15s ease}
.nn-switchBtn[aria-checked=true] .nn-switchTrack{border-color:transparent;background:var(--dsw-alias-brand-primary)}
.nn-switchKnob{position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-label-secondary);transition:transform .15s ease,background .15s ease}
.nn-switchBtn[aria-checked=true] .nn-switchKnob{transform:translateX(14px);background:var(--dsw-alias-bg-base)}
.nn-actions{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:8px}
.nn-guide{display:flex;flex-direction:column;gap:10px;max-width:600px;margin:6px auto 0;padding:16px 16px 18px;border:.5px solid var(--dsw-alias-border-l1);border-radius:12px}
.nn-guideTitle{margin:0;font-size:17px;font-weight:600;line-height:24px}
.nn-guideLead{margin:0;font-size:13.5px;line-height:21px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.nn-guidePickRow{display:flex;flex-wrap:wrap;align-items:flex-end;gap:8px;padding:8px 10px;border:.5px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1)}
.nn-guidePickField{flex:1 1 220px;min-width:0;display:flex;flex-direction:column;gap:4px}
.nn-guideInput{max-width:100%}
.nn-guideList{display:flex;flex-wrap:wrap;gap:4px}
.nn-cropper{display:grid;grid-template-columns:minmax(0,auto) minmax(0,1fr);gap:10px;align-items:start;margin-top:6px}
.nn-cropperStage{position:relative;flex:none;width:210px;max-width:100%;border:.5px solid var(--dsw-alias-border-l2);border-radius:9px;overflow:hidden;background:var(--dsw-alias-bg-layer-2)}
.nn-cropperCanvas{display:block;width:210px;height:280px;max-width:100%;touch-action:none;cursor:grab;background:transparent}
.nn-cropperCanvas:active{cursor:grabbing}
.nn-cropperEmpty{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:6px;font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary);text-align:center;pointer-events:none}
.nn-cropperEmpty .nn-btn{pointer-events:auto}
.nn-cropperSide{display:flex;flex-direction:column;gap:6px;min-width:0}
.nn-cropperRow{display:flex;align-items:center;gap:6px;min-width:0}
.nn-cropperKey{flex:none;width:28px;font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary)}
.nn-cropperVal{flex:none;min-width:40px;font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;text-align:right}
.nn-range{flex:1;min-width:0;height:22px;margin:0;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}
.nn-libWrap{display:grid;grid-template-columns:1fr 1fr;gap:10px;align-items:start}
@media (max-width:900px){.nn-libWrap{grid-template-columns:1fr}}
.nn-libPane{display:flex;flex-direction:column;gap:8px;min-width:0}
.nn-libHead{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.nn-libHint{font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.nn-pitCard{display:flex;flex-direction:column;gap:4px;padding:8px 10px;border:.5px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1)}
.nn-pitCard[data-sev=fatal]{border-color:color-mix(in oklab,#e5484d 42%,var(--dsw-alias-border-l1))}
.nn-pitHead{display:flex;flex-wrap:wrap;align-items:center;gap:6px;cursor:pointer}
.nn-pitTitle{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}
.nn-pitText{font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-primary);white-space:pre-wrap}
.nn-pitLabel{font-size:12.5px;color:var(--dsw-alias-label-secondary)}
.nn-previewBox{display:flex;align-items:flex-end;gap:8px}
.nn-previewCanvas{display:block;width:84px;height:112px;border:.5px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-bg-layer-2)}
.nn-skillCard{padding:8px 10px;border:.5px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-base)}
.nn-skillCard+.nn-skillCard{margin-top:6px}
.nn-skillHead{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;margin-bottom:2px}
.nn-skillName{font-size:14px;font-weight:600;line-height:20px;color:var(--dsw-alias-label-primary)}
.nn-matches{display:flex;flex-direction:column;gap:6px;margin-top:8px;padding-top:8px;border-top:.5px solid var(--dsw-alias-border-l1)}
.nn-match{padding:6px 8px;border:.5px solid var(--dsw-alias-border-l1);border-radius:8px}
.nn-matchHead{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px}
.nn-matchName{font-size:14px;font-weight:600;line-height:20px}
.nn-matchMeta{font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary)}
.nn-matchDesc{margin:2px 0 0;font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.nn-matchCode{margin:4px 0 0}
.nn-records{display:grid;grid-template-columns:repeat(auto-fill,minmax(232px,1fr));gap:8px}
/* 收藏页：固定大小的宫格，卡片不随文字或确认条伸缩 */
.nn-records[data-kind=favorite]{grid-template-columns:repeat(auto-fill,200px);justify-content:start}
.nn-records[data-kind=favorite] .nn-record{height:272px;box-sizing:border-box;overflow:hidden}
.nn-records[data-kind=favorite] .nn-recordName,.nn-records[data-kind=favorite] .nn-recordMeta{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;overflow-wrap:normal}
.nn-records[data-kind=favorite] .nn-recordActions{margin-top:auto}
.nn-record{position:relative;display:flex;flex-direction:column;gap:6px;min-width:0;padding:8px 10px;border:.5px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-base)}
.nn-recordTop{display:flex;gap:8px;min-width:0}
.nn-thumb{flex:none;display:flex;align-items:center;justify-content:center;width:44px;height:58px;border:.5px solid var(--dsw-alias-border-l1);border-radius:6px;overflow:hidden;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.nn-thumb img{display:block;width:100%;height:100%;object-fit:cover}
.nn-thumb svg{width:22px;height:26px}
.nn-recordMain{min-width:0;flex:1;display:flex;flex-direction:column;gap:2px}
.nn-recordName{font-size:14px;font-weight:600;line-height:20px;overflow-wrap:anywhere}
.nn-recordMeta{font-size:12.5px;line-height:17px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.nn-recordActions{display:flex;flex-wrap:wrap;gap:4px;margin-top:2px}
/* 删除确认是贴在卡片底部的固定高度条，文字一律省略，不会把卡片撑变形 */
.nn-confirm{position:absolute;left:0;right:0;bottom:0;height:36px;box-sizing:border-box;display:flex;align-items:center;gap:4px;padding:4px 6px;overflow:hidden;border-top:.5px solid color-mix(in oklab,var(--dsw-alias-state-error-primary) 40%,transparent);border-radius:0 0 10px 10px;background:color-mix(in oklab,var(--dsw-alias-state-error-primary) 10%,var(--dsw-alias-bg-base));font-size:12px;line-height:16px;color:var(--dsw-alias-state-error-primary)}
.nn-confirmText{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
/* 勾选式开关 */
.nn-check{display:inline-flex;align-items:center;gap:5px;font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-primary);cursor:pointer;user-select:none}
.nn-checkBox{width:14px;height:14px;margin:0;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}
.nn-check[data-disabled=true]{opacity:.45;cursor:not-allowed}
.nn-check[data-disabled=true] .nn-checkBox{cursor:not-allowed}
.nn-resultBar{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin-bottom:8px}
.nn-resultName{font-size:15px;font-weight:600;line-height:23px;overflow-wrap:anywhere}
.nn-analysis{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border:.5px solid var(--dsw-alias-border-l1);border-radius:10px;margin-bottom:8px}
.nn-analysisRow{display:flex;flex-wrap:wrap;gap:6px;align-items:baseline}
.nn-analysisKey{flex:none;width:78px;font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.nn-analysisVal{flex:1;min-width:0;font-size:12.5px;line-height:19px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.nn-warnList{margin:0;padding-left:16px;font-size:12.5px;line-height:19px;color:var(--dsw-alias-state-warn-primary)}
.nn-warnBox{padding:8px 10px;border-radius:8px;border:.5px solid color-mix(in oklab,var(--dsw-alias-state-warn-primary) 40%,transparent);background:color-mix(in oklab,var(--dsw-alias-state-warn-primary) 8%,transparent);margin-bottom:8px}
.nn-split{display:grid;grid-template-columns:160px minmax(0,1fr);gap:0;border:.5px solid var(--dsw-alias-border-l1);border-radius:10px;overflow:hidden;min-height:0}
.nn-tree{display:flex;flex-direction:column;gap:1px;padding:6px;border-right:.5px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);min-width:0}
.nn-treeItem{display:flex;align-items:center;gap:5px;box-sizing:border-box;width:100%;min-width:0;height:30px;padding:0 6px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12.5px;line-height:30px;text-align:left;cursor:pointer;overflow-wrap:anywhere}
.nn-treeItem:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.nn-treeItem[aria-current=true]{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.nn-treeDot{flex:none;width:5px;height:5px;border-radius:50%;background:var(--dsw-alias-brand-primary);opacity:0}
.nn-treeDot[data-dirty=true]{opacity:1}
.nn-codePane{display:flex;flex-direction:column;min-width:0;min-height:0}
.nn-codeHead{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:6px 8px;border-bottom:.5px solid var(--dsw-alias-border-l1)}
.nn-codeName{flex:1;min-width:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nn-codeBody{flex:1;min-height:0;display:flex;padding:6px}
.nn-codeBody .nn-code{flex:1;min-height:300px;resize:none;border:0;background:transparent;font-size:12.5px;line-height:18px}
.nn-steps{margin:6px 0 0;padding-left:16px;font-size:12.5px;line-height:19px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.nn-footActions{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:10px;padding-top:8px;border-top:.5px solid var(--dsw-alias-border-l1)}
.nn-empty{padding:18px 12px;border:.5px dashed var(--dsw-alias-border-l2);border-radius:10px;font-size:12.5px;line-height:19px;color:var(--dsw-alias-label-secondary);text-align:center;overflow-wrap:anywhere}
.nn-ver{display:inline-flex;align-items:center;flex:none;height:18px;padding:0 5px;border:.5px solid var(--dsw-alias-border-l1);border-radius:9px;color:var(--dsw-alias-label-secondary);font-size:11.5px;line-height:17px;font-variant-numeric:tabular-nums;white-space:nowrap}
.nn-ver[data-iter=true]{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
.nn-recordNameRow{display:flex;flex-wrap:wrap;align-items:center;gap:5px;min-width:0}
.nn-recordNameRow .nn-recordName{min-width:0;overflow-wrap:anywhere}
.nn-verRow{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0}
.nn-opt{display:flex;flex-direction:column;gap:6px;margin-top:8px;padding:8px 10px;border:.5px solid color-mix(in oklab,var(--dsw-alias-brand-primary) 26%,var(--dsw-alias-border-l1));border-radius:9px;background:var(--dsw-alias-bg-layer-1)}
.nn-optLead{font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.nn-optTextarea{min-height:56px}
.nn-optActions{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.nn-jobCard[data-kind=optimize]{border-color:color-mix(in oklab,var(--dsw-alias-brand-primary) 32%,var(--dsw-alias-border-l1))}
@container (max-width: 720px){
.nn-grid4{grid-template-columns:repeat(2,minmax(0,1fr))}
.nn-cropper{grid-template-columns:minmax(0,1fr)}
.nn-cropperStage{width:210px;margin:0 auto}
.nn-split{grid-template-columns:minmax(0,1fr)}
.nn-tree{flex-direction:row;flex-wrap:wrap;border-right:0;border-bottom:.5px solid var(--dsw-alias-border-l1)}
.nn-treeItem{width:auto}
.nn-metaValue{max-width:100%}
.nn-catWrap{max-width:min(50%,240px)}
}
/* 立绘与武将信息并列：左边只有立绘框，点开才进弹窗调整 */
.nn-identityRow{display:grid;grid-template-columns:132px minmax(0,1fr) minmax(0,1fr);gap:10px;align-items:start}
.nn-identityCol{display:flex;flex-direction:column;gap:6px;min-width:0}
.nn-identityCol .nn-field{margin-top:0}
.nn-hpRow{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
.nn-portraitFrame{position:relative;width:132px;height:176px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;overflow:hidden;border:.5px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-2);cursor:pointer}
.nn-portraitFrame:hover{border-color:var(--dsw-alias-brand-primary)}
.nn-portraitFrame:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.nn-portraitImg{display:block;width:100%;height:100%;object-fit:cover}
.nn-portraitEmpty{display:flex;flex-direction:column;align-items:center;gap:4px;font-size:12px;line-height:16px;color:var(--dsw-alias-label-secondary)}
.nn-portraitBadge{position:absolute;left:0;right:0;bottom:0;padding:3px 4px;font-size:11px;line-height:14px;text-align:center;color:var(--dsw-alias-label-secondary);background:color-mix(in oklab,var(--dsw-alias-bg-base) 82%,transparent)}
/* 技能一行：序号 · 技能名 · 类别 · 描述 · 删除 */
.nn-skillRow{display:grid;grid-template-columns:18px minmax(96px,132px) minmax(110px,160px) minmax(0,1fr) auto;gap:6px;align-items:start}
.nn-skillRowHead{margin:2px 0 -2px;font-size:12px;line-height:16px;color:var(--dsw-alias-label-secondary)}
.nn-skillRowHead .nn-skillHeadCell{padding:0 2px}
.nn-skillNo{font-size:12px;line-height:30px;text-align:center;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.nn-skillNameInput{min-width:0}
.nn-skillDescArea{min-height:54px;resize:vertical}
.nn-skillRow .nn-catWrap{max-width:100%}
/* AI 思考过程：像对话里的思考块，可展开、自动跟到底 */
.nn-think{margin:6px 0 0;padding:8px 10px;max-height:38vh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:12.5px;line-height:19px}
/* 立绘调整弹窗 */
.nn-modal{position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.45)}
.nn-modalCard{width:min(720px,100%);max-height:88vh;overflow:auto;box-sizing:border-box;padding:12px;border:.5px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-base);box-shadow:0 12px 36px rgba(0,0,0,.28)}
.nn-modalFoot{display:flex;justify-content:flex-end;gap:6px;margin-top:10px}
@container (max-width: 900px){
.nn-identityRow{grid-template-columns:110px minmax(0,1fr)}
.nn-portraitFrame{width:110px;height:146px}
}
@container (max-width: 640px){
.nn-identityRow{grid-template-columns:minmax(0,1fr)}
.nn-portraitFrame{width:110px;height:146px;margin:0 auto}
.nn-skillRow{grid-template-columns:18px minmax(0,1fr)}
.nn-skillRow>.nn-catWrap,.nn-skillRow>.nn-skillDescArea{grid-column:2}
.nn-skillRow>.nn-btn{grid-column:2;justify-self:end}
}
`;

		/* ------------------------------------------------------------------ *
		 * DOM shorthands                                                      *
		 * ------------------------------------------------------------------ */
		const div = (cls, props, ...kids) => h('div', { className: cls, ...(props ?? {}) }, ...kids);
		const span = (cls, props, ...kids) => h('span', { className: cls, ...(props ?? {}) }, ...kids);
		const btn = (cls, props, ...kids) => h('button', { type: 'button', className: cls, ...(props ?? {}) }, ...kids);
		const input = (cls, props) => h('input', { className: cls, ...(props ?? {}) });
		const textarea = (cls, props) => h('textarea', { className: cls, ...(props ?? {}) });
		const listItem = (cls, props, ...kids) => h('li', { className: cls, ...(props ?? {}) }, ...kids);

		/* ------------------------------------------------------------------ *
		 * Small pure helpers                                                  *
		 * ------------------------------------------------------------------ */
		const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

		/** @returns the next number, or the fallback when the input is not a number. */
		const asNumber = (value, fallback) => {
			const parsed = Number(value);
			return Number.isFinite(parsed) ? parsed : fallback;
		};

		/** @returns a human readable timestamp; the raw value when unparsable. */
		const fmtTime = (value) => {
			if (typeof value !== 'string' || value === '') return '—';
			const date = new Date(value);
			if (Number.isNaN(date.getTime())) return value;
			return date.toLocaleString();
		};

		/** @returns a safe list from a possibly broken payload field. */
		const asList = (value) => (Array.isArray(value) ? value : []);

		/** @returns an object from a possibly broken payload field. */
		const asMap = (value) => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {});

		/** @returns a displayable string, or the fallback. */
		const asText = (value, fallback) => (typeof value === 'string' && value !== '' ? value : fallback);

		/** @returns the message of anything thrown. */
		const readError = (error) => {
			if (error === null || error === undefined) return '';
			if (typeof error === 'string') return error;
			return String(error.message ?? error);
		};

		/**
		 * English transport strings never reach a Chinese panel: each known one
		 * is mapped, and the raw text stays in parentheses for bug reports.
		 */
		const ERROR_TEXT = {
			'invalid JSON response': '响应不是合法 JSON',
			'request timed out': '请求超时',
			'request aborted': '请求已取消',
			'generate returned no id': '生成任务没有返回 id',
			'optimize returned no id': '优化任务没有返回 id',
		};
		const errorText = (raw) => {
			const mapped = ERROR_TEXT[raw];
			return mapped === undefined ? raw : `${mapped}（${raw}）`;
		};

		/** @returns "a, b, c" split into pinyin syllables. */
		const splitPinyin = (value) =>
			String(value === undefined || value === null ? '' : value)
				.split(/[,，、\s]+/)
				.map((piece) => piece.trim())
				.filter((piece) => piece !== '');

		/**
		 * @returns the normalized category list of one skill card. `普通技` is the
		 *   default and never coexists with a real category: SPEC §2 defines it as
		 *   "no official marker", so it always yields to anything else.
		 */
		const normalizeCats = (value) => {
			const picked = asList(value).filter((id) => CATEGORY_IDS.includes(id) && id !== 'normal');
			if (picked.length === 0) return ['normal'];
			return picked.filter((id, at) => picked.indexOf(id) === at);
		};

		/**
		 * @returns the skills with at most one `zhu` category, keeping the first
		 *   holder. The card list enforces this on every pick; this keeps a stored
		 *   draft or an older record from violating it on the way in.
		 */
		const dedupeZhu = (skills) => {
			let taken = false;
			return skills.map((skill) => {
				const cats = normalizeCats(skill.categories);
				if (!cats.includes('zhu')) return { ...skill, categories: cats };
				if (!taken) {
					taken = true;
					return { ...skill, categories: cats };
				}
				return { ...skill, categories: normalizeCats(cats.filter((id) => id !== 'zhu')) };
			});
		};

		/** @returns the empty skill card; an untouched card reads as 普通技. */
		const emptySkill = () => ({ name: '', description: '', categories: ['normal'] });

		/** @returns the localized label of one category id. */
		const catLabel = (t, id) => t('cat.' + id);

		/** @returns the display name of a skill, falling back to its position. */
		const skillLabel = (t, skill, at) => {
			const name = asText(asMap(skill).name, '').trim();
			return name === '' ? t('skillIndex', { index: at + 1 }) : name;
		};

		/**
		 * @returns the reference-library count per category id, so the dropdown can
		 *   show how much material each choice has. A library generated before
		 *   `normal` existed simply carries no entry for it.
		 */
		const categoryCounts = (categories) => {
			const table = {};
			for (const entry of asList(categories)) {
				const id = asText(asMap(entry).id, '');
				const count = asNumber(asMap(entry).count, -1);
				if (id !== '' && count >= 0) table[id] = Math.round(count);
			}
			return table;
		};

		/**
		 * @returns the skill list with the legacy `isZhugong` flag folded into the
		 *   `zhu` category. Records and drafts written before this round carry the
		 *   flag only; the Host derives the carrier from the category now.
		 */
		const foldLegacyZhu = (skills, legacy) => {
			if (legacy !== true) return skills;
			if (skills.length === 0) return skills;
			if (skills.some((skill) => asList(skill.categories).includes('zhu'))) return skills;
			return skills.map((skill, index) =>
				index === 0 ? { ...skill, categories: normalizeCats(asList(skill.categories).concat(['zhu'])) } : skill,
			);
		};

		/** @returns a fresh form. */
		const emptyForm = () => ({
			name: '',
			prefix: '',
			pinyin: '',
			sex: 'male',
			sexCustom: '',
			group: 'qun',
			groupCustom: '',
			hp: '4',
			maxHp: '4',
			hujia: '0',
			packName: '',
			autoInstall: false,
			skills: [emptySkill()],
		});

		/** @returns true when the form carries nothing worth a draft. */
		const formIsEmpty = (form) => {
			const base = emptyForm();
			if (form.name.trim() !== '') return false;
			if (form.prefix.trim() !== '') return false;
			if (form.pinyin.trim() !== '') return false;
			if (form.packName.trim() !== '') return false;
			if (form.sex !== base.sex || form.group !== base.group) return false;
			if (form.sexCustom.trim() !== '' || form.groupCustom.trim() !== '') return false;
			return !asList(form.skills).some(
				(skill) =>
					asText(skill?.name, '').trim() !== '' ||
					asText(skill?.description, '').trim() !== '' ||
					asList(skill?.categories).some((id) => id !== 'normal'),
			);
		};

		/**
		 * @returns the form payload of SPEC.md §4 from the UI state. `isZhugong` is
		 *   no longer sent: the Host derives the carrier from the `zhu` category.
		 */
		const toPayload = (form, defaultPack) => {
			const chosen = String(form.packName ?? '').trim();
			const packName = chosen === '' ? String(defaultPack ?? 'diy') : chosen;
			return {
				name: form.name.trim(),
				prefix: form.prefix.trim(),
				pinyin: splitPinyin(form.pinyin),
				names: '',
				sex: SEX_IDS.includes(form.sex) ? form.sex : 'male',
				sexCustom: form.sex === 'custom' ? form.sexCustom.trim() : '',
				group: GROUP_IDS.includes(form.group) ? form.group : 'qun',
				groupCustom: form.group === 'custom' ? form.groupCustom.trim() : '',
				hp: asNumber(form.hp, 4),
				maxHp: asNumber(form.maxHp, 4),
				hujia: asNumber(form.hujia, 0),
				packName: packName,
				autoInstall: form.autoInstall === true,
				skills: form.skills.map((skill) => ({
					name: skill.name.trim(),
					description: skill.description.trim(),
					categories: normalizeCats(skill.categories),
					audio: 2,
				})),
			};
		};

		/** @returns the validation problems, in display order. */
		const validateForm = (form, say) => {
			const problems = [];
			if (form.name.trim() === '') problems.push(say('errName'));
			const hp = Number(form.hp);
			const maxHp = Number(form.maxHp);
			const hujia = Number(form.hujia);
			if (!Number.isInteger(hp) || hp < 1 || hp > 10) problems.push(say('errHp'));
			if (!Number.isInteger(maxHp) || maxHp < 1 || maxHp > 10) problems.push(say('errMaxHp'));
			else if (Number.isInteger(hp) && maxHp < hp) problems.push(say('errMaxHpHp'));
			if (!Number.isInteger(hujia) || hujia < 0 || hujia > 10) problems.push(say('errHujia'));
			const described = form.skills.filter((skill) => skill.description.trim() !== '');
			if (described.length === 0) problems.push(say('errSkills'));
			else if (form.skills.some((skill) => skill.description.trim() === '')) problems.push(say('errSkillDesc'));
			return problems;
		};

		/** @returns a form rebuilt from a RecordMeta, tolerating missing fields. */
		const formFromRecord = (record) => {
			const safe = asMap(record);
			const skills = dedupeZhu(
				foldLegacyZhu(
					asList(safe.skills)
						.slice(0, MAX_SKILLS)
						.map((item) => {
							if (item !== null && typeof item === 'object') {
								return {
									name: asText(item.name, ''),
									description: asText(item.description, ''),
									categories: normalizeCats(item.categories),
								};
							}
							return { name: asText(item, ''), description: '', categories: ['normal'] };
						}),
					safe.isZhugong,
				),
			);
			return {
				name: asText(safe.name, ''),
				prefix: '',
				pinyin: '',
				sex: SEX_IDS.includes(safe.sex) ? safe.sex : 'male',
				sexCustom: '',
				group: GROUP_IDS.includes(safe.group) ? safe.group : 'qun',
				groupCustom: '',
				hp: String(Number.isInteger(safe.hp) ? safe.hp : 4),
				maxHp: String(Number.isInteger(safe.maxHp) ? safe.maxHp : 4),
				hujia: String(Number.isInteger(safe.hujia) ? safe.hujia : 0),
				packName: '',
				autoInstall: false,
				skills: skills.length > 0 ? skills : [emptySkill()],
			};
		};

		/**
		 * Rebuild the editable form from the exact form the Host stored, so a
		 * draft reopens with its descriptions, categories and pack name intact.
		 * @returns the UI form; unknown values fall back to the record meta.
		 */
		const formFromStored = (stored, record) => {
			const safe = asMap(stored);
			const base = formFromRecord(record);
			if (Object.keys(safe).length === 0) return base;
			// A stored `custom` keeps its free text in `sexCustom` / `groupCustom`,
			// while an older record may carry the free text right in the enum field.
			const sexRaw = asText(safe.sex, base.sex);
			const groupRaw = asText(safe.group, base.group);
			const sex = SEX_IDS.includes(sexRaw) ? sexRaw : 'custom';
			const group = GROUP_IDS.includes(groupRaw) ? groupRaw : 'custom';
			const skills = dedupeZhu(
				foldLegacyZhu(
					asList(safe.skills)
						.slice(0, MAX_SKILLS)
						.map((item) => {
							const entry = asMap(item);
							return {
								name: asText(entry.name, ''),
								description: asText(entry.description, ''),
								categories: normalizeCats(entry.categories),
							};
						}),
					safe.isZhugong,
				),
			);
			return {
				name: asText(safe.name, base.name),
				prefix: asText(safe.prefix, ''),
				pinyin: asList(safe.pinyin).join(', '),
				sex,
				sexCustom: sex === 'custom' ? asText(safe.sexCustom, SEX_IDS.includes(sexRaw) ? '' : sexRaw) : '',
				group,
				groupCustom: group === 'custom' ? asText(safe.groupCustom, GROUP_IDS.includes(groupRaw) ? '' : groupRaw) : '',
				hp: String(Number.isInteger(safe.hp) ? safe.hp : base.hp),
				maxHp: String(Number.isInteger(safe.maxHp) ? safe.maxHp : base.maxHp),
				hujia: String(Number.isInteger(safe.hujia) ? safe.hujia : base.hujia),
				packName: asText(safe.packName, ''),
				autoInstall: safe.autoInstall === true,
				skills: skills.length > 0 ? skills : [emptySkill()],
			};
		};

		/** @returns the ordered file names of one record, unknown ones appended. */
		const fileNames = (files) => {
			const known = FILE_ORDER.filter((name) => typeof files[name] === 'string');
			const extra = Object.keys(files).filter((name) => FILE_ORDER.indexOf(name) === -1 && typeof files[name] === 'string');
			return known.concat(extra);
		};

		/** @returns the first file worth showing, or ''. */
		const firstFileName = (files) => {
			const names = fileNames(files);
			return names.length > 0 ? names[0] : '';
		};

		/** @returns the localized label of a stored enumeration value. */
		const enumLabel = (t, keys, value, fallbackKey) => {
			const key = keys[value];
			if (key !== undefined) return t(key);
			return asText(value, t(fallbackKey));
		};

		/**
		 * The version is plugin bookkeeping only: it lives in `record.json` and
		 * the panel, never in a generated file name or file body.
		 * @returns the recorded version string, or '' when a record predates it.
		 */
		const recordVersion = (record) => asText(asMap(record).version, '');

		/** @returns how many optimize runs a record went through; 0 = first release. */
		const recordIteration = (record) => {
			const value = asMap(record).iteration;
			return Number.isInteger(value) && value > 0 ? value : 0;
		};

		/** @returns true when the Host accepts an optimize run on this record. */
		const canOptimize = (record) => {
			const status = asText(asMap(record).status, '');
			return status === 'history' || status === 'favorite';
		};

		/** @returns the `V1.1` badge; an optimized version is outline-branded. */
		const versionBadge = (record) => {
			const version = recordVersion(record);
			if (version === '') return null;
			return span('nn-ver', { 'data-iter': recordIteration(record) > 0 ? 'true' : 'false' }, `V${version}`);
		};

		/**
		 * @returns the lineage label of an optimized record. The Host's RecordMeta
		 *   carries no parent version, so the iteration count stands in for it.
		 */
		const parentLabel = (t, record) => {
			const safe = asMap(record);
			const parentVersion = asText(safe.parentVersion, '');
			if (parentVersion !== '') return t('optBasedOnShort', { version: parentVersion });
			return t('optIteration', { count: recordIteration(safe) });
		};

		/** @returns a compact token count: 980, 12.3k, 1.2M. */
		const fmtCount = (value) => {
			const count = Math.max(0, asNumber(value, 0));
			if (count >= 1000000) return `${Math.round(count / 100000) / 10}M`;
			if (count >= 10000) return `${Math.round(count / 100) / 10}k`;
			return String(Math.round(count));
		};

		/** @returns one percentage with at most one decimal: 42.3%. */
		const fmtPct = (value) => `${Math.round(Math.max(0, asNumber(value, 0)) * 10) / 10}%`;

		/** @returns the parts of one `/state` usage block, or null when unused. */
		const usageSummary = (usage) => {
			const safe = asMap(usage);
			const tokens = asNumber(safe.inputTokens, 0) + asNumber(safe.outputTokens, 0);
			const calls = Math.max(0, asNumber(safe.calls, 0));
			if (tokens === 0 && calls === 0) return null;
			return { tokens: fmtCount(tokens), rate: fmtPct(safe.hitRate), calls: String(Math.round(calls)) };
		};

		/** @returns `{ provider, model }` of a route payload, or null when incomplete. */
		const asRoute = (value) => {
			const safe = asMap(value);
			const provider = asText(safe.provider, '');
			const model = asText(safe.model, '');
			return provider === '' || model === '' ? null : { provider, model };
		};

		/** @returns the `<select>` value of one route; `''` means "follow the default". */
		const routeKey = (route) => (route === null ? '' : JSON.stringify([route.provider, route.model]));

		/** @returns the route encoded by a `<select>` value, or null for the default. */
		const routeFromKey = (key) => {
			if (typeof key !== 'string' || key === '') return null;
			try {
				const parts = JSON.parse(key);
				if (!Array.isArray(parts) || parts.length !== 2) return null;
				return asRoute({ provider: parts[0], model: parts[1] });
			} catch {
				return null;
			}
		};

		/**
		 * @returns the `<select>` value mirroring `/models.selected`. A selection
		 *   that merely repeats the DSH default is collapsed to `''` so the
		 *   "follow the default model" entry stays the visible choice.
		 */
		const modelsPick = (payload) => {
			const safe = asMap(payload);
			const selected = asRoute(safe.selected);
			if (selected === null) return '';
			const fallback = asRoute(safe.defaultModel);
			if (fallback !== null && fallback.provider === selected.provider && fallback.model === selected.model) return '';
			return routeKey(selected);
		};

		/* ------------------------------------------------------------------ *
		 * Network                                                             *
		 * ------------------------------------------------------------------ */
		class ApiError extends Error {
			constructor(message, detail) {
				super(message);
				this.name = 'ApiError';
				this.status = detail?.status ?? 0;
				this.cancelled = detail?.cancelled === true;
			}
		}

		/**
		 * One fetch for every request the panel makes: prefix, JSON headers,
		 * `ok:false` handling, timeout and caller-side abort.
		 * `raw: true` returns the body as a Blob (the portrait PNG) instead of JSON.
		 * The verb is inferred from the body: a request that carries one is a
		 * POST, because every Host route that takes a body is POST-only and a
		 * browser refuses a GET with one.
		 * @param path - route below `/dsh-noname/api`.
		 * @param options - `{ method, body, signal, timeout, raw, accept }`;
		 *   `timeout: 0` disables the timer.
		 */
		async function api(path, options) {
			const opts = options ?? {};
			const controller = new AbortController();
			const caller = opts.signal ?? null;
			let abortedByCaller = false;
			const forward = () => {
				abortedByCaller = true;
				controller.abort();
			};
			if (caller !== null) {
				if (caller.aborted) {
					abortedByCaller = true;
					controller.abort();
				} else {
					caller.addEventListener('abort', forward);
				}
			}
			const timeoutMs = typeof opts.timeout === 'number' ? opts.timeout : DEFAULT_TIMEOUT;
			const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : 0;
			const headers = { accept: opts.accept ?? 'application/json' };
			const method = opts.method ?? (opts.body !== undefined ? 'POST' : 'GET');
			const init = { method, headers, signal: controller.signal };
			if (opts.body !== undefined) {
				headers['content-type'] = 'application/json';
				init.body = JSON.stringify(opts.body);
			}
			try {
				const response = await fetch(ENDPOINT + path, init);
				if (opts.raw === true) {
					if (!response.ok) throw new ApiError(`HTTP ${response.status}`, { status: response.status });
					return await response.blob();
				}
				const text = await response.text();
				let payload = null;
				if (text !== '') {
					try {
						payload = JSON.parse(text);
					} catch {
						payload = null;
					}
				}
				if (!response.ok) {
					const message = asText(asMap(payload).error, `HTTP ${response.status}`);
					throw new ApiError(message, { status: response.status });
				}
				if (payload === null) throw new ApiError(errorText('invalid JSON response'), { status: response.status });
				return payload;
			} catch (error) {
				if (error instanceof ApiError) throw error;
				if (controller.signal.aborted) {
					throw new ApiError(errorText(abortedByCaller ? 'request aborted' : 'request timed out'), { cancelled: abortedByCaller });
				}
				throw new ApiError(readError(error));
			} finally {
				if (timer !== 0) clearTimeout(timer);
				if (caller !== null) caller.removeEventListener('abort', forward);
			}
		}

		/** @returns the record portrait URL the Host serves. */
		const portraitUrl = (id) => `${ENDPOINT}/portrait?id=${encodeURIComponent(String(id))}`;

		/** @returns the draft portrait URL the Host serves. */
		const draftPortraitUrl = () => `${ENDPOINT}/draft/portrait`;

		/** @returns a decoded image element for a URL or data URL. */
		function loadImage(src) {
			return new Promise((resolve, reject) => {
				const image = new Image();
				image.onload = () => resolve(image);
				image.onerror = () => reject(new Error('image decode failed'));
				image.src = src;
			});
		}

		/** @returns the data URL of a picked file. */
		function readFileDataUrl(file) {
			return new Promise((resolve, reject) => {
				const reader = new FileReader();
				reader.onload = () => resolve(String(reader.result ?? ''));
				reader.onerror = () => reject(new Error('file read failed'));
				reader.readAsDataURL(file);
			});
		}

		/** Turn a served PNG record portrait into the JPEG the install route wants. */
		async function portraitToJpeg(id, signal) {
			const blob = await api('/portrait?id=' + encodeURIComponent(String(id)), {
				raw: true,
				accept: 'image/png,image/*',
				timeout: 30000,
				signal,
			});
			if (blob === null || blob.size === 0) return null;
			const url = URL.createObjectURL(blob);
			try {
				const image = await loadImage(url);
				const canvas = document.createElement('canvas');
				canvas.width = Math.max(1, image.width);
				canvas.height = Math.max(1, image.height);
				const context = canvas.getContext('2d');
				if (context === null) return null;
				context.drawImage(image, 0, 0);
				return canvas.toDataURL('image/jpeg', 0.92);
			} finally {
				URL.revokeObjectURL(url);
			}
		}

		/* ------------------------------------------------------------------ *
		 * Cropper geometry                                                    *
		 * ------------------------------------------------------------------ */
		/** Cover fit: the frame is filled, the image may overflow. */
		const coverView = (image) => ({
			x: 0,
			y: 0,
			zoom: image === null ? 1 : Math.max(VIEW_W / image.width, VIEW_H / image.height),
			angle: 0,
		});

		/** Contain fit: the whole image is visible inside the frame. */
		const containView = (image) => ({
			x: 0,
			y: 0,
			zoom: image === null ? 1 : Math.min(VIEW_W / image.width, VIEW_H / image.height),
			angle: 0,
		});

		/**
		 * Paint one frame of the crop scene at `width` × `height`.
		 * `view` is expressed in viewport pixels, so the factor keeps the
		 * exported 600×800 frame pixel-identical to the 300×400 preview.
		 */
		function paintFrame(canvas, width, height, image, view) {
			if (canvas === null || canvas === undefined) return;
			const context = canvas.getContext('2d');
			if (context === null) return;
			context.setTransform(1, 0, 0, 1, 0, 0);
			context.clearRect(0, 0, width, height);
			if (image === null || image === undefined) return;
			const ratio = width / VIEW_W;
			context.save();
			context.translate(width / 2 + view.x * ratio, height / 2 + view.y * ratio);
			context.rotate((view.angle * Math.PI) / 180);
			context.scale(view.zoom * ratio, view.zoom * ratio);
			context.drawImage(image, -image.width / 2, -image.height / 2);
			context.restore();
		}

		/**
		 * Cancel a wheel gesture so it can neither scroll the panel nor nudge a
		 * slider value. Zoom and rotation are slider-only on purpose.
		 */
		function blockWheel(event) {
			if (event !== null && event !== undefined && typeof event.preventDefault === 'function') event.preventDefault();
		}

		/* ------------------------------------------------------------------ *
		 * Shared little components                                            *
		 * ------------------------------------------------------------------ */
		/** Sidebar icon: a character card with a skill glyph. */
		function PanelIcon(props) {
			const size = Number(props?.size) > 0 ? Number(props.size) : 20;
			return h(
				'svg',
				{
					width: size,
					height: size,
					viewBox: '0 0 24 24',
					fill: 'none',
					stroke: 'currentColor',
					strokeWidth: props?.active ? 1.7 : 1.5,
					strokeLinecap: 'round',
					strokeLinejoin: 'round',
					'aria-hidden': true,
					style: { display: 'block' },
				},
				h('rect', { x: 3.2, y: 2.6, width: 17.6, height: 18.8, rx: 3.4 }),
				h('circle', { cx: 12, cy: 9, r: 2.6 }),
				h('path', { d: 'M7.6 17.4c.7-2.3 2.4-3.4 4.4-3.4s3.7 1.1 4.4 3.4' }),
			);
		}

		/** A labelled form control. */
		function field(label, control, hint) {
			return div(
				'nn-field',
				{ key: label },
				span('nn-fieldLabel', null, label),
				control,
				hint ? span('nn-fieldHint', null, hint) : null,
			);
		}

		/** One horizontal row of selectable chips. */
		function ChipRow(props) {
			const items = props.items;
			const value = props.value;
			const onPick = props.onPick;
			return div(
				'nn-chips',
				props.className ? { className: 'nn-chips ' + props.className } : null,
				...items.map((item) =>
					btn(
						'nn-chip',
						{
							key: item.id,
							'aria-pressed': value === item.id,
							onClick: () => onPick(item.id),
						},
						item.label,
					),
				),
			);
		}

		/** The silhouette shown when a record has no portrait. */
		function Silhouette() {
			return h(
				'svg',
				{ width: 30, height: 36, viewBox: '0 0 24 28', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, 'aria-hidden': true },
				h('rect', { x: 1.2, y: 1.2, width: 21.6, height: 25.6, rx: 3 }),
				h('circle', { cx: 12, cy: 10, r: 3.1 }),
				h('path', { d: 'M5.6 22.4c.8-3.6 3.4-5.4 6.4-5.4s5.6 1.8 6.4 5.4' }),
			);
		}

		/**
		 * The running-job strip. Generation and optimization share one Host job
		 * queue, so they share this card; only the stage words and the cancel
		 * label differ.
		 */
		function JobCard(props) {
			const t = props.t;
			const job = asMap(props.job);
			const optimize = asText(job.kind, 'generate') === 'optimize';
			const stage = asText(job.stage, '');
			const keys = optimize ? OPT_STAGE_KEYS : STAGE_KEYS;
			const label = t(keys[stage] ?? (optimize ? 'optStageMatching' : 'generatePhase1'));
			const name = asText(job.name, '');
			return div(
				'nn-card nn-jobCard',
				{ 'data-kind': optimize ? 'optimize' : 'generate' },
				div(
					'nn-cardHead',
					null,
					span('nn-spinner'),
					span(null, null, label),
					name === '' ? null : span('nn-cardSub', null, name),
					span('nn-cardSub', null, t('generateElapsed', { sec: props.elapsed || 0 })),
				),
				div(
					'nn-actions',
					{ style: { marginTop: 0 } },
					btn(
						'nn-btn nn-btnSmall nn-btnDanger',
						{ onClick: props.onCancel },
						optimize ? t('optCancelJob') : t('generateCancel'),
					),
				),
			);
		}

		/**
		 * The model's reasoning, rendered like a chat thinking block.
		 *
		 * While a job runs the text streams from `GET /job?id=`; afterwards the
		 * panel reads the newest draft's stored reasoning, so a finished run is
		 * still inspectable from the 制作中 tab.
		 */
		function ThinkingView(props) {
			const t = props.t;
			const job = props.job === null || props.job === undefined ? null : asMap(props.job);
			const liveText = job === null ? '' : asText(job.thinking, '');
			const running = job !== null && asText(job.status, '') === 'running';
			const working = asList(props.working);
			const newestId = asText(asMap(working[0]).id, '');
			const useStored = liveText === '' && newestId !== '';
			const [stored, setStored] = React.useState(null);
			const [open, setOpen] = React.useState(true);
			const boxRef = React.useRef(null);

			React.useEffect(() => {
				if (!useStored) {
					setStored(null);
					return undefined;
				}
				let cancelled = false;
				api(`/thinking?id=${encodeURIComponent(newestId)}`, { timeout: 20000, signal: props.signal })
					.then((payload) => {
						if (!cancelled) setStored(asMap(payload));
					})
					.catch(() => {
						if (!cancelled) setStored(null);
					});
				return () => {
					cancelled = true;
				};
			}, [useStored, newestId, props.signal]);

			const text = liveText !== '' ? liveText : asText(asMap(stored).thinking, '');
			const who = job !== null ? asText(job.name, '') : asText(asMap(stored).name, '');

			// Follow the tail while it grows, exactly like a chat block.
			React.useEffect(() => {
				const node = boxRef.current;
				if (node === null || node === undefined) return;
				node.scrollTop = node.scrollHeight;
			}, [text]);

			return div(
				'nn-card nn-thinkCard',
				null,
				div(
					'nn-cardHead',
					null,
					h('h2', { className: 'nn-cardTitle' }, t('thinkingTitle')),
					span('nn-cardSub', null, running ? t('thinkingLive') : text === '' ? '' : t('thinkingChars', { chars: text.length })),
					who === '' ? null : span('nn-tag', null, t('thinkingOf', { name: who })),
					btn('nn-btn nn-btnSmall', { onClick: () => setOpen(open !== true) }, open === true ? t('thinkingHide') : t('thinkingShow')),
				),
				span('nn-hint', null, t('thinkingHint')),
				open !== true
					? null
					: text === ''
						? span('nn-hint', null, t('thinkingEmpty'))
						: h('pre', { ref: boxRef, className: 'nn-think' }, text),
			);
		}

		/* ------------------------------------------------------------------ *
		 * Portrait cropper                                                    *
		 * ------------------------------------------------------------------ */
		function PortraitCropper(props) {
			const t = props.t;
			const onChange = props.onChange ?? (() => {});
			const onError = props.onError ?? (() => {});
			const viewportRef = React.useRef(null);
			const previewRef = React.useRef(null);
			const fileRef = React.useRef(null);
			const dragRef = React.useRef(null);
			const [image, setImage] = React.useState(null);
			const [view, setView] = React.useState({ x: 0, y: 0, zoom: 1, angle: 0 });
			const [sourceName, setSourceName] = React.useState('');
			// Merely opening the dialog must not overwrite the stored portrait, so
			// the export only runs after the user actually changes the frame.
			const [touched, setTouched] = React.useState(false);
			const viewRef = React.useRef(view);
			const imageRef = React.useRef(image);
			viewRef.current = view;
			imageRef.current = image;

			/** Load one image and reset the frame around it. */
			const adopt = React.useCallback((nextImage, name, markTouched) => {
				imageRef.current = nextImage;
				setImage(nextImage);
				setSourceName(name);
				setView(coverView(nextImage));
				if (markTouched === true) setTouched(true);
			}, []);

			// An existing record or draft portrait seeds the cropper once.
			React.useEffect(() => {
				const url = asText(props.sourceUrl, '');
				if (url === '' || imageRef.current !== null) return undefined;
				let cancelled = false;
				loadImage(url)
					.then((loaded) => {
						if (!cancelled) adopt(loaded, 'record', false);
					})
					.catch(() => {});
				return () => {
					cancelled = true;
				};
			}, [props.sourceUrl, adopt]);

			// Repaint both canvases whenever the image or the view moves.
			React.useEffect(() => {
				paintFrame(viewportRef.current, VIEW_W, VIEW_H, image, view);
				paintFrame(previewRef.current, EXPORT_W, EXPORT_H, image, view);
			}, [image, view]);

			// Hand the exported frame back to the form a beat after the last move.
			React.useEffect(() => {
				if (image === null || touched !== true) return undefined;
				const timer = setTimeout(() => {
					const canvas = document.createElement('canvas');
					canvas.width = EXPORT_W;
					canvas.height = EXPORT_H;
					paintFrame(canvas, EXPORT_W, EXPORT_H, imageRef.current, viewRef.current);
					try {
						onChange(canvas.toDataURL('image/png'));
					} catch {
						// An unreadable canvas leaves the previous frame in place.
					}
				}, 260);
				return () => clearTimeout(timer);
			}, [image, view, touched, onChange]);

			// Zoom and rotation come from the sliders only: the canvas deliberately
			// carries no wheel listener, so scrolling the panel never rescales the
			// crop. The sliders swallow the wheel so a stray tick cannot change them.

			const pickFile = async (event) => {
				const target = event.target;
				const file = target.files?.[0] ?? null;
				target.value = '';
				if (file === null) return;
				try {
					const dataUrl = await readFileDataUrl(file);
					const loaded = await loadImage(dataUrl);
					adopt(loaded, file.name, true);
				} catch {
					onError(t('errImage'));
				}
			};

			const onPointerDown = (event) => {
				if (image === null) return;
				setTouched(true);
				if (typeof event.currentTarget.setPointerCapture === 'function') {
					event.currentTarget.setPointerCapture(event.pointerId);
				}
				dragRef.current = { x: event.clientX, y: event.clientY, ox: viewRef.current.x, oy: viewRef.current.y };
			};
			const onPointerMove = (event) => {
				const drag = dragRef.current;
				if (drag === null) return;
				setView((current) => ({
					...current,
					x: drag.ox + (event.clientX - drag.x),
					y: drag.oy + (event.clientY - drag.y),
				}));
			};
			const onPointerUp = (event) => {
				dragRef.current = null;
				if (typeof event.currentTarget.releasePointerCapture === 'function') {
					try {
						event.currentTarget.releasePointerCapture(event.pointerId);
					} catch {
						// The pointer may already be released.
					}
				}
			};

			const zoomPct = Math.round(view.zoom * 100);
			const rotation = Math.round(view.angle);

			return div(
				'nn-cropper',
				null,
				div(
					'nn-cropperStage',
					null,
					h('canvas', {
						ref: viewportRef,
						className: 'nn-cropperCanvas',
						width: VIEW_W,
						height: VIEW_H,
						role: 'img',
						'aria-label': t('portraitTitle'),
						onPointerDown,
						onPointerMove,
						onPointerUp,
						onPointerCancel: onPointerUp,
					}),
					image === null
						? div(
								'nn-cropperEmpty',
								null,
								span(null, null, t('portraitNone')),
								btn('nn-btn nn-btnSmall', { onClick: () => fileRef.current?.click() }, t('portraitPick')),
							)
						: null,
				),
				div(
					'nn-cropperSide',
					null,
					div(
						'nn-cropperRow',
						null,
						span('nn-cropperKey', null, t('portraitZoom')),
						input('nn-range', {
							type: 'range',
							min: 5,
							max: 800,
							step: 1,
							value: clamp(zoomPct, 5, 800),
							onWheel: blockWheel,
							onChange: (event) => {
						setTouched(true);
						setView((current) => ({ ...current, zoom: clamp(asNumber(event.target.value, 100) / 100, MIN_ZOOM, MAX_ZOOM) }));
					},
						}),
						span('nn-cropperVal', null, `${zoomPct}%`),
					),
					div(
						'nn-cropperRow',
						null,
						span('nn-cropperKey', null, t('portraitRotate')),
						input('nn-range', {
							type: 'range',
							min: -180,
							max: 180,
							step: 1,
							value: clamp(rotation, -180, 180),
							onWheel: blockWheel,
							onChange: (event) => {
						setTouched(true);
						setView((current) => ({ ...current, angle: asNumber(event.target.value, 0) }));
					},
						}),
						span('nn-cropperVal', null, `${rotation}°`),
					),
					div(
						'nn-actions',
						{ style: { marginTop: 0 } },
						btn('nn-btn nn-btnSmall', { onClick: () => fileRef.current?.click() }, image === null ? t('portraitPick') : t('portraitChange')),
						btn(
							'nn-btn nn-btnSmall',
							{
								disabled: image === null,
								onClick: () => {
									setTouched(true);
									setView({ x: 0, y: 0, zoom: coverView(image).zoom, angle: 0 });
								},
							},
							t('portraitReset'),
						),
						btn(
							'nn-btn nn-btnSmall',
							{
								disabled: image === null,
								onClick: () => {
									setTouched(true);
									setView(containView(image));
								},
							},
							t('portraitFit'),
						),
					),
					div(
						'nn-previewBox',
						null,
						h('canvas', { ref: previewRef, className: 'nn-previewCanvas', width: EXPORT_W, height: EXPORT_H }),
						span('nn-hint', null, sourceName === '' ? t('portraitHint') : `${sourceName} · 600×800`),
					),
					h('input', {
						ref: fileRef,
						type: 'file',
						accept: 'image/*',
						style: { display: 'none' },
						onChange: pickFile,
					}),
				),
			);
		}

		/* ------------------------------------------------------------------ *
		 * Portrait frame and its modal                                        *
		 * ------------------------------------------------------------------ */
		/** The portrait well: only the framed image, editing happens in the modal. */
		function PortraitFrame(props) {
			const t = props.t;
			const url = asText(props.url, '');
			const open = () => {
				if (typeof props.onOpen === 'function') props.onOpen();
			};
			return div(
				'nn-portraitFrame',
				{
					role: 'button',
					tabIndex: 0,
					title: url === '' ? t('portraitOpen') : t('portraitEdit'),
					onClick: open,
					onKeyDown: (event) => {
						if (event.key !== 'Enter' && event.key !== ' ') return;
						event.preventDefault();
						open();
					},
				},
				url === ''
					? div('nn-portraitEmpty', null, h(Silhouette), span(null, null, t('portraitEmptyHint')))
					: h('img', { className: 'nn-portraitImg', src: url, alt: t('portraitTitle') }),
				div('nn-portraitBadge', null, url === '' ? t('portraitOpen') : t('portraitEdit')),
			);
		}

		/** The crop/zoom/rotate modal: everything happens on the frame in here. */
		function PortraitModal(props) {
			const t = props.t;
			const onClose = props.onClose ?? (() => {});
			React.useEffect(() => {
				const onKey = (event) => {
					if (event.key === 'Escape') onClose();
				};
				document.addEventListener('keydown', onKey);
				return () => document.removeEventListener('keydown', onKey);
			}, [onClose]);
			return div(
				'nn-modal',
				{
					role: 'dialog',
					'aria-modal': true,
					'aria-label': t('portraitModalTitle'),
					onClick: (event) => {
						if (event.target === event.currentTarget) onClose();
					},
				},
				div(
					'nn-modalCard',
					null,
					div(
						'nn-cardHead',
						null,
						h('h2', { className: 'nn-cardTitle' }, t('portraitModalTitle')),
						span('nn-cardSub', null, t('portraitModalHint')),
					),
					h(PortraitCropper, {
						key: props.cropKey ?? 0,
						t,
						sourceUrl: props.sourceUrl,
						onChange: props.onChange,
						onError: props.onError,
					}),
					div('nn-modalFoot', null, btn('nn-btn nn-btnPrimary', { onClick: onClose }, t('portraitDone'))),
				),
			);
		}

		/* ------------------------------------------------------------------ *
		 * Skill card                                                          *
		 * ------------------------------------------------------------------ */
		/**
		 * The category dropdown of one skill card: 16 entries with the reference
		 * library's size next to each, multi-select, and the two SPEC.md §2 rules
		 * the panel enforces — 普通技 is the "no official marker" default that
		 * yields to any real category, and 主公技 may only live on one skill, so a
		 * card that already owns it passes its name down as `takenBy` and a pick
		 * transfers the category instead of duplicating it.
		 */
		function CategoryPicker(props) {
			const t = props.t;
			const selected = normalizeCats(props.selected);
			const counts = props.counts ?? {};
			const takenBy = asText(props.takenBy, '');
			const [open, setOpen] = React.useState(false);
			const wrapRef = React.useRef(null);

			// The popover hangs over the cards below it, so it closes on a click
			// outside the wrapper and on Esc, like any other disclosure.
			React.useEffect(() => {
				if (!open) return undefined;
				const onDown = (event) => {
					const node = wrapRef.current;
					if (node !== null && typeof node.contains === 'function' && node.contains(event.target)) return;
					setOpen(false);
				};
				const onKey = (event) => {
					if (event.key === 'Escape') setOpen(false);
				};
				document.addEventListener('mousedown', onDown);
				document.addEventListener('keydown', onKey);
				return () => {
					document.removeEventListener('mousedown', onDown);
					document.removeEventListener('keydown', onKey);
				};
			}, [open]);

			/** `普通技` is a single choice; everything else toggles additively. */
			const pick = (id) => {
				const onPick = props.onPick ?? (() => {});
				if (id === 'normal') {
					onPick(['normal']);
					return;
				}
				const rest = selected.filter((entry) => entry !== id && entry !== 'normal');
				onPick(normalizeCats(selected.includes(id) ? rest : rest.concat([id])));
			};

			const labels = selected.map((id) => catLabel(t, id));
			const summary =
				labels.length === 0
					? t('skillCatEmpty')
					: labels.length <= 2
						? labels.join(' · ')
						: `${labels.slice(0, 2).join(' · ')} +${labels.length - 2}`;
			/** @returns the count of one category, or a dash for an older library. */
			const countText = (id) => {
				const count = counts[id];
				return Number.isInteger(count) ? String(count) : '—';
			};

			return div(
				'nn-catWrap',
				{ ref: wrapRef },
				btn(
					'nn-catTrigger',
					{
						'aria-expanded': open === true,
						'aria-haspopup': 'listbox',
						'aria-label': t('skillCats'),
						title: labels.length > 2 ? t('skillCatMore', { count: labels.length }) : t('skillCats'),
						onClick: () => setOpen((current) => current !== true),
					},
					span('nn-catValue', null, summary),
					span('nn-catCaret', null, '▾'),
				),
				open !== true
					? null
					: div(
							'nn-catPop',
							{ role: 'listbox', 'aria-multiselectable': true, 'aria-label': t('skillCats') },
							...CATEGORY_IDS.map((id) => {
								const on = selected.includes(id);
								const taken = id === 'zhu' && takenBy !== '';
								return div(
									'nn-catOption',
									{
										key: id,
										role: 'option',
										tabIndex: 0,
										'aria-selected': on,
										'data-on': on ? 'true' : 'false',
										'data-taken': taken ? 'true' : 'false',
										...(taken ? { title: t('catZhuTaken', { name: takenBy }) } : null),
										onClick: () => pick(id),
										onKeyDown: (event) => {
											if (event.key !== 'Enter' && event.key !== ' ') return;
											event.preventDefault();
											pick(id);
										},
									},
									span('nn-catBox', null, on ? '✓' : ''),
									span('nn-catName', null, catLabel(t, id)),
									span('nn-catCount', null, countText(id)),
								);
							}),
						),
			);
		}

		function SkillCard(props) {
			const t = props.t;
			const skill = props.skill;
			const index = props.index;
			const [matching, setMatching] = React.useState(false);
			const [matches, setMatches] = React.useState(null);
			const [openCode, setOpenCode] = React.useState(-1);
			const [matchError, setMatchError] = React.useState('');

			const patch = (next) => props.onPatch({ ...skill, ...next });

			const runMatch = async () => {
				if (matching) return;
				setMatching(true);
				setMatchError('');
				try {
					const payload = await api('/match', {
						body: { description: skill.description, categories: asList(skill.categories), limit: 5 },
						timeout: 60000,
						signal: props.signal,
					});
					setMatches(asList(payload.matches));
				} catch (error) {
					setMatchError(readError(error));
				} finally {
					setMatching(false);
				}
			};

			return div(
				'nn-skillCard',
				null,
				// 技能名、类别、描述在同一行：一眼能扫完整个技能表。
				div(
					'nn-skillRow',
					null,
					span('nn-skillNo', null, String(index + 1)),
					input('nn-input nn-skillNameInput', {
						type: 'text',
						value: skill.name,
						placeholder: t('skillNamePlaceholder'),
						title: t('skillName'),
						'aria-label': t('skillName'),
						onChange: (event) => patch({ name: event.target.value }),
					}),
					h(CategoryPicker, {
						t,
						key: `cat-${index}`,
						selected: skill.categories,
						counts: props.counts,
						takenBy: props.takenBy,
						onPick: props.onCategories,
					}),
					textarea('nn-textarea nn-skillDescArea', {
						value: skill.description,
						rows: 2,
						placeholder: t('skillDescPlaceholder'),
						title: t('skillDesc'),
						'aria-label': t('skillDesc'),
						onChange: (event) => patch({ description: event.target.value }),
					}),
					btn(
						'nn-btn nn-btnSmall nn-btnDanger',
						{ disabled: props.canRemove !== true, title: t('skillRemove'), onClick: props.onRemove },
						'×',
					),
				),
				div(
					'nn-actions',
					null,
					btn('nn-btn nn-btnSmall', { disabled: matching, onClick: runMatch }, matching ? t('skillMatching') : t('skillMatch')),
					matches === null ? null : span('nn-hint', null, t('skillMatchHint', { count: matches.length })),
				),
				matchError === '' ? null : div('nn-note', { 'data-tone': 'error' }, span('nn-noteText', null, matchError)),
				matches === null
					? null
					: matches.length === 0
						? div('nn-note', { 'data-tone': 'warn', style: { marginTop: 6 } }, span('nn-noteText', null, t('skillMatchEmpty')))
						: div(
								'nn-matches',
								null,
								...matches.map((match, at) =>
									div(
										'nn-match',
										{ key: `${asText(match.id, 'match')}-${at}` },
										div(
											'nn-matchHead',
											null,
											span('nn-matchName', null, asText(match.name, asText(match.id, t('commonUnknown')))),
											span('nn-matchMeta', null, t('skillPack', { pack: asText(match.pack, t('commonUnknown')) })),
											span('nn-matchMeta', null, t('skillScore', { pct: Math.round(asNumber(match.score, 0) * 100) })),
										),
										asText(match.description, '') === ''
											? null
											: h('p', { className: 'nn-matchDesc' }, match.description),
										typeof match.code === 'string' && match.code !== ''
											? div(
													'nn-matchCode',
													null,
													btn(
														'nn-btn nn-btnSmall',
														{ onClick: () => setOpenCode((current) => (current === at ? -1 : at)) },
														openCode === at ? t('skillCodeHide') : t('skillCodeShow'),
													),
													openCode === at ? h('pre', { className: 'nn-code', style: { minHeight: 0, maxHeight: 220, marginTop: 4 } }, match.code) : null,
												)
											: null,
									),
								),
							),
			);
		}

		/* ------------------------------------------------------------------ *
		 * Form view                                                           *
		 * ------------------------------------------------------------------ */
		function FormView(props) {
			const t = props.t;
			const form = props.form;
			const setForm = props.setForm;
			const update = (patch) => setForm({ ...form, ...patch });

			const sexItems = SEX_IDS.map((id) => ({ id, label: enumLabel(t, SEX_KEYS, id, 'sexCustom') }));
			const groupItems = GROUP_IDS.map((id) => ({ id, label: enumLabel(t, GROUP_KEYS, id, 'groupCustom') }));
			const packInfo = asMap(props.packs);
			const packList = asList(packInfo.packs).filter((pack) => pack !== null && typeof pack === 'object');
			const packSuggested = asText(packInfo.suggested, 'diy');
			const packChosen = String(form.packName ?? '').trim();
			const packHas = (id) => packList.some((pack) => pack.id === id);
			// The forge only adds to a pack the game already has, so the picker has
			// no "create one" entry: DIY is the default, everything else is a pack
			// that already shows up in the game's side bar.
			const packValue = packHas(packChosen) ? packChosen : packHas(packSuggested) ? packSuggested : (packList[0]?.id ?? '');

			const addSkill = () => {
				if (form.skills.length >= MAX_SKILLS) return;
				update({ skills: form.skills.concat([emptySkill()]) });
			};
			const removeSkill = (at) => {
				if (form.skills.length <= 1) return;
				update({ skills: form.skills.filter((_, index) => index !== at) });
			};
			const patchSkill = (at, next) => update({ skills: form.skills.map((skill, index) => (index === at ? next : skill)) });

			/**
			 * Write the category list of one card. 主公技 is a per-character marker:
			 * when this card takes it, whichever card held it loses it and the panel
			 * says which one, so the rule never happens silently.
			 */
			const applyCategories = (at, next) => {
				const picked = normalizeCats(next);
				const takesZhu = picked.includes('zhu');
				let released = '';
				const skills = form.skills.map((skill, index) => {
					const cats = normalizeCats(skill.categories);
					if (index === at) return { ...skill, categories: picked };
					if (!takesZhu || !cats.includes('zhu')) return skill;
					released = skillLabel(t, skill, index);
					return { ...skill, categories: normalizeCats(cats.filter((id) => id !== 'zhu')) };
				});
				update({ skills: dedupeZhu(skills) });
				const notify = props.onNotice ?? (() => {});
				if (released !== '') notify({ tone: 'warn', text: t('zhuTaken', { name: released }) });
			};

			/** @returns the index of the card that carries 主公技, or -1. */
			const zhuOwner = form.skills.findIndex((skill) => normalizeCats(skill.categories).includes('zhu'));
			const zhuOwnerName = zhuOwner < 0 ? '' : skillLabel(t, form.skills[zhuOwner], zhuOwner);

			const busy = props.job !== null;
			const autoInstallReady = props.rootReady === true;
			// 制作中只有一个位置：已有草稿时先让它完成或删除。
			const draftName = asText(props.draftName, '');
			const draftBlocked = draftName !== '' && !busy;
			/** The crop dialog; the portrait well only shows the framed result. */
			const [cropOpen, setCropOpen] = React.useState(false);

			return div(
				'nn-formStack',
				null,
				div(
					'nn-card',
					null,
					div('nn-cardHead', null, h('h2', { className: 'nn-cardTitle' }, t('identityTitle')), span('nn-cardSub', null, t('subtitle'))),
					// 左中右三块：立绘 / 名称·前缀·拼音·包（四行）/ 性别·势力·体力（三行）。
					div(
						'nn-identityRow',
						null,
						h(PortraitFrame, { t, url: props.portrait, onOpen: () => setCropOpen(true) }),
						div(
							'nn-identityCol',
							null,
							field(
								t('fieldName'),
								input('nn-input', {
									type: 'text',
									value: form.name,
									placeholder: t('fieldNamePlaceholder'),
									title: t('fieldName'),
									onChange: (event) => update({ name: event.target.value }),
								}),
							),
							field(
								t('fieldPrefix'),
								input('nn-input', {
									type: 'text',
									value: form.prefix,
									placeholder: t('fieldPrefixPlaceholder'),
									title: t('fieldPrefixHint'),
									onChange: (event) => update({ prefix: event.target.value }),
								}),
							),
							field(
								t('fieldPinyin'),
								input('nn-input', {
									type: 'text',
									value: form.pinyin,
									placeholder: t('fieldPinyinPlaceholder'),
									title: t('fieldPinyinHint'),
									onChange: (event) => update({ pinyin: event.target.value }),
								}),
							),
							field(
								t('fieldPack'),
								div(
									'nn-packField',
									null,
									h(
										'select',
										{
											className: 'nn-select nn-selectWide',
											value: packValue,
											title: t('fieldPackHint'),
											'aria-label': t('fieldPack'),
											onChange: (event) => update({ packName: event.target.value }),
										},
										...(packList.length === 0
											? [h('option', { key: '__none', value: '' }, t('fieldPackNone'))]
											: packList.map((pack) =>
													h(
														'option',
														{ key: pack.id, value: pack.id },
														`${asText(pack.title, pack.id)} · ${pack.id}${Number(pack.count) > 0 ? ` · ${pack.count}` : ''}` ,
													),
												)),
									),
								),
							),
						),
						div(
							'nn-identityCol',
							null,
							div(
								'nn-field',
								{ key: 'sex' },
								span('nn-fieldLabel', null, t('fieldSex')),
								h(ChipRow, { items: sexItems, value: form.sex, onPick: (id) => update({ sex: id }) }),
								form.sex === 'custom'
									? input('nn-input nn-inputInline', {
											type: 'text',
											value: form.sexCustom,
											'aria-label': t('fieldCustomSex'),
											placeholder: t('fieldCustomPlaceholder'),
											onChange: (event) => update({ sexCustom: event.target.value }),
										})
									: null,
							),
							div(
								'nn-field',
								{ key: 'group' },
								span('nn-fieldLabel', null, t('fieldGroup')),
								h(ChipRow, { items: groupItems, value: form.group, onPick: (id) => update({ group: id }) }),
								form.group === 'custom'
									? input('nn-input nn-inputInline', {
											type: 'text',
											value: form.groupCustom,
											'aria-label': t('fieldCustomGroup'),
											placeholder: t('fieldCustomPlaceholder'),
											onChange: (event) => update({ groupCustom: event.target.value }),
										})
									: null,
							),
							div(
								'nn-field',
								{ key: 'hp' },
								div(
									'nn-hpRow',
									null,
									field(
										t('fieldHp'),
										input('nn-input nn-inputNum', {
											type: 'number',
											min: 1,
											max: 10,
											step: 1,
											value: form.hp,
											onChange: (event) => update({ hp: event.target.value }),
										}),
									),
									field(
										t('fieldMaxHp'),
										input('nn-input nn-inputNum', {
											type: 'number',
											min: 1,
											max: 10,
											step: 1,
											value: form.maxHp,
											onChange: (event) => update({ maxHp: event.target.value }),
										}),
									),
									field(
										t('fieldHujia'),
										input('nn-input nn-inputNum', {
											type: 'number',
											min: 0,
											max: 10,
											step: 1,
											value: form.hujia,
											onChange: (event) => update({ hujia: event.target.value }),
										}),
									),
								),
							),
						),
					),
				),
				div(
					'nn-card',
					null,
					div(
						'nn-cardHead',
						null,
						h('h2', { className: 'nn-cardTitle' }, t('skillTitle')),
						span('nn-cardSub', null, t('skillDescHint')),
						btn('nn-btn nn-btnSmall', { disabled: form.skills.length >= MAX_SKILLS, onClick: addSkill }, t('skillAdd')),
					),
					// 列名一次写清：序号 / 技能名 / 类别 / 描述。
					div(
						'nn-skillRow nn-skillRowHead',
						null,
						span('nn-skillNo', null, t('skillNo')),
						span('nn-skillHeadCell', null, t('skillName')),
						span('nn-skillHeadCell', null, t('skillCats')),
						span('nn-skillHeadCell', null, t('skillDesc')),
						span('nn-skillHeadCell', null, ''),
					),
					...form.skills.map((skill, index) =>
						h(SkillCard, {
							key: `skill-${index}`,
							t,
							index,
							skill,
							signal: props.signal,
							canRemove: form.skills.length > 1,
							// A card other than the owner sees the occupied marker so
							// the dropdown can grey the entry instead of hiding it.
							counts: props.catCounts,
							takenBy: zhuOwner >= 0 && zhuOwner !== index ? zhuOwnerName : '',
							onCategories: (next) => applyCategories(index, next),
							onPatch: (next) => patchSkill(index, next),
							onRemove: () => removeSkill(index),
						}),
					),
				),
				// 立绘的调整只在弹窗里做；表单里那块只显示取好的那一帧。
				cropOpen
					? h(PortraitModal, {
							t,
							cropKey: props.cropKey ?? 0,
							sourceUrl: props.sourceUrl,
							onChange: props.onPortrait,
							onError: props.onNoticeError,
							onClose: () => setCropOpen(false),
						})
					: null,
				busy
					? h(JobCard, {
							key: 'job',
							t,
							job: props.job,
							elapsed: props.elapsed,
							onCancel: props.onCancel,
						})
					: null,
				// One action bar: generate, the auto-install pill, then clear on the
				// far right. Everything is oversized so the primary action reads as
				// the point of the page.
				div(
					'nn-formActions',
					null,
					btn(
						'nn-btn nn-btnPrimary nn-btnBig',
						{ disabled: busy || draftBlocked, onClick: props.onGenerate, title: draftBlocked ? t('generateDraftBusy', { name: props.draftName }) : undefined },
						t('generate'),
					),
					// 勾选式：装进游戏是一个开关，不是主按钮的样式。
					h(
						'label',
						{ className: 'nn-check', 'data-disabled': autoInstallReady ? 'false' : 'true', title: autoInstallReady ? t('autoInstallHint') : t('autoInstallNeedRoot') },
						h('input', {
							className: 'nn-checkBox',
							type: 'checkbox',
							checked: form.autoInstall === true,
							disabled: !autoInstallReady,
							'aria-label': t('autoInstall'),
							onChange: () => {
								if (!autoInstallReady) return;
								update({ autoInstall: form.autoInstall !== true });
							},
						}),
						span(null, null, t('autoInstall')),
					),
					autoInstallReady ? null : span('nn-fieldHint', null, t('autoInstallNeedRoot')),
					draftBlocked ? span('nn-fieldHint', null, t('generateDraftBusy', { name: props.draftName })) : null,
					props.ctxSize === null || props.ctxSize === undefined
						? null
						: span(
								'nn-fieldHint',
								{ title: t('ctxCompressHint') },
								asNumber(asMap(props.ctxSize).maxTokens, 0) > 0
									? t('ctxSizeWithMax', { tokens: asNumber(props.ctxSize.tokens, 0), max: asNumber(props.ctxSize.maxTokens, 0) })
									: t('ctxSize', { tokens: asNumber(props.ctxSize.tokens, 0) }),
							),
					btn(
						'nn-btn nn-btnToggle',
						{
							role: 'switch',
							'aria-checked': props.compress === true,
							'aria-label': t('ctxCompress'),
							title: t('ctxCompressHint'),
							onClick: () => props.onToggleCompress(props.compress !== true),
						},
						t('ctxCompress'),
					),
					btn('nn-btn nn-btnGhost nn-btnMid nn-formActionsEnd', { disabled: busy, onClick: props.onClear }, t('formClear')),
				),
			);
		}

		/* ------------------------------------------------------------------ *
		 * Record list                                                         *
		 * ------------------------------------------------------------------ */
		/**
		 * The inline optimize form: one hint field, the auto-install switch and
		 * two buttons. It expands inside the card it belongs to instead of taking
		 * a page, and the run itself is a Host job, so closing the panel never
		 * loses the version being written.
		 */
		function OptimizePanel(props) {
			const t = props.t;
			const record = asMap(props.record);
			const [hint, setHint] = React.useState('');
			const [autoInstall, setAutoInstall] = React.useState(false);
			const [overwrite, setOverwrite] = React.useState(false);
			/** Size of the prompt this optimization would send, measured by the Host. */
			const [ctx, setCtx] = React.useState(null);
			const [compress, setCompress] = React.useState(false);
			const version = recordVersion(record);
			const installReady = props.rootReady === true;
			const busy = props.busy === true;
			const measureId = asText(record.id, '');
			React.useEffect(() => {
				if (measureId === '') return undefined;
				const controller = new AbortController();
				const timer = setTimeout(() => {
					void api('/context', {
						body: { id: measureId, hint, compress },
						timeout: 20000,
						signal: controller.signal,
					})
						.then((out) => setCtx(asMap(out)))
						.catch(() => setCtx(null));
				}, 500);
				return () => {
					clearTimeout(timer);
					controller.abort();
				};
			}, [measureId, hint, compress]);
			return div(
				'nn-opt',
				null,
				span('nn-optLead', null, t('optLead', { version: version === '' ? '—' : `V${version}` })),
				field(
					t('optHint'),
					textarea('nn-textarea nn-optTextarea', {
						value: hint,
						maxLength: HINT_MAX,
						placeholder: t('optHintPlaceholder'),
						'aria-label': t('optHint'),
						onChange: (event) => setHint(event.target.value),
					}),
				),
				div(
					'nn-optActions',
					null,
					h(
						'label',
						{ className: 'nn-check', 'data-disabled': installReady ? 'false' : 'true' },
						h('input', {
							className: 'nn-checkBox',
							type: 'checkbox',
							checked: autoInstall === true,
							disabled: !installReady,
							'aria-label': t('optAutoInstall'),
							onChange: () => {
								if (!installReady) return;
								setAutoInstall(autoInstall !== true);
							},
						}),
						span(null, null, t('optAutoInstall')),
					),
					span('nn-fieldHint', null, installReady ? t('autoInstallHint') : t('autoInstallNeedRoot')),
				),
				div(
					'nn-optActions',
					null,
					h(
						'label',
						{ className: 'nn-check', 'data-disabled': installReady ? 'false' : 'true' },
						h('input', {
							className: 'nn-checkBox',
							type: 'checkbox',
							checked: overwrite === true,
							disabled: !installReady,
							'aria-label': t('optOverwrite'),
							onChange: () => {
								if (!installReady) return;
								setOverwrite(overwrite !== true);
							},
						}),
						span(null, null, t('optOverwrite')),
					),
					span('nn-fieldHint', null, installReady ? t('optOverwriteHint') : t('autoInstallNeedRoot')),
				),
				div(
					'nn-optActions',
					null,
					btn(
						'nn-switchBtn',
						{
							role: 'switch',
							'aria-checked': compress === true,
							'aria-label': t('ctxCompress'),
							title: t('ctxCompressHint'),
							onClick: () => setCompress(compress !== true),
						},
						span('nn-switchTrack', null, span('nn-switchKnob')),
						span(null, null, t('ctxCompress')),
					),
					span(
						'nn-fieldHint',
						null,
						asNumber(asMap(ctx).tokens, 0) > 0
							? asNumber(asMap(ctx).maxTokens, 0) > 0
								? t('ctxSizeWithMax', { tokens: asNumber(asMap(ctx).tokens, 0), max: asNumber(asMap(ctx).maxTokens, 0) })
								: t('ctxSize', { tokens: asNumber(asMap(ctx).tokens, 0) })
							: t('ctxCompressHint'),
					),
				),
				div(
					'nn-optActions',
					null,
					btn(
						'nn-btn nn-btnSmall nn-btnPrimary',
						{
							disabled: busy,
							onClick: () =>
								props.onSubmit({
									hint: hint.trim(),
									autoInstall: autoInstall === true || overwrite === true,
									overwrite: overwrite === true,
									compress: compress === true,
								}),
						},
						busy ? t('optBusy') : t('optStart'),
					),
					btn('nn-btn nn-btnSmall', { onClick: props.onCancel }, t('optCancel')),
				),
			);
		}

		function RecordCard(props) {
			const t = props.t;
			const record = asMap(props.record);
			const [broken, setBroken] = React.useState(false);
			const [confirming, setConfirming] = React.useState(false);
			// 收藏里的删除要按住 3 秒才生效：误点不会直接删掉一份收藏。
			const [countdown, setCountdown] = React.useState(0);
			const deleteGuard = props.deleteGuard === true ? 3 : 0;
			const [optimizing, setOptimizing] = React.useState(false);
			const id = asText(record.id, '');
			const name = asText(record.name, t('commonUnknown'));
			const skillCount = Number.isInteger(record.skillCount) ? record.skillCount : asList(record.skills).length;
			const favorite = record.status === 'favorite' || record.favorite === true;
			const groupText = enumLabel(t, GROUP_KEYS, asText(record.group, 'qun'), 'commonUnknown');
			const sexText = enumLabel(t, SEX_KEYS, asText(record.sex, 'male'), 'commonUnknown');
			const hpText = `${asNumber(record.hp, 0)}/${asNumber(record.maxHp, 0)}`;
			const optimizable = canOptimize(record);
			const modelReady = props.modelReady === true;
			const iteration = recordIteration(record);

			React.useEffect(() => {
				if (!confirming || deleteGuard === 0) {
					setCountdown(0);
					return undefined;
				}
				setCountdown(deleteGuard);
				const timer = setInterval(() => {
					setCountdown((current) => (current <= 1 ? 0 : current - 1));
				}, 1000);
				return () => clearInterval(timer);
			}, [confirming, deleteGuard]);

			return div(
				'nn-record',
				null,
				div(
					'nn-recordTop',
					null,
					div(
						'nn-thumb',
						{ 'aria-label': record.portrait === true ? name : t('recNoPortrait') },
						record.portrait === true && !broken
							? h('img', { src: portraitUrl(id), alt: name, loading: 'lazy', onError: () => setBroken(true) })
							: h(Silhouette, null),
					),
					div(
						'nn-recordMain',
						null,
						div('nn-recordNameRow', null, span('nn-recordName', null, name), versionBadge(record)),
						span('nn-recordMeta', null, `${groupText} · ${sexText} · ${hpText} · ${t('recSkills', { count: skillCount })}`),
						span('nn-recordMeta', null, t('recCreated', { time: fmtTime(record.createdAt) })),
						iteration > 0 ? span('nn-recordMeta', null, parentLabel(t, record)) : null,
					),
				),
				div(
					'nn-recordActions',
					null,
					btn('nn-btn nn-btnSmall', { onClick: () => props.onContinue(id) }, t('recContinue')),
					btn('nn-btn nn-btnSmall', { onClick: () => props.onFavorite(id, favorite) }, favorite ? t('recUnfavorite') : t('recFavorite')),
					btn('nn-btn nn-btnSmall', { onClick: () => props.onOpenFolder(id) }, t('recOpenFolder')),
					optimizable
						? btn(
								'nn-btn nn-btnSmall',
								{
									disabled: !modelReady || props.busy === true,
									onClick: () => setOptimizing((current) => !current),
									...(modelReady ? null : { title: t('optNeedModel') }),
								},
								t('recOptimize'),
							)
						: null,
					btn('nn-btn nn-btnSmall nn-btnDanger', { onClick: () => setConfirming(true) }, t('recDelete')),
				),
				confirming
					? div(
							'nn-confirm',
							null,
							span('nn-confirmText', null, t('recDeleteConfirm', { name })),
							btn(
								'nn-btn nn-btnSmall nn-btnDanger',
								{
									disabled: countdown > 0,
									onClick: () => {
										setConfirming(false);
										props.onDelete(id);
									},
								},
								countdown > 0 ? t('recDeleteWait', { sec: countdown }) : t('recConfirmYes'),
							),
							btn('nn-btn nn-btnSmall', { onClick: () => setConfirming(false) }, t('recConfirmNo')),
						)
					: null,
				optimizing && optimizable
					? h(OptimizePanel, {
							key: 'optimize',
							t,
							record,
							rootReady: props.rootReady,
							busy: props.busy,
							onCancel: () => setOptimizing(false),
							onSubmit: (options) => props.onOptimize(id, options),
						})
					: null,
			);
		}

		function RecordList(props) {
			const t = props.t;
			const records = asList(props.records);
			const emptyText = asText(props.empty, props.kind === 'favorite' ? t('emptyFavorite') : t('emptyHistory'));
			const noteNode =
				props.kind === 'history'
					? div('nn-note', { 'data-tone': 'warn', style: { marginBottom: 8 } }, span('nn-noteText', null, t('historyLimit')))
					: null;
			const grid =
				records.length === 0
					? div('nn-empty', null, emptyText)
					: div(
							'nn-records',
							{ 'data-kind': asText(props.kind, '') },
							...records.map((record, index) =>
								h(RecordCard, {
									key: asText(record?.id, `record-${index}`),
									t,
									record,
									// 收藏是固定尺寸的宫格，删除还要 3 秒确认。
									kind: asText(props.kind, ''),
									deleteGuard: props.kind === 'favorite',
									modelReady: props.modelReady === true,
									rootReady: props.rootReady === true,
									busy: props.busy === true,
									onContinue: props.onContinue,
									onFavorite: props.onFavorite,
									onDelete: props.onDelete,
									onOpenFolder: props.onOpenFolder,
									onOptimize: props.onOptimize,
								}),
							),
						);
			if (props.bare === true) return div('nn-block', null, noteNode, grid);
			return div('nn-content', null, noteNode, grid);
		}

		/* ------------------------------------------------------------------ *
		 * Result view                                                         *
		 * ------------------------------------------------------------------ */
		function ResultView(props) {
			const t = props.t;
			const result = props.result;
			const record = asMap(result.record);
			const [files, setFiles] = React.useState(() => asMap(result.files));
			const [active, setActive] = React.useState(() => firstFileName(asMap(result.files)));
			const [dirty, setDirty] = React.useState({});
			const [saving, setSaving] = React.useState(false);
			const [copyState, setCopyState] = React.useState('');
			const [steps, setSteps] = React.useState(null);
			const [busy, setBusy] = React.useState('');
			const [confirming, setConfirming] = React.useState(false);
			const [optimizing, setOptimizing] = React.useState(false);
			const copyTimer = React.useRef(0);

			React.useEffect(
				() => () => {
					if (copyTimer.current !== 0) clearTimeout(copyTimer.current);
				},
				[],
			);

			const names = fileNames(files);
			const analysis = asMap(result.analysis);
			const warnings = asList(result.warnings);
			const isFavorite = record.status === 'favorite' || record.favorite === true;
			const content = typeof files[active] === 'string' ? files[active] : '';
			/** This call's own token counts, when the Host reports them. */
			const usage = asMap(result.usage);
			const usageInput = asNumber(usage.inputTokens, 0);
			const usageRate = usageInput > 0 ? (asNumber(usage.cacheReadTokens, 0) / usageInput) * 100 : 0;
			/** The install the Host already did for an `autoInstall` form. */
			const installed = asMap(result.installed);
			const installedSteps = asList(installed.steps);
			const hasInstalled = Object.keys(installed).length > 0;
			/** Records the Host dropped to honour the version/history limits. */
			const pruned = asList(result.pruned);
			const optimizable = canOptimize(record);
			const modelReady = props.modelReady === true;
			const parentId = asText(record.parentId, '');
			const parentVersion = asText(record.parentVersion, '');
			const versionBadgeNode = versionBadge(record);

			const edit = (value) => {
				setFiles((current) => ({ ...current, [active]: value }));
				setDirty((current) => ({ ...current, [active]: true }));
			};

			const copy = async () => {
				try {
					await navigator.clipboard.writeText(content);
					setCopyState('ok');
				} catch {
					setCopyState('fail');
				}
				if (copyTimer.current !== 0) clearTimeout(copyTimer.current);
				copyTimer.current = setTimeout(() => setCopyState(''), 1800);
			};

			const save = async () => {
				if (saving || active === '') return;
				setSaving(true);
				try {
					const payload = await api('/record/file', {
						body: { id: result.id, name: active, content },
						timeout: 30000,
						signal: props.signal,
					});
					setDirty((current) => ({ ...current, [active]: false }));
					props.onNotice({ tone: 'ok', text: `${t('resultSaved')}·${fmtTime(payload?.updatedAt)}` });
				} catch (error) {
					props.onNotice({ tone: 'error', text: readError(error) });
				} finally {
					setSaving(false);
				}
			};

			const install = async (options) => {
				if (busy !== '') return;
				const overwrite = asMap(options).overwrite === true;
				setBusy('install');
				setSteps(null);
				let jpeg = null;
				try {
					jpeg = await portraitToJpeg(result.id, props.signal);
				} catch {
					jpeg = null;
				}
				try {
					let payload = null;
					const base = { id: result.id };
					const packId = asText(record.packId, '');
					if (packId !== '') base.packId = packId;
					if (overwrite) base.overwrite = true;
					try {
						payload = await api('/install', {
							body: jpeg === null ? base : { ...base, portraitJpeg: jpeg },
							timeout: 180000,
							signal: props.signal,
						});
					} catch (error) {
						// Retry the documented body when the optional portrait field is refused.
						if (jpeg === null) throw error;
						payload = await api('/install', { body: base, timeout: 180000, signal: props.signal });
					}
					const steps = asList(payload?.steps).slice();
					if (asText(payload?.backupDir, '') !== '') steps.push(say('installBackup', { path: payload.backupDir }));
					setSteps(steps);
					props.onNotice({ tone: 'ok', text: t('resultInstallDone', { path: asText(payload?.packDir, asText(payload?.charId, '')) }) });
					if (typeof props.onInstalled === 'function') props.onInstalled();
				} catch (error) {
					props.onNotice({ tone: 'error', text: readError(error) });
				} finally {
					setBusy('');
				}
			};

			return div(
				'nn-content nn-contentWide',
				null,
				div(
					'nn-resultBar',
					null,
					btn('nn-btn nn-btnSmall', { onClick: props.onBack }, t('resultBack')),
					span('nn-resultName', null, asText(record.name, t('resultTitle'))),
					versionBadgeNode,
					span('nn-tag', { 'data-tone': 'brand' }, record.generator === 'template' ? t('resultGeneratorTemplate') : t('resultGeneratorAi')),
					isFavorite ? span('nn-tag', { 'data-tone': 'ok' }, t('recStatusFavorite')) : null,
					span('nn-tag', null, `${asNumber(record.hp, 0)}/${asNumber(record.maxHp, 0)}`),
					span('nn-tag', null, t('recSkills', { count: Number.isInteger(record.skillCount) ? record.skillCount : asList(record.skills).length })),
				),
				pruned.length === 0
					? null
					: div(
							'nn-note',
							{ 'data-tone': 'warn', style: { marginBottom: 8 } },
							span('nn-noteText', null, t('optPruned', { names: pruned.map((entry) => readError(entry)).join(' / ') })),
						),
				warnings.length === 0
					? null
					: div(
							'nn-warnBox',
							null,
							div('nn-cardHead', { style: { marginBottom: 2 } }, span('nn-tag', { 'data-tone': 'warn' }, t('resultWarnings'))),
							h('ul', { className: 'nn-warnList' }, ...warnings.map((warning, index) => listItem(null, { key: `warn-${index}` }, readError(warning)))),
						),
				div(
					'nn-analysis',
					null,
					div('nn-analysisRow', null, span('nn-analysisKey', null, t('resultAnalysis'))),
					div(
						'nn-analysisRow',
						null,
						span('nn-analysisKey', null, t('optVersion')),
						div(
							'nn-analysisVal',
							{ style: { paddingTop: 0 } },
							div(
								'nn-verRow',
								null,
								versionBadgeNode === null ? span(null, null, '—') : versionBadgeNode,
								parentId === ''
									? null
									: btn(
											'nn-link',
											{ onClick: () => props.onOpenParent(parentId), title: parentVersion },
											parentVersion === '' ? t('optViewPrev') : t('optBasedOn', { version: parentVersion }),
										),
							),
						),
					),
					div(
						'nn-analysisRow',
						null,
						span('nn-analysisKey', null, t('resultCats')),
						span(
							'nn-analysisVal',
							null,
							asList(analysis.categories).length === 0
								? '—'
								: asList(analysis.categories)
										.map((id) => (CATEGORY_IDS.includes(id) ? t('cat.' + id) : asText(id, t('commonUnknown'))))
										.join(' / '),
						),
					),
					div(
						'nn-analysisRow',
						null,
						span('nn-analysisKey', null, t('resultMatches')),
						span(
							'nn-analysisVal',
							null,
							asList(analysis.matches).length === 0
								? '—'
								: asList(analysis.matches)
										.map((match) => {
											const safe = asMap(match);
											return `${asText(safe.name, asText(safe.id, t('commonUnknown')))} · ${Math.round(asNumber(safe.score, 0) * 100)}% · ${asText(safe.pack, t('commonUnknown'))}`;
										})
										.join('  |  '),
						),
					),
					asList(analysis.notes).length === 0
						? div('nn-analysisRow', null, span('nn-analysisKey', null, t('resultNotes')), span('nn-analysisVal', null, t('resultNoAnalysis')))
						: div(
								'nn-analysisRow',
								null,
								span('nn-analysisKey', null, t('resultNotes')),
								div('nn-analysisVal', null, ...asList(analysis.notes).map((note, index) => h('div', { key: `note-${index}` }, readError(note)))),
							),
					result.usage === null || result.usage === undefined
						? null
						: div(
								'nn-analysisRow',
								null,
								span('nn-analysisKey', null, t('resultUsage')),
								span(
									'nn-analysisVal',
									null,
									t('resultUsageLine', {
										input: fmtCount(usageInput),
										output: fmtCount(usage.outputTokens),
										rate: fmtPct(usage.hitRate === undefined ? usageRate : usage.hitRate),
									}),
								),
							),
				),
				names.length === 0
					? div('nn-empty', null, t('resultNoFiles'))
					: div(
							'nn-split',
							null,
							div(
								'nn-tree',
								{ role: 'tablist', 'aria-label': t('resultFiles') },
								...names.map((name) =>
									btn(
										'nn-treeItem',
										{
											key: name,
											role: 'tab',
											'aria-current': active === name,
											'aria-selected': active === name,
											onClick: () => setActive(name),
										},
										span('nn-treeDot', { 'data-dirty': dirty[name] === true ? 'true' : 'false' }),
										span(null, null, name),
									),
								),
							),
							div(
								'nn-codePane',
								null,
								div(
									'nn-codeHead',
									null,
									span('nn-codeName', null, active === '' ? t('resultFiles') : active + (dirty[active] === true ? ' · ' + t('resultDirty') : '')),
									btn('nn-btn nn-btnSmall', { onClick: copy }, copyState === 'ok' ? t('resultCopied') : t('resultCopy')),
									btn(
										'nn-btn nn-btnSmall',
										{ disabled: saving || dirty[active] !== true || active === '', onClick: save },
										saving ? t('resultSaving') : t('resultSave'),
									),
								),
								copyState === 'fail' ? span('nn-hint', null, t('resultCopyFail')) : null,
								div(
									'nn-codeBody',
									null,
									textarea('nn-code', {
										value: content,
										spellCheck: false,
										'aria-label': active,
										onChange: (event) => edit(event.target.value),
									}),
								),
							),
						),
				hasInstalled
					? div(
							'nn-card',
							{ style: { marginTop: 8 } },
							div(
								'nn-cardHead',
								null,
								span('nn-tag', { 'data-tone': 'ok' }, t('installedTitle')),
								span('nn-hint', null, t('resultInstallDone', { path: asText(installed.packDir, asText(installed.charId, '')) })),
							),
							installedSteps.length === 0
								? span('nn-hint', null, '—')
								: h('ol', { className: 'nn-steps' }, ...installedSteps.map((step, index) => listItem(null, { key: `installed-${index}` }, readError(step)))),
						)
					: null,
				steps === null
					? null
					: div(
							'nn-card',
							{ style: { marginTop: 8 } },
							div('nn-cardHead', null, h('h2', { className: 'nn-cardTitle' }, t('resultInstallSteps'))),
							steps.length === 0
								? span('nn-hint', null, '—')
								: h('ol', { className: 'nn-steps' }, ...steps.map((step, index) => listItem(null, { key: `step-${index}` }, readError(step)))),
						),
				div(
					'nn-footActions',
					null,
					btn('nn-btn nn-btnPrimary', { onClick: () => props.onStatus(result.id, 'history') }, t('resultDone')),
					btn('nn-btn', { onClick: () => props.onStatus(result.id, isFavorite ? 'restore' : 'favorite') }, isFavorite ? t('recUnfavorite') : t('recFavorite')),
					btn('nn-btn', { disabled: busy !== '', onClick: () => void install({}) }, busy === 'install' ? t('resultInstalling') : t('resultInstall')),
					btn(
						'nn-btn',
						{ disabled: busy !== '', title: t('resultInstallOverwriteHint'), onClick: () => void install({ overwrite: true }) },
						t('resultInstallOverwrite'),
					),
					optimizable
						? btn(
								'nn-btn',
								{
									disabled: !modelReady || props.busy === true,
									onClick: () => setOptimizing((current) => !current),
									...(modelReady ? null : { title: t('optNeedModel') }),
								},
								t('recOptimize'),
							)
						: null,
					btn('nn-btn nn-btnDanger', { onClick: () => setConfirming(true) }, t('resultDelete')),
				),
				optimizing && optimizable
					? h(OptimizePanel, {
							key: 'optimize',
							t,
							record,
							rootReady: props.rootReady === true,
							busy: props.busy === true,
							onCancel: () => setOptimizing(false),
							onSubmit: (options) => props.onOptimize(result.id, options),
						})
					: null,
				confirming
					? div(
							'nn-confirm',
							null,
							span('nn-noteText', null, t('recDeleteConfirm', { name: asText(record.name, t('resultTitle')) })),
							btn(
								'nn-btn nn-btnSmall nn-btnDanger',
								{
									onClick: () => {
										setConfirming(false);
										props.onDelete(result.id);
									},
								},
								t('recConfirmYes'),
							),
							btn('nn-btn nn-btnSmall', { onClick: () => setConfirming(false) }, t('recConfirmNo')),
						)
					: null,
			);
		}

		/* ------------------------------------------------------------------ *
		 * Workspace gate                                                      *
		 * ------------------------------------------------------------------ */
		function GuideView(props) {
			const t = props.t;
			return div(
				'nn-content',
				null,
				div(
					'nn-guide',
					null,
					h('h2', { className: 'nn-guideTitle' }, t('wsPickTitle')),
					h('p', { className: 'nn-guideLead' }, t('wsPickLead')),
					div(
						'nn-guideList',
						null,
						span('nn-tag', null, t('recStatusFavorite')),
						span('nn-tag', null, t('recStatusHistory')),
						span('nn-tag', null, t('recStatusWorking')),
					),
					h('p', { className: 'nn-guideLead' }, t('wsPickNote')),
					div(
						'nn-actions',
						{ style: { marginTop: 2 } },
						btn('nn-btn nn-btnPrimary nn-btnBlock', { disabled: props.picking, onClick: props.onPick }, props.picking ? t('wsPicking') : t('wsPick')),
					),
					div(
						'nn-guidePickRow',
						null,
						div(
							'nn-guidePickField',
							null,
							span('nn-fieldLabel', null, t('wsManual')),
							input('nn-input nn-guideInput', {
								type: 'text',
								value: props.manualPath,
								placeholder: t('wsManualPlaceholder'),
								'aria-label': t('wsManual'),
								onChange: (event) => props.onManualPath(event.target.value),
								onKeyDown: (event) => {
									if (event.key === 'Enter') props.onManualSubmit();
								},
							}),
						),
						btn('nn-btn nn-btnPrimary', { disabled: props.picking, onClick: props.onManualSubmit }, t('wsUse')),
					),
				),
			);
		}

		/* ------------------------------------------------------------------ *
		 * Page                                                                *
		 * ------------------------------------------------------------------ */
		function Page(props) {
			const locale = props.locale;
			const [, forceRender] = React.useReducer((tick) => tick + 1, 0);
			React.useEffect(() => locale.subscribe(() => forceRender()), [locale]);
			const t = locale.bind(NS);
			const tRef = React.useRef(t);
			tRef.current = t;
			const say = React.useCallback((key, params) => tRef.current(key, params), []);

			const [phase, setPhase] = React.useState('loading');
			const [data, setData] = React.useState(null);
			const [notice, setNotice] = React.useState(null);
			const [tab, setTab] = React.useState('make');
			const [refCategory, setRefCategory] = React.useState('');
			const [refExamples, setRefExamples] = React.useState([]);
			const [refLoading, setRefLoading] = React.useState(false);
			const [pitCategories, setPitCategories] = React.useState(null);
			const [pitCategory, setPitCategory] = React.useState('');
			const [pitEntries, setPitEntries] = React.useState([]);
			const [pitOpen, setPitOpen] = React.useState('');
			const [form, setForm] = React.useState(emptyForm);
			const [portrait, setPortrait] = React.useState('');
			const [portraitSource, setPortraitSource] = React.useState('');
			const [result, setResult] = React.useState(null);
			const [job, setJob] = React.useState(null);
			const [elapsed, setElapsed] = React.useState(0);
			const [picking, setPicking] = React.useState(false);
			const [manualPath, setManualPath] = React.useState('');
			const [rootDraft, setRootDraft] = React.useState('');
			const [detecting, setDetecting] = React.useState(false);
			const [rootPicking, setRootPicking] = React.useState(false);
			const [models, setModels] = React.useState(null);
			/** Character packs the detected checkout ships, for the pack picker. */
			const [packs, setPacks] = React.useState(null);
			const [modelPick, setModelPick] = React.useState('');
			const [switchingModel, setSwitchingModel] = React.useState(false);
			/** Bumped whenever the cropper must forget its image and re-seed. */
			const [cropEpoch, setCropEpoch] = React.useState(0);
			/** Size of the prompt the next generate/optimize run would send. */
			const [ctxSize, setCtxSize] = React.useState(null);
			/** Ask the Host to shrink that prompt (fewer examples, no comments). */
			const [compress, setCompress] = React.useState(false);

			const formRef = React.useRef(form);
			formRef.current = form;
			/** The pack the picker starts on: DIY when the checkout has it. */
			const defaultPack = asText(asMap(packs).suggested, 'diy');
			const portraitRef = React.useRef(portrait);
			portraitRef.current = portrait;
			/** Aborts the page's own short requests on unmount; never the job. */
			const abortRef = React.useRef(null);
			if (abortRef.current === null) abortRef.current = new AbortController();
			const pollRef = React.useRef(0);
			const jobIdRef = React.useRef('');
			/** `generate` or `optimize`: the job brief decides the stage wording. */
			const jobKindRef = React.useRef('generate');
			/** The record an optimize run started from, for the success toast. */
			const optSourceRef = React.useRef({ id: '', version: '' });
			const pollFailRef = React.useRef(0);
			const draftTimerRef = React.useRef(0);
			const draftSeedRef = React.useRef(true);

			const signal = () => abortRef.current.signal;

			const refresh = React.useCallback(async () => {
				const payload = await api('/state', { timeout: 20000, signal: abortRef.current.signal });
				setData(payload);
				setPhase('ready');
				return payload;
			}, []);

			const refreshQuiet = async () => {
				try {
					return await refresh();
				} catch {
					return null;
				}
			};

			/** @returns the `/models` payload, or null when the Host cannot list them. */
			const loadModels = React.useCallback(async () => {
				try {
					const payload = await api('/models', { timeout: 20000, signal: abortRef.current.signal });
					setModels(payload);
					return payload;
				} catch {
					return null;
				}
			}, []);

			/** @returns the `/packs` payload, so the pack picker lists real packs. */
			const loadPacks = React.useCallback(async () => {
				try {
					const payload = await api('/packs', { timeout: 20000, signal: abortRef.current.signal });
					setPacks(payload);
					return payload;
				} catch {
					setPacks(null);
					return null;
				}
			}, []);

			/** Load the pitfall directory once, the first time the library tab opens. */
			const loadPitfalls = React.useCallback(async () => {
				if (pitCategories !== null) return pitCategories;
				try {
					const payload = await api('/pitfalls', { timeout: 20000, signal: abortRef.current.signal });
					const list = asList(asMap(payload).categories);
					setPitCategories(list);
					return list;
				} catch {
					setPitCategories([]);
					return [];
				}
			}, [pitCategories]);

			const openRefCategory = async (id) => {
				setRefCategory(id);
				setRefLoading(true);
				try {
					const payload = await api(`/library?category=${encodeURIComponent(id)}&limit=3`, { timeout: 20000, signal: abortRef.current.signal });
					setRefExamples(asList(asMap(payload).examples));
				} catch {
					setRefExamples([]);
				} finally {
					setRefLoading(false);
				}
			};

			const openPitCategory = async (id) => {
				setPitCategory(id);
				try {
					const payload = await api(`/pitfalls?category=${encodeURIComponent(id)}&limit=40`, { timeout: 20000, signal: abortRef.current.signal });
					setPitEntries(asList(asMap(payload).entries));
				} catch {
					setPitEntries([]);
				}
			};

			const stopPoll = React.useCallback(() => {
				if (pollRef.current !== 0) {
					clearInterval(pollRef.current);
					pollRef.current = 0;
				}
			}, []);

			/** Clear a queued draft autosave so it cannot resurrect a cleared draft. */
			const dropDraftTimer = () => {
				if (draftTimerRef.current !== 0) {
					clearTimeout(draftTimerRef.current);
					draftTimerRef.current = 0;
				}
			};

			/**
			 * Turn one finished job into the result view.
			 * The form is kept on purpose: a finished generation must not hand the
			 * user an empty page, only the Host-owned draft is dropped. An optimize
			 * run instead opens the version it just wrote and keeps the old one.
			 */
			const finishJob = React.useCallback(
				async (full) => {
					const status = asText(asMap(full).status, 'running');
					if (status === 'running') return;
					const kind = asText(asMap(full).kind, jobKindRef.current === '' ? 'generate' : jobKindRef.current);
					const optimize = kind === 'optimize';
					stopPoll();
					jobIdRef.current = '';
					jobKindRef.current = '';
					setJob(null);
					setElapsed(0);
					if (status === 'cancelled') {
						setNotice({ tone: 'warn', text: say(optimize ? 'optCancelled' : 'generateCancelled') });
						await refreshQuiet();
						return;
					}
					if (status === 'error') {
						const reason = asText(asMap(full).error, say('commonUnknown'));
						setNotice({ tone: 'error', text: say(optimize ? 'optFailed' : 'generateFailed', { reason }) });
						await refreshQuiet();
						return;
					}
					const payload = asMap(asMap(full).result);
					const id = asText(payload.id, asText(asMap(full).recordId, ''));
					if (id === '') {
						setNotice({ tone: 'error', text: say('jobLost') });
						await refreshQuiet();
						return;
					}
					let hasPortrait = asMap(payload.record).portrait === true;
					const warnings = asList(payload.warnings).slice();
					// Only a fresh generate may post the form's crop: an optimize run
					// must never inherit the picture of an unrelated draft.
					const shot = optimize ? '' : portraitRef.current;
					if (!hasPortrait && shot !== '') {
						try {
							await api('/record/portrait', { body: { id, dataUrl: shot }, timeout: 120000, signal: signal() });
							hasPortrait = true;
						} catch (error) {
							warnings.push(readError(error));
						}
					}
					const created = { ...asMap(payload.record), portrait: hasPortrait };
					setResult({
						id,
						record: created,
						analysis: asMap(payload.analysis),
						files: asMap(payload.files),
						warnings,
						// The result page warns about dropped records itself.
						pruned: asList(payload.pruned),
						// This call's tokens and the install the Host already performed.
						usage: payload.usage ?? null,
						installed: payload.installed ?? null,
						portrait: hasPortrait,
					});
					if (optimize) {
						// Name the new version against the one it was built from, so the
						// two cards are easy to tell apart in the list.
						const parentId = asText(created.parentId, asText(optSourceRef.current.id, ''));
						const fresh = await refreshQuiet();
						const source = asList(asMap(fresh).records)
							.map((entry) => asMap(entry))
							.filter((entry) => asText(entry.id, '') === parentId)[0];
						const parentVersion = asText(asMap(source).version, asText(optSourceRef.current.version, ''));
						optSourceRef.current = { id: '', version: '' };
						setNotice({
							tone: 'ok',
							text: say('optDone', {
								version: asText(created.version, say('commonUnknown')),
								parent: parentVersion === '' ? say('commonUnknown') : parentVersion,
							}),
						});
						return;
					}
					dropDraftTimer();
					// The Host dropped the draft; the crop goes with it, the form stays.
					setCropEpoch((current) => current + 1);
					setPortrait('');
					setPortraitSource('');
					const pruned = asList(payload.pruned);
					setNotice(pruned.length === 0 ? null : { tone: 'warn', text: say('prunedWarn', { names: pruned.join('、') }) });
					setTab('make');
					await refreshQuiet();
				},
				[say, stopPoll],
			);

			/** One poll tick; the Host owns the work, this only mirrors it. */
			const pollJob = React.useCallback(
				async (id) => {
					if (jobIdRef.current !== id) return;
					try {
						const payload = await api('/job?id=' + encodeURIComponent(id), { timeout: 15000 });
						if (jobIdRef.current !== id) return;
						const full = asMap(payload.job);
						pollFailRef.current = 0;
						if (asText(full.status, 'running') === 'running') {
							setJob((current) =>
								current === null
									? current
									: {
											...current,
											status: 'running',
											stage: asText(full.stage, current.stage),
											// 思考过程随每一轮轮询增长，制作中页直接显示它。
											thinking: asText(full.thinking, asText(current.thinking, '')),
											thinkingChars: asNumber(full.thinkingChars, 0),
										},
							);
							return;
						}
						await finishJob(full);
					} catch (error) {
						if (jobIdRef.current !== id) return;
						pollFailRef.current += 1;
						// A short network blip keeps the progress card; three in a row stop it.
						if (pollFailRef.current < 3) return;
						stopPoll();
						jobIdRef.current = '';
						setJob(null);
						setElapsed(0);
						setNotice({ tone: 'error', text: readError(error) });
						await refreshQuiet();
					}
				},
				[finishJob, refresh, stopPoll],
			);

			/** Attach the panel to a running Host job and start polling it. */
			const attachJob = React.useCallback(
				(brief) => {
					const safe = asMap(brief);
					const id = asText(safe.id, '');
					if (id === '') return;
					stopPoll();
					pollFailRef.current = 0;
					jobIdRef.current = id;
					jobKindRef.current = asText(safe.kind, 'generate');
					setElapsed(0);
					setJob({
						id,
						kind: jobKindRef.current,
						status: 'running',
						stage: asText(safe.stage, 'matching'),
						name: asText(safe.name, ''),
						startedAt: asText(safe.startedAt, new Date().toISOString()),
					});
					pollRef.current = setInterval(() => {
						void pollJob(id);
					}, POLL_MS);
				},
				[pollJob, stopPoll],
			);

			// First screen: state, stored draft, draft portrait and running jobs.
			React.useEffect(() => {
				let cancelled = false;
				(async () => {
					try {
						const payload = await api('/state', { signal: abortRef.current.signal });
						if (cancelled) return;
						setData(payload);
						setPhase('ready');
						const draft = payload?.draft ?? null;
						if (draft !== null && typeof draft === 'object' && Object.keys(draft).length > 0) {
							setForm(formFromStored(draft, {}));
							setNotice({ tone: 'ok', text: tRef.current('draftRestored') });
						}
						if (payload?.draftPortrait === true) setPortraitSource(draftPortraitUrl());
						const running = asList(payload?.jobs);
						if (running.length > 0) attachJob(asMap(running[0]));
					} catch (error) {
						if (cancelled) return;
						setPhase('error');
						setNotice({ tone: 'error', text: readError(error) });
					}
				})();
				return () => {
					cancelled = true;
				};
			}, [attachJob]);

			// The model list is a second GET; the panel renders without it.
			React.useEffect(() => {
				void loadModels();
			}, [loadModels]);

			// Packs are listed from the detected checkout; reload when it changes.
			React.useEffect(() => {
				if (phase !== 'ready') return;
				void loadPacks();
			}, [loadPacks, phase, asText(asMap(data).nonameRoot, ''), asMap(data).nonameFound]);

			// Keep the selector aligned with whatever the Host calls "selected".
			React.useEffect(() => {
				setModelPick(modelsPick(models));
			}, [models]);

			// Draft autosave: debounce the form, keep it while the user is away.
			// The write is deliberately not tied to the page abort: a half-filled
			// form must reach the Host even when the panel closes mid-flight.
			React.useEffect(() => {
				if (phase !== 'ready') return undefined;
				if (draftSeedRef.current) {
					draftSeedRef.current = false;
					return undefined;
				}
				dropDraftTimer();
				draftTimerRef.current = setTimeout(() => {
					draftTimerRef.current = 0;
					const body = formIsEmpty(formRef.current) ? { form: null } : { form: toPayload(formRef.current, defaultPack) };
					void api('/draft', { body, timeout: 15000 }).catch(() => {});
				}, DRAFT_MS);
				return () => {
					dropDraftTimer();
				};
			}, [form, phase]);

			// Draft portrait: only a real crop is uploaded, never a restored URL.
			React.useEffect(() => {
				if (phase !== 'ready') return undefined;
				if (portrait === '') return undefined;
				const timer = setTimeout(() => {
					void api('/draft/portrait', { body: { dataUrl: portrait }, timeout: 60000 }).catch(() => {});
				}, DRAFT_MS);
				return () => clearTimeout(timer);
			}, [portrait, phase]);

			// Elapsed seconds while a generation job is running.
			React.useEffect(() => {
				if (job === null) return undefined;
				const started = Date.parse(asText(job.startedAt, ''));
				const base = Number.isFinite(started) ? started : Date.now();
				const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - base) / 1000)));
				tick();
				const timer = setInterval(tick, 1000);
				return () => clearInterval(timer);
			}, [job]);

			// The library tab shows both halves at once, so the pitfall directory is
			// fetched as soon as that tab opens, not when a sub-tab is picked.
			React.useEffect(() => {
				if (tab === 'libs') void loadPitfalls();
			}, [tab, loadPitfalls]);

			// Leaving the page stops watching; it never aborts the generation job.
			React.useEffect(
				() => () => {
					stopPoll();
					// Flush one queued draft save before the page's requests are cut.
					if (draftTimerRef.current !== 0) {
						clearTimeout(draftTimerRef.current);
						draftTimerRef.current = 0;
						const body = formIsEmpty(formRef.current) ? { form: null } : { form: toPayload(formRef.current, defaultPack) };
						void api('/draft', { body, timeout: 10000 }).catch(() => {});
					}
					abortRef.current.abort();
				},
				[stopPoll],
			);

			const workspace = asMap(data?.workspace);
			const ready = workspace.ready === true;
			const wsPath = asText(workspace.path, '');
			const records = asList(data?.records);
			const history = records.filter((record) => asMap(record).status === 'history');
			const favorites = records.filter((record) => asMap(record).status === 'favorite' || asMap(record).favorite === true);
			const working = records.filter((record) => asMap(record).status === 'working');
			const counts = asMap(workspace.counts);
			const library = asMap(data?.library);
			const categoriesInfo = asList(library.categories);
			const libraryTotal = asNumber(library.skillsTotal, 0);
			/** The panel knows 16 categories even when the library predates `normal`. */
			const categoryTotal = Math.max(CATEGORY_IDS.length, categoriesInfo.length);
			const catCounts = categoryCounts(categoriesInfo);
			const pitfallsInfo = asMap(data?.pitfalls);
			const pitfallTotal = asNumber(pitfallsInfo.total, 0);
			const pitfallCats = asList(pitfallsInfo.categories);
			const pluginVersion = asText(data?.pluginVersion, '');
			const model = asMap(data?.model);
			/** Optimizing needs a real model: the Host never rewrites from a template. */
			const modelReady = data?.model !== null && data?.model !== undefined && Object.keys(model).length > 0;
			const rootPath = asText(data?.nonameRoot, '');
			const rootReady = data?.nonameFound === true;
			const usageParts = usageSummary(data?.usage);

			// 库页左右并排：两边都先打开第一个分类，页面上不会有半块空白。
			React.useEffect(() => {
				if (tab !== 'libs') return undefined;
				const first = asText(asMap(categoriesInfo[0]).id, '');
				if (refCategory !== '' || first === '') return undefined;
				void openRefCategory(first);
			}, [tab, categoriesInfo, refCategory]);
			React.useEffect(() => {
				if (tab !== 'libs') return undefined;
				if (pitCategories === null || pitCategories.length === 0) return undefined;
				const first = asText(asMap(pitCategories[0]).id, '');
				if (pitCategory !== '' || first === '') return undefined;
				void openPitCategory(first);
			}, [tab, pitCategories, pitCategory]);

			// Context size: the Host rebuilds the exact prompt the next run would
			// send, so the number the panel shows is the real one. Debounced,
			// because the form changes on every keystroke.
			React.useEffect(() => {
				if (!ready) return undefined;
				const timer = setTimeout(() => {
					if (formIsEmpty(formRef.current)) {
						setCtxSize(null);
						return;
					}
					void api('/context', {
						body: { form: toPayload(formRef.current, defaultPack), compress },
						timeout: 20000,
						signal: signal(),
					})
						.then((out) => setCtxSize(asMap(out)))
						.catch(() => setCtxSize(null));
				}, 800);
				return () => clearTimeout(timer);
			}, [form, compress, ready, defaultPack]);

			const submitWorkspace = async (path) => {
				const value = String(path === undefined || path === null ? '' : path).trim();
				if (value === '') {
					setNotice({ tone: 'warn', text: say('wsNeedPath') });
					return;
				}
				setNotice(null);
				try {
					const taken = await api('/workspace', { body: { path: value }, timeout: 40000, signal: signal() });
					// `POST /workspace` probes the Noname checkout for a fresh
					// workspace, so the header takes its answer before the refresh.
					setData((current) => (current === null ? current : {
						...current,
						workspace: asMap(taken.workspace),
						nonameRoot: asText(taken.nonameRoot, asText(current.nonameRoot, '')),
						nonameFound: taken.nonameFound === true,
						records: Array.isArray(taken.records) ? taken.records : asList(current.records),
					}));
					const payload = await refresh();
					if (asMap(payload?.workspace).ready !== true) setNotice({ tone: 'warn', text: say('wsNeedPath') });
					else setNotice({ tone: 'ok', text: say('wsReady') });
				} catch (error) {
					setNotice({ tone: 'error', text: readError(error) });
				}
			};

			/** Open the workspace folder itself (the Host opens it when no id is sent). */
			const openWorkspaceFolder = async () => {
				try {
					await api('/open-folder', { body: {}, timeout: 20000, signal: signal() });
				} catch (error) {
					setNotice({ tone: 'error', text: readError(error) });
				}
			};

			/** Ask the Host to probe the few likely Noname locations around the workspace. */
			const detectRoot = async () => {
				if (detecting) return;
				setDetecting(true);
				try {
					const payload = await api('/detect', { body: {}, timeout: 40000, signal: signal() });
					const found = asMap(payload).nonameFound === true;
					setData((current) => (current === null ? current : { ...current, nonameRoot: asText(payload?.nonameRoot, asText(current.nonameRoot, '')), nonameFound: found }));
					setNotice(found ? { tone: 'ok', text: say('rootDetected') } : { tone: 'warn', text: say('rootDetectFail') });
				} catch (error) {
					setNotice({ tone: 'error', text: readError(error) });
				} finally {
					setDetecting(false);
				}
			};

			/** Pick the Noname source folder by hand and store it in the Host settings. */
			const pickRoot = async () => {
				if (rootPicking) return;
				const picker = props.uiWorkspace ?? null;
				if (picker === null || typeof picker.pickDirectory !== 'function') {
					setNotice({ tone: 'error', text: say('rootPickUnavailable') });
					return;
				}
				setRootPicking(true);
				setNotice(null);
				try {
					const picked = await picker.pickDirectory();
					if (typeof picked !== 'string' || picked === '') return;
					const payload = await api('/settings', { body: { nonameRoot: picked }, timeout: 30000, signal: signal() });
					setData((current) => (current === null ? current : { ...current, nonameRoot: asText(payload?.nonameRoot, picked) }));
					await refresh();
					setNotice({ tone: 'ok', text: say('rootPicked') });
				} catch (error) {
					setNotice({ tone: 'error', text: readError(error) });
				} finally {
					setRootPicking(false);
				}
			};

			/** Switch the plugin's own model route, or fall back to the DSH default. */
			const pickModel = async (key) => {
				if (switchingModel) return;
				const route = routeFromKey(key);
				if (key !== '' && route === null) return;
				const previous = modelPick;
				setModelPick(key);
				setSwitchingModel(true);
				try {
					await api('/settings', { body: { model: route }, timeout: 30000, signal: signal() });
					await Promise.all([refresh(), loadModels()]);
					const label = route === null ? say('modelFollowShort') : `${route.provider} / ${route.model}`;
					setNotice({ tone: 'ok', text: say('modelSwitched', { label }) });
				} catch (error) {
					// The Host refused the route: show its message and put the pick back.
					setModelPick(previous);
					setNotice({ tone: 'error', text: readError(error) });
				} finally {
					setSwitchingModel(false);
				}
			};

			const pickWorkspace = async () => {
				setPicking(true);
				setNotice(null);
				let path = null;
				try {
					const uiWorkspace = props.uiWorkspace ?? null;
					if (uiWorkspace !== null && typeof uiWorkspace.pickDirectory === 'function') path = await uiWorkspace.pickDirectory();
				} catch (error) {
					setNotice({ tone: 'error', text: readError(error) });
				}
				setPicking(false);
				if (typeof path === 'string' && path !== '') await submitWorkspace(path);
			};

			const startGenerate = async () => {
				if (job !== null) return;
				const problems = validateForm(form, say);
				if (problems.length > 0) {
					setNotice({ tone: 'error', text: problems.slice(0, 3).join('；') });
					return;
				}
				setNotice(null);
				setElapsed(0);
				try {
					const body = { form: toPayload(form, defaultPack), compress };
					if (portrait !== '') body.portraitDataUrl = portrait;
					// The Host starts a background job and answers at once; this POST
					// is never aborted, so leaving the page cannot kill the work.
					const payload = await api('/generate', { body, timeout: 30000 });
					const brief = asMap(payload.job);
					if (asText(brief.id, '') === '') throw new ApiError(errorText('generate returned no id'));
					attachJob(brief);
				} catch (error) {
					setJob(null);
					setNotice({ tone: 'error', text: say('generateFailed', { reason: readError(error) }) });
				}
			};

			const cancelGenerate = async () => {
				const id = jobIdRef.current;
				if (id === '') return;
				try {
					await api('/cancel', { body: { id }, timeout: 15000, signal: signal() });
				} catch (error) {
					setNotice({ tone: 'error', text: readError(error) });
				}
			};

			/**
			 * Start an optimize run on a finished record: the model repairs bugs and
			 * logic in the current files and the Host writes the answer as a *new*
			 * record, so the old version stays openable. The POST is never aborted.
			 */
			const startOptimize = async (id, options) => {
				if (job !== null) return;
				if (typeof id !== 'string' || id === '') return;
				if (!modelReady) {
					setNotice({ tone: 'warn', text: say('optNeedModel') });
					return;
				}
				const opts = asMap(options);
				const source = asList(records)
					.map((entry) => asMap(entry))
					.filter((entry) => asText(entry.id, '') === id)[0];
				optSourceRef.current = { id, version: asText(asMap(source).version, '') };
				setNotice(null);
				setElapsed(0);
				try {
					const payload = await api('/optimize', {
						body: {
							id,
							hint: asText(opts.hint, '').trim(),
							autoInstall: opts.autoInstall === true,
							overwrite: opts.overwrite === true,
							compress: opts.compress === true,
							// The record's own pack wins: sending the picker default
							// installed every optimized general into DIY.
							packId: asText(asMap(source).packId, '') || defaultPack,
						},
						timeout: 30000,
					});
					const brief = asMap(payload.job);
					if (asText(brief.id, '') === '') throw new ApiError(errorText('optimize returned no id'));
					attachJob({ ...brief, kind: 'optimize' });
				} catch (error) {
					optSourceRef.current = { id: '', version: '' };
					setJob(null);
					setNotice({ tone: 'error', text: say('optFailed', { reason: readError(error) }) });
				}
			};

			/** Wipe the form, the crop and the stored draft in one go. */
			const clearForm = async () => {
				if (job !== null) return;
				try {
					await api('/draft/clear', { body: {}, timeout: 15000, signal: signal() });
				} catch (error) {
					setNotice({ tone: 'error', text: readError(error) });
					return;
				}
				dropDraftTimer();
				draftSeedRef.current = true;
				setForm(emptyForm());
				setCropEpoch((current) => current + 1);
				setPortrait('');
				setPortraitSource('');
				setNotice({ tone: 'ok', text: say('formCleared') });
			};

			const openRecord = async (id, loadForm) => {
				if (typeof id !== 'string' || id === '') return;
				setNotice(null);
				try {
					const payload = await api('/record?id=' + encodeURIComponent(id), { timeout: 40000, signal: signal() });
					const record = asMap(payload?.record);
					if (loadForm) {
						// Continue editing fills the form only; the result page stays closed.
						setForm(formFromStored(payload?.form, record));
						setCropEpoch((current) => current + 1);
						setPortrait('');
						// Seed the cropper with the stored portrait so re-cropping works.
						setPortraitSource(record.portrait === true ? portraitUrl(id) : '');
						setResult(null);
						setTab('make');
						setNotice({ tone: 'ok', text: say('recordLoaded') });
						return;
					}
					setResult({
						id,
						record,
						analysis: asMap(payload?.analysis),
						files: asMap(payload?.files),
						warnings: asList(payload?.warnings),
						pruned: asList(payload?.pruned),
						usage: payload?.usage ?? null,
						installed: payload?.installed ?? null,
						portrait: record.portrait === true,
					});
				} catch (error) {
					setNotice({ tone: 'error', text: readError(error) });
				}
			};

			const changeStatus = async (id, status) => {
				try {
					const payload = await api('/record/status', { body: { id, status }, timeout: 40000, signal: signal() });
					const next = asMap(payload?.record);
					if (Object.keys(next).length > 0) {
						setResult((current) => (current === null ? current : { ...current, record: next }));
					}
					const pruned = asList(payload?.pruned);
					if (pruned.length > 0) setNotice({ tone: 'warn', text: say('prunedWarn', { names: pruned.join('、') }) });
					await refresh();
					return true;
				} catch (error) {
					setNotice({ tone: 'error', text: readError(error) });
					return false;
				}
			};

			const removeRecord = async (id) => {
				try {
					await api('/record/delete', { body: { id }, timeout: 40000, signal: signal() });
					setResult((current) => (current !== null && current.id === id ? null : current));
					await refresh();
				} catch (error) {
					setNotice({ tone: 'error', text: readError(error) });
				}
			};

			const openFolder = async (id) => {
				try {
					await api('/open-folder', { body: { id }, timeout: 20000, signal: signal() });
				} catch (error) {
					setNotice({ tone: 'error', text: readError(error) });
				}
			};

			// Point the Host at a Noname checkout when its default is missing.
			const saveRoot = async () => {
				const target = rootDraft.trim();
				if (target === '') return;
				try {
					await api('/settings', { body: { nonameRoot: target }, timeout: 20000, signal: signal() });
					setRootDraft('');
					await refresh();
					setNotice({ tone: 'ok', text: say('libRootSaved') });
				} catch (error) {
					setNotice({ tone: 'error', text: readError(error) });
				}
			};

			const noticeNode =
				notice === null
					? null
					: div(
							'nn-notes',
							null,
							div(
								'nn-note',
								{ 'data-tone': notice.tone ?? 'error', role: notice.tone === 'error' ? 'alert' : 'status' },
								span('nn-noteText', null, readError(notice.text)),
								btn('nn-noteClose', { onClick: () => setNotice(null), 'aria-label': say('commonClose') }, '×'),
							),
						);

			if (phase === 'loading') {
				return div(
					'nn-page',
					null,
					div('nn-center', null, span('nn-spinner'), span('nn-hint', null, say('commonLoading'))),
				);
			}

			if (phase === 'error' && data === null) {
				return div(
					'nn-page',
					null,
					noticeNode,
					div(
						'nn-center',
						null,
						btn('nn-btn nn-btnPrimary', { onClick: () => void refresh().catch(() => setPhase('error')) }, say('commonRetry')),
					),
				);
			}

			// The header names the plugin version instead of a build timestamp; the
			// library's generation time moved into the row's title.
			const libMetas =
				libraryTotal > 0
					? [
							pluginVersion === ''
								? null
								: span('nn-metaItem', { key: 'libVersion' }, span('nn-metaValue', null, say('libVersion', { version: pluginVersion }))),
							span('nn-metaItem', { key: 'libSkills' }, span('nn-metaValue', null, say('libSkills', { count: libraryTotal }))),
							span('nn-metaItem', { key: 'libCats' }, span('nn-metaValue', null, say('libCats', { count: categoryTotal }))),
						].filter((node) => node !== null && node !== undefined)
					: [];

			const wsPathText = wsPath === '' ? say('wsMissing') : wsPath;
			const workspaceBlock = ready
				? div(
						'nn-wsBlock',
						null,
						div('nn-wsRow', null, span('nn-wsKey', null, say('wsLabel')), span('nn-wsPath', { title: wsPathText }, wsPathText)),
						div(
							'nn-wsBtns',
							null,
							btn('nn-btn nn-btnSmall nn-btnPrimary', { disabled: picking, onClick: () => void pickWorkspace() }, picking ? say('wsPicking') : say('wsChange')),
							btn('nn-btn nn-btnSmall', { onClick: () => void openWorkspaceFolder() }, say('wsOpen')),
						),
					)
				: null;

			const rootBlock = ready
				? div(
						'nn-rootBlock',
						null,
						div(
							'nn-rootRow',
							null,
							span('nn-wsKey', null, say('rootLabel')),
							rootReady ? span('nn-rootPath', { title: rootPath }, rootPath) : span('nn-rootWarn', null, say('libNotFound')),
						),
						div(
							'nn-rootBtns',
							null,
							btn('nn-btn nn-btnSmall', { disabled: detecting, onClick: () => void detectRoot() }, detecting ? say('rootDetecting') : rootReady ? say('rootRedetect') : say('rootDetect')),
							btn('nn-btn nn-btnSmall', { disabled: rootPicking, onClick: () => void pickRoot() }, rootPicking ? say('rootPicking') : say('rootPick')),
						),
						rootReady
							? null
							: div(
									'nn-rootManual',
									null,
									input('nn-input', { value: rootDraft, placeholder: asText(data?.nonameRoot, ''), 'aria-label': say('libRootSave'), onChange: (event) => setRootDraft(event.target.value), onKeyDown: (event) => { if (event.key === 'Enter') void saveRoot(); } }),
									btn('nn-btn nn-btnSmall nn-btnGhost', { onClick: () => void saveRoot() }, say('libRootSave')),
								),
					)
				: null;

			// The model picker needs `/models`; without it the effective route is text.
			const followRoute = asRoute(asMap(models).defaultModel);
			const modelOption = (provider, entry) => {
				const item = asMap(entry);
				const mid = asText(item.id, '');
				return h('option', { key: `model-${provider}-${mid}`, value: routeKey(asRoute({ provider, model: mid })) }, asText(item.name, mid));
			};
			const modelOptions = [
				h('option', { key: 'follow', value: '' }, followRoute === null ? say('modelFollowNone') : say('modelFollow', { route: `${followRoute.provider}/${followRoute.model}` })),
				...asList(asMap(models).providers).map((provider) => {
					const group = asMap(provider);
					const pid = asText(group.id, '');
					return h('optgroup', { key: `provider-${pid}`, label: asText(group.name, pid) }, ...asList(group.models).map((entry) => modelOption(pid, entry)));
				}),
			];

			const modelControl =
				models === null
					? span('nn-metaValue', null, asText(model.label, say('modelNone')))
					: h(
							'select',
							{ className: 'nn-select', value: modelPick, 'aria-label': say('modelLabel'), disabled: switchingModel, onChange: (event) => void pickModel(event.target.value) },
							...modelOptions,
						);
			const modelRow = ready
				? div(
						'nn-headPick',
						null,
						span('nn-pickLabel', null, say('modelLabel')),
						modelControl,
						usageParts === null ? null : span('nn-usage', null, say('usageSum', { tokens: usageParts.tokens, rate: usageParts.rate, calls: usageParts.calls })),
					)
				: null;

			const head = div(
				'nn-head',
				null,
				div(
					'nn-headMain',
					null,
					h('h1', null, say('title')),
					h('p', { className: 'nn-headSub' }, say('subtitle')),
					ready ? div('nn-headBlocks', null, workspaceBlock, rootBlock, modelRow) : null,
					ready && libMetas.length > 0
						? div('nn-meta', null, ...libMetas)
						: null,
				),
			);

			const libNote = libraryTotal > 0
				? null
				: div(
						'nn-note',
						{ 'data-tone': 'warn' },
						span('nn-noteText', null, say('libMissing')),
					);

			if (!ready) {
				return div(
					'nn-page',
					null,
					head,
					// No reference-library or model chatter before a workspace exists.
					notice === null ? null : div('nn-notes', null, div('nn-note', { 'data-tone': notice.tone ?? 'error' }, span('nn-noteText', null, readError(notice.text)))),
					div(
						'nn-scroll',
						null,
						h(GuideView, {
							t: say,
							picking,
							manualPath,
							onPick: () => void pickWorkspace(),
							onManualPath: setManualPath,
							onManualSubmit: () => void submitWorkspace(manualPath),
						}),
					),
				);
			}

			const tabButton = (id, label, count) =>
				btn(
					'nn-tab',
					{
						key: id,
						role: 'tab',
						'aria-selected': tab === id,
						onClick: () => {
							setTab(id);
							// Leaving the result view is a navigation, not a mutation.
							setResult(null);
						},
					},
					span(null, null, label),
					Number.isFinite(count) ? span('nn-tabCount', null, String(count)) : null,
				);

			const tabs = div(
				'nn-tabs',
				{ role: 'tablist' },
				// 制作中单独一项，夹在「制作」和「历史记录」之间。
				tabButton('make', say('tabMake')),
				tabButton('working', say('tabWorking'), Number.isInteger(counts.working) ? counts.working : working.length),
				tabButton('history', say('tabHistory'), Number.isInteger(counts.history) ? counts.history : history.length),
				tabButton('favorite', say('tabFavorite'), Number.isInteger(counts.favorites) ? counts.favorites : favorites.length),
				tabButton('libs', say('tabLibrary'), pitfallTotal),
			);

			const recordHandlers = {
				onContinue: (id) => void openRecord(id, true),
				onFavorite: (id, favorite) => void changeStatus(id, favorite ? 'restore' : 'favorite'),
				onDelete: (id) => void removeRecord(id),
				onOpenFolder: (id) => void openFolder(id),
				onOptimize: (id, options) => void startOptimize(id, options),
			};

			// 制作中页本身就是这一页，不再套一层「制作中（n）」标题。
			const workingNode = h(RecordList, {
				t: say,
				kind: 'working',
				bare: true,
				records: working,
				empty: say('emptyWorking'),
				...recordHandlers,
			});

			/**
			 * One progress strip for every context. The form already owns its card
			 * while a job runs, so the strip only appears where that card cannot.
			 */
			const jobStrip = job === null
				? null
				: div('nn-content', null, h(JobCard, { key: 'job', t: say, job, elapsed, onCancel: () => void cancelGenerate() }));

			let body = null;
			// Two libraries side by side: the reference shows how it is written, the
			// pitfall library shows what breaks it. Both are read-only.
			const severityKey = (value) => {
				const name = String(value ?? '').toLowerCase();
				if (name === 'fatal') return 'pitSeverityFatal';
				if (name === 'high') return 'pitSeverityHigh';
				if (name === 'low') return 'pitSeverityLow';
				return 'pitSeverityMedium';
			};
			const severityTone = (value) => {
				const name = String(value ?? '').toLowerCase();
				if (name === 'fatal') return 'error';
				if (name === 'high') return 'warn';
				if (name === 'low') return null;
				return 'brand';
			};
			const asCategory = (raw) => {
				const entry = asMap(raw);
				return { id: asText(entry.id, ''), name: asText(entry.name, asText(entry.id, '')), count: asNumber(entry.count, 0), summary: asText(entry.summary, '') };
			};
			const refCategories = categoriesInfo.map(asCategory).filter((entry) => entry.id !== '');
			const pitCats = (pitCategories === null ? pitfallCats : pitCategories).map(asCategory).filter((entry) => entry.id !== '');
			const refPane = div(
				'nn-libPane',
				null,
				div(
					'nn-card',
					null,
					div('nn-cardHead', null, h('h2', { className: 'nn-cardTitle' }, say('libPane')), span('nn-cardSub', null, say('libSkills', { count: libraryTotal }))),
					div('nn-libHint', null, say('libPaneHint')),
					div(
						'nn-chips',
						null,
						...refCategories.map((entry) =>
							btn(
								'nn-chip',
								{ key: `ref-${entry.id}`, 'aria-pressed': refCategory === entry.id, onClick: () => void openRefCategory(entry.id) },
								`${entry.name} · ${entry.count}`,
							),
						),
					),
				),
				refLoading
					? div('nn-card', null, span('nn-hint', null, say('libCategoryLoad')))
					: refExamples.length === 0
						? null
						: div(
								'nn-card',
								null,
								...refExamples.map((raw, index) => {
									const example = asMap(raw);
									return div(
										'nn-pitCard',
										{ key: `ref-ex-${index}` },
										div('nn-pitHead', null, span('nn-pitTitle', null, asText(example.name, ''))),
										span('nn-pitText', null, asText(example.description, '')),
										h('pre', { className: 'nn-code' }, asText(example.code, '')),
									);
								}),
							),
			);
			const pitPane = div(
				'nn-libPane',
				null,
				div(
					'nn-card',
					null,
					div('nn-cardHead', null, h('h2', { className: 'nn-cardTitle' }, say('pitPane')), span('nn-cardSub', null, say('pitTotal', { count: pitfallTotal }))),
					div('nn-libHint', null, say('pitPaneHint')),
					pitCats.length === 0
						? span('nn-hint', null, say('pitMissing'))
						: div(
								'nn-chips',
								null,
								...pitCats.map((entry) =>
									btn(
										'nn-chip',
										{ key: `pit-${entry.id}`, 'aria-pressed': pitCategory === entry.id, onClick: () => void openPitCategory(entry.id) },
										`${entry.name} · ${entry.count}`,
									),
								),
							),
				),
				pitCategory === ''
					? null
					: div(
							'nn-card',
							null,
							pitEntries.length === 0
								? span('nn-hint', null, say('pitEmpty'))
								: div(
										'nn-libPane',
										null,
										...pitEntries.map((raw) => {
											const entry = asMap(raw);
											const id = asText(entry.id, '');
											const open = pitOpen === id;
											return div(
												'nn-pitCard',
												{ key: id, 'data-sev': asText(entry.severity, 'medium') },
												div(
													'nn-pitHead',
													{ onClick: () => setPitOpen(open ? '' : id) },
													span('nn-pitTitle', null, asText(entry.title, id)),
													span('nn-tag', { 'data-tone': severityTone(entry.severity) ?? undefined }, say(severityKey(entry.severity))),
													span('nn-tag', null, asText(entry.category, '')),
												),
												div('nn-pitText', null, `${say('pitSymptom')}：${asText(entry.symptom, '')}`),
												open
													? div(
															null,
															null,
															div('nn-pitText', null, `${say('pitRoot')}：${asText(entry.rootCause, '')}`),
															div('nn-pitLabel', null, say('pitWrong')),
															h('pre', { className: 'nn-code' }, asText(entry.wrong, '')),
															div('nn-pitLabel', null, say('pitRight')),
															h('pre', { className: 'nn-code' }, asText(entry.right, '')),
															asList(entry.check).length === 0
																? null
																: div('nn-pitLabel', null, `${say('pitCheck')}：${asList(entry.check).join('、')}`),
														)
													: null,
											);
										}),
									),
						),
			);
			const libraryBody = div(
				'nn-block',
				null,
				jobStrip,
				// 一个页面显示完：左边参考库，右边易错库。
				div('nn-libWrap', null, refPane, pitPane),
			);
			if (result !== null) {
				body = div(
					'nn-block',
					null,
					jobStrip,
					h(ResultView, {
						key: result.id,
						t: say,
						result,
						signal: signal(),
						modelReady,
						rootReady,
						busy: job !== null,
						onBack: () => setResult(null),
						onStatus: (id, status) => void changeStatus(id, status),
						onDelete: (id) => void removeRecord(id),
						onOptimize: (id, options) => void startOptimize(id, options),
						onOpenParent: (id) => void openRecord(id, false),
						onInstalled: () => void loadPacks(),
						onNotice: setNotice,
					}),
				);
			} else if (tab === 'libs') {
				body = libraryBody;
			} else if (tab === 'working') {
				// 制作中：正在跑的思考过程 + 还没完成的武将。
				body = div(
					'nn-block',
					null,
					jobStrip,
					// 有任务在跑、或有还没完成的武将时，才显示思考过程。
					job !== null || working.length > 0
						? h(ThinkingView, {
								t: say,
								job,
								working,
								signal: signal(),
							})
						: null,
					workingNode,
				);
			} else if (tab === 'history' || tab === 'favorite') {
				body = div(
					'nn-block',
					null,
					jobStrip,
					h(RecordList, {
						t: say,
						kind: tab,
						records: tab === 'history' ? history : favorites,
						modelReady,
						rootReady,
						busy: job !== null,
						...recordHandlers,
					}),
				);
			} else {
				body = div(
					'nn-content',
					null,
					h(FormView, {
						t: say,
						form,
						setForm,
						signal: signal(),
						job,
						elapsed,
						rootReady,
						draftName: asText(asMap(working[0]).name, ''),
						packs,
						portrait,
						sourceUrl: portraitSource,
						cropKey: cropEpoch,
						catCounts,
						onPortrait: setPortrait,
						ctxSize,
						compress,
						onToggleCompress: setCompress,
						onGenerate: () => void startGenerate(),
						onCancel: () => void cancelGenerate(),
						onClear: () => void clearForm(),
						onNotice: setNotice,
						onNoticeError: (text) => setNotice({ tone: 'error', text }),
					}),
				);
			}

			return div(
				'nn-page',
				null,
				head,
				libNote === null ? null : div('nn-notes', null, libNote),
				noticeNode,
				tabs,
				div('nn-body', null, div('nn-scroll', null, body)),
			);
		}

		/* ------------------------------------------------------------------ *
		 * Registration                                                        *
		 * ------------------------------------------------------------------ */
		return {
			inject: ['slots', 'locale', 'uiWorkspace'],
			apply(ctx) {
				const t = ctx.locale.bind(NS);
				ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-noname: dictionaries');
				ctx.effect(() => {
					const tag = document.createElement('style');
					tag.dataset.plugin = PANEL_ID;
					tag.textContent = CSS;
					document.head.appendChild(tag);
					return () => tag.remove();
				}, 'dsh-noname: styles');

				ctx.slots.inject('main', () =>
					ctx.slots.register(
						{
							name: 'main',
							key: PANEL_ID,
							locale: NS,
							inject: () => ({ locale: ctx.locale, uiWorkspace: ctx.uiWorkspace }),
						},
						Page,
					),
				);
				ctx.slots.inject('sidebar.panellist', () =>
					ctx.slots.register(
						{
							name: 'sidebar.panellist',
							id: PANEL_ID,
							order: 35,
							locale: NS,
							label: () => t('panel'),
						},
						PanelIcon,
					),
				);
			},
		};
	},
});
