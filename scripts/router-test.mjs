/**
 * End-to-end test of the Host route without a browser.
 *
 * Run: node scripts/router-test.mjs
 *
 * It boots `apply()` against a fake Cordis context: a captured web-server
 * route, a permissive connection stub, and no model service. The test then
 * walks the real lifecycle — state, workspace, generate, read, portrait,
 * status, install, delete — and checks what landed on disk.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const sandbox = mkdtempSync(join(tmpdir(), 'dsh-noname-router-'));
process.env.DSH_HOME = join(sandbox, 'home');
const nonameRoot = join(sandbox, 'noname');
mkdirSync(join(nonameRoot, 'apps', 'core', 'game'), { recursive: true });
mkdirSync(join(nonameRoot, 'apps', 'core', 'character'), { recursive: true });
writeFileSync(
	join(nonameRoot, 'apps', 'core', 'game', 'package.js'),
	['const pack = {', '\tcharacter: {', '\t\tstandard: "标准包",', '\t},', '};', ''].join('\n'),
	'utf8',
);

const { apply, __internal } = await import('../index.js');

let failures = 0;
/** @returns nothing; records a pass or fail line. */
function check(title, condition, detail = '') {
	if (condition) {
		console.log(`  ok   ${title}`);
		return;
	}
	failures += 1;
	console.log(`  FAIL ${title}${detail === '' ? '' : ` — ${detail}`}`);
}

/** Captured route from the fake web server. */
let route = null;

/** Minimal Cordis context. */
const ctx = {
	logger: { warn() {}, info() {}, debug() {} },
	get(name) {
		if (name === 'connection') return { requestRejection: () => undefined };
		if (name === 'llm') return undefined;
		if (name === 'agentDefaultModel') return undefined;
		if (name === 'tools') return undefined;
		return undefined;
	},
	effect(fn) {
		const dispose = fn();
		return dispose ?? (() => {});
	},
	webServer: {
		register(value) {
			route = value;
			return () => {
				route = null;
			};
		},
	},
};

apply(ctx);
check('路由已注册', route !== null && route.kind === 'prefix');
check('路由前缀正确', route?.path === '/dsh-noname/api', String(route?.path));

/**
 * Call the route once.
 * @param {string} action - path after the prefix.
 * @param {{ method?: string, body?: unknown, raw?: boolean }} [options]
 * @returns {Promise<{ status: number, json: any, bytes: Buffer }>}
 */
async function call(action, options = {}) {
	const method = options.method ?? 'GET';
	const payload = options.body === undefined ? '' : JSON.stringify(options.body);
	const chunks = payload === '' ? [] : [Buffer.from(payload, 'utf8')];
	const req = {
		method,
		url: `/dsh-noname/api/${action}`,
		headers: { 'content-type': 'application/json' },
		async *[Symbol.asyncIterator]() {
			for (const chunk of chunks) yield chunk;
		},
	};
	const captured = { status: 0, headers: {}, body: Buffer.alloc(0) };
	const res = {
		headersSent: false,
		writeHead(status, headers) {
			captured.status = status;
			captured.headers = headers ?? {};
			this.headersSent = true;
		},
		end(body) {
			captured.body = Buffer.isBuffer(body) ? body : Buffer.from(String(body ?? ''), 'utf8');
		},
		on() {
			// The route only listens for 'close' to clear a timer.
		},
	};
	await route.handler(req, res);
	let json = null;
	try {
		json = JSON.parse(captured.body.toString('utf8'));
	} catch {
		json = null;
	}
	return { status: captured.status, json, bytes: captured.body, headers: captured.headers };
}

try {
	console.log('1) 首屏 state（未选工作区）');
	let state = await call('state');
	check('200', state.status === 200);
	check('workspace.ready=false', state.json?.workspace?.ready === false);
	check('带参考库目录', Array.isArray(state.json?.library?.categories) && state.json.library.categories.length === 16);
	check('参考库是 v2（有细分标签与时机矩阵）', (await call('library')).json?.subcategories?.length >= 24, JSON.stringify((await call('library')).json?.subcategories?.length));
	const tagView = await call('library?tag=draw&limit=2');
	check('按效果标签取范例', tagView.status === 200 && (tagView.json?.examples ?? []).length > 0, JSON.stringify(tagView.json?.subcategory));
	const eventView = await call('library?event=damageEnd&limit=2');
	check('按触发时机取范例', eventView.status === 200 && (eventView.json?.examples ?? []).length > 0, JSON.stringify(eventView.json?.row));

	console.log('2) 选择工作区');
	const workspace = join(sandbox, 'work');
	const setWorkspace = await call('workspace', { method: 'POST', body: { path: workspace } });
	check('200', setWorkspace.status === 200);
	check('三个文件夹都建好', ['制作中', '历史记录', '收藏'].every((folder) => existsSync(join(workspace, folder))));
	check('counts 归零', JSON.stringify(setWorkspace.json?.workspace?.counts) === '{"working":0,"history":0,"favorites":0}');

	/** Poll one job until it settles. */
	const waitJob = async (id, limit = 200) => {
		for (let attempt = 0; attempt < limit; attempt += 1) {
			const status = await call(`job?id=${encodeURIComponent(id)}`);
			const job = status.json?.job;
			if (job !== undefined && job.status !== 'running') return job;
			await new Promise((done) => setTimeout(done, 60));
		}
		return null;
	};

	console.log('3) 草稿：半填的表单要能留存');
	const draftForm = { name: '半成品', sex: 'female', group: 'shu', hp: 3, skills: [{ name: '未写完', description: '写到一半', categories: ['trigger'] }] };
	const draftSaved = await call('draft', { method: 'POST', body: { form: draftForm } });
	check('草稿已保存', draftSaved.status === 200 && draftSaved.json?.saved === true);
	const draftState = await call('state');
	check('state 带回草稿', draftState.json?.draft?.name === '半成品');
	const draftRead = await call('draft');
	check('GET /draft 可取回', draftRead.json?.draft?.skills?.[0]?.description === '写到一半');
	const draftPortrait = await call('draft/portrait', {
		method: 'POST',
		body: { dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' },
	});
	check('草稿立绘已存', draftPortrait.status === 200 && draftPortrait.json?.width === 1);
	check('state 标记草稿立绘', (await call('state')).json?.draftPortrait === true);

	console.log('4) 生成一套武将包（无模型 → 模板路径，后台任务）');
	const pointed = await call('settings', { method: 'POST', body: { nonameRoot } });
	check('指向沙箱里的无名杀目录', pointed.status === 200 && pointed.json?.nonameRoot === nonameRoot);
	const form = {
		name: '测试武将',
		pinyin: ['ce', 'shi'],
		sex: 'custom',
		sexCustom: '妖',
		group: 'wei',
		hp: 4,
		maxHp: 5,
		hujia: 1,
		packName: 'cstest',
		skills: [
			{ name: '试锋', description: '当你受到伤害后，你可以摸两张牌。', categories: ['trigger'] },
			{ name: '试阵', description: '出牌阶段限一次，你可以弃置一张牌，然后回复1点体力。', categories: ['active', 'phase'] },
		],
	};
	const started = await call('generate', { method: 'POST', body: { form } });
	check('立即返回任务', started.status === 200 && typeof started.json?.job?.id === 'string', JSON.stringify(started.json).slice(0, 160));
	check('任务状态 running', started.json?.job?.status === 'running' || started.json?.job?.status === 'done');
	const runningState = await call('state');
	check('state 里能看到在跑的任务或已完成记录', Array.isArray(runningState.json?.jobs) || (runningState.json?.records ?? []).length > 0);
	const job = await waitJob(started.json?.job?.id ?? '');
	check('任务结束', job !== null && job.status === 'done', JSON.stringify(job).slice(0, 200));
	const generated = { status: 200, json: job?.result ?? null };
	check('返回记录 id', typeof generated.json?.id === 'string' && generated.json.id.length > 6);
	check('走模板路径', generated.json?.analysis?.generator === 'template');
	check('五个文件齐全', ['character.js', 'skill.js', 'translate.js', 'index.js', 'pinyin.js'].every((name) => typeof generated.json?.files?.[name] === 'string'));
	check('命中了参考库范例', (generated.json?.analysis?.matches ?? []).length > 0, JSON.stringify(generated.json?.analysis?.matches));
	const recordId = generated.json?.id ?? '';
	const draftDir = join(workspace, '制作中', recordId);
	check('落盘到「制作中」', existsSync(join(draftDir, 'record.json')) && existsSync(join(draftDir, 'skill.js')));
	check('有分析说明', (generated.json?.analysis?.notes ?? []).length > 0);
	check('自定义性别按引擎值落库', readFileSync(join(draftDir, 'character.js'), 'utf8').includes('sex: "male"'));
	check(
		'记录带上初始版本号',
		job?.result?.record?.version === '1.0' && job?.result?.record?.iteration === 0 && job?.result?.record?.rootId === recordId,
		JSON.stringify(job?.result?.record ?? null).slice(0, 200),
	);
	const clearedDraft = await call('draft');
	check('生成后草稿已清空', clearedDraft.json?.draft === null);
	check('任务可以被重复读取', (await call(`job?id=${encodeURIComponent(started.json?.job?.id ?? '')}`)).status === 200);

	console.log('4) 读取与保存');
	const read = await call(`record?id=${encodeURIComponent(recordId)}`);
	check('200', read.status === 200);
	check('record 名称正确', read.json?.record?.name === '测试武将');
	check('form 回填', read.json?.form?.packName === 'cstest');
	const edited = (read.json?.files?.['translate.js'] ?? '').replace('测试武将', '测试武将·改');
	const saved = await call('record/file', { method: 'POST', body: { id: recordId, name: 'translate.js', content: edited } });
	check('保存成功', saved.status === 200 && saved.json?.ok === true);
	check('改动落盘', readFileSync(join(draftDir, 'translate.js'), 'utf8').includes('测试武将·改'));
	const rejectedName = await call('record/file', { method: 'POST', body: { id: recordId, name: '../evil.js', content: 'x' } });
	check('拒写其它路径', rejectedName.status === 400);

	console.log('5) 立绘');
	const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
	const portrait = await call('record/portrait', { method: 'POST', body: { id: recordId, dataUrl: png } });
	check('写入立绘', portrait.status === 200 && portrait.json?.width === 1, JSON.stringify(portrait.json));
	const image = await call(`portrait?id=${encodeURIComponent(recordId)}`);
	check('立绘可读回', image.status === 200 && image.headers['content-type'] === 'image/png' && image.bytes.length > 0);
	let stateAfterPortrait = await call('state');
	check('记录标记有立绘', stateAfterPortrait.json?.records?.[0]?.portrait === true);

	console.log('6) 匹配与参考库');
	const matched = await call('match', { method: 'POST', body: { description: '当你受到伤害后，你可以获得对你造成伤害的牌。', categories: ['trigger'], limit: 4 } });
	check('匹配返回', matched.status === 200 && (matched.json?.matches ?? []).length > 0);
	check('匹配带源码', (matched.json?.matches ?? []).every((item) => typeof item.code === 'string'));
	const libraryCategory = await call('library?category=awake&limit=2');
	check('分类范例可取', libraryCategory.status === 200 && (libraryCategory.json?.examples ?? []).length > 0);
	const libraryMissing = await call('library?category=nope');
	check('未知分类不报错', libraryMissing.status === 200 && (libraryMissing.json?.examples ?? []).length === 0);

	console.log('6.5) 易错库');
	const pitfallDir = await call('pitfalls');
	check('易错库目录可取', pitfallDir.status === 200 && (pitfallDir.json?.categories ?? []).length >= 8, JSON.stringify(pitfallDir.json).slice(0, 160));
	check('易错库有总量', Number(pitfallDir.json?.total) >= 40, String(pitfallDir.json?.total));
	const pitfallCat = await call('pitfalls?category=event');
	check('按分类取条目', pitfallCat.status === 200 && (pitfallCat.json?.entries ?? []).length > 0, JSON.stringify(pitfallCat.json).slice(0, 160));
	const firstEntry = (pitfallCat.json?.entries ?? [])[0];
	check('条目带症状与正误写法', typeof firstEntry?.symptom === 'string' && typeof firstEntry?.right === 'string');
	const pitfallOne = await call(`pitfalls?id=${encodeURIComponent(firstEntry?.id ?? 'nope')}`);
	check('按 id 取单条', pitfallOne.status === 200 && pitfallOne.json?.entry?.id === firstEntry?.id);
	const pitfallMatch = await call('pitfalls/match', { method: 'POST', body: { description: '锦囊进入弃牌堆时获得一个标记' } });
	check('易错库检索返回', pitfallMatch.status === 200 && (pitfallMatch.json?.matches ?? []).length > 0, JSON.stringify(pitfallMatch.json).slice(0, 160));
	const codeMatch = await call('pitfalls/match', { method: 'POST', body: { code: 'trigger.nullifiedTargets.add(player);' } });
	check('按代码体检命中 nullifiedTargets', (codeMatch.json?.matches ?? []).some((entry) => entry.id === 'api-nullified-targets'));

	console.log('7) 状态流转与 30 条上限');
	const toHistory = await call('record/status', { method: 'POST', body: { id: recordId, status: 'history' } });
	check('移入历史记录', toHistory.status === 200 && toHistory.json?.record?.status === 'history');
	check('目录已搬走', !existsSync(draftDir) && existsSync(join(workspace, '历史记录', recordId)));
	const toFavorite = await call('record/status', { method: 'POST', body: { id: recordId, status: 'favorite' } });
	check('移入收藏', toFavorite.status === 200 && toFavorite.json?.record?.status === 'favorite');
	const backToHistory = await call('record/status', { method: 'POST', body: { id: recordId, status: 'history' } });
	check('移回历史记录', backToHistory.status === 200 && backToHistory.json?.record?.status === 'history');
	for (let index = 0; index < 31; index += 1) {
		const folder = join(workspace, '历史记录', `seed-${String(index).padStart(2, '0')}`);
		mkdirSync(folder, { recursive: true });
		writeFileSync(
			join(folder, 'record.json'),
			JSON.stringify({ version: 1, id: `seed-${index}`, name: `种子${index}`, status: 'history', createdAt: `2026-01-${String(index + 1).padStart(2, '0')}T00:00:00.000Z` }),
			'utf8',
		);
	}
	// The cap is enforced on the next status move.
	await call('record/status', { method: 'POST', body: { id: recordId, status: 'favorite' } });
	const counts = (await call('state')).json?.workspace?.counts;
	check('历史记录被裁到 30 条', counts?.history === 30, JSON.stringify(counts));

	console.log('7.5) 优化（迭代版本）的护栏');
	const optimizeWorking = await call('optimize', { method: 'POST', body: { id: recordId } });
	check('制作中的记录不能优化', optimizeWorking.status === 400, JSON.stringify(optimizeWorking.json));
	const toHistoryForOptimize = await call('record/status', { method: 'POST', body: { id: recordId, status: 'history' } });
	check('先移入历史记录', toHistoryForOptimize.status === 200);
	const optimizeNoModel = await call('optimize', { method: 'POST', body: { id: recordId } });
	check('没有模型时明确拒绝优化', optimizeNoModel.status === 400 && /模型/.test(String(optimizeNoModel.json?.error ?? '')), JSON.stringify(optimizeNoModel.json));
	const optimizeMissing = await call('optimize', { method: 'POST', body: { id: 'nope' } });
	check('未知记录 404', optimizeMissing.status === 404);

	console.log('7.6) 版本记录不会被上限误删');
	// One root plus one iteration: pruning must leave both in place.
	const lineageRoot = join(workspace, '历史记录', 'lineage-root');
	const lineageIter = join(workspace, '历史记录', 'lineage-iter');
	for (const [dir, body] of [
		[lineageRoot, { id: 'lineage-root', name: '血脉首版', status: 'history', version: '1.0', iteration: 0, rootId: 'lineage-root', createdAt: '2026-01-01T00:00:00.000Z' }],
		[lineageIter, { id: 'lineage-iter', name: '血脉二版', status: 'history', version: '1.1', iteration: 1, rootId: 'lineage-root', parentId: 'lineage-root', basedOnVersion: '1.0', createdAt: '2026-01-02T00:00:00.000Z' }],
	]) {
		mkdirSync(dir, { recursive: true });
		writeFileSync(join(dir, 'record.json'), JSON.stringify({ version: 1, ...body }, null, 2), 'utf8');
	}
	// Trimming is triggered by any status move; the two lineage records must survive it.
	await call('record/status', { method: 'POST', body: { id: recordId, status: 'favorite' } });
	await call('record/status', { method: 'POST', body: { id: recordId, status: 'history' } });
	const afterPrune = (await call('state')).json?.records ?? [];
	check('首版仍在', afterPrune.some((item) => item.id === 'lineage-root'), JSON.stringify(afterPrune.map((item) => item.id)));
	check('迭代版仍在', afterPrune.some((item) => item.id === 'lineage-iter'));
	check('迭代版带上父版本号', afterPrune.find((item) => item.id === 'lineage-iter')?.parentVersion === '1.0');

	console.log('8) 安装到无名杀（只追加到已有包，默认 diy）');
	// The forge never creates a pack directory: it splices into what the game
	// already ships, so DIY is seeded here like a real checkout would have it.
	const diyDir = join(nonameRoot, 'apps', 'core', 'character', 'diy');
	const seedDiy = () => {
		mkdirSync(diyDir, { recursive: true });
		writeFileSync(join(diyDir, 'character.js'), 'const characters = {};\n\nexport default characters;\n', 'utf8');
		writeFileSync(
			join(diyDir, 'skill.js'),
			'const skills = {\n\told_skill: {\n\t\tenable: "phaseUse",\n\t\tasync content(event, trigger, player) {\n\t\t\tawait player.draw();\n\t\t},\n\t},\n};\n\nexport default skills;\n',
			'utf8',
		);
		writeFileSync(join(diyDir, 'translate.js'), 'const translates = {\n\told_skill: "旧",\n};\n\nexport default translates;\n', 'utf8');
		writeFileSync(join(diyDir, 'pinyin.js'), 'const pinyins = {};\n\nexport default pinyins;\n', 'utf8');
	};
	seedDiy();
	const packageBefore = readFileSync(join(nonameRoot, 'apps', 'core', 'game', 'package.js'), 'utf8');
	const installed = await call('install', { method: 'POST', body: { id: recordId } });
	check('安装返回步骤', installed.status === 200 && (installed.json?.steps ?? []).length > 2, JSON.stringify(installed.json).slice(0, 240));
	check('记录自己的包不存在时落回 diy', installed.json?.packId === 'diy' && installed.json?.mode === 'append', JSON.stringify({ packId: installed.json?.packId, mode: installed.json?.mode }));
	check('没有新建包目录', !existsSync(join(nonameRoot, 'apps', 'core', 'character', 'cstest')));
	check('角色被追加进 diy/character.js', readFileSync(join(diyDir, 'character.js'), 'utf8').includes('cstest_ceshi'));
	check('立绘写入 image/character', existsSync(join(nonameRoot, 'apps', 'core', 'image', 'character', 'cstest_ceshi.jpg')));
	const packageText = readFileSync(join(nonameRoot, 'apps', 'core', 'game', 'package.js'), 'utf8');
	check('package.js 没有被改动', packageText === packageBefore, packageText);
	const installedAgain = await call('install', { method: 'POST', body: { id: recordId, packId: 'diy' } });
	check('同一个武将重复安装会被拦下', installedAgain.status !== 200 && /已经有/.test(String(installedAgain.json?.error ?? '')), JSON.stringify(installedAgain.json).slice(0, 200));

	console.log('8.5) 自动识别源码目录、模型列表、自动安装、用量统计');
	const detected = await call('detect', { method: 'POST', body: { path: workspace } });
	check('探测到源码目录', detected.status === 200 && detected.json?.found === resolve(nonameRoot), JSON.stringify(detected.json).slice(0, 200));
	const models = await call('models');
	check('模型列表接口可用', models.status === 200 && Array.isArray(models.json?.providers), JSON.stringify(models.json).slice(0, 160));
	const autoForm = {
		name: '自动装',
		pinyin: ['zi', 'dong'],
		sex: 'male',
		group: 'wu',
		hp: 4,
		packName: 'autopack',
		autoInstall: true,
		skills: [{ name: '自动', description: '出牌阶段限一次，你可以摸一张牌。', categories: ['active', 'phase'] }],
	};
	const autoStarted = await call('generate', { method: 'POST', body: { form: autoForm } });
	const autoJob = await waitJob(autoStarted.json?.job?.id ?? '');
	check(
		'生成后自动安装',
		autoJob?.status === 'done' && Array.isArray(autoJob.result?.installed?.steps) && autoJob.result.installed.steps.length > 2,
		JSON.stringify(autoJob?.result?.installed ?? autoJob).slice(0, 240),
	);
	check(
		'自动安装也落进已有包（默认 diy）',
		autoJob?.result?.installed?.packId === 'diy' && !existsSync(join(nonameRoot, 'apps', 'core', 'character', 'autopack', 'skill.js')),
		JSON.stringify({ packId: autoJob?.result?.installed?.packId, steps: autoJob?.result?.installed?.steps }).slice(0, 240),
	);
	const usageState = (await call('state')).json?.usage;
	check(
		'累计用量的结构可用',
		usageState !== null && typeof usageState?.calls === 'number' && typeof usageState?.hitRate === 'number',
		JSON.stringify(usageState),
	);
	// 制作中只有一个位置：先把这条挪走，下一段才能继续生成。
	if (typeof autoJob?.result?.id === 'string') {
		await call('record/status', { method: 'POST', body: { id: autoJob.result.id, status: 'history' } });
	}
	// Nested project layout: <sandbox>/proj/noname must be found from <sandbox>/proj/work.
	mkdirSync(join(sandbox, 'proj', 'noname', 'apps', 'core', 'game'), { recursive: true });
	writeFileSync(join(sandbox, 'proj', 'noname', 'apps', 'core', 'game', 'package.js'), 'window.noname_package = {};\n', 'utf8');
	mkdirSync(join(sandbox, 'proj', 'work'), { recursive: true });
	const nested = await call('detect', { method: 'POST', body: { path: join(sandbox, 'proj', 'work') } });
	check(
		'能识别 <项目>/noname 这种嵌套布局',
		nested.json?.found === resolve(join(sandbox, 'proj', 'noname')),
		JSON.stringify(nested.json?.matches),
	);
	// Put the real target back for the remaining assertions.
	await call('settings', { method: 'POST', body: { nonameRoot } });

	console.log('8.6) 列包与追加到已有包（DIY）');
	// Reset DIY so this section starts from a pack that only holds `old_skill`.
	seedDiy();
	const packList = await call('packs');
	check('能列出源码里的包', (packList.json?.packs ?? []).some((pack) => pack.id === 'diy'), JSON.stringify(packList.json?.packs));
	check('默认建议 DIY', packList.json?.suggested === 'diy', String(packList.json?.suggested));
	const diyForm = {
		name: '装包甲',
		pinyin: ['zhuang', 'bao', 'jia'],
		sex: 'male',
		group: 'qun',
		hp: 4,
		packName: 'diy',
		autoInstall: true,
		skills: [{ name: '装技', description: '出牌阶段限一次，你可以摸一张牌。', categories: ['active'] }],
	};
	const diyStarted = await call('generate', { method: 'POST', body: { form: diyForm } });
	const diyJob = await waitJob(diyStarted.json?.job?.id ?? '');
	const installedInfo = diyJob?.result?.installed ?? null;
	check('生成后追加进 DIY 包', diyJob?.status === 'done' && installedInfo?.mode === 'append', JSON.stringify(installedInfo).slice(0, 240));
	const diyCharacter = readFileSync(join(diyDir, 'character.js'), 'utf8');
	const diySkill = readFileSync(join(diyDir, 'skill.js'), 'utf8');
	const diyTranslate = readFileSync(join(diyDir, 'translate.js'), 'utf8');
	// 技能 id 现在是「包名_武将拼音_技能拼音」，不再是序号式。
	const diyOwnSkill = (() => {
		const keys = [...diySkill.matchAll(/^\t([A-Za-z0-9_$]+):\s*\{/gm)].map((match) => match[1]);
		return keys.find((key) => key !== 'old_skill') ?? '';
	})();
	check('技能 id 带上了武将拼音，不是序号式', /^diy_[a-z0-9]+_.+/.test(diyOwnSkill) && !/^diy_skill\d+$/.test(diyOwnSkill), diyOwnSkill);
	check('角色被写进 character.js', diyCharacter.includes('diy_zhuangbaojia'), diyCharacter.slice(0, 120));
	check('技能被写进 skill.js', diyOwnSkill !== '' && diySkill.includes(`${diyOwnSkill}:`) && diySkill.includes('old_skill'), diySkill.slice(0, 120));
	check('文案被写进 translate.js', diyTranslate.includes(`${diyOwnSkill}_info`) && diyTranslate.includes('old_skill'));
	check('改动前的文件有备份', typeof installedInfo?.backupDir === 'string' && existsSync(join(installedInfo.backupDir, 'character.js')), String(installedInfo?.backupDir));
	check('追加后括号仍然配对', __internal.balances(diyCharacter) && __internal.balances(diySkill) && __internal.balances(diyTranslate));
	check(
		'追加后的文件仍然能编译（逗号没漏）',
		__internal.parsesAsModule(diyCharacter) && __internal.parsesAsModule(diySkill) && __internal.parsesAsModule(diyTranslate),
		JSON.stringify({ character: __internal.parsesAsModule(diyCharacter), skill: __internal.parsesAsModule(diySkill) }),
	);

	console.log('8.6b) 制作中只允许一个武将');
	const secondDraft = await call('generate', {
		method: 'POST',
		body: { form: { ...diyForm, name: '装包乙', pinyin: ['zhuang', 'bao', 'yi'], autoInstall: false } },
	});
	check('已有制作中的武将时再生成会被拒绝', secondDraft.status === 409, JSON.stringify(secondDraft.json).slice(0, 200));
	check('拒绝理由点名了那条草稿', /制作中已有/.test(String(secondDraft.json?.error ?? '')), String(secondDraft.json?.error ?? ''));

	console.log('8.7) 覆盖安装（同 id 就地替换）');
	const diyRecordId = String(diyJob?.result?.id ?? '');
	const dupInstall = await call('install', { method: 'POST', body: { id: diyRecordId, packId: 'diy' } });
	check('不勾覆盖时同 id 被拦下', dupInstall.status !== 200 && /已经有/.test(String(dupInstall.json?.error ?? '')), JSON.stringify(dupInstall.json).slice(0, 200));
	const overInstall = await call('install', { method: 'POST', body: { id: diyRecordId, packId: 'diy', overwrite: true } });
	check('覆盖安装返回 overwrite', overInstall.status === 200 && overInstall.json?.mode === 'overwrite', JSON.stringify(overInstall.json).slice(0, 200));
	const overCharacter = readFileSync(join(diyDir, 'character.js'), 'utf8');
	const overSkill = readFileSync(join(diyDir, 'skill.js'), 'utf8');
	check('覆盖后角色 id 只出现一次', (overCharacter.match(/diy_zhuangbaojia\s*:/g) ?? []).length === 1, overCharacter.slice(0, 200));
	check(
		'覆盖后技能 id 只出现一次',
		diyOwnSkill !== '' && (overSkill.match(new RegExp(`${diyOwnSkill}\\s*:`, 'g')) ?? []).length === 1,
		diyOwnSkill,
	);
	check('覆盖后旧技能还在', overSkill.includes('old_skill:'));
	check('覆盖后文件仍能编译', __internal.parsesAsModule(overCharacter) && __internal.parsesAsModule(overSkill));

	console.log('8.8) 上下文大小与压缩');
	const ctxPlain = await call('context', { method: 'POST', body: { id: diyRecordId } });
	check('返回上下文大小', ctxPlain.status === 200 && Number(ctxPlain.json?.tokens) > 0, JSON.stringify(ctxPlain.json).slice(0, 200));
	check('返回每文件明细', Array.isArray(ctxPlain.json?.parts) && ctxPlain.json.parts.length > 0, JSON.stringify(ctxPlain.json?.parts).slice(0, 160));
	const ctxSmall = await call('context', { method: 'POST', body: { id: diyRecordId, compress: true } });
	check(
		'压缩后上下文更小',
		Number(ctxSmall.json?.tokens) > 0 && Number(ctxSmall.json.tokens) < Number(ctxPlain.json.tokens),
		`${ctxPlain.json?.tokens} -> ${ctxSmall.json?.tokens}`,
	);
	const ctxForm = await call('context', { method: 'POST', body: { form: diyForm } });
	check('表单也能测量上下文', ctxForm.status === 200 && Number(ctxForm.json?.tokens) > 0, JSON.stringify(ctxForm.json).slice(0, 160));

	console.log('9) 删除');
	const removed = await call('record/delete', { method: 'POST', body: { id: recordId } });
	check('删除成功', removed.status === 200 && removed.json?.ok === true);
	check('目录已消失', !existsSync(join(workspace, '收藏', recordId)));
	const gone = await call(`record?id=${encodeURIComponent(recordId)}`);
	check('再读 404', gone.status === 404);

	console.log('10) 错误处理');
	// 先腾出「制作中」，否则这里会先撞上「已有草稿」的 409。
	if (diyRecordId !== '') await call('record/delete', { method: 'POST', body: { id: diyRecordId } });
	const badForm = await call('generate', { method: 'POST', body: { form: { name: '' } } });
	const badJob = badForm.json?.job?.id === undefined ? null : await waitJob(badForm.json.job.id);
	check('空名称的任务报错', badJob !== null && badJob.status === 'error' && typeof badJob.error === 'string', JSON.stringify(badJob).slice(0, 160));
	const unknownJob = await call('job?id=nope');
	check('未知任务 404', unknownJob.status === 404);
	const unknown = await call('nope');
	check('未知接口 404', unknown.status === 404);
} finally {
	rmSync(sandbox, { recursive: true, force: true });
}

console.log('');
if (failures > 0) {
	console.log(`${failures} 项失败`);
	process.exitCode = 1;
} else {
	console.log('全部通过');
}
