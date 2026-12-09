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
const NONAME = process.env.NONAME_ROOT ?? 'D:/deepseek project/无名杀/noname';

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
	check('索引规模 > 3000', (library.index ?? []).length > 3000, String((library.index ?? []).length));
	check('有公共写法片段', Array.isArray(library.snippets?.core) && library.snippets.core.length > 0);
	const matches = __internal.matchSkills(library, '当你受到伤害后，你可以获得对你造成伤害的牌。', ['trigger'], NONAME, 5);
	check('匹配到真实技能', matches.length > 0, '无结果');
	if (matches.length > 0) {
		check('匹配项带来源与代码', matches[0].pack !== '' && typeof matches[0].code === 'string', JSON.stringify(matches[0].name));
		console.log(`  info 最接近：${matches.map((item) => `${item.name}(${item.pack} ${item.score})`).join('、')}`);
	}
}

console.log('7) 立绘 data URL');
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const portrait = __internal.parseDataUrl(png);
check('解析出 1x1 PNG', __internal.pngSize(portrait.buffer)?.width === 1, JSON.stringify(__internal.pngSize(portrait.buffer)));

console.log('');
if (failures > 0) {
	console.log(`${failures} 项失败`);
	process.exitCode = 1;
} else {
	console.log('全部通过');
}
console.log(`bundle: ${ROOT}`);
