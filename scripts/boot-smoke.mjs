// Headless smoke test for the built character packs.
//
// `init/loading`'s loadCharacter walks every key a pack returns from
// game.import("character") and copies it into the matching `lib` table. A key
// without a `lib` counterpart (for example `pinyin` instead of `pinyins`)
// throws there and the whole game fails to boot. This script reproduces that
// loop against the real `dist/character/*.js` bundles with "noname" stubbed
// out, so such a pack fails here instead of in the browser.
//
// Usage: node scripts/boot-smoke.mjs [distDir]
import { registerHooks } from 'node:module';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const distDir = process.argv[2] ?? 'D:/deepseek project/无名杀/明月杀/noname/dist';
const characterDir = join(distDir, 'character');
if (!existsSync(characterDir)) {
	console.error('missing dist dir:', characterDir);
	process.exit(2);
}

/* ------------------------------------------------------------------ stub --- */

function deepStub(label = 'stub') {
	return new Proxy(function () {}, {
		get(target, prop) {
			if (prop === Symbol.toPrimitive) return () => '';
			if (prop === Symbol.iterator) return function* () {};
			if (prop === 'then') return undefined;
			if (prop === 'toString' || prop === 'valueOf') return () => `[${label}]`;
			if (prop === 'length') return 0;
			return deepStub(`${label}.${String(prop)}`);
		},
		apply: () => deepStub(`${label}()`),
		construct: () => deepStub(`new ${label}`),
		has: () => true,
		ownKeys: () => [],
		getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true, value: undefined }),
	});
}

const packs = [];
const lib = {
	character: {},
	characterPack: {},
	characterSort: {},
	skill: {},
	translate: {},
	pinyins: {},
	card: {},
	cardPack: {},
	cardType: {},
	characterFilter: {},
	characterTitle: {},
	characterIntro: {},
	dynamicTranslate: {},
	perfectPair: {},
	characterSubstitute: {},
	characterInitFilter: {},
	connectBanned: {},
	connectCharacterPack: [],
	hiddenCharacters: [],
	characterGuozhanFilter: new Set(),
	skilllist: new Set(),
	filter: deepStub('filter'),
	element: deepStub('element'),
	config: {
		mode: 'identity',
		characters: [],
		forbidai: { add() {} },
		game: {},
	},
};
// Packs touch a few browser globals while they are being evaluated.
globalThis.window = globalThis;
globalThis.document = deepStub('document');
const env = {
	lib,
	game: {
		import(name, fn) {
			packs.push({ name, config: fn() });
		},
	},
	_status: {},
	ai: deepStub('ai'),
	get: deepStub('get'),
	ui: deepStub('ui'),
	router: deepStub('router'),
	missing: (name) => deepStub(name),
};

/** @returns a stub module whose named exports match the parent's imports. */
function stubSource(parentUrl) {
	const names = new Set();
	let source = '';
	try {
		source = readFileSync(new URL(parentUrl), 'utf8');
	} catch {
		return null;
	}
	for (const match of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']noname["']/g)) {
		for (const part of match[1].split(',')) {
			const name = part.trim().split(/\s+as\s+/)[0].trim();
			if (name !== '') names.add(name);
		}
	}
	for (const match of source.matchAll(/import\s*\*\s*as\s+([A-Za-z_$][\w$]*)\s*from\s*["']noname["']/g)) {
		names.add(match[1]);
	}
	const known = new Set(Object.keys(env));
	const lines = ['const env = globalThis.__bootSmokeEnv;'];
	for (const name of names) {
		if (known.has(name)) lines.push(`export const ${name} = env[${JSON.stringify(name)}];`);
		else lines.push(`export const ${name} = env.missing(${JSON.stringify(name)});`);
	}
	lines.push('export default env.game;');
	return lines.join('\n');
}

registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier === 'noname') {
			return { url: `noname:stub?${encodeURIComponent(context.parentURL ?? '')}`, shortCircuit: true };
		}
		return nextResolve(specifier, context);
	},
	load(url, context, nextLoad) {
		if (url.startsWith('noname:stub')) {
			const parentUrl = decodeURIComponent(url.split('?')[1] ?? '');
			const source = stubSource(parentUrl);
			return { format: 'module', source: source ?? 'const env = globalThis.__bootSmokeEnv;\nexport default env.game;', shortCircuit: true };
		}
		return nextLoad(url, context);
	},
});

// The stub modules read the shared environment from globalThis.
globalThis.__bootSmokeEnv = env;

/* ------------------------------------------------------------- load packs --- */

const bundles = readdirSync(characterDir).filter((file) => file.endsWith('.js'));
const loadErrors = [];
for (const file of bundles) {
	try {
		await import(pathToFileURL(join(characterDir, file)).href);
	} catch (error) {
		loadErrors.push({ file, error });
	}
}

/* ------------------------------------------------- replicate loadCharacter --- */

const failures = [];
const warnings = [];
for (const pack of packs) {
	const config = pack.config;
	if (config === null || typeof config !== 'object') {
		failures.push(`${pack.name}: game.import 没有返回对象`);
		continue;
	}
	const name = config.name ?? pack.name;
	for (const key in config) {
		if (key === 'name' || key === 'mode' || key === 'forbid' || key === 'connect') continue;
		const value = config[key];
		const table = lib[key];
		if (table === undefined) {
			failures.push(`${name}: 返回了 lib 里不存在的键 ${key}（loadCharacter 会在这里崩溃）`);
			continue;
		}
		if (Array.isArray(table) && Array.isArray(value)) continue;
		if (value === null || typeof value !== 'object') {
			failures.push(`${name}.${key}: 值是 ${value === null ? 'null' : typeof value}，期望对象`);
			continue;
		}
		// Mirror the engine: an unset entry is copied, a duplicate is only logged.
		for (const id in value) {
			const entry = value[id];
			if (key === 'character') {
				if (Array.isArray(entry)) {
					if (!Array.isArray(entry[3])) failures.push(`${name}.character.${id}: 数组格式第 4 位不是技能数组`);
				} else if (entry === null || typeof entry !== 'object') {
					failures.push(`${name}.character.${id}: 不是对象也不是数组`);
				} else if (entry.skills !== undefined && !Array.isArray(entry.skills)) {
					failures.push(`${name}.character.${id}: skills 不是数组`);
				}
			}
			if (table[id] == null) {
				table[id] = entry;
			} else if (Array.isArray(table[id]) && Array.isArray(entry)) {
				table[id].push(...entry);
			}
		}
	}
}

for (const [id, entry] of Object.entries(lib.character)) {
	if (entry === null || typeof entry !== 'object') continue;
	const skills = Array.isArray(entry) ? (entry[3] ?? []) : (entry.skills ?? []);
	for (const skill of skills) {
		lib.skilllist.add(skill);
		if (lib.skill[skill] === undefined) warnings.push(`${id}: 技能 ${skill} 在 lib.skill 里找不到`);
	}
	if (lib.translate[id] === undefined) warnings.push(`${id}: 缺少 lib.translate 里的武将名`);
}
for (const [id, text] of Object.entries(lib.translate)) {
	if (typeof text !== 'string' && !Array.isArray(text)) warnings.push(`translate.${id} 不是字符串（${typeof text}）`);
}
for (const [id, value] of Object.entries(lib.pinyins)) {
	if (!Array.isArray(value)) warnings.push(`pinyins.${id} 不是数组`);
}

console.log(`bundles: ${bundles.length}, packs: ${packs.length}, characters: ${Object.keys(lib.character).length}`);
for (const pack of packs) {
	const config = pack.config ?? {};
	const count = (table) => (table !== null && typeof table === 'object' ? Object.keys(table).length : 0);
	console.log(
		`pack ${config.name ?? pack.name}: character=${count(config.character)} skill=${count(config.skill)} translate=${count(config.translate)} pinyins=${count(config.pinyins)} sort=${count(config.characterSort)}`,
	);
}
for (const item of loadErrors) console.log('IMPORT-FAIL', item.file, String(item.error).split('\n')[0]);
for (const line of failures.slice(0, 40)) console.log('FAIL', line);
for (const line of warnings.slice(0, 40)) console.log('WARN', line);
console.log(`import errors: ${loadErrors.length}, failures: ${failures.length}, warnings: ${warnings.length}`);
process.exitCode = failures.length === 0 ? 0 : 1;
