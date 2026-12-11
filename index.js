/**
 * Host half of the "dsh-noname" bundle.
 *
 * One authenticated JSON route serves the "无名杀武将工坊" panel:
 *
 *   workspace  -> the three folders every custom general lives in
 *   library    -> the reference library distilled from every engine skill
 *   match      -> which real skills a written description resembles
 *   generate   -> character.js / skill.js / translate.js / index.js / pinyin.js
 *   records    -> drafts, history (last 30), favorites
 *   install    -> copy a record into the Noname source tree
 *
 * Generation has two paths. With a usable model it asks the default model to
 * imitate the matched examples; without one it assembles the same files from
 * built-in category templates, so the panel never depends on a model being
 * configured. Both paths run in this process and write only inside the
 * workspace the user picked.
 *
 * @module dsh-noname
 */

import { spawn } from 'node:child_process';
import {
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Loader row id, client module id, and route namespace. */
export const name = 'dsh-noname';

/** The route needs the browser carrier; every other service is optional. */
export const inject = ['webServer'];

/** Directory holding this bundle's own files. */
const BUNDLE_DIR = dirname(fileURLToPath(import.meta.url));

/** HTTP prefix owned by this plugin. */
const ROUTE = '/dsh-noname/api';

/** Largest accepted JSON body. */
const BODY_LIMIT = 32 * 1024 * 1024;

/** Largest accepted portrait payload. */
const PORTRAIT_LIMIT = 8 * 1024 * 1024;

/** Records kept in 历史记录; older ones are deleted. */
const HISTORY_LIMIT = 30;

/** Versions kept per lineage; the newest is always kept. */
const VERSION_LIMIT = 12;

/** Workspace sub-folder names, keyed by record status. */
const FOLDERS = { working: '制作中', history: '历史记录', favorite: '收藏' };

/** Files one generated pack consists of. */
const PACK_FILES = ['character.js', 'skill.js', 'translate.js', 'index.js', 'pinyin.js'];

/** Skill-category ids shared with the panel and the reference library. */
const CATEGORY_IDS = [
	// `normal` is the panel's default choice: a skill with no official marker.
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

/** Categories that describe code structure rather than an official marker. */
const MECHANIC_CATEGORIES = new Set(['trigger', 'active', 'phase', 'global', 'equip', 'normal']);

/**
 * Effect/trigger tags from the reference library mapped to the phrase a user
 * would write. Used only to nudge the ranking, so a missing entry is harmless.
 */
const TAG_HINTS = new Map([
	['draw', '摸牌'],
	['discard', '弃置'],
	['damage', '伤害'],
	['recover', '回复'],
	['loseHp', '失去体力'],
	['gain', '获得'],
	['useCard', '视为使用'],
	['judge', '判定'],
	['mark', '标记'],
	['flip', '翻面'],
	['link', '横置'],
	['pindian', '拼点'],
	['moveCard', '移动'],
	['changeMaxHp', '体力上限'],
	['addSkill', '获得技能'],
	['loseSkill', '失去技能'],
	['extraTurn', '额外回合'],
	['recast', '重铸'],
	['searchDeck', '牌堆'],
	['exchange', '交换'],
	['damageEnd', '受到伤害后'],
	['damageSource', '造成伤害后'],
	['useCardAfter', '使用牌后'],
	['useCardToTargeted', '成为目标'],
	['phaseZhunbeiBegin', '准备阶段'],
	['phaseJieshuBegin', '结束阶段'],
	['phaseUseBegin', '出牌阶段'],
	['loseAfter', '失去牌'],
	['gainAfter', '获得牌'],
	['judgeEnd', '判定后'],
	['dying', '濒死'],
	['die', '死亡'],
	['roundStart', '轮次'],
	['enterGame', '游戏开始时'],
]);

/**
 * @returns this bundle's version, read from its manifest.
 *
 * Read lazily (and cached by mtime) instead of at import time: a linked plugin
 * directory is edited in place, and a long-lived Host process must not keep
 * reporting the version it saw when it first loaded the module.
 */
let versionCache = { stamp: -1, value: '0.0.0' };
function pluginVersion() {
	const file = join(BUNDLE_DIR, 'package.json');
	let stamp = 0;
	try {
		stamp = statSync(file).mtimeMs;
	} catch {
		return versionCache.value;
	}
	if (versionCache.stamp === stamp) return versionCache.value;
	try {
		const manifest = JSON.parse(readFileSync(file, 'utf8'));
		versionCache = { stamp, value: String(manifest.version ?? '0.0.0') };
	} catch {
		// Keep the last known version when the manifest is mid-write.
	}
	return versionCache.value;
}

/** Fallback noname checkout used when the user has not set one. */
const DEFAULT_NONAME = '';

/** Finished jobs kept for a returning panel. */
const JOB_KEEP = 12;

/**
 * Reasoning text kept per run.
 *
 * The panel shows it the way the chat UI shows a thinking block, and the record
 * keeps the last run so a draft can be inspected after the job is gone. Long
 * runs drop their oldest lines instead of growing without a bound.
 */
const THINKING_MAX = 24000;

/** @returns `text` with one reasoning delta appended, trimmed to the window. */
function appendThinking(text, piece) {
	const next = `${String(text ?? '')}${String(piece ?? '')}`;
	return next.length > THINKING_MAX ? next.slice(next.length - THINKING_MAX) : next;
}

/** @returns a stored reasoning block, never longer than the window. */
function capThinking(text) {
	const value = String(text ?? '');
	return value.length > THINKING_MAX ? value.slice(value.length - THINKING_MAX) : value;
}

/**
 * Fallback output budget when a route does not declare its own limit.
 *
 * The plugin asks the model first (`resolveModelInfo().defaultMaxTokens`) and
 * only falls back to this number; `DSH_NONAME_MAX_TOKENS` overrides both.
 */
const GENERATE_MAX_TOKENS = Math.max(1024, Number(process.env.DSH_NONAME_MAX_TOKENS) || 32000);

/** @returns the output budget one route allows, preferring the model's own limit. */
async function outputBudget(llm, route) {
	if (route === null || route === undefined) return { tokens: GENERATE_MAX_TOKENS, source: 'fallback' };
	const key = `${route.provider}\u0000${route.model}`;
	const cached = outputBudgetCache.get(key);
	if (cached !== undefined) return cached;
	let value = { tokens: GENERATE_MAX_TOKENS, source: 'fallback' };
	if (process.env.DSH_NONAME_MAX_TOKENS) value = { tokens: GENERATE_MAX_TOKENS, source: 'env' };
	else {
		try {
			const info = typeof llm?.resolveModelInfo === 'function' ? await llm.resolveModelInfo(route.provider, route.model) : null;
			const declared = Number(info?.defaultMaxTokens);
			// A declared limit is the highest this route accepts; anything larger is
			// rejected by the provider instead of being clamped.
			if (Number.isFinite(declared) && declared >= 1024) value = { tokens: Math.floor(declared), source: 'model' };
		} catch {
			// Keep the fallback: an unreachable catalog must not block generation.
		}
	}
	outputBudgetCache.set(key, value);
	return value;
}

/** Resolved output budgets per provider/model, filled on first use. */
const outputBudgetCache = new Map();

/** Wall-clock limit for one background job, which outlives its request. */
const JOB_TIMEOUT_MS = 600000;

/** Attempts per model call. */
const CALL_ATTEMPTS = 3;

/** Failure codes that retrying cannot fix. */
const FATAL_CODES = new Set(['AUTH', 'INVALID_CREDENTIAL', 'MISSING_CREDENTIAL', 'NO_ADAPTER', 'QUOTA', 'ACCOUNT_QUOTA']);

/** A failure the panel should show verbatim. */
class ForgeError extends Error {}

/* -------------------------------------------------------------------------- */
/* Small helpers                                                              */
/* -------------------------------------------------------------------------- */

/** @returns this plugin's state directory inside the Harness home. */
function dataDir() {
	const home = process.env.DSH_HOME || join(homedir(), '.dsh');
	return join(home, 'dsh-noname');
}

/** @returns true when `file` exists and is a regular file. */
function isFile(file) {
	try {
		return statSync(file).isFile();
	} catch {
		return false;
	}
}

/** @returns the parsed JSON, or `null` when missing or unusable. */
function readJson(file, logger) {
	let raw;
	try {
		raw = readFileSync(file, 'utf8');
	} catch (error) {
		if (error?.code !== 'ENOENT') logger?.warn('dsh-noname: cannot read %s (%s)', file, error?.message ?? error);
		return null;
	}
	try {
		return JSON.parse(raw);
	} catch (error) {
		logger?.warn('dsh-noname: %s is not valid JSON (%s)', file, error?.message ?? error);
		try {
			renameSync(file, `${file}.bad-${Date.now()}`);
		} catch {
			// Keeping the broken file in place is harmless once we stopped reading it.
		}
		return null;
	}
}

/** Write one JSON document without ever leaving a half-written file behind. */
function writeJson(file, value) {
	mkdirSync(dirname(file), { recursive: true });
	const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
	writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
	renameSync(temporary, file);
}

/** Answer one request with JSON. */
function sendJson(res, status, value) {
	const body = JSON.stringify(value);
	res.writeHead(status, {
		'content-type': 'application/json; charset=utf-8',
		'cache-control': 'no-store',
		'content-length': Buffer.byteLength(body),
	});
	res.end(body);
}

/** Answer one request with a plain-text status. */
function sendText(res, status, text) {
	res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
	res.end(text);
}

/**
 * Refuse requests the browser-admission contract rejects. A missing connection
 * service fails closed: an unauthenticated route must never become public.
 * @returns true when this function already answered the request.
 */
function rejected(ctx, req, res) {
	const connection = ctx.get('connection');
	if (connection === undefined || typeof connection.requestRejection !== 'function') {
		sendText(res, 403, 'forbidden');
		return true;
	}
	const rejection = connection.requestRejection(req);
	if (rejection === undefined) return false;
	sendText(res, rejection, rejection === 401 ? 'unauthorized' : 'forbidden');
	return true;
}

/** @returns the whole request body as text. */
async function readBody(req, limit = BODY_LIMIT) {
	const chunks = [];
	let size = 0;
	for await (const chunk of req) {
		size += chunk.length;
		if (size > limit) throw new ForgeError('请求体过大');
		chunks.push(chunk);
	}
	return Buffer.concat(chunks).toString('utf8');
}

/** @returns the parsed JSON body, or `{}` for an empty body. */
async function readJsonBody(req, limit) {
	const raw = await readBody(req, limit);
	if (raw.trim() === '') return {};
	try {
		const value = JSON.parse(raw);
		return value !== null && typeof value === 'object' ? value : {};
	} catch {
		throw new ForgeError('请求体不是合法 JSON');
	}
}

/** @returns a promise that resolves after `ms`. */
function delay(ms) {
	return new Promise((done) => setTimeout(done, ms));
}

/** @returns the string with only id-safe characters. */
function idSafe(value) {
	return String(value ?? '')
		.toLowerCase()
		.replace(/[^a-z0-9_]/g, '');
}

/** @returns a short deterministic token for one string. */
function hashCode(text) {
	let hash = 0;
	for (let index = 0; index < text.length; index += 1) hash = (hash * 31 + text.charCodeAt(index)) >>> 0;
	return hash.toString(36);
}

/** @returns a fresh record id, sortable by creation time. */
function newRecordId() {
	const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
	return `${stamp}-${Math.random().toString(36).slice(2, 8)}`;
}

/** @returns the integer in `[min, max]`, or `fallback` when unusable. */
function clampInt(value, min, max, fallback) {
	const number = Number(value);
	if (!Number.isFinite(number)) return fallback;
	return Math.min(max, Math.max(min, Math.round(number)));
}

/** @returns the text with a single trailing newline. */
function normalizeFile(text) {
	return `${String(text ?? '').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}

/**
 * Escape text for one double-quoted JavaScript string.
 *
 * Skill descriptions are written by hand and may contain line breaks or
 * quotes; pasting them raw produced `Unterminated string constant` in the
 * generated translate.js.
 * @returns the escaped text.
 */
function escapeJs(text) {
	return String(text ?? '')
		.replace(/\\/g, '\\\\')
		.replace(/"/g, '\\"')
		.replace(/\r\n|\r|\n/g, '\\n')
		.replace(/\t/g, '\\t');
}

/* -------------------------------------------------------------------------- */
/* Reference library                                                          */
/* -------------------------------------------------------------------------- */

/** Cached reference library and the mtime it was read at. */
let libraryCache = null;

/** @returns the reference library, reloading when the file changed. */
function loadLibrary(logger) {
	const file = join(BUNDLE_DIR, 'library', 'reference.json');
	let stamp = 0;
	try {
		stamp = statSync(file).mtimeMs;
	} catch {
		libraryCache = null;
		return null;
	}
	if (libraryCache !== null && libraryCache.stamp === stamp) return libraryCache.value;
	const value = readJson(file, logger);
	if (value === null || !Array.isArray(value.categories) || !Array.isArray(value.index)) {
		libraryCache = null;
		return null;
	}
	libraryCache = { stamp, value };
	return value;
}

/* ---------------------------------------------------------- pitfalls (易错库) */

/** Cached mistake library and the mtime it was read at. */
let pitfallsCache = null;

/** @returns the mistake library, reloading when the file changed. */
function loadPitfalls(logger) {
	const file = join(BUNDLE_DIR, 'library', 'pitfalls.json');
	let stamp = 0;
	try {
		stamp = statSync(file).mtimeMs;
	} catch {
		pitfallsCache = null;
		return null;
	}
	if (pitfallsCache !== null && pitfallsCache.stamp === stamp) return pitfallsCache.value;
	const value = readJson(file, logger);
	if (value === null || !Array.isArray(value.categories) || !Array.isArray(value.entries)) {
		pitfallsCache = null;
		return null;
	}
	pitfallsCache = { stamp, value };
	return value;
}

/** @returns a compact category directory for the panel. */
function pitfallDirectory(pitfalls) {
	if (pitfalls === null) return [];
	return (pitfalls.categories ?? [])
		.filter((entry) => entry !== null && typeof entry === 'object' && typeof entry.id === 'string')
		.map((entry) => ({
			id: entry.id,
			name: String(entry.name ?? entry.id),
			count: Number(entry.count) || 0,
			summary: String(entry.summary ?? ''),
		}));
}

/** @returns one pitfall as the panel renders it. */
function pitfallView(entry) {
	return {
		id: String(entry.id ?? ''),
		category: String(entry.category ?? ''),
		title: String(entry.title ?? ''),
		severity: String(entry.severity ?? 'medium'),
		symptom: String(entry.symptom ?? ''),
		rootCause: String(entry.rootCause ?? ''),
		wrong: String(entry.wrong ?? ''),
		right: String(entry.right ?? ''),
		check: Array.isArray(entry.check) ? entry.check.map(String) : [],
		tags: Array.isArray(entry.tags) ? entry.tags.map(String) : [],
	};
}

/**
 * Rank the mistakes that touch one skill description (or one piece of code).
 *
 * `code` is what makes this more than a keyword search: every pitfall carries
 * the regex signatures its bug leaves behind, and a hit there outranks a mere
 * wording match.
 * @returns the matching entries, best first.
 */
function matchPitfalls(pitfalls, { description = '', code = '', limit = 6 } = {}) {
	if (pitfalls === null) return [];
	const text = String(description ?? '');
	const wanted = bigrams(text);
	const target = String(code ?? '');
	// A description is a weak signal on its own; these hints say which half of the
	// library it is talking about, so the right category outranks a lucky bigram.
	const DOMAIN_HINTS = [
		[/标记|addMark|marktext|数量|显示|图标/, 'mark'],
		[/觉醒|juexing|狂澜|派生|开局/, 'character'],
		[/弃牌堆|计数|统计|锦囊/, 'state'],
		[/安装|追加|覆盖|逗号|拼接|分组|sort/, 'install'],
		[/报错|崩溃|undefined|nullified|cardimage|图片/, 'api'],
		[/截断|输出|范例|照抄|提示词/, 'prompt'],
		[/动画|技能栏|弹窗/, 'animate'],
	];
	const hinted = new Set();
	for (const [pattern, category] of DOMAIN_HINTS) if (pattern.test(text)) hinted.add(category);
	const scored = [];
	for (const raw of pitfalls.entries ?? []) {
		if (raw === null || typeof raw !== 'object') continue;
		const entry = pitfallView(raw);
		let score = 0;
		const haystack = `${entry.title} ${entry.tags.join(' ')} ${entry.symptom} ${entry.rootCause}`;
		const grams = bigrams(haystack);
		let shared = 0;
		for (const gram of wanted) if (grams.has(gram)) shared += 1;
		score += shared * 0.12;
		for (const tag of entry.tags) {
			if (tag !== '' && text.includes(tag)) score += 0.5;
			if (tag !== '' && target.includes(tag)) score += 0.4;
		}
		for (const pattern of entry.check) {
			if (pattern === '') continue;
			try {
				if (new RegExp(pattern).test(target)) score += 1.2;
			} catch {
				// A bad pattern only costs this entry its bonus.
			}
		}
		if (hinted.has(entry.category)) score += 0.7;
		if (score <= 0) continue;
		scored.push({ ...entry, score: Math.round(score * 100) / 100 });
	}
	scored.sort((left, right) => right.score - left.score);
	return scored.slice(0, clampInt(limit, 1, 20, 6));
}

/** @returns the pitfalls that touch every skill of one form, best first. */
function pitfallsFor(pitfalls, form, code = '', limit = 6) {
	if (pitfalls === null || pitfalls === undefined) return [];
	const merged = [];
	const seen = new Set();
	for (const skill of form?.skills ?? []) {
		const description = `${skill.name ?? ''} ${skill.description ?? ''} ${(skill.categories ?? []).join(' ')}`;
		for (const entry of matchPitfalls(pitfalls, { description, code, limit: 8 })) {
			if (seen.has(entry.id)) continue;
			seen.add(entry.id);
			merged.push(entry);
		}
	}
	merged.sort((left, right) => right.score - left.score);
	// A list of six entries from the same category is not a self-check: keep at
	// most two per category so the model sees different kinds of breakage.
	const perCategory = new Map();
	const picked = [];
	for (const entry of merged) {
		const used = perCategory.get(entry.category) ?? 0;
		if (used >= 2) continue;
		perCategory.set(entry.category, used + 1);
		picked.push(entry);
		if (picked.length >= clampInt(limit, 1, 12, 6)) break;
	}
	return picked;
}

/** @returns the pitfalls whose regex signatures fire on this code. */
function pitfallHits(code, pitfalls) {
	if (pitfalls === null || typeof code !== 'string' || code === '') return [];
	const hits = [];
	for (const raw of pitfalls.entries ?? []) {
		if (raw === null || typeof raw !== 'object') continue;
		const entry = pitfallView(raw);
		for (const pattern of entry.check) {
			if (pattern === '') continue;
			try {
				if (new RegExp(pattern).test(code)) {
					hits.push(entry);
					break;
				}
			} catch {
				// Ignore patterns the runtime cannot compile.
			}
		}
	}
	return hits;
}

/** @returns the compact prompt lines for a set of pitfalls. */
function pitfallBriefs(entries, limit = 6) {
	const brief = [];
	const oneLine = (text, max) => {
		const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
		return flat.length > max ? `${flat.slice(0, max)}…` : flat;
	};
	const codeLine = (text, max, exclude = []) => {
		const flat = String(text ?? '')
			.split('\n')
			.map((line) => line.trim())
			.filter((line) => line !== '' && !line.startsWith('//') && !exclude.includes(line))
			.slice(0, 2)
			.join(' ');
		return oneLine(flat, max);
	};
	for (const entry of (entries ?? []).slice(0, clampInt(limit, 1, 12, 6))) {
		const view = pitfallView(entry);
		// The shared header lines say nothing about the difference, so they are cut
		// from the "right" side: the brief should show what actually changes.
		const wrongLines = String(view.wrong ?? '')
			.split('\n')
			.map((line) => line.trim())
			.filter((line) => line !== '');
		brief.push(
			`- 【${view.severity}｜${view.category}】${view.title}\n  症状：${oneLine(view.symptom, 90)}\n  别写：\`${codeLine(view.wrong, 120)}\`\n  应该：\`${codeLine(view.right, 150, wrongLines) || codeLine(view.right, 150)}\``,
		);
	}
	return brief;
}

/** @returns a compact category directory for the panel. */
function categoryDirectory(library) {
	if (library === null) return [];
	return (library.categories ?? [])
		.filter((entry) => entry !== null && typeof entry === 'object' && typeof entry.id === 'string')
		.map((entry) => ({
			id: entry.id,
			name: String(entry.name ?? entry.id),
			count: Number(entry.count) || 0,
			summary: String(entry.summary ?? ''),
		}));
}

/** @returns the Chinese bigrams of one description, for similarity scoring. */
function bigrams(text) {
	const clean = String(text ?? '')
		.replace(/[，。；：、！？【】（）「」《》,.;:!?"'\s]/g, '')
		.replace(/[A-Za-z0-9]+/g, '');
	const set = new Set();
	for (let index = 0; index + 1 < clean.length; index += 1) set.add(clean.slice(index, index + 2));
	return set;
}

/** @returns the number of shared bigrams, normalised by the query size. */
function similarity(querySet, description) {
	if (querySet.size === 0) return 0;
	const target = bigrams(description);
	if (target.size === 0) return 0;
	let shared = 0;
	for (const token of querySet) if (target.has(token)) shared += 1;
	return shared / Math.sqrt(querySet.size * target.size);
}

/**
 * Extract one skill's source text from a pack file.
 *
 * The reference library stores the metadata of every skill but keeps full code
 * only for its examples; matching beyond those needs the source, which the user
 * may not have installed. A missing checkout simply yields no code.
 * @returns the source text of that skill, or null.
 */
function codeFromSource(nonameRoot, pack, skillId) {
	if (typeof nonameRoot !== 'string' || nonameRoot === '') return null;
	const packDir = join(nonameRoot, 'apps', 'core', 'character', String(pack ?? ''));
	if (!existsSync(packDir)) return null;
	const candidates = [];
	for (const entry of readdirSync(packDir)) {
		const full = join(packDir, entry);
		if (entry === 'skill.js') candidates.push(full);
	}
	for (const full of candidates) {
		let text;
		try {
			text = readFileSync(full, 'utf8');
		} catch {
			continue;
		}
		const block = extractTopLevelEntry(text, skillId);
		if (block !== null) return block;
	}
	return null;
}

/**
 * Cut one `key: { ... }` block out of an object literal, honouring strings,
 * template literals, regexes and comments while balancing braces.
 * @returns the block text, or null when the key is not present.
 */
function extractTopLevelEntry(text, key) {
	const needle = new RegExp(`^[ \\t]+${key.replace(/[$.]/g, '\\$&')}\\s*:\\s*\\{`, 'm');
	const match = needle.exec(text);
	if (match === null) return null;
	const start = match.index;
	let depth = 0;
	let mode = 'code';
	for (let index = start; index < text.length; index += 1) {
		const char = text[index];
		const next = text[index + 1];
		if (mode === 'code') {
			if (char === '/' && next === '/') {
				mode = 'line';
				index += 1;
				continue;
			}
			if (char === '/' && next === '*') {
				mode = 'block';
				index += 1;
				continue;
			}
			if (char === '"' || char === "'" || char === '`') {
				mode = char;
				continue;
			}
			if (char === '{') depth += 1;
			else if (char === '}') {
				depth -= 1;
				if (depth === 0) return text.slice(start, index + 1);
			}
			continue;
		}
		if (mode === 'line') {
			if (char === '\n') mode = 'code';
			continue;
		}
		if (mode === 'block') {
			if (char === '*' && next === '/') {
				mode = 'code';
				index += 1;
			}
			continue;
		}
		if (char === '\\') {
			index += 1;
			continue;
		}
		if (char === mode) mode = 'code';
	}
	return null;
}

/**
 * Rank real skills against a written description.
 * @param library - the loaded reference library.
 * @param description - the text the user wrote.
 * @param categories - the categories the user ticked.
 * @param nonameRoot - the checkout used to recover full source.
 * @param limit - how many matches to return.
 */
function matchSkills(library, description, categories, nonameRoot, limit = 6) {
	if (library === null) return [];
	// `normal` only means "no official marker"; it must not filter anything out.
	const wanted = new Set((categories ?? []).filter((id) => typeof id === 'string' && id !== 'normal'));
	const query = bigrams(description);
	const scored = [];
	const index = library.index ?? [];
	for (let position = 0; position < index.length; position += 1) {
		const entry = index[position];
		if (entry === null || typeof entry !== 'object') continue;
		const cats = Array.isArray(entry.cats) ? entry.cats : [];
		let overlap = 0;
		for (const cat of cats) if (wanted.has(cat)) overlap += 1;
		if (wanted.size > 0 && overlap === 0) continue;
		const text = String(entry.desc ?? '');
		const sim = similarity(query, text);
		if (wanted.size === 0 && sim < 0.08) continue;
		// A shared effect/trigger tag is weaker evidence than a category, but still
		// says "this skill does the same thing".
		let tagHits = 0;
		for (const tag of Array.isArray(entry.tags) ? entry.tags : []) {
			if (query.size === 0) break;
			if (TAG_HINTS.has(tag) && query.has(TAG_HINTS.get(tag))) tagHits += 1;
		}
		// Category agreement dominates; description closeness then tags break ties.
		scored.push({ entry, score: overlap * 0.6 + sim + tagHits * 0.05 });
	}
	scored.sort((left, right) => right.score - left.score);
	const picked = [];
	const seenIds = new Set();
	for (const item of scored) {
		// The same skill is reprinted across packs under different ids; one variant is enough.
		const key = String(item.entry.name ?? item.entry.id ?? '');
		if (seenIds.has(key)) continue;
		seenIds.add(key);
		picked.push(item);
		if (picked.length >= Math.max(1, limit)) break;
	}
	const out = [];
	for (const item of picked) {
		const entry = item.entry;
		let code = codeFromSource(nonameRoot, entry.pack, entry.id);
		let codeSource = code === null ? 'none' : 'source';
		if (code === null) {
			const stored = library.codes?.[String(entry.id ?? '')];
			if (typeof stored === 'string' && stored !== '') {
				code = stored;
				codeSource = 'library';
			}
		}
		if (code === null) {
			const fallback = exampleFor(library, entry.cats);
			if (fallback !== null) {
				code = fallback.code;
				codeSource = 'library-example';
			}
		}
		out.push({
			id: String(entry.id ?? ''),
			name: String(entry.name ?? entry.id ?? ''),
			pack: String(entry.pack ?? ''),
			description: String(entry.desc ?? ''),
			cats: Array.isArray(entry.cats) ? entry.cats : [],
			tags: Array.isArray(entry.tags) ? entry.tags : [],
			event: typeof entry.event === 'string' ? entry.event : '',
			score: Number(item.score.toFixed(3)),
			code: code === null ? '' : code,
			codeSource,
		});
	}
	return out;
}

/** @returns one representative example from the first matching category. */
function exampleFor(library, cats) {
	const categories = library?.categories ?? [];
	for (const cat of cats ?? []) {
		const entry = categories.find((candidate) => candidate?.id === cat);
		const example = entry?.examples?.[0];
		if (example !== undefined && typeof example.code === 'string' && example.code !== '') return example;
	}
	for (const entry of categories) {
		const example = entry?.examples?.[0];
		if (example !== undefined && typeof example.code === 'string' && example.code !== '') return example;
	}
	return null;
}

/* -------------------------------------------------------------------------- */
/* Form normalisation                                                         */
/* -------------------------------------------------------------------------- */

/** Chinese numerals accepted in a description. */
const NUMERALS = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8 };

/** @returns the number written as a Chinese numeral or digit, or null. */
function readCount(text) {
	if (text === undefined || text === null) return null;
	if (NUMERALS[text] !== undefined) return NUMERALS[text];
	const number = Number(text);
	return Number.isFinite(number) ? number : null;
}

/** @returns the id-safe transliteration of a name, or a hash fallback. */
function transliterate(name, pinyin) {
	if (Array.isArray(pinyin) && pinyin.length > 0) {
		const joined = idSafe(pinyin.join(''));
		if (joined !== '') return joined.slice(0, 40);
	}
	const ascii = idSafe(name);
	if (ascii !== '') return ascii.slice(0, 40);
	return `g${hashCode(String(name ?? ''))}`;
}

/**
 * Validate and fill one generation form.
 * @returns `{ ok: true, form }` or `{ ok: false, error }`.
 */
function normalizeForm(raw) {
	const input = raw !== null && typeof raw === 'object' ? raw : {};
	const name = String(input.name ?? '').trim();
	if (name === '') return { ok: false, error: '请填写武将名称' };
	const skillsRaw = Array.isArray(input.skills) ? input.skills : [];
	const skills = [];
	for (let position = 0; position < skillsRaw.length; position += 1) {
		const entry = skillsRaw[position];
		if (entry === null || typeof entry !== 'object') continue;
		const description = String(entry.description ?? '').trim();
		if (description === '') continue;
		const categories = (Array.isArray(entry.categories) ? entry.categories : [])
			.filter((id) => typeof id === 'string' && CATEGORY_IDS.includes(id))
			.filter((id, at, all) => all.indexOf(id) === at);
		skills.push({
			name: String(entry.name ?? '').trim(),
			// 面板或调用方可以给单条技能拼音；技能 id 用它来保持可读（勤王 → qinwang）。
			pinyin: Array.isArray(entry.pinyin) ? entry.pinyin.map((part) => idSafe(part)).filter((part) => part !== '') : [],
			description,
			categories,
			audio: Number.isFinite(Number(entry.audio)) ? Number(entry.audio) : 0,
		});
	}
	if (skills.length === 0) return { ok: false, error: '至少要写一条技能描述' };
	// `普通技` means "no official marker", so it yields to any other choice.
	for (const skill of skills) {
		if (skill.categories.length > 1) skill.categories = skill.categories.filter((id) => id !== 'normal');
	}
	// One character carries at most one 主公技; extra markers are dropped.
	let zhuSkill = null;
	let zhuTrimmed = 0;
	for (const skill of skills) {
		if (!skill.categories.includes('zhu')) continue;
		if (zhuSkill === null) {
			zhuSkill = skill;
			continue;
		}
		skill.categories = skill.categories.filter((id) => id !== 'zhu');
		zhuTrimmed += 1;
	}
	const hp = clampInt(input.hp, 0, 12, 4);
	const maxHp = clampInt(input.maxHp, Math.max(1, hp), 12, hp);
	const packRaw = idSafe(input.packName);
	const pinyin = Array.isArray(input.pinyin)
		? input.pinyin.map((part) => idSafe(part)).filter((part) => part !== '')
		: String(input.pinyin ?? '')
				.split(/[\s,，]+/)
				.map((part) => idSafe(part))
				.filter((part) => part !== '');
	const charSlug = transliterate(name, pinyin);
	const pack = packRaw === '' ? `dn${hashCode(name)}`.slice(0, 12) : packRaw;
	// The engine only knows four sexes; a custom label is kept beside the engine value.
	const sexCustom = String(input.sexCustom ?? '').trim();
	const engineSexes = ['male', 'female', 'double', 'none'];
	let sex = engineSexes.includes(input.sex) ? input.sex : 'male';
	if (input.sex === 'custom' && sexCustom !== '') sex = /女|female|f|娘|妹/i.test(sexCustom) ? 'female' : 'male';
	const form = {
		name,
		prefix: String(input.prefix ?? '').trim(),
		names: String(input.names ?? '').trim(),
		pinyin,
		pinyinAuto: input.pinyinAuto === true,
		sex,
		sexCustom,
		group: ['wei', 'shu', 'wu', 'qun', 'jin', 'shen', 'key'].includes(input.group)
			? input.group
			: String(input.groupCustom ?? '').trim() || 'qun',
		groupKnown: ['wei', 'shu', 'wu', 'qun', 'jin', 'shen', 'key'].includes(input.group),
		hp,
		maxHp,
		hujia: clampInt(input.hujia, 0, 10, 0),
		// 主公技载体 follows the category now; the legacy flag is still honoured.
		isZhugong: zhuSkill !== null || input.isZhugong === true,
		zhuSkillCount: zhuSkill === null ? 0 : 1,
		zhuTrimmed,
		// Generate and immediately copy the pack into the detected Noname checkout.
		autoInstall: input.autoInstall === true,
		packName: pack,
		skills,
		portraitDataUrl: typeof input.portraitDataUrl === 'string' ? input.portraitDataUrl : '',
	};
	form.characterId = `${pack}_${charSlug}`.slice(0, 60);
	// 技能 id 必须在整个包里唯一，不能只看「这一套里不重复」。
	// 中文技能名经 idSafe 会变成空串，旧逻辑兜底成 skill1/skill2，于是同一个包
	// 里两个武将必然撞车（张辽的 mingyue_skill1 撞掉了刘谌的 mingyue_skill1）。
	// 现在一律带上角色拼音：优先用技能自己的拼音（面板/生成前会补），
	// 没有拼音时退到名字哈希 —— 仍然可读、仍然唯一，绝不会退回序号。
	const owner = charSlug.slice(0, 16) || `g${hashCode(name)}`;
	form.skills = form.skills.map((skill, position) => {
		const base = skill.name === '' ? `${form.name}技${position + 1}` : skill.name;
		const spoken = Array.isArray(skill.pinyin) ? idSafe(skill.pinyin.join('')) : '';
		const slug = (spoken || idSafe(base)).slice(0, 16);
		const tail = slug === '' ? `sk${hashCode(base)}` : slug;
		return { ...skill, name: base, id: `${pack}_${owner}_${tail}`.slice(0, 48) };
	});
	const seen = new Set();
	for (const skill of form.skills) {
		while (seen.has(skill.id)) skill.id = `${skill.id}x`;
		seen.add(skill.id);
	}
	return { ok: true, form };
}

/** @returns the character title line used in the pack. */
function characterTitle(form) {
	if (form.names !== '') return form.names;
	return form.name.length >= 2 ? `${form.name.slice(0, 1)}|${form.name.slice(1)}` : form.name;
}

/* -------------------------------------------------------------------------- */
/* Template synthesis (the no-model path)                                     */
/* -------------------------------------------------------------------------- */

/** Description phrase → player action. */
const ACTIONS = [
	{ kind: 'discard', re: /弃置([一二三四五六七八1-8])张/ },
	{ kind: 'draw', re: /摸([一二三四五六七八1-8])张/ },
	{ kind: 'recover', re: /回复([一二三四五六七八1-8])点体力/ },
	{ kind: 'loseHp', re: /失去([一二三四五六七八1-8])点体力/ },
	{ kind: 'damage', re: /造成([一二三四五六七八1-8])点(?:火焰|雷电|冰|雷)?伤害/ },
	{ kind: 'gain', re: /获得(?:其|该角色|一名角色|一名其他角色)?(?:的)?(?:一|1)张牌/ },
	{ kind: 'useCard', re: /视为(?:对其)?使用(?:一张)?【(.+?)】/ },
];

/** Description phrase → trigger event. */
const TRIGGERS = [
	{ re: /(?:受到|承受)[^。；]{0,6}伤害(?:后|时)/, event: { player: 'damageEnd' } },
	{ re: /造成[^。；]{0,6}伤害(?:后|时)/, event: { source: 'damageSource' } },
	{ re: /(?:准备阶段|回合开始时)/, event: { player: 'phaseZhunbeiBegin' } },
	{ re: /(?:结束阶段|回合结束时)/, event: { player: 'phaseJieshuBegin' } },
	{ re: /出牌阶段开始时/, event: { player: 'phaseUseBegin' } },
	{ re: /摸牌阶段(?:开始时|多摸)/, event: { player: 'phaseDrawBegin' } },
	{ re: /弃牌阶段开始时/, event: { player: 'phaseDiscardBegin' } },
	{ re: /判定(?:牌)?(?:结果|生效|后)/, event: { player: 'judge' } },
	{ re: /濒死/, event: { player: 'dying' } },
	{ re: /(?:死亡|阵亡)(?:后|时)/, event: { player: 'die' } },
	{ re: /(?:使用|打出)[^。；]{0,8}牌后/, event: { player: 'useCardAfter' } },
	{ re: /其他角色[^。；]{0,8}(?:使用|打出)[^。；]{0,4}【/, event: { global: 'useCard' } },
	{ re: /(?:游戏开始时|登场时|回合开始前)/, event: { player: 'enterGame' } },
	{ re: /(?:弃置|失去)一张牌后/, event: { player: 'loseAfter' } },
	{ re: /获得[^。；]{0,6}牌后/, event: { player: 'gainAfter' } },
];

/** @returns the actions a description asks for, in written order. */
function inferActions(description) {
	const found = [];
	for (const action of ACTIONS) {
		const match = action.re.exec(description);
		if (match === null) continue;
		found.push({
			kind: action.kind,
			count: action.kind === 'useCard' ? 1 : (readCount(match[1]) ?? 1),
			card: action.kind === 'useCard' ? String(match[1] ?? 'sha') : '',
			index: match.index,
		});
	}
	found.sort((left, right) => left.index - right.index);
	if (found.length === 0) found.push({ kind: 'draw', count: 1, card: '', index: 0 });
	return found;
}

/** @returns the trigger event a description implies, or null for an active skill. */
function inferTrigger(description) {
	for (const trigger of TRIGGERS) if (trigger.re.test(description)) return trigger.event;
	return null;
}

/** @returns the statements that carry out one action. */
function actionLines(action, indent) {
	const pad = indent;
	switch (action.kind) {
		case 'discard':
			return [
				`${pad}const discarded = await player`,
				`${pad}\t.chooseToDiscard({ position: "he", prompt: get.prompt(skillId), ai(card) { return 5 - get.value(card); } })`,
				`${pad}\t.forResult();`,
				`${pad}if (!discarded.bool) return;`,
			];
		case 'draw':
			return [`${pad}await player.draw(${action.count});`];
		case 'recover':
			return [`${pad}await player.recover(${action.count});`];
		case 'loseHp':
			return [`${pad}await player.loseHp(${action.count});`];
		case 'damage':
			return [
				`${pad}const damaged = await player.chooseTarget("选择受到伤害的角色", true).forResult();`,
				`${pad}if (!damaged.bool) return;`,
				`${pad}await damaged.targets[0].damage(${action.count}, player);`,
			];
		case 'gain':
			return [
				`${pad}const taken = await player`,
				`${pad}\t.choosePlayerCard("he", "选择获得一张牌", true)`,
				`${pad}\t.forResult();`,
				`${pad}if (!taken.bool) return;`,
				`${pad}await player.gain(taken.cards, "gain2");`,
			];
		case 'useCard':
			return [
				`${pad}const used = await player.chooseTarget("选择目标", true).forResult();`,
				`${pad}if (!used.bool) return;`,
				`${pad}await player.useCard({ name: "${action.card}" }, used.targets, false);`,
			];
		default:
			return [];
	}
}

/**
 * Build one skill object source from a description and its categories.
 * This is the deterministic path: every block is valid JavaScript and follows
 * the engine's current async-content convention.
 */
function synthesizeSkill(form, skill, matched) {
	const cats = skill.categories;
	const actions = inferActions(skill.description);
	const trigger = inferTrigger(skill.description);
	const isLock = cats.includes('lock');
	// 主公技只看这个技能自己有没有勾 zhu。`form.isZhugong` 是「这个武将带不带主公技」
	// 的武将级标记，拿它来判每个技能会把整套技能都写成 zhuSkill: true
	// （刘谌的「战绝」「死志」就这么被误标成主公技）。
	const isZhu = cats.includes('zhu');
	const isAwake = cats.includes('awake');
	const isLimited = cats.includes('limited');
	const isConvert = cats.includes('convert');
	const isMission = cats.includes('mission');
	const isGlobal = cats.includes('global');
	const isEquip = cats.includes('equip');
	const lines = [];
	const indent = '\t\t\t';
	const body = [];
	for (const action of actions) body.push(...actionLines(action, indent));
	// A 全局技 is a global trigger in this engine; there is no `global: true` field.
	const triggerEvent = trigger ?? (isGlobal ? { global: 'useCard' } : null);

	lines.push(`\t${skill.id}: {`);
	if (triggerEvent !== null) {
		const key = Object.keys(triggerEvent)[0];
		lines.push(`\t\ttrigger: { ${key}: "${triggerEvent[key]}" },`);
	} else {
		lines.push('\t\tenable: "phaseUse",');
		lines.push(`\t\tusable: 1,`);
	}
	if (isLock) lines.push('\t\tforced: true,');
	if (isZhu) lines.push('\t\tzhuSkill: true,');
	if (isEquip) lines.push('\t\tequipSkill: true,');
	if (isLimited) {
		lines.push('\t\tmark: true,');
		lines.push('\t\tlimited: true,');
		lines.push('\t\tinit(player) {');
		lines.push(`\t\t\tplayer.storage["${skill.id}"] = false;`);
		lines.push('\t\t},');
	}
	if (isAwake) {
		lines.push('\t\tmark: true,');
		lines.push('\t\tjuexingji: true,');
		lines.push('\t\tskillAnimation: true,');
		lines.push('\t\tanimationColor: "metal",');
		lines.push('\t\tinit(player) {');
		lines.push(`\t\t\tplayer.storage["${skill.id}"] = false;`);
		lines.push('\t\t},');
	}
	if (isConvert) {
		lines.push('\t\tmark: true,');
		lines.push('\t\tzhuanhuanji: true,');
		lines.push('\t\tinit(player) {');
		lines.push(`\t\t\tplayer.storage["${skill.id}"] = false;`);
		lines.push('\t\t},');
	}
	if (isMission) {
		lines.push('\t\tmark: true,');
		lines.push('\t\tdutySkill: true,');
		lines.push('\t\tinit(player) {');
		lines.push(`\t\t\tplayer.storage["${skill.id}"] = 0;`);
		lines.push('\t\t},');
	}
	if (triggerEvent === null) {
		const needsCards = actions.some((action) => action.kind === 'discard' || action.kind === 'useCard');
		lines.push('');
		lines.push('\t\tfilter(event, player) {');
		lines.push(needsCards ? '\t\t\treturn player.countCards("he") > 0;' : '\t\t\treturn true;');
		lines.push('\t\t},');
	}
	if (!isLock) {
		lines.push('');
		lines.push('\t\tasync cost(event, trigger, player) {');
		// `skillId` is declared inside `content`; using it here would throw
		// `ReferenceError: skillId is not defined` on the first confirmation.
		lines.push(`\t\t\tevent.result = await player.chooseBool(get.prompt2("${skill.id}")).set("ai", () => true).forResult();`);
		lines.push('\t\t},');
	}
	lines.push('');
	lines.push('\t\tasync content(event, trigger, player) {');
	lines.push('\t\t\tconst skillId = ' + `"${skill.id}";`);
	if (isLimited) {
		lines.push(`\t\t\tif (player.storage[skillId]) return;`);
		lines.push(`\t\t\tplayer.storage[skillId] = true;`);
		lines.push(`\t\t\tplayer.awakenSkill(skillId);`);
	}
	if (isAwake) {
		lines.push(`\t\t\tif (player.storage[skillId]) return;`);
		lines.push(`\t\t\tplayer.storage[skillId] = true;`);
		lines.push(`\t\t\tplayer.awakenSkill(skillId);`);
	}
	if (isConvert) {
		lines.push(`\t\t\tplayer.storage[skillId] = !player.storage[skillId];`);
		lines.push(`\t\t\tplayer.changeZhuanhuanji(skillId);`);
	}
	if (isMission) {
		lines.push('\t\t\t// 使命技：先判成功，再判失败；两处条件按你的设定改写。');
		lines.push(`\t\t\tif (player.storage[skillId] === 2) return;`);
		lines.push(`\t\t\tplayer.storage[skillId] = 1;`);
		lines.push(`\t\t\tplayer.markSkill(skillId);`);
	}
	lines.push(`\t\t\tplayer.logSkill(skillId);`);
	lines.push(...body);
	lines.push('\t\t},');
	if (isLimited || isAwake) {
		lines.push('');
		lines.push('\t\tintro: {');
		lines.push(`\t\t\tcontent: "limited",`);
		lines.push('\t\t},');
	}
	lines.push('');
	lines.push('\t\tai: {');
	if (triggerEvent === null) {
		lines.push('\t\t\torder: 1,');
		lines.push('\t\t\tresult: { player: 1 },');
	} else {
		lines.push('\t\t\tfire: 0.6,');
	}
	lines.push('\t\t},');
	lines.push('\t},');
	const note = `${skill.name || skill.id}：按${
		triggerEvent === null ? '出牌阶段主动技' : `触发技(${Object.values(triggerEvent)[0]})`
	}模板生成${matched.length > 0 ? `，参考 ${matched[0].name}` : ''}`;
	return { code: lines.join('\n'), note };
}

/** @returns the five pack files, generated without a model. */
function synthesizeFiles(form) {
	const characterLines = [];
	const skillLines = [];
	const translateLines = [];
	const notes = [];
	const warnings = [];
	characterLines.push('const characters = {');
	characterLines.push(`\t${form.characterId}: {`);
	characterLines.push(`\t\tsex: "${form.sex}",`);
	characterLines.push(`\t\tgroup: "${form.group}",`);
	characterLines.push(`\t\thp: ${form.hp},`);
	if (form.maxHp !== form.hp) characterLines.push(`\t\tmaxHp: ${form.maxHp},`);
	if (form.hujia > 0) characterLines.push(`\t\thujia: ${form.hujia},`);
	if (form.isZhugong) characterLines.push('\t\tisZhugong: true,');
	characterLines.push(`\t\tskills: [${form.skills.map((skill) => `"${skill.id}"`).join(', ')}],`);
	characterLines.push(`\t\tnames: "${escapeJs(characterTitle(form))}",`);
	characterLines.push('\t},');
	characterLines.push('};');
	characterLines.push('');
	characterLines.push('export default characters;');

	translateLines.push('const translates = {');
	translateLines.push(`\t${form.packName}: "${escapeJs(form.name)}包",`);
	// 显示名必须带上前缀（「界刘谌」），并单独给出 `<id>_prefix`：
	// 引擎的 slimNameHorizontal 会按前缀把它拆出来交给 get.prefixSpan 渲染——
	// lib.namePrefix 里有的前缀（界/谋/武/乐/神/族…）自动用游戏自带的图标样式，
	// 没有的则退化成白字单字显示。两处都不写，前缀就完全不会出现。
	const displayName = form.prefix === '' ? form.name : `${form.prefix}${form.name}`;
	translateLines.push(`\t${form.characterId}: "${escapeJs(displayName)}",`);
	if (form.prefix !== '') translateLines.push(`\t${form.characterId}_prefix: "${escapeJs(form.prefix)}",`);
	for (const skill of form.skills) {
		const synthesized = synthesizeSkill(form, skill, []);
		skillLines.push(synthesized.code);
		notes.push(synthesized.note);
		translateLines.push(`\t${skill.id}: "${escapeJs(skill.name || '技')}",`);
		translateLines.push(`\t${skill.id}_info: "${escapeJs(skill.description)}",`);
	}
	translateLines.push(`\t${form.packName}_default: "${escapeJs(form.name)}组",`);
	translateLines.push('};');
	translateLines.push('');
	translateLines.push('export default translates;');

	const indexLines = [
		'import { game } from "noname";',
		'import characters from "./character.js";',
		'import skills from "./skill.js";',
		'import translates from "./translate.js";',
		'import pinyins from "./pinyin.js";',
		'',
		'game.import("character", function () {',
		'\treturn {',
		`\t\tname: "${form.packName}",`,
		'\t\tconnect: true,',
		'\t\tcharacter: { ...characters },',
		'\t\tskill: { ...skills },',
		'\t\ttranslate: { ...translates },',
		'\t\tpinyins: { ...pinyins },',
		'\t\tcharacterSort: {',
		`\t\t\t${form.packName}: { ${form.packName}_default: ["${form.characterId}"] },`,
		'\t\t},',
		'\t};',
		'});',
	];
	const pinyinLines = ['const pinyins = {', `\t"${form.name}": [${form.pinyin.map((part) => `"${part}"`).join(', ')}],`, '};', '', 'export default pinyins;'];
	if (form.pinyin.length === 0) warnings.push('未填写拼音，pinyin.js 只做了占位，多音字读音需要手动补。');
	if (form.pinyinAuto && form.pinyin.length > 0) notes.push(`拼音由 AI 自动补全：${form.pinyin.join(' ')}（如需纠正可在表单里手填）`);
	return {
		files: {
			'character.js': normalizeFile(characterLines.join('\n')),
			'skill.js': normalizeFile(['import { lib, game, ui, get, ai, _status } from "noname";', '', 'const skills = {', ...skillLines, '};', '', 'export default skills;'].join('\n')),
			'translate.js': normalizeFile(translateLines.join('\n')),
			'index.js': normalizeFile(indexLines.join('\n')),
			'pinyin.js': normalizeFile(pinyinLines.join('\n')),
		},
		notes,
		warnings,
	};
}

/* -------------------------------------------------------------------------- */
/* Model generation                                                           */
/* -------------------------------------------------------------------------- */

/** @returns the model route the panel should use, or null. */
function resolveModel(ctx) {
	const service = ctx.get('agentDefaultModel');
	if (service === undefined || typeof service.currentSelection !== 'function') return null;
	try {
		const selection = service.currentSelection();
		if (typeof selection?.provider !== 'string' || typeof selection?.model !== 'string') return null;
		if (selection.provider === '' || selection.model === '') return null;
		return { provider: selection.provider, model: selection.model };
	} catch {
		return null;
	}
}

/** @returns true for a usable `{ provider, model }` route. */
function isRoute(value) {
	return (
		value !== null &&
		typeof value === 'object' &&
		typeof value.provider === 'string' &&
		value.provider !== '' &&
		typeof value.model === 'string' &&
		value.model !== ''
	);
}

/** The conventions every generated pack must follow. */
const CONVENTIONS = `无名杀（Noname / 三国杀开源引擎）自制武将包的硬规范：
1. 技能 content 一律写 \`async content(event, trigger, player) { ... }\`，参数三件套固定为 (event, trigger, player)；禁止旧式 step content、禁止 event.goto/redo；所有玩家操作都用 await。
2. 触发技写 \`trigger: { player: "damageEnd" }\`（我方）/ \`{ source: "damageSource" }\` / \`{ global: "useCard" }\`；主动技写 \`enable: "phaseUse"\` + \`usable: 1\` + \`filter(event, player)\`。
3. 发动时先 \`player.logSkill("<技能id>")\`；需要询问时用 \`get.prompt("<技能id>")\` / \`get.prompt2("<技能id>")\`。
4. 可发动的触发技必须有 \`async cost(event, trigger, player)\`，里面 \`event.result = await player.chooseBool(...).forResult()\`；锁定技（forced: true）不写 cost。
5. 每个技能都要有 \`ai\` 字段：主动技 \`{ order: 1, result: { player: 1 } }\`，触发技 \`{ fire: 0.6 }\`。
6. translate 必须同时给出 包名、角色名、\`<技能id>\`（技能名）、\`<技能id>_info\`（描述原文）。缺 _info 的技能在游戏里不可用。
7. index.js 用 \`game.import("character", function () { return {...} })\` 注册，绝对不能写 \`export const type = "character"\`，并且必须 \`import { game } from "noname";\`。
8. 官方类别标记用真实字段：觉醒技 \`juexingji: true\`，限定技 \`limited: true\`，主公技 \`zhuSkill: true\`，转换技 \`zhuanhuanji: true\`（用 \`player.changeZhuanhuanji("<技能id>")\` 翻面），使命技 \`dutySkill: true\`，装备技 \`equipSkill: true\`，锁定技 \`forced: true\`；全局技靠 \`trigger: { global: "useCard" }\`，引擎里没有 \`global: true\` 这个字段。
9. 只使用这些已在引擎源码出现的 API：player.draw / player.recover / player.damage / player.loseHp / player.gain / player.modedDiscard(cards) / player.chooseToDiscard / player.chooseBool / player.chooseTarget / player.choosePlayerCard / player.judge / player.useCard / player.awakenSkill / player.markSkill / player.changeZhuanhuanji / player.getCards("h") / player.countCards / player.isDamaged / game.hasPlayer / game.log / get.prompt / get.prompt2 / get.value / get.attitude / get.recoverEffect / get.player。不要杜撰方法名。
10. 让牌「对你无效」写 \`trigger: { target: "useCardToBefore" }\` + \`trigger.cancel()\`（引擎没有 \`nullifiedTargets\` 字段，写它会直接崩）；关心「锦囊牌进入弃牌堆」用 \`trigger: { global: "cardsDiscardAfter" }\`，牌在 \`event.cards\`；游戏开始的一次性效果用 \`player: "enterGame"\` 或 \`global: "phaseBefore"\` + \`game.phaseNumber === 0\`，并用 \`player.storage.<技能id>_done\` 防止重复触发。
11. 用\`标记\`计数时，标记本身放在一个独立的隐藏技能里：\`{ nopop: true, mark: true, marktext: "策", intro: { name: "策", markcount: (s) => Math.min(s, 12), content: "mark" } }\`，并在 translate.js 同时写 \`<技能id>: "策"\` 和 \`<技能id>_bg: "策"\`（标记牌上的字取自 \`_bg\`）；其它技能用 \`player.addMark("<那个技能id>", n)\` / \`countMark\` / \`removeMark\` 读写，加完再 \`player.markSkill("<那个技能id>")\`。
12. **附加效果写进 \`subSkill\`**，不要作为独立技能挂到角色技能表里（\`character.js\` 的 skills），否则游戏技能栏会多出一行同名技能。例：\`dnmvp4b_skill2.subSkill.null = { trigger: { target: "useCardToBefore" }, ... }\`。
12. **参考范例只是参考，不能整段照抄**：范例用来学结构和 API 用法，具体逻辑必须按「技能描述」自己写。只有描述几乎一致、或只差数值（张数、体力、次数）时才可以沿用范例，其余情况照抄会被判为不合格并要求重写。
13. **触发名 ≠ 事件名**：\`trigger: { global: "cardsDiscardAfter" }\` 触发时 \`event.name\` 是 \`"cardsDiscard"\`（\`loseAfter\` 是 \`"lose"\`，\`useCardAfter\` 是 \`"useCard"\`）；判断事件名要用事件名，取牌用 \`event.getd?.() ?? event.cards\`。
14. files 必须**五项齐全**：character.js、skill.js、translate.js、index.js、pinyin.js。index.js 与 pinyin.js 最容易被漏掉，务必给出。pinyin.js 的键是武将中文名，值是拼音数组。
15. **技能 id 必须全局独特，绝不能出现 \`skill1\`、\`skill2\`、\`skill3\` 这种序号式命名**：同一个包（\`character.js\` 里同一个包目录）会被多个武将共用，序号式命名必然与别人的技能撞车，撞了就是「包里已经有技能 xxx，先删掉旧的再装」。id 一律写成 \`<包名>_<武将拼音>_<技能拼音或语义英文>\`，例如 \`mingyue_liuchen_qinwang\`、\`mingyue_liuchen_zhanjue\`；中文名转不出英文碎片时用含义相近的英文（勤王 qinwang / 战绝 zhanjue / 死志 sizhi），不要退回序号。角色 id、技能 id 都要能一眼看出属于哪个武将。`;

/** @returns the prompt asking the model for one pack; `compact` drops ceremony. */
function buildPrompt(form, matches, snippets, compact = false, pitfalls = []) {
	const exampleBlocks = [];
	const seen = new Set();
	for (const item of matches) {
		if (item.code === '' || seen.has(item.id)) continue;
		seen.add(item.id);
		exampleBlocks.push(`### 范例：${item.name}（${item.pack} · 相似度 ${item.score}）\n描述：${item.description}\n\`\`\`js\n${item.code}\n\`\`\``);
	}
	const core = (snippets ?? []).slice(0, 6).map((entry) => `### 公共写法：${entry.title}\n\`\`\`js\n${entry.code}\n\`\`\``);
	const traps = pitfallBriefs(pitfalls, compact ? 3 : 6);
	const skillList = form.skills
		.map(
			(skill, position) =>
				`${position + 1}. 技能名「${skill.name || '（未命名）'}」，id 固定为 \`${skill.id}\`，类别：${skill.categories.join('/') || '未勾选'}\n   描述：${skill.description}`,
		)
		.join('\n');
	return `请为下列自制武将写一套完整的无名杀武将包文件。

## 武将信息
- 名称：${form.name}${form.prefix === '' ? '' : `（前缀 ${form.prefix}）`}
- 角色 id（固定）：\`${form.characterId}\`
- 包名（固定）：\`${form.packName}\`
- 性别：${form.sex}；势力：${form.group}；体力：${form.hp}${form.maxHp === form.hp ? '' : `，体力上限：${form.maxHp}`}；护甲：${form.hujia}
- 主公技：${
		form.skills.find((skill) => skill.categories.includes('zhu'))?.name ?? '无（不要给任何技能加 zhuSkill）'
	}

## 技能
${skillList}

## 参考范例（来自真实引擎代码，请模仿其结构与 API 用法）
${exampleBlocks.join('\n\n') || '（没有命中范例，按硬规范与公共写法实现）'}

## 公共写法
${core.join('\n\n')}

## 易错清单（易错库按这些技能描述挑出来的真实事故，写完逐条自检）
${traps.join('\n') || '（没有命中条目，仍按硬规范写）'}

## 输出要求
只输出一个 JSON 对象，不要代码块围栏、不要解释：
{
  "files": {
    "character.js": "...完整源码...",
    "skill.js": "...完整源码...",
    "translate.js": "...完整源码...",
    "index.js": "...完整源码...",
    "pinyin.js": "...完整源码..."
  },
  "notes": ["技能1 判为锁定触发技，模仿了 xxx 的 damageEnd 结构", "..."],
  "warnings": ["不确定的地方"]
}
每个文件都是可直接落盘的 ESM 源码：character.js 用 default export 角色表；skill.js 用 default export 技能表；translate.js 用 default export 文案表；pinyin.js 用 default export 拼音表；index.js 用 game.import 注册。技能 id 必须严格使用上面给定的 id（它们已经是「包名_武将拼音_技能」形式，保证同包内不撞车）；不要自己改回 skill1/skill2 这类序号命名。${
		compact ? '\n\n（上一次回复被截断或为空：这次只要一个 JSON 对象，不要解释、不要复述题目、不要在文件里写长注释。）' : ''
	}`;
}

/** @returns a short, human-readable reason for one failed attempt. */
function attemptDescription(error) {
	const code = String(error?.code ?? '');
	if (code === 'MAX_TOKENS') return '输出被截断';
	if (code === 'EMPTY') return '空回复';
	return String(error?.message ?? '未知原因');
}

/** The conventions an optimization pass must not break. */
const OPTIMIZE_SYSTEM = `你在迭代一个已经能跑起来的无名杀（Noname / 三国杀开源引擎）自制武将包。

硬约束：
1. **不要改武将信息**：名称、前缀、势力、性别、体力、体力上限、护甲、技能 id、技能名一律保持不变；技能数量不变。
2. 只修 bug 与逻辑：会让游戏报错、结算错误、AI 乱用、条件写反、漏掉 await、状态没重置、事件时机不对、描述与实现不一致——这些是本次的目标。
3. 保留 \`async content(event, trigger, player)\` 规范；禁止 step content、禁止 event.goto/redo；所有玩家操作都要 await。
4. 不要在这五个文件里写版本号、迭代记录、修改日志或任何与玩法无关的注释；版本号只存在于插件面板里。
5. 只使用引擎真实存在的 API：player.draw / recover / damage / loseHp / gain / modedDiscard / chooseToDiscard / chooseBool / chooseTarget / choosePlayerCard / judge / useCard / awakenSkill / markSkill / changeZhuanhuanji / getCards / countCards / isDamaged / game.hasPlayer / game.log / get.prompt / get.prompt2 / get.value / get.attitude / get.recoverEffect / get.player。不要杜撰方法名。
6. 每个技能要有 \`ai\` 字段；translate 必须有 \`<技能id>\` 与 \`<技能id>_info\`；index.js 用 \`game.import("character", ...)\` 且 \`import { game } from "noname";\`。
7. 输出仍是那五个文件，键名不变；改动尽量小、可对照，不要整份重写风格。`;

/** @returns the semver-ish version string bumped by one minor step. */
function bumpVersion(version) {
	const match = /^(\d+)\.(\d+)$/.exec(String(version ?? '1.0'));
	if (match === null) return '1.1';
	return `${match[1]}.${Number(match[2]) + 1}`;
}

/** @returns the prompt asking the model to fix an existing pack. */
/**
 * Rough token estimate: one token per CJK character, one per ~3.4 latin ones.
 * Good enough to show the user how heavy the next prompt is before it fails.
 */
function estimateTokens(text) {
	const value = String(text ?? '');
	if (value === '') return 0;
	const cjk = (value.match(/[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]/g) ?? []).length;
	return Math.ceil(cjk + (value.length - cjk) / 3.4);
}

/** Strip comments and blank lines so a prompt carries code only. */
function compactSource(text) {
	return String(text ?? '')
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/^\s*\/\/[^\n]*\n?/gm, '')
		.replace(/[ \t]+\/\/[^\n]*$/gm, '')
		.replace(/[ \t]+$/gm, '')
		.replace(/\n{2,}/g, '\n')
		.trim();
}

/** @returns the prompt one optimize run would send, plus its size. */
function buildOptimizePrompt(form, source, files, matches, hint, options = {}) {
	const compressed = options.compressed === true;
	const shown = {};
	for (const [name, text] of Object.entries(files ?? {})) shown[name] = compressed ? compactSource(text) : text;
	const blocks = PACK_FILES.filter((name) => typeof shown[name] === 'string').map(
		(name) => `### 现有 ${name}\n\`\`\`js\n${shown[name]}\n\`\`\``,
	);
	const warnings = Array.isArray(source.warnings) ? source.warnings.slice(0, compressed ? 4 : 12) : [];
	const notes = Array.isArray(source.analysis?.notes) ? source.analysis.notes.slice(-(compressed ? 3 : 6)) : [];
	const examples = matches
		.slice(0, compressed ? 0 : 3)
		.map((item) => `### 参考：${item.name}（${item.pack}）\n${item.description}\n\`\`\`js\n${item.code}\n\`\`\``);
	const asked = String(hint ?? '').trim();
	const traps = pitfallBriefs(options.pitfalls ?? [], compressed ? 3 : 6);
	return `请优化下面这套已经存在的无名杀武将包。

## 武将信息（不要改动）
- 名称：${form.name}${form.prefix === '' ? '' : `（前缀 ${form.prefix}）`}
- 角色 id：\`${form.characterId}\`；包名：\`${form.packName}\`
- 性别：${form.sex}；势力：${form.group}；体力：${form.hp}${form.maxHp === form.hp ? '' : `/${form.maxHp}`}；护甲：${form.hujia}
- 技能：${form.skills.map((skill) => `「${skill.name}」(\`${skill.id}\`) 类别 ${skill.categories.join('/') || '未勾选'}`).join('、')}

## 现有实现
${blocks.join('\n\n')}

## 已知问题（上一轮留下的告警）
${warnings.length === 0 ? '（无）' : warnings.map((line) => `- ${line}`).join('\n')}

## 上一轮的分析备注
${notes.length === 0 ? '（无）' : notes.map((line) => `- ${line}`).join('\n')}

## 这一轮要修的点
${asked === '' ? '没有指定具体问题：请通读现有实现自查，修掉会导致运行时报错、结算错误或描述与实现不一致的地方；确实没有问题就把实现改得更稳妥（补 filter 边界、补状态重置、补 ai 判断），不要为了改动而改动。' : asked}

## 参考范例（真实引擎代码，仅供对照写法）
${examples.join('\n\n') || '（无）'}

## 易错清单（易错库里与这套技能相关的事故，改完逐条自检）
${traps.join('\n') || '（没有命中条目，仍按硬规范写）'}

## 输出要求
只输出一个 JSON 对象，不要代码块围栏、不要解释：
{
  "files": {
    "skill.js": "…改动后该文件的完整源码…"
  },
  "notes": ["这一版改了什么、为什么"],
  "warnings": ["仍不确定的地方"]
}
**只把这一轮真正改过的文件放进 files**，没改的文件不要输出（没出现的文件会沿用上一版）；回报的必须是文件的完整源码，不能是片段。技能 id 与角色 id 必须与上面一致。`;
}

/**
 * @returns how heavy the prompt of one run is, with a per-file breakdown, so
 *   the panel can show the context size and offer to compress it.
 */
function measurePrompt({ kind, form, source, files, hint, compress, lib, matches, maxTokens, pitfalls }) {
	const snippets = lib?.snippets?.core ?? [];
	const traps = pitfalls ?? [];
	const system = kind === 'optimize' ? OPTIMIZE_SYSTEM : CONVENTIONS;
	const user =
		kind === 'optimize'
			? buildOptimizePrompt(form, source ?? {}, files ?? {}, compress ? [] : (matches ?? []).slice(0, 3), hint ?? '', {
					compressed: compress,
					pitfalls: traps,
				})
			: buildPrompt(form, compress ? (matches ?? []).slice(0, 2) : (matches ?? []), compress ? [] : snippets, compress, traps);
	const parts = [];
	if (kind === 'optimize') {
		for (const [name, text] of Object.entries(files ?? {})) {
			const shown = compress ? compactSource(text) : String(text);
			parts.push({ name, chars: shown.length, tokens: estimateTokens(shown) });
		}
	} else {
		// A generation prompt carries examples and snippets, not pack files.
		const examples = compress ? '' : (matches ?? [])
			.map((item) => `${item.description ?? ''}${item.code ?? ''}`)
			.join('\n');
		const snippetText = compress ? '' : snippets.join('\n');
		if (examples !== '') parts.push({ name: '参考范例', chars: examples.length, tokens: estimateTokens(examples) });
		if (snippetText !== '') parts.push({ name: '写法片段', chars: snippetText.length, tokens: estimateTokens(snippetText) });
	}
	return {
		kind,
		compressed: compress === true,
		chars: system.length + user.length,
		tokens: estimateTokens(system) + estimateTokens(user),
		systemTokens: estimateTokens(system),
		userTokens: estimateTokens(user),
		parts,
		maxTokens: Number.isFinite(Number(maxTokens)) && Number(maxTokens) > 0 ? Number(maxTokens) : GENERATE_MAX_TOKENS,
	};
}

/** @returns one model reply as `{ text, usage, reasoning }`. */
async function streamOnce(llm, route, { system, user, signal, maxTokens, onReasoning }) {
	let text = '';
	let reasoning = '';
	let failure = null;
	let usage = null;
	let finishKind = '';
	const stream = llm.stream({
		provider: route.provider,
		model: route.model,
		system,
		messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
		maxTokens: Number.isFinite(Number(maxTokens)) && Number(maxTokens) > 0 ? Number(maxTokens) : GENERATE_MAX_TOKENS,
		signal,
	});
	for await (const chunk of stream) {
		if (chunk === null || typeof chunk !== 'object') continue;
		if (chunk.type === 'text-delta') {
			text += chunk.text ?? '';
			continue;
		}
		// Reasoning deltas are what the chat UI shows as the thinking block.
		if (chunk.type === 'reasoning-delta') {
			const piece = chunk.text ?? '';
			reasoning += piece;
			if (piece !== '' && typeof onReasoning === 'function') onReasoning(piece);
			continue;
		}
		if (chunk.type === 'usage') {
			usage = chunk.usage ?? null;
			continue;
		}
		if (chunk.type === 'finish') {
			finishKind = String(chunk.reason?.kind ?? '');
			if (finishKind === 'error' || finishKind === 'aborted') {
				failure = chunk.reason.failure ?? { message: '模型调用失败', code: 'UNKNOWN' };
			}
		}
	}
	if (failure !== null) {
		const error = new ForgeError(String(failure.message ?? '模型调用失败'));
		error.code = String(failure.code ?? 'UNKNOWN');
		error.fatal = FATAL_CODES.has(error.code);
		throw error;
	}
	if (finishKind === 'max-tokens') {
		// The reply was cut off mid-JSON: retrying with the same prompt only
		// wastes another call, so the caller shrinks it first.
		const error = new ForgeError('模型输出被截断（达到输出上限）');
		error.code = 'MAX_TOKENS';
		error.retryShrink = true;
		throw error;
	}
	if (text.trim() === '') {
		const error = new ForgeError('模型返回了空内容');
		error.code = 'EMPTY';
		error.retryShrink = true;
		throw error;
	}
	return { text, usage, reasoning };
}

/** @returns the first JSON object in a model reply, or null. */
/** @returns the parsed object, or null. */
function tryJson(text) {
	try {
		const value = JSON.parse(text);
		return value !== null && typeof value === 'object' ? value : null;
	} catch {
		return null;
	}
}

/** @returns the first balanced `{...}` block in the text, or ''. */
function firstJsonObject(text) {
	const start = text.indexOf('{');
	if (start === -1) return '';
	let depth = 0;
	let mode = 'code';
	for (let index = start; index < text.length; index += 1) {
		const char = text[index];
		if (mode === 'code') {
			if (char === '"') {
				mode = 'string';
				continue;
			}
			if (char === '{') depth += 1;
			else if (char === '}') {
				depth -= 1;
				if (depth === 0) return text.slice(start, index + 1);
			}
			continue;
		}
		if (char === '\\') {
			index += 1;
			continue;
		}
		if (char === '"') mode = 'code';
	}
	return '';
}

/**
 * Repair the two kinds of damage models cause most: raw newlines/tabs inside
 * string literals and trailing commas. Both are legal-looking but break JSON.
 */
function repairJson(text) {
	let out = '';
	let inString = false;
	for (let index = 0; index < text.length; index += 1) {
		const char = text[index];
		if (inString) {
			if (char === '\\') {
				out += char + (text[index + 1] ?? '');
				index += 1;
				continue;
			}
			if (char === '"') {
				inString = false;
				out += char;
				continue;
			}
			if (char === '\n') {
				out += '\\n';
				continue;
			}
			if (char === '\r') continue;
			if (char === '\t') {
				out += '\\t';
				continue;
			}
			out += char;
			continue;
		}
		if (char === '"') inString = true;
		out += char;
	}
	return out.replace(/,\s*([}\]])/g, '$1');
}

/** @returns the five pack files when the reply used fenced blocks instead of JSON. */
function fencedFiles(text) {
	const files = {};
	for (const name of PACK_FILES) {
		const pattern = new RegExp(`(?:^|\\n)[^\\n]*${name.replace('.', '\\.')}[^\\n]*\\n\`\`\`[a-zA-Z]*\\n([\\s\\S]*?)\`\`\``);
		const match = pattern.exec(text);
		if (match !== null && match[1].trim() !== '') files[name] = match[1];
	}
	return files;
}

/**
 * Read one model reply however it came back.
 * @returns `{ value, mode }`; `mode` is `json`, `fence`, `fenced-files` or null.
 */
function parseModelReply(text) {
	const raw = String(text ?? '');
	const fenced = /```(?:json)?\s*\n([\s\S]*?)```/i.exec(raw);
	if (fenced !== null) {
		const inner = fenced[1].trim();
		const value = tryJson(inner) ?? tryJson(repairJson(inner));
		if (value !== null) return { value, mode: 'fence' };
	}
	const block = firstJsonObject(raw);
	if (block !== '') {
		const value = tryJson(block) ?? tryJson(repairJson(block));
		if (value !== null) return { value, mode: 'json' };
	}
	const files = fencedFiles(raw);
	if (Object.keys(files).length > 0) return { value: { files, notes: [], warnings: [] }, mode: 'fenced-files' };
	return { value: null, mode: null };
}

/** @returns the first JSON object in a model reply, or null. */
const extractJson = (text) => parseModelReply(text).value;

/** Keep the last unusable reply around so a failure can be diagnosed later. */
function saveRejectedReply(text) {
	try {
		const file = join(dataDir(), 'last-reply.txt');
		const body = `# ${new Date().toISOString()}\n# ${String(text?.length ?? 0)} chars\n\n${String(text ?? '').slice(0, 400000)}\n`;
		writeFileSync(file, body, 'utf8');
		return file;
	} catch {
		return '';
	}
}

/** @returns true when the braces, brackets and parens of one source balance. */
function balances(text) {
	const stack = [];
	let mode = 'code';
	for (let index = 0; index < text.length; index += 1) {
		const char = text[index];
		const next = text[index + 1];
		if (mode === 'code') {
			if (char === '/' && next === '/') {
				mode = 'line';
				index += 1;
				continue;
			}
			if (char === '/' && next === '*') {
				mode = 'block';
				index += 1;
				continue;
			}
			if (char === '"' || char === "'" || char === '`') {
				mode = char;
				continue;
			}
			if (char === '{' || char === '[' || char === '(') stack.push(char);
			else if (char === '}' || char === ']' || char === ')') {
				const open = stack.pop();
				if (open === undefined) return false;
				const pair = `${open}${char}`;
				if (pair !== '{}' && pair !== '[]' && pair !== '()') return false;
			}
			continue;
		}
		if (mode === 'line') {
			if (char === '\n') mode = 'code';
			continue;
		}
		if (mode === 'block') {
			if (char === '*' && next === '/') {
				mode = 'code';
				index += 1;
			}
			continue;
		}
		if (char === '\\') {
			index += 1;
			continue;
		}
		if (char === mode) mode = 'code';
	}
	return stack.length === 0;
}

/**
 * Keys a character pack may return from `game.import("character", ...)`.
 *
 * `init/loading` walks every key of that object and copies the entries into the
 * matching `lib` table, so a key without a `lib` counterpart (`pinyin`,
 * `characters`, `skills` …) throws "cannot read properties of undefined" and
 * the whole game fails to boot.
 */
const PACK_KEYS = new Set([
	'name',
	'connect',
	'connectBanned',
	'character',
	'skill',
	'translate',
	'pinyins',
	'characterSort',
	'characterFilter',
	'characterTitle',
	'characterIntro',
	'dynamicTranslate',
	'perfectPair',
	'card',
]);

/** Misspellings models like to produce, mapped to the engine spelling. */
const PACK_KEY_ALIASES = [
	['pinyin', 'pinyins'],
	['characters', 'character'],
	['skills', 'skill'],
	['translates', 'translate'],
];

/**
 * Read the top-level keys of the object returned by `game.import("character")`.
 * @returns the keys, or null when the shape cannot be found.
 */
function returnedPackKeys(text) {
	const anchor = text.search(/game\.import\s*\(\s*["']character["']/);
	if (anchor === -1) return null;
	const returnAt = text.indexOf('return', anchor);
	if (returnAt === -1) return null;
	const start = text.indexOf('{', returnAt);
	if (start === -1) return null;
	const end = matchingBrace(text, start);
	if (end === -1) return null;
	const body = text.slice(start, end);
	const keys = [];
	let depth = 0;
	let quote = null;
	for (let index = 0; index < body.length; index += 1) {
		const char = body[index];
		if (quote !== null) {
			if (char === '\\') index += 1;
			else if (char === quote) quote = null;
			continue;
		}
		if (char === '"' || char === "'" || char === '`') {
			quote = char;
			continue;
		}
		if (char === '{' || char === '[' || char === '(') {
			depth += 1;
			continue;
		}
		if (char === '}' || char === ']' || char === ')') {
			depth -= 1;
			continue;
		}
		if (depth !== 1) continue;
		const before = body.slice(0, index).replace(/[\s]+$/, '');
		const previous = before.slice(-1);
		if (previous !== '' && previous !== ',' && previous !== '{') continue;
		const match = /^([A-Za-z_$][\w$]*)\s*(?=[,:])/.exec(body.slice(index));
		if (match === null) continue;
		keys.push(match[1]);
		index += match[1].length - 1;
	}
	return keys;
}

/** @returns the offending `键` names that would break `loadCharacter`. */
function packKeyIssues(text) {
	const keys = returnedPackKeys(text);
	if (keys === null) return ['无法定位 game.import 的返回对象'];
	const bad = keys.filter((key) => !PACK_KEYS.has(key));
	return [...new Set(bad)];
}

/**
 * Rename the engine keys a model got wrong (`pinyin,` → `pinyins: pinyin,`).
 * @returns the patched text plus the applied renames.
 */
function repairPackKeys(text) {
	const fixes = [];
	let out = text;
	for (const [from, to] of PACK_KEY_ALIASES) {
		if (!new RegExp(`(?<![A-Za-z0-9_$])${from}\\s*[:,]`).test(out)) continue;
		if (new RegExp(`(?<![A-Za-z0-9_$])${to}\\s*[:,]`).test(out)) continue;
		const before = out;
		out = out.replace(new RegExp(`(?<![A-Za-z0-9_$])${from}(\\s*):`, 'g'), `${to}$1:`);
		out = out.replace(new RegExp(`(?<![A-Za-z0-9_$])${from}(\\s*),`, 'g'), `${to}: ${from},`);
		if (out !== before) fixes.push(`${from} → ${to}`);
	}
	return { text: out, fixes };
}

/**
 * @returns 0..1 — how much of one skill block also appears verbatim in an
 *   example's source (8-character shingles over whitespace-stripped code).
 */
function codeOverlap(skillCode, exampleCode) {
	const normalize = (text) => String(text ?? '').replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, '');
	const source = normalize(skillCode);
	const reference = normalize(exampleCode);
	const size = 8;
	if (source.length < size * 4 || reference.length < size * 4) return 0;
	const grams = new Map();
	for (let index = 0; index + size <= reference.length; index += 1) {
		const gram = reference.slice(index, index + size);
		grams.set(gram, (grams.get(gram) ?? 0) + 1);
	}
	let hits = 0;
	let total = 0;
	for (let index = 0; index + size <= source.length; index += 1) {
		const gram = source.slice(index, index + size);
		total += 1;
		const left = grams.get(gram) ?? 0;
		if (left > 0) {
			hits += 1;
			grams.set(gram, left - 1);
		}
	}
	return total === 0 ? 0 : hits / total;
}

/**
 * @returns the skills whose implementation is almost a verbatim copy of one
 *   reference example. A copy is fine when the description is the same (same
 *   skill) — the point is to stop the model from recycling a different skill.
 */
function copiedSkills(skillSource, form, matches) {
	const copied = [];
	for (const skill of form.skills) {
		const block = extractTopLevelEntry(skillSource ?? '', skill.id);
		if (block === null || block.length < 160) continue;
		let best = 0;
		let bestName = '';
		for (const item of matches ?? []) {
			if (typeof item?.code !== 'string' || item.code === '') continue;
			if (String(item.description ?? '').trim() === String(skill.description ?? '').trim()) continue;
			const score = codeOverlap(block, item.code);
			if (score > best) {
				best = score;
				bestName = String(item.name ?? '');
			}
		}
		if (best >= 0.72) copied.push(`${skill.name || skill.id}≈${bestName || '范例'}`);
	}
	return copied;
}

/** @returns a short reason when one generated file looks unusable. */
function inspectFile(name, text, form) {
	if (typeof text !== 'string' || text.trim() === '') return '内容为空';
	if (!balances(text)) return '括号不配对';
	// Balanced braces are not enough: a description with a raw newline compiles
	// nowhere but still balances, so the stripped module is parsed here.
	if (!parsesAsModule(text)) return '语法无法解析（字符串里可能有裸换行或未转义的引号）';
	// The pack entry registers through game.import and must not have a default export.
	if (name !== 'index.js' && !/export\s+default/.test(text)) return '缺少 export default';
	if (name === 'skill.js') {
		for (const skill of form.skills) {
			if (!text.includes(skill.id)) return `缺少技能 ${skill.id}`;
		}
		if (!text.includes('async content(')) return '没有 async content(event, trigger, player)';
		const scope = costScopeIssues(text);
		if (scope.length > 0) {
			return `${scope.join('、')} 的 cost 里用到了只在 content 里声明的 skillId（运行时 ReferenceError: skillId is not defined），请改用字符串字面量或在该函数里自行声明`;
		}
		const wrongCards = viewAsCardIssues(text, form.nonameRoot);
		if (wrongCards.length > 0) {
			return `viewAs 用了不存在的卡牌键 ${[...new Set(wrongCards.map((item) => item.card))].join('、')}（引擎会 deleteSkill 掉整个技能，游戏里显示「此模式下不可用」）；卡牌键是拼音：决斗 juedou / 杀 sha / 闪 shan / 桃 tao / 无懈可击 wuxie`;
		}
	}
	if (name === 'translate.js') {
		if (!text.includes(form.characterId)) return `缺少武将名 ${form.characterId}（游戏里会显示成裸 id）`;
		for (const skill of form.skills) {
			if (!text.includes(`${skill.id}_info`)) return `缺少 ${skill.id}_info`;
		}
	}
	if (name === 'index.js') {
		if (!/game\.import\s*\(\s*["']character["']/.test(text)) return '没有用 game.import("character", ...) 注册';
		if (!/from\s+["']noname["']/.test(text)) return '缺少 from "noname" 的导入';
		if (text.includes('export const type')) return '出现了 export const type';
		const badKeys = packKeyIssues(text);
		if (badKeys.length > 0) {
			return `index.js 返回了引擎没有的键 ${badKeys.join('、')}，载入时 loadCharacter 会崩溃`;
		}
	}
	if (name === 'character.js') {
		if (!text.includes(form.characterId)) return `缺少角色 ${form.characterId}`;
		// A skill that is defined but never attached is invisible in game.
		for (const skill of form.skills) {
			if (!text.includes(skill.id)) return `角色没有挂上技能 ${skill.id}`;
		}
		if (!/skills\s*:/.test(text)) return '角色没有 skills 字段';
		if (!/names\s*:/.test(text)) return '角色没有 names 字段（姓氏类技能取不到字）';
	}
	if (name === 'pinyin.js') {
		if (!text.includes(form.name)) return `pinyin.js 没有「${form.name}」这条读音`;
		if (form.pinyin.length > 0 && !/\[\s*["'`]/.test(text)) return 'pinyin.js 的读音是空数组';
	}
	return null;
}

/**
 * 找出 `viewAs: { name: "xxx" }` 里用了不存在卡牌键的技能。
 *
 * 引擎的 loadCharacter 会检查 `lib.card[info.viewAs.name]`；键名不对就整条技能
 * 被 deleteSkill 掉，游戏里显示「此模式下不可用」。典型错法：决斗写成 `duel`，
 * 而卡牌表里的键是 `juedou`（杀是 `sha`、闪是 `shan`、桃是 `tao`）。
 * @returns 形如 `{ skill, card }` 的数组，空数组表示没问题。
 */
function viewAsCardIssues(text, nonameRoot) {
	const source = String(text ?? '');
	const found = [...source.matchAll(/viewAs:\s*\{\s*name:\s*["']([^"']+)["']/g)];
	if (found.length === 0) return [];
	// 卡牌键随引擎走：源码里读 card/*.js 的键名。
	const known = new Set(knownCardKeys(nonameRoot));
	const out = [];
	for (const match of found) {
		const card = match[1];
		if (known.size > 0) {
			if (!known.has(card)) out.push({ card, skill: '' });
			continue;
		}
		// 读不到卡牌表（例如无模型的模板路径）时，只拦最容易写错的英文名。
		// 正确键都是拼音：决斗 juedou / 杀 sha / 闪 shan / 桃 tao / 无懈可击 wuxie。
		if (/^(duel|dodge|peach|negate|slash|nullify|nuke|dismantle)$/.test(card)) {
			out.push({ card, skill: '' });
		}
	}
	return out;
}

/** @returns the card keys the checkout's card packs define, or [] when unreadable. */
function knownCardKeys(nonameRoot) {
	if (typeof nonameRoot !== 'string' || nonameRoot === '') return [];
	const dir = join(nonameRoot, 'apps', 'core', 'card');
	if (!existsSync(dir)) return [];
	const keys = new Set();
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
		let text = '';
		try {
			text = readFileSync(join(dir, entry.name), 'utf8');
		} catch {
			continue;
		}
		// 卡牌包长这样：`export default { name, card: { juedou: {...} } }`。
		// 找到 `card: {` 后取它自己那一层花括号，键就在这一层。
		const head = /\n\tcard:\s*\{/.exec(text);
		if (head === null) continue;
		const open = head.index + head[0].length - 1;
		const end = matchingBrace(text, open);
		if (end === -1) continue;
		for (const chunk of splitObjectEntries(text.slice(open + 1, end))) {
			const key = entryKey(chunk);
			if (key !== '') keys.add(key);
		}
	}
	return [...keys];
}

/**
 * Find skills whose `cost` uses `skillId`, which only `content` declares.
 *
 * That pattern compiles but throws `ReferenceError: skillId is not defined` the
 * first time the skill asks for confirmation. The generated template itself used
 * to emit it, so it is a hard validation error rather than a smell.
 * @returns the skill ids that would crash.
 */
function costScopeIssues(text) {
	const source = String(text ?? '');
	if (!/\bskillId\b/.test(source)) return [];
	const out = [];
	let currentSkill = '';
	let depth = 0;
	let inCost = false;
	let costDepth = 0;
	let declared = false;
	let used = false;
	for (const line of source.split('\n')) {
		if (depth === 1) {
			const key = /^\t([A-Za-z0-9_$]+)\s*:\s*\{/.exec(line);
			if (key !== null) currentSkill = key[1];
		}
		if (!inCost && /async\s+cost\s*\([^)]*\)\s*\{/.test(line)) {
			inCost = true;
			costDepth = depth;
			declared = false;
			used = false;
		}
		if (inCost) {
			if (/(?:const|let|var)\s+skillId\b/.test(line)) declared = true;
			else if (/\bskillId\b/.test(line)) used = true;
		}
		depth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
		if (inCost && depth <= costDepth) {
			if (used && !declared) out.push(currentSkill === '' ? '某个技能' : currentSkill);
			inCost = false;
		}
	}
	return out;
}

/**
 * Flag code patterns that compile but usually crash or no-op at runtime.
 * @returns one warning line per suspicion.
 */
function smellWarnings(text) {
	const out = [];
	if (/\bevent\.target\b/.test(text) && !/selectTarget|filterTarget|chooseTarget|choosePlayerCard/.test(text)) {
		out.push('技能用了 event.target，但没有 selectTarget / filterTarget / chooseTarget 声明，运行时很可能是 undefined。');
	}
	if (/\bevent\.cards\b/.test(text) && !/chooseToUse|chooseToRespond|chooseButton|selectCard|selectTarget|filterCard|position:\s*['"](he|h|e)['"]|cards:\s*\[/.test(text)) {
		out.push('技能用了 event.cards，但没有对应的选牌声明，运行时可能是空数组。');
	}
	if (/\bnames:\s*\[/.test(text)) {
		out.push('角色表里 names 写成了数组，引擎要的是「姓|名」这样的字符串，姓氏类技能会取不到字。');
	}
	// The engine has no `nullifiedTargets` on event objects; the documented way to
	// make a card invalid for one target is a `target: "useCardToBefore"` trigger
	// that calls trigger.cancel().
	if (/\bnullifiedTargets\b/.test(text)) {
		out.push('用了 trigger.nullifiedTargets，这个引擎没有该字段（会报 "can\'t access property add"）；让牌对你无效应写 trigger: { target: "useCardToBefore" } 并在 content 里 trigger.cancel()。');
	}
	if (/\baddMark\(/.test(text) && !/marktext\s*:/.test(text)) {
		out.push('用了 addMark 但没有任何 marktext：标记披不到武将牌上，至少给持有标记的技能写 marktext + intro。');
	}
	if (/\b(?:event|trigger|evt)\.name\s*===?\s*["'][A-Za-z]+After["']/.test(text)) {
		out.push('用 event.name 去比 "xxxAfter" 永远不会成立：After 只是触发登记名，事件名没有后缀（cardsDiscardAfter → "cardsDiscard"，loseAfter → "lose"）。');
	}
	return out;
}

/**
 * Add the sort-group line the character list needs when a model omitted it.
 * @returns the patched text and whether a line was added.
 */
function ensureGroupLine(text, form) {
	if (text.includes(`${form.packName}_default`)) return { text, added: false };
	const close = text.lastIndexOf('}');
	if (close === -1) return { text, added: false };
	const line = `\t${form.packName}_default: "${form.name}组",\n`;
	return { text: `${text.slice(0, close)}${line}${text.slice(close)}`, added: true };
}

/**
 * Keep the usable files of one model reply and explain what was dropped.
 *
 * `options.partial` is the optimization path: there the reply may carry only the
 * files this round changed (everything else keeps the previous version), so an
 * answer without skill.js is not fatal.
 * @returns `{ files, notes, warnings, rejected, fatal }`; `fatal` is null on success.
 */
function acceptModelFiles(value, form, options = {}) {
	const partial = options.partial === true;
	const rejected = [];
	if (value === null || typeof value !== 'object') {
		return { files: {}, notes: [], warnings: [], rejected: [{ name: 'reply', reason: '不是可解析的 JSON' }], fatal: '回复不是可解析的 JSON' };
	}
	const files = value.files;
	if (files === null || typeof files !== 'object') {
		return { files: {}, notes: [], warnings: [], rejected: [{ name: 'files', reason: '缺少 files 字段' }], fatal: '缺少 files 字段' };
	}
	const accepted = {};
	const fixes = [];
	for (const name of PACK_FILES) {
		const given = files[name];
		if (typeof given !== 'string' || given.trim() === '') {
			rejected.push({ name, reason: '没有给出' });
			continue;
		}
		// Engine key names are not negotiable: `pinyin` (singular) makes
		// loadCharacter read an undefined lib table and the game will not boot.
		const patched = name === 'index.js' ? repairPackKeys(given) : { text: given, fixes: [] };
		const reason = inspectFile(name, patched.text, form);
		if (reason !== null) {
			rejected.push({ name, reason });
			continue;
		}
		accepted[name] = normalizeFile(patched.text);
		for (const fix of patched.fixes) fixes.push(fix);
	}
	const warnings = [];
	if (fixes.length > 0) warnings.push(`index.js 的键名已按引擎要求改正：${fixes.join('；')}`);
	if (accepted['translate.js'] !== undefined) {
		const patched = ensureGroupLine(accepted['translate.js'], form);
		accepted['translate.js'] = patched.text;
		if (patched.added) warnings.push('translate.js 缺少分组名，已补上。');
	}
	if (accepted['skill.js'] === undefined && !partial) {
		const why = (rejected.find((item) => item.name === 'skill.js') ?? {}).reason ?? 'skill.js 缺失';
		return { files: accepted, notes: [], warnings, rejected, fatal: `skill.js 不可用：${why}` };
	}
	if (partial && Object.keys(accepted).length === 0) {
		const why = rejected.map((item) => `${item.name}:${item.reason}`).join('；') || '没有文件';
		return { files: accepted, notes: [], warnings, rejected, fatal: `这一轮没有任何文件可用（${why}）` };
	}
	return {
		files: accepted,
		notes: Array.isArray(value.notes) ? value.notes.map((note) => String(note)).slice(0, 20) : [],
		warnings: [...(Array.isArray(value.warnings) ? value.warnings.map((note) => String(note)).slice(0, 20) : []), ...warnings],
		rejected,
		fatal: null,
	};
}

/**
 * Write one pack with the model, falling back to the templates.
 *
 * An `override` prompt is the optimization path: there the pack already exists,
 * so a failed model call must report the failure instead of rewriting it from a
 * template.
 * @returns `{ files, notes, warnings, generator, usage }`
 */
async function generateFiles(ctx, form, matches, snippets, signal, route, override, preferences = {}) {
	const template = synthesizeFiles(form);
	const llm = ctx.get('llm');
	const optimizing = override !== null && override !== undefined;
	if (route === null || route === undefined || typeof llm?.stream !== 'function') {
		if (optimizing) throw new ForgeError('优化需要可用的模型，当前没有检测到可用的模型路由');
		return { ...template, generator: 'template', usage: null, warnings: [...template.warnings, '当前没有可用的默认模型，已用内置模板生成。'] };
	}
	const system = optimizing ? override.system : CONVENTIONS;
	// The route's own declared maximum is the default: asking for less is what
	// truncates a long answer halfway through.
	let budget = await outputBudget(llm, route);
	let lastError = null;
	const reasons = [];
	let lastReply = '';
	// A truncated or empty reply means the prompt was too heavy for this route;
	// the retry sends fewer examples, compressed files and asks for bare JSON.
	let compact = preferences.compress === true;
	// One retry is reserved for "you copied the example" — the reference library
	// teaches structure, not the answer.
	let copyNote = '';
	for (let attempt = 0; attempt < CALL_ATTEMPTS; attempt += 1) {
		const base = optimizing
			? typeof override.user === 'function'
				? override.user(compact, attempt)
				: compact
					? `${override.user}\n\n再次强调：只输出一个 JSON 对象，不要解释、不要思考过程。`
					: override.user
			: buildPrompt(
					form,
					compact ? matches.slice(0, 2) : matches,
					compact ? snippets.slice(0, 3) : snippets,
					compact,
					preferences.pitfalls ?? [],
				);
		const user = copyNote === '' ? base : `${base}\n\n## 上一轮被打回的原因\n${copyNote}`;
		try {
			const reply = await streamOnce(llm, route, { system, user, signal, maxTokens: budget.tokens, onReasoning: preferences.think });
			lastReply = reply.text;
			const parsed = parseModelReply(reply.text);
			const accepted = acceptModelFiles(parsed.value, form, { partial: optimizing });
			if (accepted.fatal !== null) {
				const detail = accepted.rejected.map((item) => `${item.name}:${item.reason}`).join('；');
				reasons.push(`解析方式 ${parsed.mode ?? '无'}，${accepted.fatal}${detail === '' ? '' : `（${detail}）`}`);
				lastError = new ForgeError(`模型输出无法通过校验（${accepted.fatal}）`);
				continue;
			}
			const merged = {};
			for (const name of PACK_FILES) {
				if (accepted.files[name] !== undefined) merged[name] = accepted.files[name];
				// Optimizing keeps the files the model did not return from the
				// previous version. Filling them from the template silently
				// replaced working skills with stubs, so a round that only fixed
				// the display name wiped the implementation.
				else if (!optimizing) merged[name] = template.files[name];
			}
			const smells = smellWarnings(merged['skill.js'] ?? '');
			const warnings = [...accepted.warnings, ...smells, ...(optimizing ? [] : template.warnings)];
			for (const item of accepted.rejected) {
				if (item.reason === '没有给出' && optimizing) {
					warnings.push(`这一轮没给 ${item.name}，沿用上一版`);
					continue;
				}
				warnings.push(`模型给出的 ${item.name} 不可用（${item.reason}），已用模板补齐。`);
			}
			// Reference examples are teaching material: an implementation that is a
			// verbatim copy of a *different* skill is rejected once and re-asked.
			const copied = optimizing ? [] : copiedSkills(merged['skill.js'], form, matches);
			if (copied.length > 0 && copyNote === '' && attempt < CALL_ATTEMPTS - 1) {
				copyNote = `这些技能几乎照抄了参考范例：${copied.join('、')}。范例只用来学结构和 API，请按技能描述重新实现；只有效果完全一致或只差数值时才可沿用。`;
				reasons.push(`与范例过于相似：${copied.join('、')}`);
				continue;
			}
			if (copied.length > 0) {
				warnings.push(`以下技能仍与参考范例高度相似，建议手动确认是否照抄：${copied.join('、')}`);
			}
			return {
				files: merged,
				notes: accepted.notes,
				warnings,
				generator: 'ai',
				usage: reply.usage,
			};
		} catch (error) {
			lastError = error;
			// A route that rejects the declared maximum falls back to the plugin's
			// own budget instead of failing the whole run.
			const refused = /max.?tokens|INVALID|BAD_REQUEST|UNSUPPORTED|TOO_LARGE/i.test(`${error?.code ?? ''} ${error?.message ?? ''}`);
			if (refused && budget.tokens > GENERATE_MAX_TOKENS) {
				reasons.push(`输出上限 ${budget.tokens} 被这条路由拒绝，改成 ${GENERATE_MAX_TOKENS} 重试`);
				budget = { tokens: GENERATE_MAX_TOKENS, source: 'fallback' };
				outputBudgetCache.set(`${route.provider}\u0000${route.model}`, budget);
				continue;
			}
			if (error?.retryShrink === true) compact = true;
			if (error?.fatal === true) break;
			reasons.push(attemptDescription(error));
			await delay(1200 * (attempt + 1));
		}
	}
	const detail = reasons.length === 0 ? '' : `：${reasons.slice(-3).join('；')}`;
	const dump = lastReply === '' ? '' : saveRejectedReply(lastReply);
	ctx.logger?.warn('dsh-noname: model output rejected%s%s', detail, dump === '' ? '' : ` (saved to ${dump})`);
	if (optimizing) {
		const truncated = lastError?.code === 'MAX_TOKENS';
		const hint = truncated
			? `；这次是输出上限不够（模型在写完全部代码前就被截断）：勾上「压缩上下文」再试一次，或者把这一轮要修的点写具体些——现在只会要求模型输出改动过的文件${process.env.DSH_NONAME_MAX_TOKENS ? '' : '；如果这条路由允许更长输出，也可以用 DSH_NONAME_MAX_TOKENS 调高上限'}`
			: '';
		throw new ForgeError(`模型没有给出可用的优化结果（${lastError?.message ?? '未知原因'}）${hint}`);
	}
	return {
		...template,
		generator: 'template',
		usage: null,
		warnings: [
			...template.warnings,
			`模型生成失败（${lastError?.message ?? '未知原因'}），已用内置模板生成。${detail}${
				dump === '' ? '' : `原始回复已保存到 ${dump}，可据此排查。`
			}`,
		],
	};
}

/* -------------------------------------------------------------------------- */
/* Pack registry and in-place installation                                    */
/* -------------------------------------------------------------------------- */

/** @returns the index of the `{` of the object a module exports, or -1. */
function findExportedObject(text) {
	const direct = /export\s+default\s*\{/.exec(text);
	if (direct !== null) return direct.index + direct[0].length - 1;
	const named = /export\s+default\s+([A-Za-z_$][\w$]*)\s*;/.exec(text);
	if (named !== null) {
		const pattern = new RegExp(`(?:const|let|var)\\s+${named[1]}\\s*=\\s*\\{`);
		const found = pattern.exec(text);
		if (found !== null) return found.index + found[0].length - 1;
	}
	const fallback = /(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*\{/.exec(text);
	return fallback === null ? -1 : fallback.index + fallback[0].length - 1;
}

/** @returns the index of the `}` matching the `{` at `start`, or -1. */
function matchingBrace(text, start) {
	let depth = 0;
	let mode = 'code';
	for (let index = start; index < text.length; index += 1) {
		const char = text[index];
		if (mode === 'code') {
			if (char === '/' && text[index + 1] === '/') {
				mode = 'line';
				index += 1;
				continue;
			}
			if (char === '/' && text[index + 1] === '*') {
				mode = 'block';
				index += 1;
				continue;
			}
			if (char === '"' || char === "'" || char === '`') {
				mode = char;
				continue;
			}
			if (char === '{') depth += 1;
			else if (char === '}') {
				depth -= 1;
				if (depth === 0) return index;
			}
			continue;
		}
		if (mode === 'line') {
			if (char === '\n') mode = 'code';
			continue;
		}
		if (mode === 'block') {
			if (char === '*' && text[index + 1] === '/') {
				mode = 'code';
				index += 1;
			}
			continue;
		}
		if (char === '\\') {
			index += 1;
			continue;
		}
		if (char === mode) mode = 'code';
	}
	return -1;
}

/** @returns the indentation the file already uses for object entries. */
function entryIndent(text) {
	// Built bundles use two spaces, source packs use tabs.
	const sample = /\n([ \t]+)[A-Za-z_$'"][^\n]*?:\s/.exec(text);
	return sample === null ? '\t' : sample[1];
}

/** @returns the `{` … `}` range of a `const NAME = {` object, or null. */
function findConstObject(text, name) {
	const source = String(text ?? '');
	const pattern = new RegExp(`(?:^|\\n)[ \\t]*(?:const|let|var)\\s+${name}\\s*=\\s*\\{`);
	const found = pattern.exec(source);
	if (found === null) return null;
	const start = found.index + found[0].length - 1;
	const end = matchingBrace(source, start);
	return end === -1 ? null : { start, end };
}

/** @returns the entries of an object body, split on its top-level commas. */
function splitObjectEntries(inner) {
	const chunks = [];
	let depth = 0;
	let quote = null;
	let current = '';
	for (let index = 0; index < inner.length; index += 1) {
		const char = inner[index];
		current += char;
		if (quote !== null) {
			if (char === '\\') {
				index += 1;
				current += inner[index] ?? '';
				continue;
			}
			if (char === quote) quote = null;
			continue;
		}
		if (char === '"' || char === "'" || char === '`') {
			quote = char;
			continue;
		}
		if (char === '{' || char === '[' || char === '(') {
			depth += 1;
			continue;
		}
		if (char === '}' || char === ']' || char === ')') {
			depth -= 1;
			continue;
		}
		if (depth === 0 && char === ',') {
			chunks.push(current);
			current = '';
		}
	}
	if (current.trim() !== '') chunks.push(current);
	return chunks;
}

/** Splice one block of entries into the object body at `range`. */
function addAtRange(text, range, block, indent) {
	const lines = String(block ?? '').split('\n').filter((line) => line.trim() !== '');
	if (lines.length === 0) throw new ForgeError('没有可追加的内容');
	// The block comes from a generated file that is already indented one
	// level, so strip its common indent before re-indenting for this file.
	const common = Math.min(...lines.map((line) => (/^\s*/.exec(line) ?? [''])[0].length));
	const body = lines.map((line) => `${indent}${line.slice(common)}`).join('\n');
	const headRaw = text.slice(0, range.end);
	const tail = text.slice(range.end);
	// The previous last entry must be followed by a comma, or the splice is
	// invalid. It can end with `}` (an object), `"` (a string), a digit or `]`,
	// so the check is on the last significant character, not on `}` alone.
	const trimmed = headRaw.replace(/[ \t\r\n]+$/, '');
	const lastChar = trimmed.slice(-1);
	const needsComma = lastChar !== '' && lastChar !== '{' && lastChar !== ',';
	const head = needsComma ? `${trimmed},${headRaw.slice(trimmed.length)}` : headRaw;
	const open = head.endsWith('\n') ? head : `${head}\n`;
	return `${open}${body}\n${tail}`;
}

/** Drop the entries with these keys from the object body at `range`. */
function removeAtRange(text, range, keys) {
	const wanted = new Set((keys ?? []).filter((key) => typeof key === 'string' && key !== ''));
	if (wanted.size === 0) return { text, removed: [] };
	const inner = text.slice(range.start + 1, range.end);
	const removed = [];
	const kept = [];
	for (const chunk of splitObjectEntries(inner)) {
		const key = entryKey(chunk);
		if (key !== '' && wanted.has(key)) {
			removed.push(key);
			continue;
		}
		kept.push(chunk.replace(/^[\s,]+/, '').replace(/[\s,]+$/, ''));
	}
	if (removed.length === 0) return { text, removed: [] };
	const indent = entryIndent(text);
	const body = kept
		.filter((chunk) => chunk !== '')
		.map((chunk) => `${indent}${chunk}`)
		.join(',\n');
	const next = `${text.slice(0, range.start + 1)}${body === '' ? '' : `\n${body}\n`}${text.slice(range.end)}`;
	return { text: next, removed };
}

/**
 * Add entries to the object one module exports.
 *
 * Existing packs are plain source files, so the only safe way to add a general
 * to one is to splice entries into those objects and verify the result still
 * parses.
 * @returns the patched text.
 */
function addObjectEntries(text, block, indent) {
	const start = findExportedObject(text);
	if (start === -1) throw new ForgeError('这个文件里找不到导出的对象，无法追加');
	const end = matchingBrace(text, start);
	if (end === -1) throw new ForgeError('这个文件的括号不配对，无法追加');
	return addAtRange(text, { start, end }, block, indent);
}

/**
 * Put one character into the pack's sort group.
 *
 * A general that is not listed in `characterSort` never shows up in the game's
 * character list, even though it is in `lib.character`, so an install has to
 * touch `sort.js` as well.
 * @returns one step line per repaired file.
 */
function ensureSortEntry(dir, pack, characterId, characterName, backupDir) {
	const file = join(dir, 'sort.js');
	if (characterId === '' || !isFile(file)) return [];
	const text = readFileSync(file, 'utf8');
	if (text.includes(`"${characterId}"`) || text.includes(`'${characterId}'`)) return [];
	const start = findExportedObject(text);
	if (start === -1) return [];
	const end = matchingBrace(text, start);
	if (end === -1) return [];
	const body = text.slice(start, end);
	const groupKey = `${pack}_default`;
	let next = '';
	if (new RegExp(`\\b${groupKey}\\s*:\\s*\\[`).test(body)) {
		next = text.replace(new RegExp(`(\\b${groupKey}\\s*:\\s*\\[)([^\\]]*)(\\])`), (whole, open, inner, close) => {
			const items = inner.replace(/[\s,]+$/, '');
			return `${open}${items === '' ? '' : `${items}, `}"${characterId}"${close}`;
		});
	} else if (/characterSort\s*=\s*\{/.test(text)) {
		next = addObjectEntries(text, `\t${groupKey}: ["${characterId}"],`, entryIndent(text));
	}
	if (next === '' || next === text) return [];
	// The group needs a display name, or the list shows the raw key.
	if (!new RegExp(`\\b${groupKey}\\s*:`).test(text.slice(text.indexOf('characterSortTranslate')))) {
		next = next.replace(/(const\s+characterSortTranslate\s*=\s*\{)/, `$1\n\t${groupKey}: ${JSON.stringify(characterName || pack)},`);
	}
	if (!balances(next) || !parsesAsModule(next)) return [];
	if (backupDir !== '') {
		mkdirSync(backupDir, { recursive: true });
		writeFileSync(join(backupDir, 'sort.js'), text, 'utf8');
	}
	writeFileSync(file, next, 'utf8');
	return [`已把 ${characterId} 加进 character/${pack}/sort.js 的 ${groupKey} 组`];
}

/** @returns the key an object-literal entry starts with, or '' when it has none. */
function entryKey(chunk) {
	// An entry may be preceded by its own comment lines, which belong to it.
	let text = String(chunk ?? '');
	for (;;) {
		const before = text;
		text = text.replace(/^\s+/, '');
		text = text.replace(/^\/\/[^\n]*\n?/, '');
		text = text.replace(/^\/\*[\s\S]*?\*\//, '');
		if (text === before) break;
	}
	const match = /^(?:["'`])?([^"'`:\s,()[\]]+)(?:["'`])?\s*[:,]/.exec(text);
	return match === null ? '' : match[1];
}

/**
 * Drop whole entries from the object one module exports.
 *
 * Overwriting an installed general has to remove the previous character,
 * skills, texts and pinyin first: appending a second entry for the same id
 * would duplicate it instead of replacing it.
 * @returns the patched text plus the keys that were actually removed.
 */
function removeObjectEntries(text, keys) {
	const start = findExportedObject(text);
	if (start === -1) return { text, removed: [] };
	const end = matchingBrace(text, start);
	if (end === -1) return { text, removed: [] };
	return removeAtRange(text, { start, end }, keys);
}

/** @returns the display names of the packs the checkout registers. */
function registeredPackTitles(nonameRoot) {
	const file = join(nonameRoot, 'apps', 'core', 'game', 'package.js');
	const titles = {};
	if (!isFile(file)) return titles;
	const text = readFileSync(file, 'utf8');
	const block = /character:\s*\{([\s\S]*?)\n\t\}/.exec(text);
	if (block === null) return titles;
	for (const match of block[1].matchAll(/([A-Za-z0-9_$]+):\s*"([^"]*)"/g)) titles[match[1]] = match[2];
	return titles;
}

/** @returns every character pack the checkout ships, newest marker included. */
function listPacks(nonameRoot) {
	const base = join(nonameRoot, 'apps', 'core', 'character');
	if (!existsSync(base)) return [];
	const titles = registeredPackTitles(nonameRoot);
	const packs = [];
	for (const entry of readdirSync(base, { withFileTypes: true })) {
		if (!entry.isDirectory()) continue;
		const dir = join(base, entry.name);
		const characterFile = join(dir, 'character.js');
		if (!isFile(characterFile)) continue;
		let count = 0;
		let characters = '';
		try {
			characters = readFileSync(characterFile, 'utf8');
			count = (characters.match(/^\t[A-Za-z0-9_$'"]+[^\n]*?:\s*\{/gm) ?? []).length;
		} catch {
			count = 0;
		}
		packs.push({
			id: entry.name,
			title: titles[entry.name] ?? entry.name,
			count,
			// Packs this plugin wrote carry a marker, so they can be overwritten.
			generated: isFile(join(dir, '_dsh-noname.json')),
		});
	}
	packs.sort((left, right) => left.id.localeCompare(right.id));
	return packs;
}

/**
 * Make sure a character entry attaches every skill the record ships.
 *
 * A skill file that defines the skill while the character entry never lists it
 * produces a general with an invisible skill, so the missing ids are appended
 * to the entry's `skills` array here.
 * @returns the entry text with a complete skill list.
 */
function attachSkills(characterBody, skillIds) {
	if (characterBody === '' || skillIds.length === 0) return characterBody;
	const match = /skills\s*:\s*\[([^\]]*)\]/.exec(characterBody);
	if (match === null) return characterBody;
	const listed = new Set(
		match[1]
			.split(',')
			.map((part) => part.trim().replace(/^["'`]|["'`]$/g, ''))
			.filter((part) => part !== ''),
	);
	const missing = skillIds.filter((id) => !listed.has(id));
	if (missing.length === 0) return characterBody;
	const added = missing.map((id) => `"${id}"`).join(', ');
	const existing = match[1].replace(/[\s,]+$/, '');
	const inner = existing === '' ? added : `${existing}, ${added}`;
	return `${characterBody.slice(0, match.index)}skills: [${inner}]${characterBody.slice(match.index + match[0].length)}`;
}

/** @returns the character table entries of one generated record's files. */
function recordEntries(record, files) {
	const characterSource = files['character.js'] ?? '';
	const start = findExportedObject(characterSource);
	const end = start === -1 ? -1 : matchingBrace(characterSource, start);
	if (start === -1 || end === -1) throw new ForgeError('记录的 character.js 无法解析，不能追加到现有包');
	const body = characterSource.slice(start + 1, end).replace(/^[ \t]*\r?\n/, '').replace(/\s+$/, '');
	if (body === '') throw new ForgeError('记录的 character.js 是空的');
	const skills = [];
	for (const id of record.ids?.skills ?? []) {
		const block = extractTopLevelEntry(files['skill.js'] ?? '', id);
		if (block === null) throw new ForgeError(`skill.js 里找不到技能 ${id}`);
		skills.push(block);
	}
	const translateLines = [];
	const translateSource = files['translate.js'] ?? '';
	const tStart = findExportedObject(translateSource);
	const tEnd = tStart === -1 ? -1 : matchingBrace(translateSource, tStart);
	if (tStart !== -1 && tEnd !== -1) {
		for (const line of translateSource.slice(tStart + 1, tEnd).split('\n')) {
			const trimmed = line.trim();
			if (trimmed === '') continue;
			// The pack name key would clash with the host pack's own key.
			if (trimmed.startsWith(`${record.ids?.pack}:`)) continue;
			// 分组名（<包名>_default）是「每个包一个」的，记录自己那一份绝不能追加：
			// 张辽的记录写「张辽组」、刘谌的记录写「刘谌组」，两个都拼进同一个包
			// 就变成重复 key，后一个把前一个覆盖掉，玩家看到的分组名就乱了。
			if (new RegExp(`^['"]?${record.ids?.pack}_default['"]?\\s*:`).test(trimmed)) continue;
			// Every line must end with a comma: the last entry of a generated
			// file does not, and a multi-line splice would then be invalid.
			translateLines.push(trimmed.endsWith(',') ? trimmed : `${trimmed},`);
		}
	}
	const pinyinSource = files['pinyin.js'] ?? '';
	const pStart = findExportedObject(pinyinSource);
	const pEnd = pStart === -1 ? -1 : matchingBrace(pinyinSource, pStart);
	const pinyinLines = [];
	if (pStart !== -1 && pEnd !== -1) {
		for (const line of pinyinSource.slice(pStart + 1, pEnd).split('\n')) {
			const trimmed = line.trim();
			if (trimmed === '') continue;
			pinyinLines.push(trimmed.endsWith(',') ? trimmed : `${trimmed},`);
		}
	}
	// `ids.skills` is the full list the record replaces; `ids.owned` (when present)
	// is what the character actually starts with — derivations like 狂澜 are
	// granted later and must not be attached at character creation.
	const owned = Array.isArray(record.ids?.owned) ? record.ids.owned : record.ids?.skills ?? [];
	return { characterBody: attachSkills(body, owned), skills, translateLines, pinyinLines };
}

/**
 * Check that a module still parses after a splice.
 *
 * Balanced braces are not enough: a missing comma between entries is balanced
 * and still fatal, so the stripped body is compiled here.
 * @returns true when the source compiles.
 */
function parsesAsModule(text) {
	const stripped = String(text ?? '')
		.replace(/^\s*import\s[\s\S]*?\sfrom\s*["'][^"']+["'];?[ \t]*$/gm, '')
		.replace(/^\s*export\s+default\s+/m, 'module.exports = ')
		.replace(/^\s*export\s+(const|let|var|function|class)\s+/gm, '$1 ')
		.replace(/^\s*export\s*\{[^}]*\};?[ \t]*$/gm, '');
	try {
		new Function('module', 'exports', stripped);
		return true;
	} catch {
		return false;
	}
}

/**
 * Normalize one extracted entry so several of them can sit side by side.
 * @returns the entry text with a trailing comma.
 */
function asEntry(text) {
	const trimmed = String(text ?? '').replace(/\s+$/, '');
	if (trimmed === '') return '';
	return trimmed.endsWith(',') ? trimmed : `${trimmed},`;
}

/**
 * Fill in the entries an installed pack needs to show up correctly.
 *
 * A newer model reply sometimes omits the character name in translate.js or
 * leaves `"name": []` in pinyin.js; both are harmless for the parser but the
 * general then renders as a bare id and cannot be found by pinyin search.
 * @returns one step line per repaired file.
 */
function completeGeneratedPack(dir, record, backupDir) {
	const form = record.form ?? {};
	const characterId = String(record.ids?.character ?? form.characterId ?? '');
	const name = String(form.name ?? record.name ?? '');
	const steps = [];
	const save = (fileName, next, before) => {
		if (backupDir !== '') {
			mkdirSync(backupDir, { recursive: true });
			writeFileSync(join(backupDir, fileName), before, 'utf8');
		}
		writeFileSync(join(dir, fileName), next, 'utf8');
	};
	const hasKey = (text, key) => new RegExp(`(?<![\\w$])['"\`]?${key}['"\`]?\\s*:`).test(text);
	if (characterId !== '' && name !== '') {
		const file = join(dir, 'translate.js');
		if (isFile(file)) {
			const text = readFileSync(file, 'utf8');
			if (!hasKey(text, characterId)) {
				// 补显示名时也要带上前缀，否则游戏里只显示「刘谌」而不是「界刘谌」。
				const displayName = form.prefix === '' ? name : `${form.prefix}${name}`;
				const line = `\t${characterId}: ${JSON.stringify(displayName)},`;
				const next = addObjectEntries(text, line, entryIndent(text));
				if (balances(next) && parsesAsModule(next)) {
					save('translate.js', next, text);
					steps.push(`translate.js 补上了武将名 ${characterId}（含前缀「${form.prefix}」，缺了会显示裸 id）`);
				}
				if (form.prefix !== '' && !hasKey(text, `${characterId}_prefix`)) {
					const after = readFileSync(file, 'utf8');
					const prefixLine = `\t${characterId}_prefix: ${JSON.stringify(form.prefix)},`;
					const patched = addObjectEntries(after, prefixLine, entryIndent(after));
					if (balances(patched) && parsesAsModule(patched)) {
						save('translate.js', patched, after);
						steps.push(`translate.js 补上了 ${characterId}_prefix（游戏自带该前缀时用图标，否则显示单字）`);
					}
				}
			}
		}
	}
	if (name !== '') {
		const file = join(dir, 'pinyin.js');
		const tokens = Array.isArray(form.pinyin) ? form.pinyin.map((part) => String(part ?? '')).filter((part) => part !== '') : [];
		if (isFile(file) && tokens.length > 0) {
			const text = readFileSync(file, 'utf8');
			const empty = new RegExp(`(['"\`]${name}['"\`]?\\s*:\\s*)\\[\\s*\\]`).exec(text);
			if (empty !== null) {
				const next = text.replace(empty[0], `${empty[1]}[${tokens.map((part) => `"${part}"`).join(', ')}]`);
				if (balances(next) && parsesAsModule(next)) {
					save('pinyin.js', next, text);
					steps.push(`pinyin.js 补上了「${name}」的读音`);
				}
			} else if (!hasKey(text, name)) {
				const line = `\t${JSON.stringify(name)}: [${tokens.map((part) => `"${part}"`).join(', ')}],`;
				const next = addObjectEntries(text, line, entryIndent(text));
				if (balances(next) && parsesAsModule(next)) {
					save('pinyin.js', next, text);
					steps.push(`pinyin.js 补上了「${name}」`);
				}
			}
		}
	}
	return steps;
}

/**
 *
 * Every touched file is backed up first and re-parsed afterwards; a file that
 * no longer balances is restored, so a bad splice can never leave a broken pack.
 * @returns `{ steps, backupDir }`.
 */
function appendToExistingPack(nonameRoot, packId, record, files, logger, options = {}) {
	const dir = join(nonameRoot, 'apps', 'core', 'character', packId);
	if (!existsSync(dir)) throw new ForgeError(`包里没有 ${packId} 这个目录`);
	const overwrite = options.overwrite === true;
	const entries = recordEntries(record, files);
	const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
	const backupDir = join(dataDir(), 'backups', `${stamp}-${packId}${overwrite ? '-overwrite' : ''}`);
	const steps = [];
	const touched = [];
	const write = (name, next, verb) => {
		const file = join(dir, name);
		const before = readFileSync(file, 'utf8');
		mkdirSync(backupDir, { recursive: true });
		writeFileSync(join(backupDir, name), before, 'utf8');
		writeFileSync(file, next, 'utf8');
		touched.push({ name, before });
		steps.push(`${verb} character/${packId}/${name}`);
	};
	// Overwrite first drops the entries this record ships, then appends the new
	// ones, so the pack keeps exactly one entry per id.
	const mergeEntries = (before, sourceText, keys, block) => {
		const stripped = overwrite ? removeObjectEntries(sourceText, keys).text : sourceText;
		return addObjectEntries(stripped, block, entryIndent(before));
	};
	const characterFile = join(dir, 'character.js');
	const characterText = readFileSync(characterFile, 'utf8');
	const characterId = String(record.ids?.character ?? '');
	// 先把所有会失败的检查全部做完，再动手写文件。
	// 旧顺序是先写 character.js 才发现技能 id 撞车，抛错后没有回滚，
	// 结果角色被登记进包里、技能却不存在 —— 游戏里那个武将是坏的。
	const skillFile = join(dir, 'skill.js');
	const skillIds = (record.ids?.skills ?? []).map(String).filter((id) => id !== '');
	if (!overwrite && characterText.includes(`${characterId}:`)) throw new ForgeError(`包里已经有 ${characterId}，先删掉旧的再装`);
	if (entries.skills.length > 0) {
		if (!isFile(skillFile)) throw new ForgeError(`包里没有 skill.js，无法追加技能`);
		if (!overwrite) {
			const existing = readFileSync(skillFile, 'utf8');
			const clashes = skillIds.filter((id) => existing.includes(`${id}:`));
			if (clashes.length > 0) {
				throw new ForgeError(
					`包里已经有技能 ${clashes.join('、')}，先删掉旧的再装（若是别的武将占了同 id，说明双方技能 id 撞车了）`,
				);
			}
		}
	}
	write(
		'character.js',
		mergeEntries(characterText, characterText, [characterId], asEntry(entries.characterBody)),
		overwrite ? '已覆盖到' : '已追加到',
	);
	if (entries.skills.length > 0) {
		const skillText = readFileSync(skillFile, 'utf8');
		const skillBlock = entries.skills.map(asEntry).filter((item) => item !== '').join('\n');
		write('skill.js', mergeEntries(skillText, skillText, skillIds, skillBlock), overwrite ? '已覆盖到' : '已追加到');
	}
	const translateFile = join(dir, 'translate.js');
	if (isFile(translateFile) && entries.translateLines.length > 0) {
		const translateText = readFileSync(translateFile, 'utf8');
		// 已有的 key 一律先删再写：追加模式下重复 key 会静默覆盖，
		// 这是「同一个包装第二个武将就把分组名/文案搞乱」的根源。
		const translateKeys = entries.translateLines.map(entryKey).filter((key) => key !== '');
		const stripped = removeObjectEntries(translateText, translateKeys).text;
		write('translate.js', addObjectEntries(stripped, entries.translateLines.join('\n'), entryIndent(translateText)), overwrite ? '已覆盖到' : '已追加到');
	}
	const pinyinFile = join(dir, 'pinyin.js');
	if (isFile(pinyinFile) && entries.pinyinLines.length > 0) {
		const pinyinText = readFileSync(pinyinFile, 'utf8');
		// 拼音同理：同名 key 只保留一份。
		const pinyinKeys = entries.pinyinLines.map(entryKey).filter((key) => key !== '');
		const stripped = removeObjectEntries(pinyinText, pinyinKeys).text;
		write('pinyin.js', addObjectEntries(stripped, entries.pinyinLines.join('\n'), entryIndent(pinyinText)), overwrite ? '已覆盖到' : '已追加到');
	}
	// A pack whose index.js returns `pinyin` (singular) never boots, because
	// loadCharacter walks the returned keys and reads an undefined lib table.
	const indexFile = join(dir, 'index.js');
	if (isFile(indexFile)) {
		const indexText = readFileSync(indexFile, 'utf8');
		const repaired = repairPackKeys(indexText);
		if (repaired.text !== indexText) {
			if (balances(repaired.text) && parsesAsModule(repaired.text)) {
				write('index.js', repaired.text);
				steps.push(`已把 character/${packId}/index.js 的键名改成引擎要求（${repaired.fixes.join('；')}）`);
			} else {
				logger?.warn('dsh-noname: could not repair index.js keys of pack %s', packId);
			}
		}
	}
	// Verify every patched file still compiles; restore the originals on failure.
	for (const item of touched) {
		const next = readFileSync(join(dir, item.name), 'utf8');
		if (balances(next) && parsesAsModule(next)) continue;
		for (const restore of touched) writeFileSync(join(dir, restore.name), restore.before, 'utf8');
		throw new ForgeError(`${item.name} 追加后无法编译（可能少了逗号），已还原全部改动`);
	}
	logger?.warn('dsh-noname: appended %s to pack %s (backup %s)', record.id, packId, backupDir);
	return { steps, backupDir };
}

/**
 * Mirror one installed general into the bundle the game really loads.
 *
 * A built checkout serves `dist/`, not `apps/core`, so a general spliced into
 * the source pack alone never shows up in the game: the 武将 list simply does
 * not contain it. The built bundles keep the same
 * `const characters / skills / translates / pinyins` tables, so the very same
 * entries are spliced into `dist/character/<pack>.js` here, with a backup and a
 * parse check; a bundle that would no longer compile is left untouched.
 * @param record - the record being installed.
 * @param files - the record's own file contents.
 * @returns `{ steps, synced }`.
 */
function syncDistBundle(nonameRoot, packId, record, files, logger, options = {}) {
	const file = join(nonameRoot, 'dist', 'character', `${packId}.js`);
	const steps = [];
	if (!isFile(file)) {
		steps.push(`没有 dist/character/${packId}.js，跳过构建产物同步（开发模式或还没构建过）`);
		return { steps, synced: false };
	}
	const entries = recordEntries(record, files);
	const characterId = String(record.ids?.character ?? '');
	const general = String(record.form?.name ?? record.name ?? '');
	const overwrite = options.overwrite === true;
	const translateLines = entries.translateLines.slice();
	// A generated file may omit the id → name line; the same gap would render the
	// general as a bare id in the built game as well.
	if (characterId !== '' && general !== '' && !translateLines.some((line) => entryKey(line) === characterId)) {
		translateLines.push(`${characterId}: ${JSON.stringify(general)},`);
	}
	const pinyinLines = entries.pinyinLines.slice();
	const tokens = Array.isArray(record.form?.pinyin) ? record.form.pinyin.map((part) => String(part ?? '')).filter((part) => part !== '') : [];
	if (general !== '' && tokens.length > 0 && !pinyinLines.some((line) => entryKey(line) === general)) {
		pinyinLines.push(`${JSON.stringify(general)}: [${tokens.map((part) => `"${part}"`).join(', ')}],`);
	}
	const keysOf = (lines) => lines.map((line) => entryKey(line)).filter((key) => key !== '');
	const plan = [
		{ table: 'characters', block: asEntry(entries.characterBody), keys: [characterId] },
		{
			table: 'skills',
			block: entries.skills.map(asEntry).filter((item) => item !== '').join('\n'),
			keys: (record.ids?.skills ?? []).map(String).filter((id) => id !== ''),
		},
		{ table: 'translates', block: translateLines.join('\n'), keys: keysOf(translateLines) },
		{ table: 'pinyins', block: pinyinLines.join('\n'), keys: keysOf(pinyinLines) },
	];
	const before = readFileSync(file, 'utf8');
	let text = before;
	for (const item of plan) {
		if (item.block === '') continue;
		if (findConstObject(text, item.table) === null) {
			steps.push(`dist/character/${packId}.js 里没有 ${item.table} 表，跳过这一项`);
			continue;
		}
		if (overwrite) {
			const range = findConstObject(text, item.table);
			if (range !== null) text = removeAtRange(text, range, item.keys).text;
		}
		const range = findConstObject(text, item.table);
		if (range === null) continue;
		try {
			text = addAtRange(text, range, item.block, entryIndent(text));
		} catch (error) {
			logger?.warn('dsh-noname: could not patch dist bundle %s (%s)', file, error?.message ?? error);
			return { steps: [...steps, `dist/character/${packId}.js 没能同步（${error?.message ?? error}）`], synced: false };
		}
	}
	if (text === before) return { steps, synced: false };
	if (!balances(text) || !parsesAsModule(text)) {
		return { steps: [...steps, `dist/character/${packId}.js 同步后无法解析，已保持原样；用启动器重建一次`], synced: false };
	}
	const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
	const backupDir = join(dataDir(), 'backups', `${stamp}-${packId}-dist`);
	mkdirSync(backupDir, { recursive: true });
	writeFileSync(join(backupDir, `${packId}.js`), before, 'utf8');
	writeFileSync(file, text, 'utf8');
	steps.push(`已同步构建产物 dist/character/${packId}.js（游戏加载的是 dist，不是 apps/core 源码）`);
	return { steps, synced: true };
}

/* -------------------------------------------------------------------------- */
/* Workspace and records                                                      */
/* -------------------------------------------------------------------------- */

/** @returns the plugin settings document. */
function loadSettings(logger) {
	const stored = readJson(join(dataDir(), 'settings.json'), logger);
	const value = stored !== null && typeof stored === 'object' ? stored : {};
	return {
		version: 1,
		workspace: typeof value.workspace === 'string' && value.workspace !== '' ? value.workspace : null,
		nonameRoot: typeof value.nonameRoot === 'string' && value.nonameRoot !== '' ? value.nonameRoot : DEFAULT_NONAME,
		model: isRoute(value.model) ? { provider: value.model.provider, model: value.model.model } : null,
	};
}

/** Persist the settings document. */
function saveSettings(settings) {
	writeJson(join(dataDir(), 'settings.json'), { version: 1, ...settings });
}

/** @returns the cumulative model usage counters. */
function loadUsage(logger) {
	const stored = readJson(join(dataDir(), 'usage.json'), logger);
	const value = stored !== null && typeof stored === 'object' ? stored : {};
	return {
		calls: Number(value.calls) || 0,
		inputTokens: Number(value.inputTokens) || 0,
		outputTokens: Number(value.outputTokens) || 0,
		cacheReadTokens: Number(value.cacheReadTokens) || 0,
		cacheWriteTokens: Number(value.cacheWriteTokens) || 0,
		lastUpdated: typeof value.lastUpdated === 'string' ? value.lastUpdated : '',
	};
}

/** Fold one model call's usage into the persisted counters. */
function addUsage(logger, usage) {
	if (usage === null || usage === undefined) return loadUsage(logger);
	const total = loadUsage(logger);
	const pick = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
	total.calls += 1;
	total.inputTokens += pick(usage.inputTokens);
	total.outputTokens += pick(usage.outputTokens);
	total.cacheReadTokens += pick(usage.cacheReadTokens);
	total.cacheWriteTokens += pick(usage.cacheWriteTokens);
	total.lastUpdated = new Date().toISOString();
	writeJson(join(dataDir(), 'usage.json'), total);
	return total;
}

/** @returns the cache hit rate of one usage document, in percent. */
function cacheHitRate(usage) {
	const input = Number(usage?.inputTokens) || 0;
	const read = Number(usage?.cacheReadTokens) || 0;
	if (input <= 0) return 0;
	return Math.min(100, Math.round((read / input) * 1000) / 10);
}

/**
 * Look for a Noname checkout near a folder the user picked.
 *
 * Layouts differ: some keep `noname/` right beside the workspace, others wrap it
 * in a project folder (`明月杀\noname`). One level of children is probed in both
 * the base and its parent; a checkout that already has a `dist/` build wins,
 * because that is the copy people actually run.
 * @returns `{ path, matches, candidates }`; `path` is '' when nothing was found.
 */
function detectNoname(base) {
	const looksLikeCheckout = (root) => isFile(join(root, 'apps', 'core', 'game', 'package.js'));
	const seen = new Set();
	const hits = [];
	const consider = (path) => {
		const full = resolve(path);
		if (seen.has(full)) return;
		seen.add(full);
		if (looksLikeCheckout(full)) hits.push(full);
	};
	const seed = typeof base === 'string' && base.trim() !== '' ? resolve(base) : process.cwd();
	// An explicit base is the whole search area: never fall back to the process
	// working directory, or a test run could adopt an unrelated real checkout.
	const bases = [seed, dirname(seed)];
	for (const root of bases) {
		consider(root);
		consider(join(root, 'noname'));
		let entries = [];
		try {
			entries = readdirSync(root, { withFileTypes: true });
		} catch {
			entries = [];
		}
		for (const entry of entries.slice(0, 200)) {
			if (!entry.isDirectory()) continue;
			const child = join(root, entry.name);
			consider(child);
			consider(join(child, 'noname'));
		}
	}
	hits.sort((left, right) => {
		const builtLeft = existsSync(join(left, 'dist')) ? 0 : 1;
		const builtRight = existsSync(join(right, 'dist')) ? 0 : 1;
		if (builtLeft !== builtRight) return builtLeft - builtRight;
		return left.length - right.length;
	});
	return { path: hits[0] ?? '', matches: hits, candidates: [...seen] };
}

/** Create the three workspace folders when missing. */
function ensureWorkspace(path) {
	if (typeof path !== 'string' || path.trim() === '') throw new ForgeError('工作区路径为空');
	const root = resolve(path);
	if (!existsSync(root)) mkdirSync(root, { recursive: true });
	if (!statSync(root).isDirectory()) throw new ForgeError('工作区路径不是文件夹');
	for (const folder of Object.values(FOLDERS)) mkdirSync(join(root, folder), { recursive: true });
	return root;
}

/** @returns the status folder path inside the workspace. */
function statusDir(workspace, status) {
	return join(workspace, FOLDERS[status] ?? FOLDERS.working);
}

/** @returns the directory of one record. */
function recordDir(workspace, status, id) {
	return join(statusDir(workspace, status), String(id));
}

/** @returns every record directory with its status. */
function scanRecords(workspace) {
	const out = [];
	if (workspace === null) return out;
	for (const status of Object.keys(FOLDERS)) {
		const dir = statusDir(workspace, status);
		let entries = [];
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			continue;
		}
		for (const entry of entries) {
			if (!entry.isDirectory()) continue;
			out.push({ id: entry.name, status, dir: join(dir, entry.name) });
		}
	}
	return out;
}

/** @returns the stored record document, or null. */
function readRecord(entry, logger) {
	const document = readJson(join(entry.dir, 'record.json'), logger);
	if (document === null || typeof document !== 'object') return null;
	return { ...document, id: entry.id, status: entry.status };
}

/** @returns the display version of one record; legacy records only stored a schema number. */
function displayVersion(record) {
	const raw = record?.version;
	if (typeof raw === 'string' && /^\d+\.\d+$/.test(raw)) return raw;
	return '1.0';
}

/** @returns the panel-facing view of one record. */
function recordMeta(record) {
	const portrait = isFile(join(record.__dir ?? '', 'portrait.png'));
	return {
		id: record.id,
		name: String(record.name ?? ''),
		title: String(record.title ?? ''),
		sex: String(record.sex ?? ''),
		sexCustom: String(record.sexCustom ?? ''),
		group: String(record.group ?? ''),
		hp: Number(record.hp) || 0,
		maxHp: Number(record.maxHp) || 0,
		hujia: Number(record.hujia) || 0,
		status: record.status,
		// The panel counts the skills the player sees; hidden mark holders that a
		// record ships (for example 策) are internal and should not inflate it.
		skillCount: Array.isArray(record.form?.skills)
			? record.form.skills.length
			: Array.isArray(record.ids?.skills)
				? record.ids.skills.length
				: 0,
		skills: formSkillNames(record),
		packId: String(record.ids?.pack ?? record.form?.packName ?? ''),
		charId: String(record.ids?.character ?? record.form?.characterId ?? ''),
		thinkingChars: String(record.thinking ?? '').length,
		portrait,
		generator: String(record.generator ?? 'template'),
		version: displayVersion(record),
		iteration: Number(record.iteration) || 0,
		parentId: record.parentId === null || record.parentId === undefined ? null : String(record.parentId),
		parentVersion: (() => {
			const raw = record.basedOnVersion;
			return typeof raw === 'string' && /^\d+\.\d+$/.test(raw) ? raw : null;
		})(),
		rootId: String(record.rootId ?? record.id ?? ''),
		createdAt: String(record.createdAt ?? ''),
		updatedAt: String(record.updatedAt ?? ''),
	};
}

/** @returns the display names of a record's skills. */
function formSkillNames(record) {
	const skills = record?.form?.skills;
	if (!Array.isArray(skills)) return [];
	return skills.map((skill) => String(skill?.name ?? '')).filter((name) => name !== '');
}

/** @returns every record, newest first, with its directory attached. */
function listRecords(workspace, logger) {
	const out = [];
	for (const entry of scanRecords(workspace)) {
		const record = readRecord(entry, logger);
		if (record === null) continue;
		record.__dir = entry.dir;
		out.push(record);
	}
	out.sort((left, right) => String(right.createdAt ?? '').localeCompare(String(left.createdAt ?? '')));
	return out;
}

/** @returns counts per status folder, keyed for the panel. */
function recordCounts(workspace, logger) {
	const counts = { working: 0, history: 0, favorites: 0 };
	for (const record of listRecords(workspace, logger)) {
		if (record.status === 'favorite') counts.favorites += 1;
		else if (counts[record.status] !== undefined) counts[record.status] += 1;
	}
	return counts;
}

/**
 * Delete the oldest history records beyond the limit.
 * @returns the names of the records that were removed.
 */
function pruneHistory(workspace, logger) {
	const list = listRecords(workspace, logger).filter((record) => record.status === 'history');
	const removed = [];
	const drop = (record) => {
		try {
			rmSync(record.__dir, { recursive: true, force: true });
			removed.push(`${String(record.name ?? record.id)} V${displayVersion(record)}`);
		} catch (error) {
			logger?.warn('dsh-noname: cannot prune %s (%s)', record.__dir, error?.message ?? error);
		}
	};
	// The 30-record cap counts first versions only: an iteration is the only way
	// back from a bad rewrite, so the cap must not quietly delete it.
	const roots = list.filter((record) => (Number(record.iteration) || 0) === 0);
	// One lineage keeps its newest versions up to this limit.
	const byLineage = new Map();
	for (const record of list.filter((item) => (Number(item.iteration) || 0) > 0)) {
		const key = String(record.rootId ?? record.id);
		if (!byLineage.has(key)) byLineage.set(key, []);
		byLineage.get(key).push(record);
	}
	for (const versions of byLineage.values()) for (const record of versions.slice(VERSION_LIMIT)) drop(record);
	let overflow = roots.length - HISTORY_LIMIT;
	if (overflow <= 0) return removed;
	// Roots that still own versions are evicted last: deleting one would orphan
	// the very versions that make a rollback possible.
	const oldestFirst = roots.slice().reverse();
	const lineageFree = oldestFirst.filter((record) => !byLineage.has(record.id));
	for (const record of lineageFree) {
		if (overflow <= 0) break;
		drop(record);
		overflow -= 1;
	}
	for (const record of oldestFirst) {
		if (overflow <= 0) break;
		if (!byLineage.has(record.id)) continue;
		// Only now does a whole lineage go, so the folder never holds orphans.
		for (const version of byLineage.get(record.id)) drop(version);
		drop(record);
		overflow -= 1;
	}
	return removed;
}

/** @returns the record with its status, or null. */
function findRecord(workspace, id, logger) {
	for (const record of listRecords(workspace, logger)) if (record.id === String(id)) return record;
	return null;
}

/**
 * Move one record to another status folder.
 *
 * Favoriting remembers where the record came from, so `restore` puts a draft
 * back into 制作中 instead of pushing it into the 30-record history.
 * @returns the moved record.
 */
function moveRecord(workspace, record, status, logger) {
	let target = status;
	if (status === 'restore') {
		const origin = record.origin;
		target = FOLDERS[origin] !== undefined && origin !== 'favorite' ? origin : 'history';
	}
	if (FOLDERS[target] === undefined || target === record.status) return record;
	const path = recordDir(workspace, target, record.id);
	mkdirSync(dirname(path), { recursive: true });
	if (existsSync(path)) rmSync(path, { recursive: true, force: true });
	renameSync(record.__dir, path);
	const next = { ...record, status: target, __dir: path, updatedAt: new Date().toISOString() };
	if (target === 'favorite' && record.status !== 'favorite') next.origin = record.status;
	if (target !== 'favorite') delete next.origin;
	writeJson(join(path, 'record.json'), stripRuntime(next));
	return next;
}

/** Remove the runtime-only fields before persisting. */
function stripRuntime(record) {
	const copy = { ...record };
	delete copy.__dir;
	return copy;
}

/** @returns the parsed data-url payload. */
function parseDataUrl(dataUrl) {
	const match = /^data:(image\/[a-z+]+);base64,(.+)$/i.exec(String(dataUrl ?? ''));
	if (match === null) throw new ForgeError('立绘不是合法 data URL');
	const buffer = Buffer.from(match[2], 'base64');
	if (buffer.length === 0) throw new ForgeError('立绘内容为空');
	if (buffer.length > PORTRAIT_LIMIT) throw new ForgeError('立绘超过 8 MB');
	return { mediaType: match[1], buffer };
}

/** @returns the PNG dimensions read from the IHDR chunk. */
function pngSize(buffer) {
	if (buffer.length < 24) return null;
	if (buffer[0] !== 0x89 || buffer[1] !== 0x50) return null;
	return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

/* -------------------------------------------------------------------------- */
/* Install into the Noname checkout                                           */
/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */
/* Route                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Register the panel route and the agent tools.
 * @param ctx - the plugin's scoped context.
 */
export function apply(ctx) {
	const settings = loadSettings(ctx.logger);
	let workspace = settings.workspace !== null && existsSync(settings.workspace) ? settings.workspace : null;
	if (workspace !== null) {
		try {
			workspace = ensureWorkspace(workspace);
		} catch (error) {
			ctx.logger?.warn('dsh-noname: workspace unusable (%s)', error?.message ?? error);
			workspace = null;
		}
	}

	/** @returns the reference library, or null. */
	const library = () => loadLibrary(ctx.logger);

	/** Generation jobs, so a panel that leaves keeps its work running. */
	const jobs = new Map();

	/** @returns the file holding the half-filled form. */
	const draftPath = () => join(dataDir(), 'draft.json');

	/** @returns the file holding the draft portrait. */
	const draftPortraitPath = () => join(dataDir(), 'draft.png');

	/** @returns the stored draft form, or null. */
	const loadDraft = () => {
		const stored = readJson(draftPath(), ctx.logger);
		return stored !== null && typeof stored.form === 'object' && stored.form !== null ? stored.form : null;
	};

	/** Keep a working draft so a half-filled form survives a panel switch. */
	const saveDraft = (form) => {
		if (form === null || form === undefined) {
			rmSync(draftPath(), { force: true });
			return;
		}
		writeJson(draftPath(), { version: 1, savedAt: new Date().toISOString(), form });
	};

	/** @returns the short view of one job. */
	const jobBrief = (job) => ({
		id: job.id,
		kind: job.kind,
		status: job.status,
		stage: job.stage,
		name: job.name,
		startedAt: job.startedAt,
		recordId: job.result?.id ?? null,
		// Live reasoning from the model, which the 制作中 tab renders like a chat
		// thinking block; the same text is saved with the record on success.
		thinking: job.thinking ?? '',
		thinkingChars: String(job.thinking ?? '').length,
	});

	/** @returns the full view of one job, including a finished payload. */
	const jobView = (job) => ({ ...jobBrief(job), error: job.error, result: job.status === 'done' ? job.result : null });

	/** Drop the oldest finished jobs beyond the keep limit. */
	const pruneJobs = () => {
		const finished = [...jobs.values()].filter((job) => job.status !== 'running');
		if (finished.length <= JOB_KEEP) return;
		for (const job of finished.slice(0, finished.length - JOB_KEEP)) jobs.delete(job.id);
	};

	/**
	 * Run one background task.
	 *
	 * The work never belongs to the HTTP request: closing the panel, switching
	 * tabs, or reloading the page leaves it running, and the panel re-attaches
	 * through `GET /job?id=`.
	 * @returns the live job record.
	 */
	const startTask = (options, runner) => {
		const id = `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
		const controller = new AbortController();
		const job = {
			id,
			kind: options.kind ?? 'generate',
			status: 'running',
			stage: options.stage ?? 'matching',
			name: String(options.name ?? ''),
			startedAt: new Date().toISOString(),
			abort: controller,
			result: null,
			error: null,
			thinking: '',
		};
		jobs.set(id, job);
		pruneJobs();
		// A job outlives the request that started it, so it needs its own ceiling.
		const guard = setTimeout(() => controller.abort(), JOB_TIMEOUT_MS);
		/** Append one reasoning delta so a polling panel sees it grow. */
		const think = (piece) => {
			job.thinking = appendThinking(job.thinking, piece);
		};
		(async () => {
			try {
				job.result = await runner(controller.signal, (stage) => {
					job.stage = stage;
				}, think);
				job.status = 'done';
				if (options.clearDraft === true) {
					// The form became a record, so the draft has done its job.
					saveDraft(null);
					rmSync(draftPortraitPath(), { force: true });
				}
			} catch (error) {
				job.status = controller.signal.aborted ? 'cancelled' : 'error';
				job.error = String(error?.message ?? error);
				ctx.logger?.warn('dsh-noname: %s job %s ended (%s)', job.kind, id, job.error);
			} finally {
				clearTimeout(guard);
			}
		})();
		return job;
	};

	/** @returns the background job that generates one new character. */
	const startJob = (rawForm, options = {}) =>
		startTask({ kind: 'generate', name: rawForm?.name, clearDraft: true }, (signal, report, think) =>
			runGenerate(rawForm, signal, report, { ...options, think }),
		);

	/** @returns the background job that iterates one existing record. */
	const startOptimizeJob = (source, options) =>
		startTask({ kind: 'optimize', name: source.name, stage: 'matching' }, (signal, report, think) =>
			optimizeRecord(source, { ...options, think }, signal, report),
		);

	/**
 * Ask the model for the pinyin of one Chinese name.
 *
 * The panel lets the pinyin field stay empty; the engine still needs a real
 * pinyin array for `pinyin.js` and for a readable character id, so it is filled
 * here once and cached on disk.
 * @returns the pinyin tokens, or null when the model cannot help.
 */
async function autoPinyin(ctx, route, name, signal) {
	const key = String(name ?? '').trim();
	if (key === '' || route === null || route === undefined) return null;
	const llm = ctx.get('llm');
	if (typeof llm?.stream !== 'function') return null;
	const cachePath = join(dataDir(), 'pinyin-cache.json');
	const cache = readJson(cachePath, ctx.logger);
	const table = cache !== null && typeof cache === 'object' ? cache : {};
	if (Array.isArray(table[key]) && table[key].length > 0) return table[key];
	try {
		const reply = await streamOnce(llm, route, {
			system:
				'你只做一件事：把中文人名转成拼音。只输出一个 JSON 对象，形如 {"pinyin":["zhang","fei"]}。每个汉字一项，小写、无声调、ü 写成 v；多音字按人名的习惯读音（姓氏按姓氏读音，如 单 shan、曾 zeng、解 xie、查 zha、区 ou、仇 qiu）。',
			user: `人名：${key}\n只输出 {"pinyin":[...]}`,
			signal,
		});
		const parsed = parseModelReply(reply.text).value;
		const list = parsed !== null && Array.isArray(parsed.pinyin) ? parsed.pinyin : null;
		if (list === null) return null;
		const tokens = list
			.map((item) => String(item).toLowerCase().replace(/[^a-z]/g, ''))
			.filter((item) => item !== '')
			.slice(0, 12);
		if (tokens.length === 0) return null;
		table[key] = tokens;
		try {
			writeJson(cachePath, table);
		} catch {
			// A cache that cannot be written only costs one extra call next time.
		}
		return tokens;
	} catch (error) {
		ctx.logger?.warn('dsh-noname: pinyin lookup failed (%s)', error?.message ?? error);
		return null;
	}
}

/** @returns the model route this panel uses: the plugin's own choice, else the DSH default. */
	const effectiveRoute = () => (isRoute(settings.model) ? settings.model : resolveModel(ctx));

	/** @returns the state payload shared by several endpoints. */
	const statePayload = async () => {
		const lib = library();
		const route = effectiveRoute();
		const budget = await outputBudget(ctx.get('llm'), route);
		return {
			ok: true,
			workspace:
				workspace === null
					? { path: '', ready: false, counts: { working: 0, history: 0, favorites: 0 } }
					: { path: workspace, ready: true, counts: recordCounts(workspace, ctx.logger) },
			nonameRoot: settings.nonameRoot,
			nonameFound: settings.nonameRoot !== '' && existsSync(join(settings.nonameRoot, 'apps', 'core')),
			library:
				lib === null
					? { version: 0, generatedAt: '', skillsTotal: 0, categories: [] }
					: {
							version: Number(lib.version) || 1,
							generatedAt: String(lib.generatedAt ?? ''),
							skillsTotal: Number(lib.source?.skillsTotal ?? lib.index?.length ?? 0),
							categories: categoryDirectory(lib),
						},
			// The mistake library sits next to the reference library: both feed the
			// model, one teaches the shape, the other forbids the known breakage.
			pitfalls: (() => {
				const doc = loadPitfalls(ctx.logger);
				if (doc === null) return { version: 0, total: 0, categories: [] };
				return {
					version: Number(doc.version) || 1,
					total: (doc.entries ?? []).length,
					categories: pitfallDirectory(doc),
				};
			})(),
			model: route === null ? null : { ...route, label: String(route.model), maxTokens: budget.tokens, maxTokensSource: budget.source },
			usage: (() => {
				const total = loadUsage(ctx.logger);
				return { ...total, hitRate: cacheHitRate(total) };
			})(),
			pluginVersion: pluginVersion(),
			records: workspace === null ? [] : listRecords(workspace, ctx.logger).map(recordMeta),
			draft: loadDraft(),
			draftPortrait: isFile(draftPortraitPath()),
			jobs: [...jobs.values()].filter((job) => job.status === 'running').map(jobBrief),
		};
	};

	/** Run one generation and persist the result as a draft. */
	const runGenerate = async (rawForm, signal, report, options = {}) => {
		// An empty pinyin field is filled by the model before ids are derived.
		const raw = rawForm !== null && typeof rawForm === 'object' ? { ...rawForm } : {};
		const given = Array.isArray(raw.pinyin) ? raw.pinyin.length > 0 : String(raw.pinyin ?? '').trim() !== '';
		if (!given && String(raw.name ?? '').trim() !== '') {
			if (report !== undefined) report('pinyin');
			const auto = await autoPinyin(ctx, effectiveRoute(), String(raw.name).trim(), signal);
			if (auto !== null) {
				raw.pinyin = auto;
				raw.pinyinAuto = true;
			}
		}
		const normalized = normalizeForm(raw);
		if (!normalized.ok) throw new ForgeError(normalized.error);
		if (workspace === null) throw new ForgeError('请先选择工作区文件夹');
		// One draft at a time: 制作中 is a single slot, so a second generation
		// would either orphan the first or silently overwrite its folder.
		const pending = listRecords(workspace, ctx.logger).find((record) => record.status === 'working');
		if (pending !== undefined) {
			throw new ForgeError(`制作中已有「${String(pending.name ?? pending.id)}」，先完成或删除它，再制作下一个武将`);
		}
		const form = normalized.form;
		if (report !== undefined) report('matching');
		const lib = library();
		const matches = [];
		const perSkillNotes = [];
		for (const skill of form.skills) {
			const found = matchSkills(lib, skill.description, skill.categories, settings.nonameRoot, 4);
			for (const item of found) matches.push(item);
			const top = found[0];
			perSkillNotes.push(
				top === undefined
					? `${skill.id}：参考库里没有明显相似范例，按类别模板实现`
					: `${skill.id}：最接近 ${top.name}（${top.pack}，${top.score}），类别 ${skill.categories.join('/') || '未勾选'}`,
			);
		}
		const unique = [];
		const seen = new Set();
		for (const item of matches) {
			if (seen.has(item.id)) continue;
			seen.add(item.id);
			unique.push(item);
		}
		if (report !== undefined) report('generating');
		// The mistake library is the second half of the reference: examples show how
		// it is written, pitfalls show what breaks it.
		const pitfallLib = loadPitfalls(ctx.logger);
		const pitfallMatches = pitfallsFor(pitfallLib, form);
		// Reasoning is kept for the 制作中 tab: the same text the chat UI would show.
		let thinking = '';
		const think = (piece) => {
			thinking = appendThinking(thinking, piece);
			if (typeof options.think === 'function') options.think(piece);
		};
		const generated = await generateFiles(
			ctx,
			form,
			unique.slice(0, 8),
			lib?.snippets?.core ?? [],
			signal,
			effectiveRoute(),
			null,
			{ compress: options.compress === true, pitfalls: pitfallMatches, think },
		);
		if (signal?.aborted) throw new ForgeError('生成已取消，没有写入任何文件');
		if (!form.groupKnown) {
			generated.warnings.push(`势力「${form.group}」不是引擎内置势力，游戏里可能还需要额外的势力注册才能正确显示。`);
		}
		if (form.sexCustom !== '') {
			generated.warnings.push(`自定义性别「${form.sexCustom}」在引擎里按 ${form.sex} 落库（引擎只认 male/female/double/none），展示文本已写进记录。`);
		}
		if ((Number(form.zhuTrimmed) || 0) > 0) {
			generated.warnings.push(`主公技每个武将只能有一个，另外 ${form.zhuTrimmed} 个已按普通技能处理。`);
		}
		const id = newRecordId();
		const dir = recordDir(workspace, 'working', id);
		if (report !== undefined) report('writing');
		mkdirSync(dir, { recursive: true });
		for (const file of PACK_FILES) writeFileSync(join(dir, file), generated.files[file] ?? '', 'utf8');
		if (form.portraitDataUrl !== '') {
			try {
				const payload = parseDataUrl(form.portraitDataUrl);
				writeFileSync(join(dir, 'portrait.png'), payload.buffer);
			} catch (error) {
				generated.warnings.push(`立绘未保存：${error?.message ?? error}`);
			}
		}
		const now = new Date().toISOString();
		const record = {
			version: 1,
			id,
			name: form.name,
			title: form.prefix === '' ? '无名杀·自制' : `${form.prefix}·无名杀`,
			sex: form.sex,
			sexCustom: form.sexCustom,
			group: form.group,
			hp: form.hp,
			maxHp: form.maxHp,
			hujia: form.hujia,
			isZhugong: form.isZhugong,
			status: 'working',
			generator: generated.generator,
			createdAt: now,
			updatedAt: now,
			// The version is plugin bookkeeping; it never appears in the generated files.
			version: '1.0',
			iteration: 0,
			parentId: null,
			rootId: id,
			form,
			ids: { pack: form.packName, character: form.characterId, skills: form.skills.map((skill) => skill.id) },
			files: PACK_FILES.slice(),
			analysis: {
				categories: [...new Set(form.skills.flatMap((skill) => skill.categories))],
				matches: unique.slice(0, 8).map((item) => ({ id: item.id, name: item.name, pack: item.pack, score: item.score })),
				notes: [...generated.notes, ...perSkillNotes],
				pitfalls: pitfallMatches.map((entry) => ({ id: entry.id, title: entry.title, category: entry.category, severity: entry.severity })),
				generator: generated.generator,
			},
			// The model's own reasoning for this run, shown in the 制作中 tab.
			thinking: capThinking(thinking),
			warnings: generated.warnings,
		};
		writeJson(join(dir, 'record.json'), record);
		const pruned = pruneHistory(workspace, ctx.logger);
		const usageTotal = addUsage(ctx.logger, generated.usage);
		let installed = null;
		if (form.autoInstall) {
			try {
				installed = installRecord({ ...record, __dir: dir }, {});
			} catch (error) {
				generated.warnings.push(`自动安装失败：${error?.message ?? error}`);
				record.warnings = generated.warnings;
				writeJson(join(dir, 'record.json'), record);
			}
		}
		return {
			ok: true,
			id,
			pruned,
			record: recordMeta({ ...record, __dir: dir }),
			analysis: record.analysis,
			files: generated.files,
			warnings: generated.warnings,
			usage: generated.usage ?? null,
			usageTotal,
			installed,
		};
	};

	/**
	 * Put one record into the Noname checkout.
	 *
	 * The character, skills, texts and pinyin are spliced into a pack that
	 * already ships with the engine (DIY by default), with backups; a pack that
	 * does not exist is never created, because a fresh directory would show up
	 * as an extra side-bar pack.
	 * @param record - a record as returned by `findRecord`.
	 * @param options - `{ packId?: string, portraitJpeg?: string }`.
	 * @returns `{ packDir, charId, packageRegistered, steps, backupDir, mode, packId }`.
	 */
	const installRecord = (record, options = {}) => {
		if (settings.nonameRoot === '' || !existsSync(join(settings.nonameRoot, 'apps', 'core'))) {
			throw new ForgeError(
				`没有找到无名杀源码目录（当前：${settings.nonameRoot === '' ? '未设置' : settings.nonameRoot}）；在面板顶部选择或填写源码目录后再试`,
			);
		}
		const characterRoot = join(settings.nonameRoot, 'apps', 'core', 'character');
		const hasPack = (id) => id !== '' && isFile(join(characterRoot, id, 'character.js'));
		const wanted = idSafe(options.packId ?? options.packName ?? record.ids?.pack ?? record.form?.packName);
		// This plugin only adds to packs the game already has: a new directory
		// would appear as another side-bar pack, so DIY is the fallback instead.
		const pack = hasPack(wanted) ? wanted : hasPack('diy') ? 'diy' : '';
		if (pack === '') {
			throw new ForgeError(
				wanted === ''
					? '没有可用的包：无名杀目录里连 diy（DIY）包都不存在'
					: `没有 ${wanted} 这个包，目录里也没有 diy（DIY）包：只能装进游戏里已有的包`,
			);
		}
		const target = join(characterRoot, pack);
		const steps = [];
		if (wanted !== '' && pack !== wanted) steps.push(`目录里没有 ${wanted} 这个包，已改为装进 ${pack}`);
		const files = {};
		for (const name of PACK_FILES) {
			const file = join(record.__dir, name);
			if (isFile(file)) files[name] = readFileSync(file, 'utf8');
		}
		const appended = appendToExistingPack(settings.nonameRoot, pack, record, files, ctx.logger, { overwrite: options.overwrite === true });
		steps.push(...appended.steps);
		const backupDir = appended.backupDir;
		steps.push(...completeGeneratedPack(target, record, backupDir));
		const characterId = String(record.ids?.character ?? record.form?.characterId ?? '');
		steps.push(...ensureSortEntry(target, pack, characterId, `${String(record.form?.name ?? record.name ?? '')}组`, backupDir));
		const jpeg = typeof options.portraitJpeg === 'string' && options.portraitJpeg !== '' ? options.portraitJpeg : null;
		const portrait = join(record.__dir, 'portrait.png');
		if (characterId !== '') {
			const imageDir = join(settings.nonameRoot, 'apps', 'core', 'image', 'character');
			mkdirSync(imageDir, { recursive: true });
			// The served copy under dist/image is a separate file, not a link.
			const distImageDir = join(settings.nonameRoot, 'dist', 'image', 'character');
			// 引擎按 `<角色id>.jpg` 找立绘，但记录里的 portrait.png 可能真的是 PNG
			// （面板裁剪导出 PNG，只有走 install 的 portraitJpeg 才是 JPEG）。
			// 直接写 PNG 字节到 .jpg 文件名浏览器多半还能显示，但更稳的是按真实格式命名：
			// 有 JPEG 就写 .jpg，只有 PNG 就写 .png，两个都写一份兼容。
			const ext = (buffer) => (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 ? 'jpg' : 'png');
			const writePortrait = (buffer) => {
				const name = `${characterId}.${ext(buffer)}`;
				writeFileSync(join(imageDir, name), buffer);
				// .jpg 是引擎默认查找的名字，同字节再放一份，避免找不到图。
				if (name !== `${characterId}.jpg`) writeFileSync(join(imageDir, `${characterId}.jpg`), buffer);
				if (existsSync(join(settings.nonameRoot, 'dist', 'image'))) {
					mkdirSync(distImageDir, { recursive: true });
					writeFileSync(join(distImageDir, name), buffer);
					if (name !== `${characterId}.jpg`) writeFileSync(join(distImageDir, `${characterId}.jpg`), buffer);
					return name;
				}
				return name;
			};
			if (jpeg !== null) {
				// The panel converted the crop to JPEG, which is what the engine expects.
				const alsoBuilt = writePortrait(parseDataUrl(jpeg).buffer);
				steps.push(`已写入 image/character/${alsoBuilt}（面板转换的 JPEG，dist/image 也同步了）`);
			} else if (isFile(portrait)) {
				const written = writePortrait(readFileSync(portrait));
				steps.push(`已写入 image/character/${written}（记录里的 portrait.png${existsSync(join(settings.nonameRoot, 'dist', 'image')) ? '，dist/image 也同步了' : ''}）`);
			}
		}
		steps.push(`${pack} 包本来就已登记，无需改 package.js`);
		// A built game reads dist/, not the source that was just patched, so the
		// same entries go into the bundle the game actually loads.
		const synced = syncDistBundle(settings.nonameRoot, pack, record, files, ctx.logger, { overwrite: options.overwrite === true });
		steps.push(...synced.steps);
		steps.push('游戏里需要刷新/重开，并在「菜单 → 武将」里确认该包已开启，新武将才会出现');
		return {
			packDir: target,
			charId: characterId,
			packageRegistered: true,
			distSynced: synced.synced,
			steps,
			backupDir,
			mode: options.overwrite === true ? 'overwrite' : 'append',
			packId: pack,
		};
	};

	/**
	 * Iterate one finished record: the model fixes the existing files, and the
	 * result becomes a new record that remembers its parent, so an older version
	 * is always one click away.
	 * @param source - a record returned by `findRecord`.
	 * @param options - `{ hint?: string, autoInstall?: boolean }`.
	 * @returns the same payload shape as a generation, plus `version`/`parentId`.
	 */
	const optimizeRecord = async (source, options = {}, signal, report) => {
		if (workspace === null) throw new ForgeError('请先选择工作区文件夹');
		if (effectiveRoute() === null) throw new ForgeError('优化需要可用的模型，请先在面板顶部选择模型');
		const normalized = normalizeForm(source.form ?? {});
		if (!normalized.ok) throw new ForgeError(`这条记录的表单不完整：${normalized.error}`);
		const form = normalized.form;
		// Optimization must not rename the general: keep the ids the record was
		// created with, so an overwrite install replaces it instead of adding a
		// second copy under a new id.
		const knownSkillIds = (Array.isArray(source.ids?.skills) ? source.ids.skills : []).map(String).filter((id) => id !== '');
		if (typeof source.ids?.character === 'string' && source.ids.character !== '') form.characterId = source.ids.character;
		if (knownSkillIds.length >= form.skills.length) {
			form.skills = form.skills.map((skill, index) => ({ ...skill, id: knownSkillIds[index] }));
		}
		const files = {};
		for (const name of PACK_FILES) {
			const file = join(source.__dir, name);
			if (isFile(file)) files[name] = readFileSync(file, 'utf8');
		}
		if (files['skill.js'] === undefined) throw new ForgeError('这条记录缺少 skill.js，无法优化');
		if (report !== undefined) report('matching');
		const lib = library();
		const found = [];
		for (const skill of form.skills) found.push(...matchSkills(lib, skill.description, skill.categories, settings.nonameRoot, 3));
		const unique = [];
		const seen = new Set();
		for (const item of found) {
			if (seen.has(item.name)) continue;
			seen.add(item.name);
			unique.push(item);
		}
		if (report !== undefined) report('optimizing');
		const nextVersion = bumpVersion(source.version);
		const pitfallLib = loadPitfalls(ctx.logger);
		// The current code decides which mistakes are worth re-reading.
		const pitfallMatches = pitfallsFor(pitfallLib, form, files['skill.js'] ?? '');
		const override = {
			system: OPTIMIZE_SYSTEM,
			// The retry rebuilds the prompt from comment-stripped files and no
			// examples, so a truncated answer really does get a smaller ask; the
			// last attempt narrows the ask to a single file.
			user: (compact, attempt = 0) =>
				buildOptimizePrompt(
					form,
					source,
					files,
					compact ? [] : unique.slice(0, 3),
					attempt >= CALL_ATTEMPTS - 1
						? `${String(options.hint ?? '').trim()}\n（最后一次尝试：只输出 skill.js 这一个文件，不要输出别的文件，也不要解释）`
						: options.hint ?? '',
					{ compressed: compact, pitfalls: pitfallMatches },
				),
		};
		// Reasoning is kept for the 制作中 tab, exactly like a generation run.
		let thinking = '';
		const think = (piece) => {
			thinking = appendThinking(thinking, piece);
			if (typeof options.think === 'function') options.think(piece);
		};
		const generated = await generateFiles(ctx, form, unique.slice(0, 4), lib?.snippets?.core ?? [], signal, effectiveRoute(), override, {
			compress: options.compress === true,
			pitfalls: pitfallMatches,
			think,
		});
		if (signal?.aborted) throw new ForgeError('优化已取消，没有写入任何文件');
		const merged = {};
		const warnings = [...generated.warnings];
		for (const name of PACK_FILES) {
			if (generated.files[name] !== undefined) merged[name] = generated.files[name];
			else {
				merged[name] = files[name] ?? '';
				warnings.push(`${name} 这一轮没有改动，沿用上一版`);
			}
		}
		// Skills the model did not rewrite must survive the round: splice the
		// previous definition back, otherwise a mark holder like 「策」 disappears
		// just because this round only touched the two visible skills.
		let skillText = merged['skill.js'] ?? '';
		const restored = [];
		for (const skillId of knownSkillIds) {
			if (extractTopLevelEntry(skillText, skillId) !== null) continue;
			const block = extractTopLevelEntry(files['skill.js'] ?? '', skillId);
			if (block === null) continue;
			try {
				skillText = addObjectEntries(skillText, asEntry(block), entryIndent(skillText));
				restored.push(skillId);
			} catch (error) {
				warnings.push(`技能 ${skillId} 没能补回：${error?.message ?? error}`);
			}
		}
		if (restored.length > 0) {
			merged['skill.js'] = skillText;
			warnings.push(`这一轮没写到的技能已从上一版补回：${restored.join('、')}`);
		}
		// The stored entry must attach every skill the record ships, or the mark
		// holder stays defined-but-unattached and the marks never render.
		const allSkillIds = [...new Set([...form.skills.map((skill) => skill.id), ...knownSkillIds])];
		merged['character.js'] = attachSkills(merged['character.js'] ?? '', allSkillIds);
		const reason = inspectFile('skill.js', merged['skill.js'], { ...form, nonameRoot: settings.nonameRoot });
		if (reason !== null) throw new ForgeError(`优化结果没通过校验：${reason}`);
		const id = newRecordId();
		const status = source.status === 'favorite' ? 'favorite' : 'history';
		const dir = recordDir(workspace, status, id);
		if (report !== undefined) report('writing');
		mkdirSync(dir, { recursive: true });
		for (const name of PACK_FILES) writeFileSync(join(dir, name), merged[name] ?? '', 'utf8');
		const portrait = join(source.__dir, 'portrait.png');
		if (isFile(portrait)) cpSync(portrait, join(dir, 'portrait.png'));
		const now = new Date().toISOString();
		const record = {
			version: 1,
			id,
			name: form.name,
			title: String(source.title ?? '无名杀·自制'),
			sex: form.sex,
			sexCustom: form.sexCustom,
			group: form.group,
			hp: form.hp,
			maxHp: form.maxHp,
			hujia: form.hujia,
			isZhugong: form.isZhugong,
			status,
			generator: generated.generator,
			createdAt: now,
			updatedAt: now,
			// Plugin-only bookkeeping: the version never reaches the pack files.
			version: nextVersion,
			iteration: (Number(source.iteration) || 0) + 1,
			parentId: source.id,
			rootId: String(source.rootId ?? source.id),
			form,
			ids: {
				pack: form.packName,
				character: form.characterId,
				// Hidden helpers the previous version shipped (mark holders and the
				// like) stay in the list, so an overwrite install replaces them too.
				skills: allSkillIds,
			},
			files: PACK_FILES.slice(),
			analysis: {
				categories: [...new Set(form.skills.flatMap((skill) => skill.categories))],
				matches: unique.slice(0, 8).map((item) => ({ id: item.id, name: item.name, pack: item.pack, score: item.score })),
				notes: generated.notes,
				pitfalls: pitfallMatches.map((entry) => ({ id: entry.id, title: entry.title, category: entry.category, severity: entry.severity })),
				generator: generated.generator,
			},
			thinking: capThinking(thinking),
			warnings,
			optimizeHint: String(options.hint ?? ''),
			basedOn: source.id,
			basedOnVersion: displayVersion(source),
		};
		writeJson(join(dir, 'record.json'), record);
		const pruned = pruneHistory(workspace, ctx.logger);
		const usageTotal = addUsage(ctx.logger, generated.usage);
		let installed = null;
		if (options.autoInstall === true) {
			try {
				installed = installRecord({ ...record, __dir: dir }, { overwrite: options.overwrite === true, packId: options.packId });
			} catch (error) {
				warnings.push(`自动安装失败：${error?.message ?? error}`);
				record.warnings = warnings;
				writeJson(join(dir, 'record.json'), record);
			}
		}
		return {
			ok: true,
			id,
			pruned,
			record: recordMeta({ ...record, __dir: dir }),
			analysis: record.analysis,
			files: merged,
			warnings,
			usage: generated.usage ?? null,
			usageTotal,
			installed,
			version: nextVersion,
			parentId: source.id,
		};
	};

	const handler = async (req, res) => {		if (rejected(ctx, req, res)) return;
		const url = new URL(String(req.url ?? '/'), 'http://localhost');
		const action = url.pathname.slice(ROUTE.length).replace(/^\/+/, '');
		const method = String(req.method ?? 'GET').toUpperCase();
		try {
			if (action === 'state') {
				if (method !== 'GET') return sendText(res, 405, 'method not allowed');
				return sendJson(res, 200, await statePayload());
			}

			if (action === 'workspace') {
				if (method !== 'POST') return sendText(res, 405, 'method not allowed');
				const body = await readJsonBody(req);
				workspace = ensureWorkspace(String(body.path ?? ''));
				settings.workspace = workspace;
				// A fresh workspace is the best hint we get for the Noname checkout.
				if (settings.nonameRoot === '' || !existsSync(join(settings.nonameRoot, 'apps', 'core'))) {
					const found = detectNoname(workspace);
					if (found.path !== '') settings.nonameRoot = found.path;
				}
				saveSettings(settings);
				return sendJson(res, 200, {
					ok: true,
					workspace: { path: workspace, ready: true, counts: recordCounts(workspace, ctx.logger) },
					nonameRoot: settings.nonameRoot,
					nonameFound: settings.nonameRoot !== '' && existsSync(join(settings.nonameRoot, 'apps', 'core')),
					records: listRecords(workspace, ctx.logger).map(recordMeta),
				});
			}

			if (action === 'detect') {
				if (method !== 'POST') return sendText(res, 405, 'method not allowed');
				const body = await readJsonBody(req);
				const base = typeof body.path === 'string' && body.path !== '' ? body.path : workspace ?? process.cwd();
				const found = detectNoname(base);
				if (found.path !== '') {
					settings.nonameRoot = found.path;
					saveSettings(settings);
				}
				return sendJson(res, 200, {
					ok: true,
					found: found.path,
					matches: found.matches,
					candidates: found.candidates,
					nonameRoot: settings.nonameRoot,
					nonameFound: settings.nonameRoot !== '' && existsSync(join(settings.nonameRoot, 'apps', 'core')),
				});
			}

			if (action === 'models') {
				if (method !== 'GET') return sendText(res, 405, 'method not allowed');
				const llm = ctx.get('llm');
				const groups = [];
				let providers = [];
				try {
					providers = typeof llm?.listProviders === 'function' ? await llm.listProviders() : [];
				} catch {
					providers = [];
				}
				for (const provider of providers.slice(0, 12)) {
					let models = [];
					try {
						models = await llm.listModels(provider.id);
					} catch {
						models = [];
					}
					groups.push({
						id: String(provider.id),
						name: String(provider.name ?? provider.id),
						models: models.slice(0, 60).map((model) => ({ id: String(model.id), name: String(model.name ?? model.id) })),
					});
				}
				const selected = settings.model ?? resolveModel(ctx);
				return sendJson(res, 200, {
					ok: true,
					providers: groups,
					selected: selected ?? null,
					effective: effectiveRoute() ?? null,
					defaultModel: resolveModel(ctx),
				});
			}

			if (action === 'settings') {
				if (method !== 'POST') return sendText(res, 405, 'method not allowed');
				const body = await readJsonBody(req);
				if (typeof body.nonameRoot === 'string' && body.nonameRoot.trim() !== '') settings.nonameRoot = resolve(body.nonameRoot.trim());
				if (body.model === null) settings.model = null;
				else if (isRoute(body.model)) settings.model = { provider: body.model.provider, model: body.model.model };
				saveSettings(settings);
				return sendJson(res, 200, { ok: true, nonameRoot: settings.nonameRoot, model: settings.model });
			}

			if (action === 'library') {
				if (method !== 'GET') return sendText(res, 405, 'method not allowed');
				const lib = library();
				if (lib === null) return sendJson(res, 200, { ok: false, error: '参考库缺失，请先重建' });
				const skillId = url.searchParams.get('skill');
				if (skillId !== null) {
					const entry = (lib.index ?? []).find((candidate) => candidate?.id === skillId);
					const code = entry === undefined ? null : codeFromSource(settings.nonameRoot, entry.pack, entry.id);
					return sendJson(res, 200, { ok: entry !== undefined, skill: entry === undefined ? null : { ...entry, code } });
				}
				const category = url.searchParams.get('category');
				const limit = clampInt(url.searchParams.get('limit'), 1, 20, 6);
				const categories = categoryDirectory(lib);
				const subcategoryDirectory = (lib.subcategories ?? [])
					.filter((entry) => entry !== null && typeof entry === 'object')
					.map((entry) => ({
						id: String(entry.id ?? ''),
						name: String(entry.name ?? entry.id ?? ''),
						kind: String(entry.kind ?? 'effect'),
						count: Number(entry.count) || 0,
					}));
				const matrixDirectory = (lib.matrix ?? [])
					.filter((row) => row !== null && typeof row === 'object')
					.map((row) => ({ event: String(row.event ?? ''), name: String(row.name ?? row.event ?? ''), count: Number(row.count) || 0 }));
				if (category === null) {
					const tag = url.searchParams.get('tag');
					if (tag !== null) {
						const found = (lib.subcategories ?? []).find((candidate) => candidate?.id === tag);
						if (found === undefined) return sendJson(res, 200, { ok: true, categories, subcategories: subcategoryDirectory, examples: [] });
						return sendJson(res, 200, {
							ok: true,
							categories,
							subcategories: subcategoryDirectory,
							subcategory: { id: found.id, name: found.name, kind: found.kind, summary: found.summary, count: found.count },
							examples: (found.examples ?? []).slice(0, limit),
						});
					}
					const event = url.searchParams.get('event');
					if (event !== null) {
						const row = (lib.matrix ?? []).find((candidate) => candidate?.event === event);
						if (row === undefined) return sendJson(res, 200, { ok: true, categories, matrix: matrixDirectory, examples: [] });
						return sendJson(res, 200, {
							ok: true,
							categories,
							matrix: matrixDirectory,
							row: { event: row.event, name: row.name, count: row.count, tags: row.tags ?? {} },
							examples: (row.examples ?? []).slice(0, limit),
						});
					}
					return sendJson(res, 200, { ok: true, categories, subcategories: subcategoryDirectory, matrix: matrixDirectory });
				}
				const found = (lib.categories ?? []).find((candidate) => candidate?.id === category);
				if (found === undefined) return sendJson(res, 200, { ok: true, categories, examples: [] });
				return sendJson(res, 200, {
					ok: true,
					categories,
					category: { id: found.id, name: found.name, summary: found.summary, design: found.design, api: found.api, count: found.count },
					examples: (found.examples ?? []).slice(0, limit),
				});
			}

			if (action === 'pitfalls') {
				if (method !== 'GET') return sendText(res, 405, 'method not allowed');
				const doc = loadPitfalls(ctx.logger);
				if (doc === null) return sendJson(res, 200, { ok: false, error: '易错库缺失（library/pitfalls.json）' });
				const categories = pitfallDirectory(doc);
				const id = url.searchParams.get('id');
				if (id !== null) {
					const entry = (doc.entries ?? []).find((candidate) => candidate?.id === id);
					if (entry === undefined) return sendJson(res, 200, { ok: false, error: `没有条目 ${id}`, categories });
					return sendJson(res, 200, { ok: true, categories, entry: pitfallView(entry) });
				}
				const category = url.searchParams.get('category');
				const limit = clampInt(url.searchParams.get('limit'), 1, 60, 20);
				if (category === null) {
					return sendJson(res, 200, {
						ok: true,
						version: Number(doc.version) || 1,
						total: (doc.entries ?? []).length,
						categories,
						entries: [],
					});
				}
				const entries = (doc.entries ?? [])
					.filter((entry) => entry?.category === category)
					.slice(0, limit)
					.map(pitfallView);
				const directory = categories.find((entry) => entry.id === category);
				return sendJson(res, 200, { ok: true, categories, category: directory ?? { id: category, name: category, count: entries.length, summary: '' }, entries });
			}

			if (action === 'pitfalls/match') {
				if (method !== 'POST') return sendText(res, 405, 'method not allowed');
				const body = await readJsonBody(req);
				const doc = loadPitfalls(ctx.logger);
				if (doc === null) return sendJson(res, 200, { ok: false, error: '易错库缺失（library/pitfalls.json）' });
				const matches = matchPitfalls(doc, {
					description: String(body.description ?? body.text ?? ''),
					code: String(body.code ?? ''),
					limit: clampInt(body.limit, 1, 20, 6),
				});
				return sendJson(res, 200, { ok: true, matches });
			}

			if (action === 'match') {
				if (method !== 'POST') return sendText(res, 405, 'method not allowed');
				const body = await readJsonBody(req);
				const matches = matchSkills(
					library(),
					String(body.description ?? ''),
					Array.isArray(body.categories) ? body.categories : [],
					settings.nonameRoot,
					clampInt(body.limit, 1, 12, 5),
				);
				return sendJson(res, 200, { ok: true, matches });
			}

			if (action === 'generate') {
				if (method !== 'POST') return sendText(res, 405, 'method not allowed');
				// One job at a time: a second run would queue behind the first with
				// no way to tell which progress card belongs to which.
				const busy = [...jobs.values()].find((job) => job.status === 'running');
				if (busy !== undefined) {
					return sendJson(res, 409, { ok: false, error: `已经有一个任务在跑（${String(busy.name || busy.id)}），等它结束再生成` });
				}
				// 制作中只有一个位置：同步拦下，面板能立刻弹出提示而不是等任务报错。
				const pendingDraft =
					workspace === null ? undefined : listRecords(workspace, ctx.logger).find((record) => record.status === 'working');
				if (pendingDraft !== undefined) {
					return sendJson(res, 409, {
						ok: false,
						error: `制作中已有「${String(pendingDraft.name ?? pendingDraft.id)}」，先完成或删除它再制作下一个武将`,
					});
				}
				const body = await readJsonBody(req);
				// The panel may carry the portrait beside the form instead of inside it.
				const rawForm = body.form !== null && typeof body.form === 'object' ? { ...body.form } : { ...body };
				if (typeof body.portraitDataUrl === 'string' && body.portraitDataUrl !== '') rawForm.portraitDataUrl = body.portraitDataUrl;
				// Generation runs as a job: leaving the panel must not kill it.
				const job = startJob(rawForm, { compress: body.compress === true });
				return sendJson(res, 200, { ok: true, job: jobBrief(job) });
			}

			if (action === 'context') {
				if (method !== 'POST') return sendText(res, 405, 'method not allowed');
				const body = await readJsonBody(req);
				const compress = body.compress === true;
				const lib = library();
				const pitfallLib = loadPitfalls(ctx.logger);
				const budget = await outputBudget(ctx.get('llm'), effectiveRoute());
				if (typeof body.id === 'string' && body.id !== '') {
					const source = workspace === null ? null : findRecord(workspace, body.id, ctx.logger);
					if (source === null) return sendJson(res, 404, { ok: false, error: '记录不存在' });
					const normalized = normalizeForm(source.form ?? {});
					if (!normalized.ok) return sendJson(res, 400, { ok: false, error: `这条记录的表单不完整：${normalized.error}` });
					const form = normalized.form;
					const files = {};
					for (const name of PACK_FILES) {
						const file = join(source.__dir, name);
						if (isFile(file)) files[name] = readFileSync(file, 'utf8');
					}
					return sendJson(res, 200, {
						ok: true,
						...measurePrompt({
							kind: 'optimize',
							form,
							source,
							files,
							hint: body.hint,
							compress,
							lib,
							maxTokens: budget.tokens,
							pitfalls: pitfallsFor(pitfallLib, form, files['skill.js'] ?? ''),
						}),
						maxTokensSource: budget.source,
					});
				}
				const raw = body.form !== null && typeof body.form === 'object' ? body.form : body;
				const normalized = normalizeForm(raw ?? {});
				if (!normalized.ok) return sendJson(res, 400, { ok: false, error: normalized.error });
				const form = normalized.form;
				const matches = [];
				for (const skill of form.skills) matches.push(...matchSkills(lib, skill.description, skill.categories, settings.nonameRoot, 4));
				const seen = new Set();
				const unique = [];
				for (const item of matches) {
					if (seen.has(item.id)) continue;
					seen.add(item.id);
					unique.push(item);
				}
				return sendJson(res, 200, {
					ok: true,
					...measurePrompt({
						kind: 'generate',
						form,
						files: synthesizeFiles(form).files,
						compress,
						lib,
						matches: unique.slice(0, 8),
						maxTokens: budget.tokens,
						pitfalls: pitfallsFor(pitfallLib, form),
					}),
					maxTokensSource: budget.source,
				});
			}

			if (action === 'jobs') {
				if (method !== 'GET') return sendText(res, 405, 'method not allowed');
				return sendJson(res, 200, { ok: true, jobs: [...jobs.values()].map(jobBrief) });
			}

			if (action === 'job') {
				if (method !== 'GET') return sendText(res, 405, 'method not allowed');
				const job = jobs.get(String(url.searchParams.get('id') ?? ''));
				if (job === undefined) return sendJson(res, 404, { ok: false, error: '任务不存在（可能已过期）' });
				return sendJson(res, 200, { ok: true, job: jobView(job) });
			}

			if (action === 'cancel') {
				if (method !== 'POST') return sendText(res, 405, 'method not allowed');
				const body = await readJsonBody(req);
				const job = jobs.get(String(body.id ?? ''));
				if (job === undefined) return sendJson(res, 404, { ok: false, error: '任务不存在' });
				job.abort.abort();
				return sendJson(res, 200, { ok: true, job: jobBrief(job) });
			}

			if (action === 'draft') {
				if (method === 'GET') return sendJson(res, 200, { ok: true, draft: loadDraft(), portrait: isFile(draftPortraitPath()) });
				if (method !== 'POST') return sendText(res, 405, 'method not allowed');
				const body = await readJsonBody(req);
				const form = body.form !== null && typeof body.form === 'object' ? body.form : null;
				saveDraft(form);
				return sendJson(res, 200, { ok: true, saved: form !== null, savedAt: new Date().toISOString() });
			}

			if (action === 'draft/clear') {
				if (method !== 'POST') return sendText(res, 405, 'method not allowed');
				saveDraft(null);
				rmSync(draftPortraitPath(), { force: true });
				return sendJson(res, 200, { ok: true });
			}

			if (action === 'draft/portrait') {
				if (method === 'GET') {
					const file = draftPortraitPath();
					if (!isFile(file)) return sendJson(res, 404, { ok: false, error: '没有草稿立绘' });
					const bytes = readFileSync(file);
					res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store', 'content-length': bytes.length });
					return res.end(bytes);
				}
				if (method !== 'POST') return sendText(res, 405, 'method not allowed');
				const body = await readJsonBody(req, PORTRAIT_LIMIT + 4096);
				const payload = parseDataUrl(body.dataUrl);
				writeFileSync(draftPortraitPath(), payload.buffer);
				const size = pngSize(payload.buffer);
				return sendJson(res, 200, { ok: true, bytes: payload.buffer.length, width: size?.width ?? 0, height: size?.height ?? 0 });
			}

			if (action === 'record') {
				if (method !== 'GET') return sendText(res, 405, 'method not allowed');
				if (workspace === null) return sendJson(res, 400, { ok: false, error: '请先选择工作区文件夹' });
				const record = findRecord(workspace, url.searchParams.get('id'), ctx.logger);
				if (record === null) return sendJson(res, 404, { ok: false, error: '记录不存在' });
				const files = {};
				for (const name of PACK_FILES) {
					const file = join(record.__dir, name);
					if (isFile(file)) files[name] = readFileSync(file, 'utf8');
				}
				return sendJson(res, 200, {
					ok: true,
					record: recordMeta(record),
					files,
					analysis: record.analysis ?? null,
					warnings: record.warnings ?? [],
					form: record.form ?? null,
				});
			}

			if (action === 'thinking') {
				if (method !== 'GET') return sendText(res, 405, 'method not allowed');
				if (workspace === null) return sendJson(res, 400, { ok: false, error: '请先选择工作区文件夹' });
				const record = findRecord(workspace, url.searchParams.get('id'), ctx.logger);
				if (record === null) return sendJson(res, 404, { ok: false, error: '记录不存在' });
				const thinking = capThinking(record.thinking);
				return sendJson(res, 200, {
					ok: true,
					id: record.id,
					name: String(record.name ?? ''),
					chars: thinking.length,
					thinking,
				});
			}

			if (action === 'record/file') {
				if (method !== 'POST') return sendText(res, 405, 'method not allowed');
				if (workspace === null) return sendJson(res, 400, { ok: false, error: '请先选择工作区文件夹' });
				const body = await readJsonBody(req);
				const record = findRecord(workspace, body.id, ctx.logger);
				if (record === null) return sendJson(res, 404, { ok: false, error: '记录不存在' });
				const name = String(body.name ?? '');
				if (!PACK_FILES.includes(name)) return sendJson(res, 400, { ok: false, error: `不允许写 ${name}` });
				if (typeof body.content !== 'string') return sendJson(res, 400, { ok: false, error: '内容为空' });
				writeFileSync(join(record.__dir, name), body.content, 'utf8');
				const updatedAt = new Date().toISOString();
				writeJson(join(record.__dir, 'record.json'), stripRuntime({ ...record, updatedAt }));
				return sendJson(res, 200, { ok: true, updatedAt });
			}

			if (action === 'record/portrait') {
				if (method !== 'POST') return sendText(res, 405, 'method not allowed');
				if (workspace === null) return sendJson(res, 400, { ok: false, error: '请先选择工作区文件夹' });
				const body = await readJsonBody(req, PORTRAIT_LIMIT + 4096);
				const record = findRecord(workspace, body.id, ctx.logger);
				if (record === null) return sendJson(res, 404, { ok: false, error: '记录不存在' });
				const payload = parseDataUrl(body.dataUrl);
				writeFileSync(join(record.__dir, 'portrait.png'), payload.buffer);
				const size = pngSize(payload.buffer);
				return sendJson(res, 200, { ok: true, bytes: payload.buffer.length, width: size?.width ?? 0, height: size?.height ?? 0 });
			}

			if (action === 'portrait') {
				if (method !== 'GET') return sendText(res, 405, 'method not allowed');
				if (workspace === null) return sendJson(res, 404, { ok: false, error: '请先选择工作区文件夹' });
				const record = findRecord(workspace, url.searchParams.get('id'), ctx.logger);
				if (record === null) return sendJson(res, 404, { ok: false, error: '记录不存在' });
				const file = join(record.__dir, 'portrait.png');
				if (!isFile(file)) return sendJson(res, 404, { ok: false, error: '没有立绘' });
				const bytes = readFileSync(file);
				res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store', 'content-length': bytes.length });
				return res.end(bytes);
			}

			if (action === 'record/status') {
				if (method !== 'POST') return sendText(res, 405, 'method not allowed');
				if (workspace === null) return sendJson(res, 400, { ok: false, error: '请先选择工作区文件夹' });
				const body = await readJsonBody(req);
				const requested = String(body.status ?? '');
				const status = requested === 'favorites' ? 'favorite' : requested;
				if (FOLDERS[status] === undefined && status !== 'restore') return sendJson(res, 400, { ok: false, error: '状态不合法' });
				const record = findRecord(workspace, body.id, ctx.logger);
				if (record === null) return sendJson(res, 404, { ok: false, error: '记录不存在' });
				const moved = moveRecord(workspace, record, status, ctx.logger);
				const pruned = pruneHistory(workspace, ctx.logger);
				return sendJson(res, 200, { ok: true, record: recordMeta(moved), counts: recordCounts(workspace, ctx.logger), pruned });
			}

			if (action === 'record/delete') {
				if (method !== 'POST') return sendText(res, 405, 'method not allowed');
				if (workspace === null) return sendJson(res, 400, { ok: false, error: '请先选择工作区文件夹' });
				const body = await readJsonBody(req);
				const record = findRecord(workspace, body.id, ctx.logger);
				if (record === null) return sendJson(res, 404, { ok: false, error: '记录不存在' });
				rmSync(record.__dir, { recursive: true, force: true });
				return sendJson(res, 200, { ok: true, counts: recordCounts(workspace, ctx.logger) });
			}

			if (action === 'optimize') {
				if (method !== 'POST') return sendText(res, 405, 'method not allowed');
				if (workspace === null) return sendJson(res, 400, { ok: false, error: '请先选择工作区文件夹' });
				const runningOptimize = [...jobs.values()].find((job) => job.status === 'running');
				if (runningOptimize !== undefined) {
					return sendJson(res, 409, { ok: false, error: `已经有一个任务在跑（${String(runningOptimize.name || runningOptimize.id)}），等它结束再优化` });
				}
				const body = await readJsonBody(req);
				const source = findRecord(workspace, body.id, ctx.logger);
				if (source === null) return sendJson(res, 404, { ok: false, error: '记录不存在' });
				if (source.status === 'working') return sendJson(res, 400, { ok: false, error: '先把它「完成」存进历史记录或收藏，再优化' });
				if (effectiveRoute() === null) return sendJson(res, 400, { ok: false, error: '优化需要可用的模型，请先在顶部选择模型' });
				const job = startOptimizeJob(source, {
					hint: body.hint,
					autoInstall: body.autoInstall === true,
					overwrite: body.overwrite === true,
					packId: typeof body.packId === 'string' ? body.packId : undefined,
					compress: body.compress === true,
				});
				return sendJson(res, 200, { ok: true, job: jobBrief(job) });
			}

			if (action === 'packs') {
				if (method !== 'GET') return sendText(res, 405, 'method not allowed');
				const packs = settings.nonameRoot === '' ? [] : listPacks(settings.nonameRoot);
				return sendJson(res, 200, {
					ok: true,
					nonameRoot: settings.nonameRoot,
					nonameFound: settings.nonameRoot !== '' && existsSync(join(settings.nonameRoot, 'apps', 'core')),
					packs,
					suggested: packs.find((pack) => pack.id === 'diy')?.id ?? packs[0]?.id ?? 'diy',
				});
			}

			if (action === 'install') {
				if (method !== 'POST') return sendText(res, 405, 'method not allowed');
				if (workspace === null) return sendJson(res, 400, { ok: false, error: '请先选择工作区文件夹' });
				const body = await readJsonBody(req);
				const record = findRecord(workspace, body.id, ctx.logger);
				if (record === null) return sendJson(res, 404, { ok: false, error: '记录不存在' });
				const result = installRecord(record, {
					packId: body.packId ?? body.packName,
					portraitJpeg: body.portraitJpeg,
					overwrite: body.overwrite === true,
				});
				return sendJson(res, 200, { ok: true, ...result });
			}

			if (action === 'open-folder') {
				if (method !== 'POST') return sendText(res, 405, 'method not allowed');
				if (workspace === null) return sendJson(res, 400, { ok: false, error: '请先选择工作区文件夹' });
				const body = await readJsonBody(req);
				const record = findRecord(workspace, body.id, ctx.logger);
				const folder = record === null ? workspace : record.__dir;
				try {
					const child = spawn('explorer', [folder], { detached: true, stdio: 'ignore' });
					child.unref();
				} catch (error) {
					return sendJson(res, 500, { ok: false, error: `打不开文件夹：${error?.message ?? error}` });
				}
				return sendJson(res, 200, { ok: true, folder });
			}

			return sendJson(res, 404, { ok: false, error: `未知接口 ${action}` });
		} catch (error) {
			ctx.logger?.warn('dsh-noname: %s failed (%s)', action, error?.message ?? error);
			if (!res.headersSent) sendJson(res, 500, { ok: false, error: String(error?.message ?? error) });
		}
	};

	ctx.effect(
		() =>
			ctx.webServer.register({
				kind: 'prefix',
				path: ROUTE,
				handler,
			}),
		'dsh-noname: route',
	);

	registerTools(ctx, {
		state: () => statePayload(),		match: (description, categories, limit) => matchSkills(library(), description, categories, settings.nonameRoot, limit),
		library: () => library(),
		pitfalls: () => loadPitfalls(ctx.logger),
		generate: runGenerate,
		optimize: optimizeRecord,
		install: installRecord,
		setWorkspace: (path) => {
			workspace = ensureWorkspace(path);
			settings.workspace = workspace;
			saveSettings(settings);
			return workspace;
		},
		workspace: () => workspace,
		settings,
		recordMeta,
		findRecord: (id) => (workspace === null ? null : findRecord(workspace, id, ctx.logger)),
		moveRecord: (record, status) => (workspace === null ? null : moveRecord(workspace, record, status, ctx.logger)),
		deleteRecord: (record) => {
			if (workspace === null) return false;
			rmSync(record.__dir, { recursive: true, force: true });
			return true;
		},
		counts: () => (workspace === null ? { working: 0, history: 0, favorites: 0 } : recordCounts(workspace, ctx.logger)),
	});
}

/* -------------------------------------------------------------------------- */
/* Agent tools                                                                */
/* -------------------------------------------------------------------------- */

/** @returns one text tool output definition. */
function textOutput() {
	return {
		schema: { type: 'string' },
		render(_args, value) {
			return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }];
		},
	};
}

/**
 * Expose the same operations to the agent, so a conversation can drive the
 * forge without clicking through the panel.
 * @param handle - closures over the route's live state.
 */
function registerTools(ctx, handle) {
	const tools = ctx.get('tools');
	if (tools === undefined || typeof tools.register !== 'function') return;
	const disposers = [];
	const register = (definition) => {
		try {
			disposers.push(tools.register(definition));
		} catch (error) {
			ctx.logger?.warn('dsh-noname: cannot register %s (%s)', definition.name, error?.message ?? error);
		}
	};

	register({
		name: 'noname_forge_state',
		description: '无名杀武将工坊的状态：工作区路径与三个文件夹的记录数、参考库规模、当前模型、以及全部记录（草稿/历史/收藏）。',
		parameters: { type: 'object', properties: {}, additionalProperties: false },
		output: textOutput(),
		async execute() {
			const state = await handle.state();
			const lines = [
				`插件：v${pluginVersion()}`,
				`工作区：${state.workspace.ready ? state.workspace.path : '未选择（面板里先选工作区）'}`,
				`记录：制作中 ${state.workspace.counts.working} / 历史 ${state.workspace.counts.history} / 收藏 ${state.workspace.counts.favorites}`,
				`无名杀源码：${state.nonameRoot}（${state.nonameFound ? '可用' : '未找到'}）`,
				`参考库：${state.library.skillsTotal} 个技能，${state.library.categories.length} 类`,
				`易错库：${state.pitfalls?.total ?? 0} 条，${state.pitfalls?.categories?.length ?? 0} 类`,
				`模型：${state.model === null ? '无（生成会走内置模板）' : `${state.model.provider}/${state.model.model}`}`,
				`输出上限：${state.model === null ? '—' : `${state.model.maxTokens} tokens（${state.model.maxTokensSource === 'model' ? '模型声明的最大输出' : state.model.maxTokensSource === 'env' ? 'DSH_NONAME_MAX_TOKENS' : '插件默认'}）`}`,
				'',
				'记录列表：',
				...state.records.slice(0, 40).map(
					(record) =>
						`- ${record.id}｜${record.name} V${record.version}（${record.status}）${record.skillCount} 技 ${record.generator} ${record.updatedAt}`,				),
			];
			return lines.join('\n');
		},
	});

	register({
		name: 'noname_forge_library',
		description: '查询无名杀技能参考库：列分类目录、看某分类的范例代码、看某个效果/时机标签的范例、按时机矩阵看常见写法、按技能 id 取全文，或按一段技能描述检索相似的真实技能。',
		parameters: {
			type: 'object',
			properties: {
				category: { type: 'string', description: '类别 id，如 normal/lock/awake/limited/zhu/trigger/active' },
				tag: { type: 'string', description: '细分标签 id，如 draw/discard/damageEnd/useCardAfter/subSkill' },
				event: { type: 'string', description: '触发时机矩阵行，如 damageEnd / useCardAfter / phaseZhunbeiBegin' },
				skill: { type: 'string', description: '技能 id，取该技能的完整源码' },
				description: { type: 'string', description: '一段技能描述，检索相似技能' },
				categories: { type: 'array', items: { type: 'string' }, description: '检索时限定类别' },
				limit: { type: 'number', description: '条数，默认 5' },
			},
			additionalProperties: false,
		},
		output: textOutput(),
		async execute(args) {
			const input = args !== null && typeof args === 'object' ? args : {};
			const lib = handle.library();
			if (lib === null) return '参考库缺失，请在面板里点「重建参考库」。';
			if (typeof input.skill === 'string' && input.skill !== '') {
				const entry = (lib.index ?? []).find((candidate) => candidate?.id === input.skill);
				if (entry === undefined) return `没有技能 ${input.skill}`;
				const code = codeFromSource(handle.settings.nonameRoot, entry.pack, entry.id) ?? lib.codes?.[entry.id] ?? null;
				return [
					`技能 ${entry.name}（${entry.id} · ${entry.pack}）`,
					`类别：${(entry.cats ?? []).join('/') || '无'}`,
					(entry.tags ?? []).length > 0 ? `标签：${entry.tags.join('/')}` : '',
					entry.event ? `时机：${entry.event}` : '',
					`描述：${entry.desc}`,
					'',
					code ?? '（源码目录不可用，无法取全文）',
				]
					.filter((line, at, all) => line !== '' || all[at - 1] !== '')
					.join('\n');
			}
			if (typeof input.tag === 'string' && input.tag !== '') {
				const found = (lib.subcategories ?? []).find((candidate) => candidate?.id === input.tag);
				if (found === undefined) {
					return [
						`没有标签 ${input.tag}。可用标签：`,
						...(lib.subcategories ?? []).map((entry) => `- ${entry.id}（${entry.name}）：${entry.count}`),
					].join('\n');
				}
				return [
					`# ${found.name}（${found.id} · ${found.kind ?? 'effect'}）共 ${found.count} 个技能`,
					`概述：${found.summary}`,
					'',
					...(found.examples ?? [])
						.slice(0, Number(input.limit) || 4)
						.map((example) => `## ${example.name}（${example.skill} · ${example.pack}）\n${example.description}\n\`\`\`js\n${example.code}\n\`\`\``),
				].join('\n');
			}
			if (typeof input.event === 'string' && input.event !== '') {
				const row = (lib.matrix ?? []).find((candidate) => candidate?.event === input.event);
				if (row === undefined) {
					return [
						`没有时机 ${input.event}。可用时机：`,
						...(lib.matrix ?? []).map((entry) => `- ${entry.event}（${entry.name}）：${entry.count}`),
					].join('\n');
				}
				const tags = Object.entries(row.tags ?? {})
					.sort((left, right) => Number(right[1]) - Number(left[1]))
					.map(([id, count]) => `${id}×${count}`)
					.join('、');
				return [
					`# 时机 ${row.name}（${row.event}）共 ${row.count} 个技能`,
					`常见效果：${tags || '（无统计）'}`,
					'',
					...(row.examples ?? [])
						.slice(0, Number(input.limit) || 3)
						.map((example) => `## ${example.name}（${example.skill} · ${example.pack}）\n${example.description}\n\`\`\`js\n${example.code}\n\`\`\``),
				].join('\n');
			}
			if (typeof input.description === 'string' && input.description !== '') {
				const matches = handle.match(input.description, Array.isArray(input.categories) ? input.categories : [], Number(input.limit) || 5);
				if (matches.length === 0) return '没有找到相似技能。';
				return matches
					.map(
						(item) =>
							`## ${item.name}（${item.id} · ${item.pack} · ${item.score}）\n类别：${item.cats.join('/') || '无'}${
								(item.tags ?? []).length > 0 ? `\n标签：${item.tags.join('/')}` : ''
							}${item.event ? `\n时机：${item.event}` : ''}\n描述：${item.description}\n\`\`\`js\n${item.code}\n\`\`\``,
					)
					.join('\n\n');
			}
			if (typeof input.category === 'string' && input.category !== '') {
				const found = (lib.categories ?? []).find((candidate) => candidate?.id === input.category);
				if (found === undefined) return `没有类别 ${input.category}`;
				return [
					`# ${found.name}（${found.id}）共 ${found.count} 个技能`,
					`概述：${found.summary}`,
					'',
					'制作想法：',
					...(found.design ?? []).map((line) => `- ${line}`),
					'',
					'关键字段：',
					...(found.api ?? []).map((line) => `- ${line}`),
					'',
					...(found.examples ?? [])
						.slice(0, Number(input.limit) || 3)
						.map((example) => `## ${example.name}（${example.skill} · ${example.pack}）\n${example.description}\n\`\`\`js\n${example.code}\n\`\`\``),
				].join('\n');
			}
			return [
				`参考库 v${lib.version ?? 1}：${lib.source?.skillsTotal ?? 0} 个技能，扫描 ${lib.source?.filesScanned ?? 0} 个文件；${(lib.categories ?? []).length} 个类别、${(lib.subcategories ?? []).length} 个细分标签、${(lib.matrix ?? []).length} 个时机、${Object.keys(lib.codes ?? {}).length} 段缓存源码。`,
				...categoryDirectory(lib).map((entry) => `- ${entry.id}（${entry.name}）：${entry.count} 个 — ${entry.summary}`),
				'',
				'细分标签：',
				...(lib.subcategories ?? []).map((entry) => `- ${entry.id}（${entry.name}）：${entry.count}`),
				'',
				'时机矩阵：',
				...(lib.matrix ?? []).map((row) => `- ${row.event}（${row.name}）：${row.count}`),
			].join('\n');
		},
	});

	register({
		name: 'noname_forge_pitfalls',
		description:
			'查询无名杀「易错库」（与参考库并列）：列分类、看某类全部坑、取单条（症状/根因/正误写法/自检正则），或按技能描述与代码片段检索相关易错点。写技能或自查时先查这里。',
		parameters: {
			type: 'object',
			properties: {
				category: { type: 'string', description: '分类 id，如 event/mark/character/state/api/install/prompt/animate/data/verify' },
				id: { type: 'string', description: '条目 id，取单条详情' },
				description: { type: 'string', description: '技能描述或一段自然语言，用于检索相关易错点' },
				code: { type: 'string', description: '待检查的代码片段：命中条目里的正则就说明可能踩了这个坑' },
				limit: { type: 'number', description: '条数，默认 6' },
			},
			additionalProperties: false,
		},
		output: textOutput(),
		async execute(args) {
			const input = args !== null && typeof args === 'object' ? args : {};
			const doc = handle.pitfalls();
			if (doc === null) return '易错库缺失（library/pitfalls.json）。';
			const categories = pitfallDirectory(doc);
			if (typeof input.id === 'string' && input.id !== '') {
				const entry = (doc.entries ?? []).find((candidate) => candidate?.id === input.id);
				if (entry === undefined) return `没有条目 ${input.id}。可用条目：\n${(doc.entries ?? []).map((item) => `- ${item.id}（${item.title}）`).join('\n')}`;
				const view = pitfallView(entry);
				return [
					`# ${view.title}（${view.id} · ${view.category} · ${view.severity}）`,
					`症状：${view.symptom}`,
					`根因：${view.rootCause}`,
					'',
					'## 错误写法',
					`\`\`\`js\n${view.wrong}\n\`\`\``,
					'## 正确写法',
					`\`\`\`js\n${view.right}\n\`\`\``,
					view.check.length > 0 ? `自检正则：${view.check.map((pattern) => `\`${pattern}\``).join('、')}` : '自检正则：（无，需人工看）',
					view.tags.length > 0 ? `关键词：${view.tags.join(' / ')}` : '',
				]
					.filter((line) => line !== '')
					.join('\n');
			}
			if (typeof input.category === 'string' && input.category !== '') {
				const found = categories.find((entry) => entry.id === input.category);
				if (found === undefined) {
					return [`没有分类 ${input.category}。可用分类：`, ...categories.map((entry) => `- ${entry.id}（${entry.name}）${entry.count} 条`)].join('\n');
				}
				const entries = (doc.entries ?? []).filter((entry) => entry?.category === input.category).slice(0, clampInt(input.limit, 1, 60, 20));
				return [
					`# ${found.name}（${found.id}）共 ${found.count} 条`,
					found.summary,
					'',
					...entries.map((entry) => {
						const view = pitfallView(entry);
						return `## ${view.title}（${view.id} · ${view.severity}）\n症状：${view.symptom}\n别写：\`${String(view.wrong).split('\n')[0]}\`\n应该：\`${String(view.right).split('\n')[0]}\``;
					}),
				].join('\n');
			}
			const description = typeof input.description === 'string' ? input.description : '';
			const code = typeof input.code === 'string' ? input.code : '';
			if (description !== '' || code !== '') {
				const matches = matchPitfalls(doc, { description, code, limit: clampInt(input.limit, 1, 20, 6) });
				if (matches.length === 0) return '没有命中条目：换个描述，或先用 category 浏览分类。';
				return [
					'命中的易错点（分数越高越相关）：',
					...matches.map((entry) => {
						const view = pitfallView(entry);
						return [
							`## ${view.title}（${view.id} · ${view.category} · ${view.severity} · ${entry.score}）`,
							`症状：${view.symptom}`,
							`别写：\`${String(view.wrong).split('\n')[0]}\``,
							`应该：\`${String(view.right).split('\n')[0]}\``,
						].join('\n');
					}),
				].join('\n');
			}
			return [
				`易错库 v${doc.version ?? 1}：${(doc.entries ?? []).length} 条 / ${categories.length} 类。`,
				...categories.map((entry) => `- ${entry.id}（${entry.name}）：${entry.count} 条 — ${entry.summary}`),
				'',
				'用法：传 description/code 检索；传 category 浏览；传 id 看详情。',
			].join('\n');
		},
	});

	register({
		name: 'noname_forge_generate',
		description: '按填好的武将表单生成一套无名杀武将包（character.js/skill.js/translate.js/index.js/pinyin.js），先检索参考库范例再模仿生成，结果存进工作区「制作中」。',
		parameters: {
			type: 'object',
			properties: {
				name: { type: 'string', description: '武将名称' },
				sex: { type: 'string', enum: ['male', 'female', 'double', 'none'], description: '性别' },
				group: { type: 'string', description: '势力：wei/shu/wu/qun/jin/shen/key 或自定义' },
				hp: { type: 'number', description: '体力值' },
				maxHp: { type: 'number', description: '体力上限，省略等于体力值' },
				hujia: { type: 'number', description: '护甲数' },
				packName: { type: 'string', description: '包名（小写字母），可省略' },
				workspace: { type: 'string', description: '工作区文件夹路径。还没有选过工作区时必须提供，插件会在里面建「制作中 / 历史记录 / 收藏」' },
				skills: {
					type: 'array',
					description: '技能数组',
					items: {
						type: 'object',
						properties: {
							name: { type: 'string' },
							description: { type: 'string', description: '技能描述原文' },
							categories: { type: 'array', items: { type: 'string' }, description: '类别 id：lock/zhu/awake/limited/convert/mission/hidden/formation/persist/derivation/trigger/active/phase/global/equip' },
						},
						required: ['description'],
						additionalProperties: false,
					},
				},
			},
			required: ['name', 'skills'],
			additionalProperties: false,
		},
		output: textOutput(),
		async execute(args) {
			const input = args !== null && typeof args === 'object' ? args : {};
			if (typeof input.workspace === 'string' && input.workspace.trim() !== '') handle.setWorkspace(input.workspace.trim());
			const out = await handle.generate(input, new AbortController().signal);
			return [
				`已生成：${out.record.name}（id ${out.id}，${out.analysis.generator}）`,
				`命中范例：${out.analysis.matches.map((item) => `${item.name}(${item.pack})`).join('、') || '无'}`,
				...(out.analysis.notes ?? []).map((note) => `- ${note}`),
				...(out.warnings ?? []).map((note) => `! ${note}`),
				'',
				...Object.entries(out.files).map(([file, text]) => `## ${file}\n\`\`\`js\n${text}\n\`\`\``),
			].join('\n');
		},
	});

	register({
		name: 'noname_forge_records',
		description: '管理无名杀武将记录：列出、读取、改状态（working/history/favorite）、装进无名杀（默认追加到 DIY 包）、优化一条已完成的记录（生成新版本，旧版本保留）、删除。',
		parameters: {
			type: 'object',
			properties: {
				action: { type: 'string', enum: ['list', 'get', 'status', 'delete', 'optimize', 'install'], description: '操作' },
				id: { type: 'string', description: '记录 id' },
				status: { type: 'string', enum: ['working', 'history', 'favorite'], description: '目标状态' },
				hint: { type: 'string', description: 'optimize 时这一轮要修的点，留空则让模型自查' },
				packId: { type: 'string', description: 'install/optimize 时要装进的包（游戏里已有的包，如 diy）；省略则装进记录自己的包，该包不存在时落回 diy' },
				overwrite: { type: 'boolean', description: 'install/optimize 时是否覆盖旧武将代码（同 id 就地替换，备份照旧）' },
			},
			required: ['action'],
			additionalProperties: false,
		},
		output: textOutput(),
		async execute(args) {
			const input = args !== null && typeof args === 'object' ? args : {};
			if (input.action === 'list') {
				const state = await handle.state();
				if (!state.workspace.ready) return '还没有选择工作区。';
				if (state.records.length === 0) return '工作区里还没有记录。';
				return state.records
					.map(
						(record) =>
							`- ${record.id}｜${record.name} V${displayVersion(record)}（${record.status}）${record.skillCount} 技｜${record.updatedAt}`,
					)
					.join('\n');
			}
			const record = handle.findRecord(String(input.id ?? ''));
			if (record === null) return `没有记录 ${input.id}`;
			if (input.action === 'get') {
				return [
					`${record.name} V${displayVersion(record)}（${record.id}）${record.status}`,
					`性别 ${record.sex} 势力 ${record.group} 体力 ${record.hp}/${record.maxHp} 护甲 ${record.hujia}`,
					`包名 ${record.ids?.pack} 角色 ${record.ids?.character}`,
					record.parentId === null || record.parentId === undefined ? '首个版本' : `基于 ${String(record.parentId)} V${String(record.basedOnVersion ?? '1.0')}`,
					'',
					...(record.form?.skills ?? []).map((skill) => `- ${skill.name}（${skill.id}）${skill.description}`),
				].join('\n');
			}
			if (input.action === 'status') {
				if (!['working', 'history', 'favorite'].includes(String(input.status))) return '状态不合法。';
				const moved = handle.moveRecord(record, String(input.status));
				return moved === null ? '移动失败。' : `${record.name} 已移到 ${input.status}（${FOLDERS[input.status]}）。`;
			}
			if (input.action === 'optimize') {
				if (record.status === 'working') return '先把它「完成」存进历史记录或收藏，再优化。';
				const out = await handle.optimize(
					record,
					{ hint: String(input.hint ?? ''), autoInstall: input.overwrite === true, overwrite: input.overwrite === true, packId: typeof input.packId === 'string' ? input.packId : undefined },
					new AbortController().signal,
				);
				return [
					`已生成 ${out.record.name} V${out.version}（id ${out.id}，基于 V${displayVersion(record)}）`,
					...(out.analysis.notes ?? []).map((note) => `- ${note}`),
					...(out.warnings ?? []).map((note) => `! ${note}`),
					'',
					...Object.entries(out.files).map(([file, text]) => `## ${file}\n\`\`\`js\n${text}\n\`\`\``),
				].join('\n');
			}
			if (input.action === 'install') {
				const out = handle.install(record, {
					packId: typeof input.packId === 'string' ? input.packId : undefined,
					overwrite: input.overwrite === true,
				});
				return [
					`已安装：${record.name} → ${out.packId}（${out.mode === 'overwrite' ? '覆盖旧武将' : '追加进已有包'}）`,
					...(out.steps ?? []).map((line) => `- ${line}`),
					out.backupDir === '' ? '' : `备份：${out.backupDir}`,
				]
					.filter((line) => line !== '')
					.join('\n');
			}
			if (input.action === 'delete') {
				handle.deleteRecord(record);
				return `已删除 ${record.name}（${record.id}）。`;
			}
			return '未知操作。';
		},
	});

	ctx.effect(() => () => {
		for (const dispose of disposers) {
			try {
				dispose();
			} catch {
				// An already-disposed registration is not an error.
			}
		}
	}, 'dsh-noname: tools');
}

/* -------------------------------------------------------------------------- */
/* Test surface                                                               */
/* -------------------------------------------------------------------------- */

/** Pure helpers exposed for `scripts/selftest.mjs`; not part of the plugin API. */
export const __internal = {
	normalizeForm,
	synthesizeFiles,
	synthesizeSkill,
	matchSkills,
	matchPitfalls,
	pitfallHits,
	pitfallBriefs,
	pitfallDirectory,
	pitfallView,
	pitfallsFor,
	loadPitfalls,
	extractTopLevelEntry,
	codeFromSource,
	balances,
	inspectFile,
	bigrams,
	loadLibrary,
	parseDataUrl,
	pngSize,
	parseModelReply,
	acceptModelFiles,
	repairJson,
	detectNoname,
	generateFiles,
	streamOnce,
	findExportedObject,
	matchingBrace,
	entryIndent,
	addObjectEntries,
	estimateTokens,
	compactSource,
	measurePrompt,
	entryKey,
	costScopeIssues,
	viewAsCardIssues,
	knownCardKeys,
	appendThinking,
	capThinking,
	removeObjectEntries,
	recordEntries,
	appendToExistingPack,
	syncDistBundle,
	findConstObject,
	addAtRange,
	removeAtRange,
	splitObjectEntries,
	listPacks,
	parsesAsModule,
	asEntry,
	attachSkills,
	repairPackKeys,
	packKeyIssues,
	returnedPackKeys,
	completeGeneratedPack,
	ensureSortEntry,
};
