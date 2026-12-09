// Guard the one bug that kills the whole game: a character pack that returns a
// key `init/loading`'s loadCharacter cannot find in `lib` (for example `pinyin`
// instead of `pinyins`) throws while copying entries and the boot fails.
//
// Usage: node scripts/packkeys-check.mjs [nonameRoot ...]
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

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
	'characterSubstitute',
	'characterReplace',
	'characterInitFilter',
]);

function matchingBrace(text, start) {
	let depth = 0;
	let quote = null;
	for (let index = start; index < text.length; index += 1) {
		const char = text[index];
		if (quote !== null) {
			if (char === '\\') index += 1;
			else if (char === quote) quote = null;
			continue;
		}
		if (char === '"' || char === "'" || char === '`') {
			quote = char;
			continue;
		}
		if (char === '{' || char === '[' || char === '(') depth += 1;
		else if (char === '}' || char === ']' || char === ')') {
			depth -= 1;
			if (depth === 0) return index;
		}
	}
	return -1;
}

export function returnedPackKeys(text) {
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
		const before = body.slice(0, index).replace(/\s+$/, '');
		const previous = before.slice(-1);
		if (previous !== '' && previous !== ',' && previous !== '{') continue;
		const match = /^([A-Za-z_$][\w$]*)\s*(?=[,:])/.exec(body.slice(index));
		if (match === null) continue;
		keys.push(match[1]);
		index += match[1].length - 1;
	}
	return keys;
}

function collectTargets(root) {
	const targets = [];
	for (const sub of ['character', join('src', 'character')]) {
		const dir = join(root, 'dist', sub);
		if (!existsSync(dir)) continue;
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			if (entry.isFile() && entry.name.endsWith('.js')) targets.push(join(dir, entry.name));
		}
	}
	const srcDir = join(root, 'apps', 'core', 'character');
	if (existsSync(srcDir)) {
		for (const pack of readdirSync(srcDir, { withFileTypes: true })) {
			if (!pack.isDirectory()) continue;
			const file = join(srcDir, pack.name, 'index.js');
			if (existsSync(file)) targets.push(file);
		}
	}
	return targets;
}

const roots = process.argv.length > 2 ? process.argv.slice(2) : ['D:/deepseek project/无名杀/明月杀/noname'];
let problems = 0;
for (const root of roots) {
	for (const file of collectTargets(root)) {
		const keys = returnedPackKeys(readFileSync(file, 'utf8'));
		if (keys === null) {
			// Only real pack entries must register through game.import.
			if (file.endsWith('index.js')) {
				console.log('NO-RETURN', file);
				problems += 1;
			}
			continue;
		}
		const bad = [...new Set(keys.filter((key) => !PACK_KEYS.has(key)))];
		if (bad.length > 0) {
			console.log('BAD', file, '->', bad.join(','));
			problems += 1;
		}
	}
}
console.log(problems === 0 ? 'ALL PACK KEYS OK' : `PROBLEMS: ${problems}`);
process.exitCode = problems === 0 ? 0 : 1;
