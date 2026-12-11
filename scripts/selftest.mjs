/**
 * Self-test for the host half's pure helpers.
 *
 * Run: node scripts/selftest.mjs
 *
 * It validates the no-model path end to end: a form is normalised, the five
 * pack files are synthesised, each file is written to a temp directory and
 * parsed by `node --check`, and the skill extraction helper is exercised
 * against a real Noname pack when the checkout is present.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { __internal } from '../index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
/** The first checkout that actually has a standard pack wins. */
const NONAME_CANDIDATES = [
	process.env.NONAME_ROOT,
	'D:/deepseek project/无名杀/明月杀/noname',
	'D:/deepseek project/无名杀/原版无名杀/noname',
	'D:/deepseek project/无名杀/noname',
].filter((path) => typeof path === 'string' && path !== '');
const NONAME =
	NONAME_CANDIDATES.find((path) => {
		try {
			return readFileSync(join(path, 'apps/core/character/standard/skill.js'), 'utf8').length > 0;
		} catch {
			return false;
		}
	}) ?? NONAME_CANDIDATES[0];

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

/** @returns the synthesised pack of one form. */
function build(form) {
	const normalized = __internal.normalizeForm(form);
	if (!normalized.ok) throw new Error(normalized.error);
	return { form: normalized.form, ...__internal.synthesizeFiles(normalized.form) };
}

console.log('1) 表单规范化');
const form = {
	name: '试验武将',
	prefix: 'SP',
	pinyin: ['shi', 'yan', 'wu', 'jiang'],
	sex: 'female',
	group: 'qun',
	hp: 3,
	maxHp: 4,
	hujia: 1,
	packName: 'shiyan',
	skills: [
		{ name: '沉谋', description: '锁定技，当你受到伤害后，你摸一张牌。', categories: ['lock', 'trigger'] },
		{ name: '焚舟', description: '出牌阶段限一次，你可以弃置一张牌，然后视为对一名角色使用一张【杀】。', categories: ['active', 'phase'] },
		{ name: '决起', description: '觉醒技，准备阶段，若你的体力值为1，你加1点体力上限并回复1点体力。', categories: ['awake'] },
		{ name: '断粮', description: '限定技，出牌阶段，你可以令一名角色失去2点体力。', categories: ['limited'] },
	],
};
const built = build(form);
check('角色 id 由包名与拼音拼成', built.form.characterId === 'shiyan_shiyanwujiang', built.form.characterId);
check('技能 id 带包名前缀', built.form.skills.every((skill) => skill.id.startsWith('shiyan_')), built.form.skills.map((skill) => skill.id).join(','));
check('生成了五个文件', Object.keys(built.files).length === 5, Object.keys(built.files).join(','));
check('每个文件都通过结构检查', Object.entries(built.files).every(([name, text]) => __internal.inspectFile(name, text, built.form) === null));

console.log('2) 生成文件可被 node 解析');
const temp = mkdtempSync(join(tmpdir(), 'dsh-noname-selftest-'));
try {
	mkdirSync(join(temp, 'pack'), { recursive: true });
	for (const [name, text] of Object.entries(built.files)) writeFileSync(join(temp, 'pack', name), text, 'utf8');
	for (const name of Object.keys(built.files)) {
		let ok = true;
		try {
			execFileSync(process.execPath, ['--check', join(temp, 'pack', name)], { stdio: 'pipe' });
		} catch (error) {
			ok = false;
			console.log(String(error.stderr ?? error));
		}
		check(`${name} 语法正确`, ok);
	}

	console.log('3) 生成的技能代码可被求值');
	const skillText = built.files['skill.js'].replace(/^import .*$/gm, '').replace(/export default skills;/, '');
	const skills = new Function(`${skillText}; return skills;`)();
	check('技能对象数量匹配', Object.keys(skills).length === built.form.skills.length, Object.keys(skills).join(','));
	for (const skill of Object.values(skills)) {
		check(`${skill ? '技能' : '技能'} content 是 async 函数`, typeof skill.content === 'function');
	}
	check('锁定技带 forced', Object.values(skills).some((skill) => skill.forced === true));
	check('触发技带 trigger', Object.values(skills).some((skill) => skill.trigger !== undefined));
	check('觉醒技带 skillAnimation', Object.values(skills).some((skill) => skill.skillAnimation === true));
	check('限定技带 limited', Object.values(skills).some((skill) => skill.limited === true));
	check('主动技带 enable: phaseUse', Object.values(skills).some((skill) => skill.enable === 'phaseUse'));

	console.log('4) translate 与角色表');
	const translateText = built.files['translate.js'].replace(/export default translates;/, '');
	const translates = new Function(`${translateText}; return translates;`)();
	check('包名有条目', typeof translates[built.form.packName] === 'string');
	check('角色名有条目', typeof translates[built.form.characterId] === 'string');
	check('每个技能都有 _info', built.form.skills.every((skill) => typeof translates[`${skill.id}_info`] === 'string'));
	const characterText = built.files['character.js'].replace(/export default characters;/, '');
	const characters = new Function(`${characterText}; return characters;`)();
	check('角色表可求值', typeof characters[built.form.characterId] === 'object');
	check('角色带技能列表', Array.isArray(characters[built.form.characterId].skills));
} finally {
	rmSync(temp, { recursive: true, force: true });
}

console.log('5) 源码技能抽取');
const sourceFile = join(NONAME, 'apps/core/character/standard/skill.js');
let sourcePresent = true;
try {
	readFileSync(sourceFile, 'utf8');
} catch {
	sourcePresent = false;
}
if (sourcePresent) {
	const block = __internal.extractTopLevelEntry(readFileSync(sourceFile, 'utf8'), 'jianxiong');
	check('能取出 jianxiong 代码块', block !== null && block.includes('damageEnd'), block === null ? 'null' : block.slice(0, 60));
	check('取出的代码块括号完整', block !== null && __internal.balances(block));
	check('codeFromSource 与直接抽取一致', __internal.codeFromSource(NONAME, 'standard', 'jianxiong') === block);
} else {
	console.log(`  skip 未找到 ${sourceFile}`);
}

console.log('6) 参考库');
const library = __internal.loadLibrary();
if (library === null) {
	failures += 1;
	console.log('  FAIL 参考库缺失（library/reference.json）');
} else {
	const categories = new Set((library.categories ?? []).map((entry) => entry.id));
	const expected = [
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
	check('16 个类别齐全', expected.every((id) => categories.has(id)), [...categories].join(','));
	check('索引规模 >= 5000', (library.index ?? []).length >= 5000, String((library.index ?? []).length));
	check('有公共写法片段', Array.isArray(library.snippets?.core) && library.snippets.core.length > 0);
	const matches = __internal.matchSkills(library, '当你受到伤害后，你可以获得对你造成伤害的牌。', ['trigger'], NONAME, 5);
	check('匹配到真实技能', matches.length > 0, '无结果');
	if (matches.length > 0) {
		check('匹配项带来源与代码', matches[0].pack !== '' && typeof matches[0].code === 'string', JSON.stringify(matches[0].name));
		console.log(`  info 最接近：${matches.map((item) => `${item.name}(${item.pack} ${item.score})`).join('、')}`);
	}
}

console.log('6.5) 易错库');
const pitfalls = __internal.loadPitfalls();
if (pitfalls === null) {
	failures += 1;
	console.log('  FAIL 易错库缺失（library/pitfalls.json）');
} else {
	const entries = pitfalls.entries ?? [];
	const categories = __internal.pitfallDirectory(pitfalls);
	check('易错库条目 >= 40', entries.length >= 40, String(entries.length));
	check('易错库分类 >= 8', categories.length >= 8, categories.map((entry) => entry.id).join(','));
	const bad = entries.filter(
		(entry) =>
			typeof entry.id !== 'string' ||
			entry.id === '' ||
			typeof entry.title !== 'string' ||
			typeof entry.rootCause !== 'string' ||
			typeof entry.right !== 'string' ||
			!categories.some((category) => category.id === entry.category),
	);
	check('每条都有 id/标题/根因/正确写法且分类合法', bad.length === 0, bad.map((entry) => entry.id).join(','));
	const counted = categories.reduce((sum, entry) => sum + entry.count, 0);
	check('分类计数与条目数一致', counted === entries.length, `${counted}/${entries.length}`);
	// 这些 id 是真实事故的记录，检索必须能命中它们
	const cases = [
		['锦囊进入弃牌堆时获得一个「策」', 'event-after-suffix'],
		['觉醒后狂澜减伤', 'character-derivation-in-skills'],
		['卡牌图片报错', 'api-cardimage-key'],
		['技能 id 用 skill1、skill2 这种序号，同一个包第二个武将技能 id 会撞车', 'install-skill-id-collision'],
		['装了第二个武将之后 translate 的分组名变成了后者，两条同名 key', 'install-pack-group-key'],
		['一个武将有主公技，结果整套技能都被标成主公技了', 'character-zhu-per-skill'],
		['战绝显示此模式下不可用，游戏里看不到这个技能', 'api-viewas-card-key'],
		['主公技在游戏里完全看不到，非主公就不显示', 'api-zhu-skill-hidden'],
		['战绝使用后双方没有摸牌，写了 subSkill 的 trigger 却不触发', 'api-subskill-trigger-needs-group'],
	];
	for (const [question, expected] of cases) {
		const hits = __internal.matchPitfalls(pitfalls, { description: question, limit: 6 }).map((entry) => entry.id);
		check(`「${question}」能检索到 ${expected}`, hits.includes(expected), hits.slice(0, 4).join(','));
	}
	const codeHits = __internal.pitfallHits('trigger.nullifiedTargets.add(player);', pitfalls).map((entry) => entry.id);
	check('代码里的 nullifiedTargets 会被体检命中', codeHits.includes('api-nullified-targets'), codeHits.join(','));
	const sequentialIds = __internal.pitfallHits('const slug = idSafe(name) || `skill${position + 1}`;', pitfalls).map((entry) => entry.id);
	check('序号式技能 id 会被体检命中', sequentialIds.includes('install-skill-id-collision'), sequentialIds.join(','));
	const zhuScope = __internal.pitfallHits('const isZhu = cats.includes("zhu") || form.isZhugong;', pitfalls).map((entry) => entry.id);
	check('武将级 isZhugong 误判技能会被体检命中', zhuScope.includes('character-zhu-per-skill'), zhuScope.join(','));
	const viewAsCard = __internal.pitfallHits('viewAs: { name: "duel" }', pitfalls).map((entry) => entry.id);
	check('英文卡牌键 viewAs 会被体检命中', viewAsCard.includes('api-viewas-card-key'), viewAsCard.join(','));
	const briefs = __internal.pitfallBriefs(__internal.matchPitfalls(pitfalls, { description: '锦囊进弃牌堆加标记' }), 3);
	check('能生成给模型的易错清单', briefs.length > 0 && briefs[0].includes('症状'), String(briefs.length));
}

console.log('7) 立绘 data URL');
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const portrait = __internal.parseDataUrl(png);
check('解析出 1x1 PNG', __internal.pngSize(portrait.buffer)?.width === 1, JSON.stringify(__internal.pngSize(portrait.buffer)));

console.log('7.5) 多行技能描述要正确转义');
const multiline = __internal.normalizeForm({
	name: '换行将',
	pinyin: ['huan', 'hang', 'jiang'],
	sex: 'male',
	group: 'qun',
	hp: 4,
	packName: 'nl',
	skills: [{ name: '多行', description: '第一行\n第二行 “引号” 与 "双引号"', categories: ['normal'] }],
});
const multilineBuilt = __internal.synthesizeFiles(multiline.form);
check('带换行的 translate.js 仍能编译', __internal.parsesAsModule(multilineBuilt.files['translate.js']));
check('换行被转义成字面量 \\n', multilineBuilt.files['translate.js'].includes('第一行\\n第二行'), 'missing escape');

console.log('8) 模型回复的容错解析');
const packed = {
	'character.js': 'export default { x: { sex: "male" } };\n',
	'skill.js': `export default {\n\tx: {\n\t\tenable: "phaseUse",\n\t\tasync content(event, trigger, player) {\n\t\t\tawait player.draw();\n\t\t},\n\t},\n};\n`,
	'translate.js': 'export default { x: "测试" };\n',
	'index.js': 'import { game } from "noname";\nexport default {};\n',
	'pinyin.js': 'export default { 测试: ["ce", "shi"] };\n',
};
// (a) raw newlines inside a JSON string: legal-looking but invalid JSON.
const broken = `{"files":{"skill.js":"export default {\n\tx: 1\n}","translate.js":"export default {};"},"notes":["a"]}`;
const repaired = __internal.parseModelReply(broken);
check('能修复字符串里的裸换行', repaired.value !== null && typeof repaired.value.files['skill.js'] === 'string', JSON.stringify(repaired.mode));
// (b) a reply that ignores the JSON instruction and uses fenced code blocks.
const fencedReply = Object.entries(packed)
	.map(([name, body]) => `### ${name}\n\`\`\`js\n${body}\`\`\``)
	.join('\n\n');
const fencedParsed = __internal.parseModelReply(fencedReply);
check('能识别分文件的代码块回复', fencedParsed.mode === 'fenced-files' && Object.keys(fencedParsed.value.files).length === 5, JSON.stringify(fencedParsed.mode));
// (c) a JSON object inside prose.
const prose = `好的，下面是结果：\n{"files":{"skill.js":"export default {};"}}\n以上。`;
const proseParsed = __internal.parseModelReply(prose);
check('能从正文里取出 JSON', proseParsed.value !== null && proseParsed.value.files !== undefined, JSON.stringify(proseParsed.mode));
// (d) the validator must name what was wrong instead of failing silently.
const brokenSkill = __internal.acceptModelFiles({ files: { ...packed, 'skill.js': 'export default {};' } }, built.form);
check('skill.js 缺技能时报出具体原因', brokenSkill.fatal !== null && brokenSkill.fatal.includes('skill.js'), String(brokenSkill.fatal));
const skillBody = `export default {\n${built.form.skills
	.map(
		(skill) =>
			`\t${skill.id}: {\n\t\tenable: "phaseUse",\n\t\tasync content(event, trigger, player) {\n\t\t\tawait player.draw();\n\t\t},\n\t},`,
	)
	.join('\n')}\n};\n`;
const complete = {
	...packed,
	'character.js': `export default { ${built.form.characterId}: { sex: "male", skills: [${built.form.skills.map((skill) => `"${skill.id}"`).join(', ')}] } };\n`,
	'skill.js': skillBody,
	'translate.js': `export default { ${built.form.skills.map((skill) => `${skill.id}_info: "描述"`).join(', ')} };\n`,
};
const goodReply = __internal.acceptModelFiles({ files: complete, notes: ['ok'] }, built.form);
check('合规回复被接受', goodReply.fatal === null, String(goodReply.fatal));

// (e) the optimization path may return only the files it changed.
const partialReply = __internal.acceptModelFiles(
	{ files: { 'pinyin.js': `export default { ${built.form.name}: ${JSON.stringify(built.form.pinyin)} };\n` }, notes: ['只改了拼音'] },
	built.form,
	{ partial: true },
);
check(
	'优化允许只给改动过的文件',
	partialReply.fatal === null && partialReply.files['pinyin.js'] !== undefined && partialReply.files['skill.js'] === undefined,
	String(partialReply.fatal),
);
const emptyPartial = __internal.acceptModelFiles({ files: {} }, built.form, { partial: true });
check('优化一个文件都没给时仍报错', emptyPartial.fatal !== null, String(emptyPartial.fatal));

// (f) the context measurement drops examples and comments when compressed.
const commented = Object.fromEntries(
	Object.entries(complete).map(([name, body]) => [
		name,
		`// 这一行注释会在压缩时被去掉，用来验证压缩确实更省 token\n// 第二行注释同样会被去掉\n${body}`,
	]),
);
const exampleMatches = [{ name: '真实技能', pack: 'sp', description: '摸牌', code: 'export default { x: 1 }; // 示例注释'.repeat(60) }];
const plainPrompt = __internal.measurePrompt({ kind: 'optimize', form: built.form, source: {}, files: commented, compress: false, matches: exampleMatches });
const smallPrompt = __internal.measurePrompt({ kind: 'optimize', form: built.form, source: {}, files: commented, compress: true, matches: exampleMatches });
check('能算出上下文大小', plainPrompt.tokens > 0 && smallPrompt.tokens > 0, `${plainPrompt.tokens}/${smallPrompt.tokens}`);
check('压缩后 token 更少', smallPrompt.tokens < plainPrompt.tokens, `${plainPrompt.tokens} -> ${smallPrompt.tokens}`);
check('压缩会去掉代码注释', __internal.compactSource('const a = 1; // 说明\n\n// 注释\nconst b = 2;\n').includes('说明') === false);

console.log('9) 模型异常回复的处理');
const homeBefore = process.env.DSH_HOME;
const fakeHome = mkdtempSync(join(tmpdir(), 'dsh-noname-home-'));
process.env.DSH_HOME = fakeHome;
/** @returns a fake llm service that replays the given chunks. */
const makeLlm = (chunks) => ({
	stream: async function* () {
		for (const chunk of chunks) yield chunk;
	},
});
try {
	const emptyCtx = { get: (key) => (key === 'llm' ? makeLlm([{ type: 'finish', reason: { kind: 'stop' } }]) : undefined), logger: { warn() {} } };
	const emptyOut = await __internal.generateFiles(emptyCtx, built.form, [], [], undefined, { provider: 'p', model: 'm' });
	check(
		'空回复走模板兜底并说明原因',
		emptyOut.generator === 'template' && emptyOut.warnings.some((line) => line.includes('空回复')),
		JSON.stringify(emptyOut.warnings.slice(-1)),
	);
	const truncCtx = {
		get: (key) =>
			key === 'llm' ? makeLlm([{ type: 'text-delta', text: '{"files":{' }, { type: 'finish', reason: { kind: 'max-tokens' } }]) : undefined,
		logger: { warn() {} },
	};
	const truncOut = await __internal.generateFiles(truncCtx, built.form, [], [], undefined, { provider: 'p', model: 'm' });
	check(
		'截断的回复被识别',
		truncOut.generator === 'template' && truncOut.warnings.some((line) => line.includes('被截断')),
		JSON.stringify(truncOut.warnings.slice(-1)),
	);
	let calls = 0;
	const retryLlm = {
		stream: async function* () {
			calls += 1;
			if (calls === 1) {
				yield { type: 'finish', reason: { kind: 'stop' } };
				return;
			}
			yield { type: 'text-delta', text: JSON.stringify({ files: complete, notes: [], warnings: [] }) };
			yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 20 } };
			yield { type: 'finish', reason: { kind: 'stop' } };
		},
	};
	const retryCtx = { get: (key) => (key === 'llm' ? retryLlm : undefined), logger: { warn() {} } };
	const retryOut = await __internal.generateFiles(retryCtx, built.form, [], [], undefined, { provider: 'p', model: 'm' });
	check('第一次空回复后重试成功', retryOut.generator === 'ai' && calls === 2, `calls=${calls}`);
} finally {
	if (homeBefore === undefined) delete process.env.DSH_HOME;
	else process.env.DSH_HOME = homeBefore;
	rmSync(fakeHome, { recursive: true, force: true });
}

console.log('10) 源码目录探测（嵌套布局）');
const scanRoot = mkdtempSync(join(tmpdir(), 'dsh-noname-detect-'));
try {
	const fakeCheckout = join(scanRoot, '某项目', 'noname');
	mkdirSync(join(fakeCheckout, 'apps', 'core', 'game'), { recursive: true });
	writeFileSync(join(fakeCheckout, 'apps', 'core', 'game', 'package.js'), 'window.noname_package = {};\n', 'utf8');
	mkdirSync(join(scanRoot, '某项目', 'work'), { recursive: true });
	const detected = __internal.detectNoname(join(scanRoot, '某项目', 'work'));
	check('找到 <项目>/noname', detected.path === fakeCheckout, detected.path);
	const emptyRoot = mkdtempSync(join(tmpdir(), 'dsh-noname-empty-'));
	try {
		mkdirSync(join(emptyRoot, '空目录'), { recursive: true });
		const none = __internal.detectNoname(join(emptyRoot, '空目录'));
		check('找不到时返回空', none.path === '', none.path);
	} finally {
		rmSync(emptyRoot, { recursive: true, force: true });
	}
} finally {
	rmSync(scanRoot, { recursive: true, force: true });
}

console.log('11) 构建产物同步（dist）');
const distHome = mkdtempSync(join(tmpdir(), 'dsh-noname-disthome-'));
const distRoot = mkdtempSync(join(tmpdir(), 'dsh-noname-distroot-'));
const homeForDist = process.env.DSH_HOME;
process.env.DSH_HOME = distHome;
try {
	// A built checkout serves dist/, so the same entries have to land there too.
	const bundle = [
		'import { game } from "noname";',
		'const characters = {',
		'  keep_me: {',
		'    sex: "male",',
		'  },',
		'};',
		'const pinyins = {};',
		'const skills = {',
		'  keep_skill: {',
		'    forced: true,',
		'  },',
		'};',
		'const translates = {',
		'  keep_me: "留着",',
		'};',
		'const characterTitles = {};',
		'game.import("character", function () {',
		'  return { name: "testpack", character: { ...characters }, skill: { ...skills }, translate: { ...translates }, pinyins: { ...pinyins } };',
		'});',
		'',
	].join('\n');
	const bundleFile = join(distRoot, 'dist', 'character', 'testpack.js');
	mkdirSync(join(distRoot, 'dist', 'character'), { recursive: true });
	writeFileSync(bundleFile, bundle, 'utf8');
	const record = {
		id: 'sync-test',
		name: built.form.name,
		form: { ...built.form, packName: 'testpack' },
		ids: { pack: 'testpack', character: built.form.characterId, skills: built.form.skills.map((skill) => skill.id) },
	};
	const synced = __internal.syncDistBundle(distRoot, 'testpack', record, built.files, { warn() {} }, {});
	const after = readFileSync(bundleFile, 'utf8');
	check('同步成功', synced.synced === true, JSON.stringify(synced.steps));
	check('武将进入 dist 的角色表', new RegExp(`\\n\\s*${built.form.characterId}\\s*:`).test(after));
	check('技能进入 dist 的技能表', built.form.skills.every((skill) => new RegExp(`\\n\\s*${skill.id}\\s*:`).test(after)));
	check('translate 进入 dist', built.form.skills.every((skill) => after.includes(`${skill.id}_info`)));
	check('拼音进入 dist', after.includes(`"${built.form.name}": [`));
	check('原有条目没被破坏', after.includes('keep_me') && after.includes('keep_skill'));
	check('同步后仍可解析', __internal.balances(after) && __internal.parsesAsModule(after));
	// Overwriting must replace the entry instead of adding a second copy.
	const files2 = {
		...built.files,
		'character.js': built.files['character.js'].replace(/hp:\s*-?\d+/, 'hp: 9'),
	};
	const again = __internal.syncDistBundle(distRoot, 'testpack', record, files2, { warn() {} }, { overwrite: true });
	const twice = readFileSync(bundleFile, 'utf8');
	const duplicated = (twice.match(new RegExp(`^[ \\t]*${built.form.characterId}\\s*:\\s*\\{`, 'gm')) ?? []).length;
	check('覆盖安装不会写出第二份', again.synced === true && duplicated === 1, `synced=${again.synced} count=${duplicated}`);
	check('覆盖安装写的是新内容', /hp:\s*9/.test(twice), twice.slice(0, 120));
} finally {
	if (homeForDist === undefined) delete process.env.DSH_HOME;
	else process.env.DSH_HOME = homeForDist;
	rmSync(distHome, { recursive: true, force: true });
	rmSync(distRoot, { recursive: true, force: true });
}

console.log('12) 模板技能不会有 skillId 作用域错误');
const scopeForm = {
	name: '试验三',
	prefix: '',
	pinyin: ['shi', 'yan', 'san'],
	sex: 'male',
	group: 'qun',
	hp: 4,
	packName: 'shiyan3',
	skills: [
		{ name: '试锋', description: '当一名角色受到伤害后，你可以摸一张牌。', categories: ['trigger'] },
		{ name: '试刃', description: '当一名角色使用【杀】指定目标后，你可以弃置一张牌。', categories: ['trigger'] },
	],
};
const scopeBuilt = build(scopeForm);
check('模板的 cost 不再引用 content 里的 skillId', !/get\.prompt2\(skillId\)/.test(scopeBuilt.files['skill.js']));
check('模板的 cost 通过作用域检查', __internal.costScopeIssues(scopeBuilt.files['skill.js']).length === 0);
const brokenCost = scopeBuilt.files['skill.js'].replace(/get\.prompt2\("[a-z0-9_]+"\)/, 'get.prompt2(skillId)');
check('体检会拦下 cost 里的 skillId', __internal.inspectFile('skill.js', brokenCost, scopeBuilt.form) !== null, '没有报错');
check('作用域检查能点出技能 id', __internal.costScopeIssues(brokenCost).length > 0, JSON.stringify(__internal.costScopeIssues(brokenCost)));

console.log('13) 优化只回写改动过的文件');
const translateOnly = `export default {\n\t${built.form.characterId}: "试验武将",\n${built.form.skills.map((skill) => `\t${skill.id}_info: "描述"`).join(',\n')},\n};\n`;
const partialLlm = makeLlm([
	{ type: 'text-delta', text: JSON.stringify({ files: { 'translate.js': translateOnly }, notes: ['只改了文案'] }) },
	{ type: 'finish', reason: { kind: 'stop' } },
]);
const partialCtx = { get: (key) => (key === 'llm' ? partialLlm : undefined), logger: { warn() {} } };
const partialOut = await __internal.generateFiles(partialCtx, built.form, [], [], undefined, { provider: 'p', model: 'm' }, {
	system: 's',
	user: 'u',
});
check('没给的文件不会被模板覆盖', partialOut.files['skill.js'] === undefined, JSON.stringify(Object.keys(partialOut.files)));
check('给的文件照旧写回', typeof partialOut.files['translate.js'] === 'string');
check('沿用上一版的提示写在警告里', partialOut.warnings.some((line) => line.includes('沿用上一版')), JSON.stringify(partialOut.warnings.slice(-2)));

console.log('14) 思考过程（reasoning）');
const reasoningLlm = {
	stream: async function* () {
		yield { type: 'block-start', index: 0, blockType: 'reasoning' };
		yield { type: 'reasoning-delta', index: 0, text: '先看技能描述，' };
		yield { type: 'reasoning-delta', index: 0, text: '再找相似的范例。' };
		yield { type: 'block-end', index: 0, block: { type: 'reasoning', text: '' } };
		yield { type: 'text-delta', index: 1, text: '{"files":{}}' };
		yield { type: 'finish', reason: { kind: 'stop' } };
	},
};
const seenReasoning = [];
const reasoningOut = await __internal.streamOnce(reasoningLlm, { provider: 'p', model: 'm' }, {
	system: 's',
	user: 'u',
	onReasoning: (piece) => seenReasoning.push(piece),
});
check('streamOnce 收集 reasoning', reasoningOut.reasoning === '先看技能描述，再找相似的范例。', JSON.stringify(reasoningOut.reasoning));
check('reasoning 边到边回调', seenReasoning.join('') === reasoningOut.reasoning, JSON.stringify(seenReasoning));
check('思考内容不会混进正文', reasoningOut.text === '{"files":{}}', JSON.stringify(reasoningOut.text));
const longThinking = 'x'.repeat(30000);
check('思考过长时只留尾部', __internal.capThinking(longThinking).length === 24000 && __internal.capThinking(longThinking).endsWith('x'));
check('追加思考会自己截尾', __internal.appendThinking('a'.repeat(23999), 'bc').length === 24000 && __internal.appendThinking('a'.repeat(23999), 'bc').endsWith('bc'));

console.log('');
if (failures > 0) {
	console.log(`${failures} 项失败`);
	process.exitCode = 1;
} else {
	console.log('全部通过');
}
console.log(`bundle: ${ROOT}`);
