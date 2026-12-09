#!/usr/bin/env node
// build-library.mjs — scan every noname character pack, classify all skills and
// emit library/reference.json (v2) + library/summary.md.
//
// Usage:
//   node scripts/build-library.mjs [--root <noname root>] [--out <reference.json|dir>]
//
// No dependencies. Tolerant hand written scanner: it walks the source once,
// tracks strings / template literals / regex literals / comments and uses brace
// matching to slice every top level object property of a `skill*.js` file.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const BUNDLE_DIR = path.resolve(SCRIPT_DIR, "..");
const DEFAULT_ROOT = "D:\\deepseek project\\无名杀\\noname";

// ---------------------------------------------------------------------------
// cli
// ---------------------------------------------------------------------------

function parseArgs(argv) {
	const opts = { root: DEFAULT_ROOT, out: path.join(BUNDLE_DIR, "library", "reference.json") };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--root") opts.root = argv[++i];
		else if (a === "--out") opts.out = argv[++i];
		else if (a === "--help" || a === "-h") {
			console.log("node scripts/build-library.mjs [--root <noname root>] [--out <reference.json|dir>]");
			process.exit(0);
		}
	}
	opts.out = path.resolve(opts.out);
	if (!opts.out.toLowerCase().endsWith(".json")) opts.out = path.join(opts.out, "reference.json");
	return opts;
}

// ---------------------------------------------------------------------------
// tolerant javascript scanning
// ---------------------------------------------------------------------------

// keywords after which a `/` starts a regex literal instead of a division
const REGEX_KEYWORDS = new Set([
	"return", "typeof", "instanceof", "in", "of", "new", "delete", "void",
	"do", "else", "case", "yield", "await", "throw",
]);

function isRegexStart(src, i) {
	let j = i - 1;
	while (j >= 0) {
		const c = src[j];
		if (c === " " || c === "\t" || c === "\n" || c === "\r") j--;
		else break;
	}
	if (j < 0) return true;
	const c = src[j];
	if ("(,=:[!&|?{};+-*%<>~^".includes(c)) return true;
	if (/[\w$]/.test(c)) {
		let k = j;
		while (k >= 0 && /[\w$]/.test(src[k])) k--;
		return REGEX_KEYWORDS.has(src.slice(k + 1, j + 1));
	}
	return false;
}

function skipString(src, i, quote) {
	let j = i + 1;
	while (j < src.length) {
		const c = src[j];
		if (c === "\\") {
			j += 2;
			continue;
		}
		if (c === quote) return j + 1;
		if (c === "\n") return j; // unterminated, bail out at eol
		j++;
	}
	return src.length;
}

function skipRegex(src, i) {
	let j = i + 1;
	let inClass = false;
	while (j < src.length) {
		const c = src[j];
		if (c === "\\") {
			j += 2;
			continue;
		}
		if (c === "[") inClass = true;
		else if (c === "]") inClass = false;
		else if (c === "/" && !inClass) {
			j++;
			while (j < src.length && /[a-z]/i.test(src[j])) j++;
			return j;
		} else if (c === "\n") return j;
		j++;
	}
	return src.length;
}

// top level property key at the beginning of a line: `\tkey: {` or `    key: {`
const KEY_LINE = /^[\t ]{1,8}([A-Za-z_$][\w$]*)[ \t]*:[ \t]*\{/;

/**
 * Slice every `key: { ... }` block that sits at brace depth 1 (i.e. directly
 * inside the exported object) of a source file.
 * @returns {{key: string, code: string}[]}
 */
function scanTopLevelBlocks(src) {
	const blocks = [];
	const stack = [{ kind: "code", braces: 0, interp: false }];
	let cap = null; // { key, start }
	const n = src.length;
	let i = 0;
	while (i < n) {
		const top = stack[stack.length - 1];
		const c = src[i];

		if (top.kind === "tmpl") {
			if (c === "\\") {
				i += 2;
				continue;
			}
			if (c === "`") {
				stack.pop();
				i++;
				continue;
			}
			if (c === "$" && src[i + 1] === "{") {
				stack.push({ kind: "code", braces: 0, interp: true });
				i += 2;
				continue;
			}
			i++;
			continue;
		}

		// code context
		if (c === "/" && src[i + 1] === "/") {
			const e = src.indexOf("\n", i);
			i = e < 0 ? n : e;
			continue;
		}
		if (c === "/" && src[i + 1] === "*") {
			const e = src.indexOf("*/", i + 2);
			i = e < 0 ? n : e + 2;
			continue;
		}
		if (c === '"' || c === "'") {
			i = skipString(src, i, c);
			continue;
		}
		if (c === "`") {
			stack.push({ kind: "tmpl" });
			i++;
			continue;
		}
		if (c === "/" && isRegexStart(src, i)) {
			i = skipRegex(src, i);
			continue;
		}
		if (c === "{") {
			top.braces++;
			i++;
			continue;
		}
		if (c === "}") {
			if (top.braces === 0 && top.interp) {
				stack.pop();
				i++;
				continue;
			}
			top.braces--;
			// block ends when the depth falls back to the object body level
			if (stack.length === 1 && top.braces === 1 && cap) {
				blocks.push({ key: cap.key, code: src.slice(cap.start, i + 1) });
				cap = null;
			}
			i++;
			continue;
		}
		// inside the exported object body, right after a newline, try to read a key
		if (c === "\n" && stack.length === 1 && top.braces === 1 && !cap) {
			const m = KEY_LINE.exec(src.slice(i + 1, i + 260));
			if (m) {
				const lead = m[0].length - m[0].replace(/^[\t ]+/, "").length;
				cap = { key: m[1], start: i + 1 + lead };
				i = i + 1 + lead;
				continue;
			}
		}
		i++;
	}
	return blocks;
}

// ---------------------------------------------------------------------------
// translate.js parsing (name / _info / _info_<mode> / _append)
// ---------------------------------------------------------------------------

const ESCAPES = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", "0": "\0" };

function unescapeJs(raw) {
	let out = "";
	for (let i = 0; i < raw.length; i++) {
		const c = raw[i];
		if (c !== "\\") {
			out += c;
			continue;
		}
		const d = raw[++i];
		if (d === undefined) break;
		if (d === "u") {
			const hex = raw.slice(i + 1, i + 5);
			if (/^[0-9a-fA-F]{4}$/.test(hex)) {
				out += String.fromCharCode(parseInt(hex, 16));
				i += 4;
			} else out += "u";
		} else if (d === "x") {
			const hex = raw.slice(i + 1, i + 3);
			if (/^[0-9a-fA-F]{2}$/.test(hex)) {
				out += String.fromCharCode(parseInt(hex, 16));
				i += 2;
			} else out += "x";
		} else if (d === "\n") {
			// line continuation
		} else out += ESCAPES[d] ?? d;
	}
	return out;
}

// read a quoted string starting at src[pos]; returns { value, end }
function readStringLiteral(src, pos) {
	const quote = src[pos];
	if (quote === "`") {
		// template literal: drop ${ ... } interpolations, keep the literal text
		let out = "";
		let j = pos + 1;
		while (j < src.length) {
			const c = src[j];
			if (c === "\\") {
				out += src.slice(j, j + 2);
				j += 2;
				continue;
			}
			if (c === "`") return { value: unescapeJs(out), end: j + 1 };
			if (c === "$" && src[j + 1] === "{") {
				let depth = 1;
				j += 2;
				while (j < src.length && depth > 0) {
					const d = src[j];
					if (d === "\\") {
						j += 2;
						continue;
					}
					if (d === '"' || d === "'") {
						j = skipString(src, j, d);
						continue;
					}
					if (d === "`") {
						j = readStringLiteral(src, j).end;
						continue;
					}
					if (d === "{") depth++;
					else if (d === "}") depth--;
					j++;
				}
				continue;
			}
			out += c;
			j++;
		}
		return { value: unescapeJs(out), end: src.length };
	}
	let j = pos + 1;
	let raw = "";
	while (j < src.length) {
		const c = src[j];
		if (c === "\\") {
			raw += src.slice(j, j + 2);
			j += 2;
			continue;
		}
		if (c === quote) return { value: unescapeJs(raw), end: j + 1 };
		if (c === "\n") break;
		raw += c;
		j++;
	}
	return { value: unescapeJs(raw), end: j };
}

const TRANSLATE_LINE = /^[\t ]{1,3}([A-Za-z_$][\w$]*)[ \t]*:[ \t]*(["'`])/;

/** parse a translate*.js file into { id: {name, desc, variants, append} } */
function parseTranslate(src, into) {
	const lines = src.split("\n");
	for (let i = 0; i < lines.length; i++) {
		const m = TRANSLATE_LINE.exec(lines[i]);
		if (!m) continue;
		// the string may continue on the next lines only for template literals,
		// so re-read it from the original text at the right offset
		const offset = lines.slice(0, i).reduce((a, l) => a + l.length + 1, 0);
		const litStart = offset + m[0].length - 1;
		const { value } = readStringLiteral(src, litStart);
		const text = value.trim();
		if (!text) continue;
		const key = m[1];
		let id = null;
		let kind = null;
		let mode = "";
		const info = /_info(\w*)$/.exec(key);
		if (info) {
			id = key.slice(0, info.index);
			kind = "desc";
			mode = info[1].replace(/^_/, "");
		} else if (/_append(\w*)$/.test(key)) {
			const ap = /_append(\w*)$/.exec(key);
			id = key.slice(0, ap.index);
			kind = "append";
			mode = ap[1].replace(/^_/, "");
		} else {
			id = key;
			kind = "name";
		}
		if (!id) continue;
		const rec = into.get(id) || { name: "", desc: "", variants: {}, append: "" };
		if (kind === "name") rec.name = rec.name || text;
		else if (kind === "append") rec.append = rec.append || text;
		else if (!mode) rec.desc = rec.desc || text;
		else if (!rec.variants[mode]) rec.variants[mode] = text;
		into.set(id, rec);
	}
}

// ---------------------------------------------------------------------------
// classification
// ---------------------------------------------------------------------------

const CATEGORIES = [
	{ id: "normal", name: "普通技", kind: "default", marker: "" },
	{ id: "lock", name: "锁定技", kind: "marker", marker: "锁定技" },
	{ id: "zhu", name: "主公技", kind: "marker", marker: "主公技" },
	{ id: "awake", name: "觉醒技", kind: "marker", marker: "觉醒技" },
	{ id: "limited", name: "限定技", kind: "marker", marker: "限定技" },
	{ id: "convert", name: "转换技", kind: "marker", marker: "转换技" },
	{ id: "mission", name: "使命技", kind: "marker", marker: "使命技" },
	{ id: "hidden", name: "隐匿技", kind: "marker", marker: "隐匿技" },
	{ id: "formation", name: "阵法技", kind: "marker", marker: "阵法技" },
	{ id: "persist", name: "持恒技", kind: "marker", marker: "持恒技" },
	{ id: "derivation", name: "衍生技", kind: "marker", marker: "衍生技" },
	{ id: "trigger", name: "触发技", kind: "mechanic", marker: "" },
	{ id: "active", name: "主动技", kind: "mechanic", marker: "" },
	{ id: "phase", name: "阶段技", kind: "mechanic", marker: "" },
	{ id: "global", name: "全局技", kind: "mechanic", marker: "" },
	{ id: "equip", name: "装备技", kind: "mechanic", marker: "" },
];

const MAIN_PACKS = new Set(["standard", "diy", "refresh", "mobile", "sp", "old", "shenhua", "yijiang", "tw", "xianding", "key", "extra", "sp2", "newjiang"]);

// signals that a block really is a skill object rather than a character / card
const SKILL_SIGNAL = /(^|[\s,{(])(trigger|enable|usable|content|cost|filter|forced|init|mark|subSkill|groupSkill|ai|locked|skillAnimation|mode|zhuSkill|derivation|equipSkill|persistSkill|global|silent|unique|turn|round|marktext|judge|juexingji|zhuanhuanji|dutySkill|limited)\s*[:(]/m;
const CHAR_SIGNAL = /(^|[\s,{(])(sex|hp|maxHp|skills)\s*:/m;

function field(code, name) {
	return new RegExp("(^|[\\s,{(])" + name + "\\s*:").test(code);
}
function method(code, name) {
	return new RegExp("(^|[\\s,{(])" + name + "\\s*\\(").test(code);
}

/**
 * Official tags that lead a description, e.g. 「主公技，锁定技。①…」.
 * Naive `includes()` is wrong: many texts enumerate tags they exclude
 * (「所有不为锁定技、限定技、觉醒技…」「非主公技、非隐匿技」), so only the
 * leading run of tag tokens counts.
 */
const TAG_NAMES = ["锁定技", "主公技", "觉醒技", "限定技", "转换技", "使命技", "隐匿技", "阵法技", "持恒技", "衍生技"];
const TAG_TOKEN = new RegExp("^(" + TAG_NAMES.join("|") + ")\\s*([，。、,;：:]|\\s|$)");

function tagPrefix(text) {
	const tags = [];
	let s = (text || "").replace(/^[\s\u3000]+/, "");
	for (let guard = 0; guard < 6; guard++) {
		const m = TAG_TOKEN.exec(s);
		if (!m) break;
		tags.push(m[1]);
		s = s.slice(m[0].length).replace(/^[\s\u3000]+/, "");
	}
	return tags;
}

function classify(skill) {
	const code = skill.code;
	const cats = new Set();
	const hit = (cat, on) => {
		if (on) cats.add(cat);
	};
	const descHas = m => skill.tags.includes(m);

	hit("lock", descHas("锁定技") || (field(code, "forced") && /forced\s*:\s*true/.test(code) && !field(code, "enable") && !field(code, "usable")));
	hit("zhu", descHas("主公技") || /zhuSkill\s*:\s*true/.test(code));
	// real 觉醒技 use the `juexingji` flag; SPEC's init + mark + skillAnimation is the fallback
	hit("awake", descHas("觉醒技") || /juexingji\s*:\s*true/.test(code) || (field(code, "skillAnimation") && field(code, "mark") && method(code, "init")));
	hit("limited", descHas("限定技") || /(^|[\s,{(])limited\s*:\s*true/m.test(code) || (field(code, "mark") && field(code, "usable") && !method(code, "init") && !descHas("转换技")));
	hit("convert", descHas("转换技") || /zhuanhuanji\s*:\s*true/.test(code) || /toggle\s*:\s*true/.test(code));
	hit("mission", descHas("使命技") || /dutySkill\s*:\s*true/.test(code));
	hit("hidden", descHas("隐匿技") || /isUnseen\s*\(/.test(code) || /hiddenSkill\s*:\s*true/.test(code));
	hit("formation", descHas("阵法技") || field(code, "formation") || /frequent\s*:\s*true/.test(code));
	hit("persist", descHas("持恒技") || /persistSkill\s*:\s*true/.test(code) || /equipSkill\s*:\s*true/.test(code));
	hit("derivation", descHas("衍生技") || field(code, "derivation"));
	hit("trigger", field(code, "trigger"));
	hit("active", field(code, "enable"));
	hit("phase", /enable\s*:\s*["'`]phaseUse["'`]/.test(code) && field(code, "usable"));
	// the sources never use the literal `global: true`; a global trigger
	// (`trigger: { global: "..." }`) is the real world equivalent
	hit("global", /global\s*:\s*true/.test(code) || /trigger\s*:\s*\{[^{}]*global\s*:/.test(code));
	hit("equip", /equipSkill\s*:\s*true/.test(code));
	// 普通技 is decided after `inherit` resolution (see main): a skill that only
	// redeclares its differences must still inherit trigger/active from its parent,
	// so the default category is appended later instead of short-circuiting that.
	return [...cats];
}

// ---------------------------------------------------------------------------
// feature detection used by notes / scoring
// ---------------------------------------------------------------------------

const API_PATTERNS = [
	["player.draw", /\.draw\s*\(/],
	["chooseToDiscard", /chooseToDiscard\s*\(/],
	["player.damage", /\.damage\s*\(/],
	["player.recover", /\.recover\s*\(/],
	["player.judge", /\.judge\s*\(/],
	["chooseUseTarget", /chooseUseTarget\s*\(/],
	["chooseToUse", /chooseToUse\s*\(/],
	["chooseToRespond", /chooseToRespond\s*\(/],
	["gain", /\.gain\s*\(/],
	["loseHp", /loseHp\s*\(/],
	["useCard", /\.useCard\s*\(/],
	["logSkill", /logSkill\s*\(/],
	["get.prompt2", /get\.prompt2\s*\(/],
	["ai.order/result", /ai\s*:\s*\{[\s\S]*?(order|result)\s*:/],
	["forResult", /\.forResult\s*\(\s*\)/],
];

const FIELD_LABELS = [
	["trigger", /(^|[\s,{(])trigger\s*:/m],
	["cost", /(^|[\s,{(])(async\s+)?cost\s*\(/m],
	["content", /(^|[\s,{(])(async\s+)?content\s*\(/m],
	["enable", /(^|[\s,{(])enable\s*:/m],
	["usable", /(^|[\s,{(])usable\s*:/m],
	["filter", /(^|[\s,{(])(async\s+)?filter\s*\(/m],
	["forced", /forced\s*:\s*true/],
	["mark", /(^|[\s,{(])mark\s*:\s*true/m],
	["init", /(^|[\s,{(])init\s*[:(]/m],
	["skillAnimation", /(^|[\s,{(])skillAnimation\s*:/m],
	["zhuSkill", /zhuSkill\s*:\s*true/],
	["derivation", /(^|[\s,{(])derivation\s*:/m],
	["equipSkill", /equipSkill\s*:\s*true/],
	["global", /global\s*:\s*true/],
	["subSkill", /(^|[\s,{(])subSkill\s*:/m],
	["ai", /(^|[\s,{(])ai\s*:\s*\{/m],
	["logTarget", /(^|[\s,{(])logTarget\s*:/m],
	["prompt2", /(^|[\s,{(])prompt2\s*:/m],
	["frequent", /frequent\s*:\s*true/],
	["juexingji", /juexingji\s*:\s*true/],
	["zhuanhuanji", /zhuanhuanji\s*:\s*true/],
	["dutySkill", /dutySkill\s*:\s*true/],
	["limited", /(^|[\s,{(])limited\s*:\s*true/m],
];

function features(skill) {
	const fields = FIELD_LABELS.filter(([, re]) => re.test(skill.code)).map(([n]) => n);
	const apis = API_PATTERNS.filter(([, re]) => re.test(skill.code)).map(([n]) => n);
	return { fields, apis };
}

const CAT_NOTE = {
	normal: "没有官方标记，靠 trigger/enable 定结构，filter/content 自己写完所有限制",
	lock: "没有 cost、没有取消入口，filter 命中后直接改状态",
	zhu: "zhuSkill 标记 + filter 限定势力，再询问同势力角色响应",
	awake: "init 里加技能/改上限，skillAnimation 做演出，用 storage / mark 记录已觉醒",
	limited: "mark + usable 保证一局只发动一次，发动后写日志",
	convert: "读当前面 → 分支结算 → 翻转状态",
	mission: "成功与失败两个判定点，各自换技能",
	hidden: "暗置与亮将两套逻辑写在同一个技能里",
	formation: "frequent 频繁触发 + 距离/座位过滤作用域",
	persist: "equipSkill/subSkill 随装备进出自动挂载，离场即清理",
	derivation: "derivation 声明来源 + 临时挂载子技能",
	trigger: "trigger 定时机、filter 判断、cost 选择、content 结算",
	active: "enable + usable + filter + async content 四件套",
	phase: "enable 用 phaseUse + usable 计数，计数由引擎按回合重置",
	global: "对所有角色的同一时机生效，filter 内区分 event.player",
	equip: "equipSkill + subSkill 随装备进出挂载",
};

// structural signature per marker category, used to explain a desc/code mismatch
const CAT_STRUCT = {
	normal: "无官方标记 + trigger/enable",
	lock: "forced:true 且无 cost",
	zhu: "zhuSkill:true",
	awake: "init + mark + skillAnimation",
	limited: "mark + usable",
	convert: "状态读写 + 翻转",
	mission: "成功/失败两段分支",
	hidden: "hiddenSkill / isUnseen",
	formation: "frequent:true",
	persist: "equipSkill / persistSkill",
	derivation: "derivation 字段",
};

function descMarkers(skill) {
	return CATEGORIES.filter(c => c.marker && skill.tags.includes(c.marker)).map(c => c.marker);
}

function makeNote(skill, cat) {
	const { fields, apis } = features(skill);
	const meta = CATEGORIES.find(c => c.id === cat);
	const body = fields.slice(0, 6).join(" + ") || "最小字段集";
	const tail = apis.length ? `；调用 ${apis.slice(0, 3).join("、")}` : "";
	const desc = skill.desc ? "" : "（源码无 _info 描述）";
	let head;
	if (!meta.marker) head = `${meta.name}写法示范：${CAT_NOTE[cat]}`;
	else if (skill.tags.includes(meta.marker)) head = `标准${meta.marker}：${CAT_NOTE[cat]}`;
	else {
		const others = descMarkers(skill);
		const other = others.length ? `描述标注为${others.join("、")}` : "描述里没有任何官方类别标记";
		head = `代码呈现 ${CAT_STRUCT[cat]} 的${meta.marker}结构，但${other}——两类标记在实际武将里常同时出现，写法可共用（${CAT_NOTE[cat]}）`;
	}
	return `${head}；字段 ${body}${tail}${desc}。`;
}

// ---------------------------------------------------------------------------
// per category example scoring
// ---------------------------------------------------------------------------

const CAT_BONUS = {
	normal: s => (field(s.code, "trigger") ? 25 : 0) + (field(s.code, "enable") ? 25 : 0) + (/async content\s*\(/.test(s.code) ? 10 : 0),
	lock: s => (/forced\s*:\s*true/.test(s.code) ? 40 : 0) + (!field(s.code, "enable") ? 10 : 0),
	zhu: s => (/zhuSkill\s*:\s*true/.test(s.code) ? 40 : 0) + (method(s.code, "filter") ? 10 : 0),
	awake: s => (/juexingji\s*:\s*true/.test(s.code) ? 30 : 0) + (method(s.code, "init") ? 20 : 0) + (/skillAnimation/.test(s.code) ? 15 : 0) + (field(s.code, "mark") ? 10 : 0),
	limited: s => (/(^|[\s,{(])limited\s*:\s*true/m.test(s.code) ? 30 : 0) + (field(s.code, "mark") ? 20 : 0) + (field(s.code, "usable") ? 15 : 0) + (/logSkill/.test(s.code) ? 5 : 0),
	convert: s => (s.tags.includes("转换技") ? 30 : 0) + (/zhuanhuanji\s*:\s*true/.test(s.code) ? 20 : 0) + (/toggle|_state|\.set\(\s*["']/.test(s.code) ? 10 : 0),
	mission: s => (s.tags.includes("使命技") ? 30 : 0) + (/dutySkill\s*:\s*true/.test(s.code) ? 20 : 0) + (field(s.code, "mark") ? 10 : 0),
	hidden: s => (/hiddenSkill|isUnseen/.test(s.code) ? 20 : 0) + (field(s.code, "mark") ? 8 : 0),
	formation: s => (/frequent\s*:\s*true/.test(s.code) ? 25 : 0) + (field(s.code, "mark") ? 10 : 0),
	persist: s => (/equipSkill\s*:\s*true/.test(s.code) ? 25 : 0) + (/persistSkill/.test(s.code) ? 10 : 0),
	derivation: s => (field(s.code, "derivation") ? 30 : 0) + (field(s.code, "mark") ? 8 : 0),
	trigger: s => (field(s.code, "trigger") ? 25 : 0) + (/async cost\s*\(/.test(s.code) ? 15 : 0) + (/async content\s*\(/.test(s.code) ? 15 : 0),
	active: s => (/enable\s*:\s*["'`]phaseUse["'`]/.test(s.code) ? 20 : 0) + (/enable\s*:\s*["'`]chooseToUse/.test(s.code) ? 10 : 0),
	phase: s => (field(s.code, "usable") ? 25 : 0) + (/enable\s*:\s*["'`]phaseUse["'`]/.test(s.code) ? 25 : 0),
	global: s => (/global\s*:\s*true/.test(s.code) ? 30 : 0) + (field(s.code, "trigger") ? 10 : 0),
	equip: s => (/equipSkill\s*:\s*true/.test(s.code) ? 35 : 0) + (field(s.code, "subSkill") ? 8 : 0),
};

function scoreFor(skill, cat) {
	let score = 0;
	const len = skill.code.length;
	if (len >= 400 && len <= 4000) score += 40;
	else if (len < 400) score += 8;
	else score -= 15;
	if (/async content\s*\(/.test(skill.code)) score += 15;
	if (skill.desc) score += 12;
	else score -= 25;
	if (MAIN_PACKS.has(skill.pack)) score += 12;
	if (field(skill.code, "ai")) score += 5;
	if (/logSkill|get\.prompt2/.test(skill.code)) score += 6;
	score += CAT_BONUS[cat]?.(skill) ?? 0;
	return score;
}

function pickExamples(list, cat, count = 6) {
	const meta = CATEGORIES.find(c => c.id === cat);
	const ranked = list
		.map(s => {
			const len = s.code.length;
			const structOk = (CAT_BONUS[cat]?.(s) ?? 0) >= 20 && /async content\s*\(/.test(s.code) && len >= 400 && len <= 4000;
			// 1st: the description itself carries the official marker,
			// 2nd: structural signals + async content + sane length,
			// 3rd: general quality score
			const marked = meta.marker ? s.tags.includes(meta.marker) : false;
			return { s, marked: marked ? 1 : 0, struct: structOk ? 1 : 0, score: scoreFor(s, cat) };
		})
		.sort((a, b) => b.marked - a.marked || b.struct - a.struct || b.score - a.score || a.s.id.localeCompare(b.s.id));
	const out = [];
	const usedIds = new Set();
	const packUse = new Map();
	const take = (strict) => {
		for (const { s } of ranked) {
			if (out.length >= count) return;
			if (usedIds.has(s.id)) continue;
			if (strict && (packUse.get(s.pack) || 0) >= 2) continue;
			usedIds.add(s.id);
			packUse.set(s.pack, (packUse.get(s.pack) || 0) + 1);
			out.push(s);
		}
	};
	take(true);
	if (out.length < count) take(false); // relax pack diversity for small categories
	return out;
}
// ---------------------------------------------------------------------------
// category prose (summary / design / api)
// ---------------------------------------------------------------------------

const CAT_TEXT = {
	normal: {
		summary:
			"普通技 = 没有官方标记，靠 trigger/enable 决定结构。描述里不写「锁定技／限定技／觉醒技」这类前缀，代码里照样可能是触发技或主动技；引擎不特殊处理，所有限制都靠自己写 filter/content。",
		design: [
			"先定结构再写文案：有 trigger 就是触发技、有 enable 就是主动技；官方标记只影响面板分类，不改变引擎行为。",
			"没有标记就不会被特殊处理（不 forced、不会一次耗尽、不会被折叠），发动条件、次数上限、失效时机都要自己写。",
			"描述开头别写「锁定技，…」这类字样：一旦带官方标记就会被判成带标记类别，Host 会把它从 normal 里剔掉。",
			"普通技是兜底类，与 trigger／active／phase／global／equip 同时命中时以那些结构类别为准，normal 只做统计与面板默认项。",
		],
		api: ["无官方标记前缀", "trigger / enable 决定结构", "filter + cost + content", "normal 与结构类共存时被剔除"],
	},
	lock: {
		summary: "描述含「锁定技」或 forced:true 且没有 enable/usable 的选择入口；效果强制生效，玩家不能选择是否发动，只能被动承受。做「这个人一定会这样做」的性格化技能时首选。",
		design: [
			"锁定技没有「你可以」，所以不要写 cost 里的可取消选择，直接 content 生效即可。",
			"把限制写成 filter（何时生效），把结果写成 content（生效什么），不要在一个函数里混着判断。",
			"负面锁定技要有补偿：用 mark 记录代价，或让队友/目标获得收益，避免纯亏。",
			"注意 forced:true 与全局技的搭配：global 锁定的触发点会对所有角色的同一时机生效，务必在 filter 里区分 event.player。",
		],
		api: ["forced: true", "trigger: { player: \"phaseJieshuBegin\" }", "filter(event, player) 返回布尔", "async content(event, trigger, player)", "无 cost / 无 usable"],
	},
	zhu: {
		summary: "描述含「主公技」或 zhuSkill:true；只有该角色的主公身份才完整生效，通常让同势力角色响应，形成「主公—臣子」的配合。",
		design: [
			"zhuSkill:true 只是标记，真正的强度控制在 filter 里的势力判断（player.group === \"qun\"）。",
			"经典套路是「询问同势力角色是否打出一张牌」，用 chooseToRespond 加 ai 值排序。",
			"主公技最好有非主公身份的弱化版本，避免整包强度只挂在主公身上。",
			"用 logTarget 记录响应者，回放与录像里能看清谁响应了。",
		],
		api: ["zhuSkill: true", "filter 里用 player.group / target.group 限定势力", "chooseToRespond({ prompt, filterCard })", "logTarget: \"player\"", "content 里用 event.result 取响应结果"],
	},
	awake: {
		summary: "描述含「觉醒技」或代码带 juexingji:true（旧写法为 init + mark + skillAnimation）；条件满足时一次性永久变身（加体力上限、换技能、加技能）。",
		design: [
			"觉醒技 = 触发技 + juexingji:true + init（加技能/改上限）+ skillAnimation（演出），mark 只用于记录已觉醒。",
			"用 player.awakenSkill(event.name) / storage 记录已觉醒，init 里 addSkill 后立刻刷新界面。",
			"觉醒条件要能被玩家主动推进（掉血、弃牌、存活轮数），否则容易永远不亮。",
			"觉醒后旧技能通常要 removeSkill，或写成 subSkill 用 enable 开关。",
		],
		api: ["juexingji: true", "init(player, skill) { player.addSkill(...) }", "skillAnimation: true", "player.awakenSkill(event.name)", "player.loseMaxHp / addSkills"],
	},
	limited: {
		summary: "描述含「限定技」或代码带 limited:true（旧写法为 mark + usable 且不可重置）；一局只能发动有限次（多为 1 次），威力大、时机要自己把握。",
		design: [
			"限定技的「一次性」靠 limited:true（或旧写的 mark:true + usable）保证，发动后引擎会记录已用尽。",
			"把「是否已发动」写进 filter，避免玩家在已发动状态下还能点。",
			"限定技通常配 skillAnimation 做演出，并在 translate 的 _info 里写清「限一次」。",
			"数值可以激进：一次清场、一次群体回复，但要有明确的发动时机限制（回合内/濒死时）。",
		],
		api: ["mark: true", "usable: 1", "limited: true", "player.markSkill / unmarkSkill", "skillAnimation: true"],
	},
	convert: {
		summary: "描述含「转换技」或代码带 zhuanhuanji:true（旧写法为 toggle 状态切换）；同一个技能有两个面（阳/阴），每次发动后在两面之间切换，写法上就是读状态再翻转。",
		design: [
			"状态用 player.storage 或 mark 存一个 1/2，content 里读它决定走哪条分支，最后用 changeZhuanhuanji 翻面。",
			"两个面的强度要对等，否则玩家只会用强的那一面（或故意不发动来锁面）。",
			"用 get.prompt2 或 intro.content 让技能显示当前面，玩家才知道现在是什么状态。",
			"翻转后要 markSkill/updateMark 刷新界面，否则 UI 与实际状态不一致。",
		],
		api: ["zhuanhuanji: true", "changeZhuanhuanji(player, skill)", "player.storage[id] 存 1/2", "marktext 显示当前面", "get.prompt2 动态提示"],
	},
	mission: {
		summary: "描述含「使命技」或代码带 dutySkill:true；技能分「使命」与「结局」两段，达成条件走成功分支、失败条件走失败分支，通常伴随换技能。",
		design: [
			"使命技要有两个明确的判定点：成功条件与失败条件，都用 trigger + filter 写清楚。",
			"成功/失败分支各自 init 或 addSkill，把「结局技能」写成 subSkill 或衍生技（derivation）。",
			"失败分支不要做成纯惩罚，给一个次优结局，否则玩家体验是「不敢用技能」。",
			"使命技的 _info 要写清成败条件，玩家否则根本不知道自己在完成什么。",
		],
		api: ["dutySkill: true", "mark: true 记录阶段", "trigger 里判定成功/失败", "derivation 声明衍生技", "player.addSkill / removeSkill"],
	},
	hidden: {
		summary: "描述含「隐匿技」或 hiddenSkill / isUnseen；技能在暗置（未亮将）时以另一套规则运作，亮将后失效或转化。",
		design: [
			"隐匿技靠 player.isUnseen() / hasHiddenSkill 判断当前是否暗置，两套逻辑写在一个 content 里分支。",
			"暗置期给隐蔽收益（看牌、偷牌），亮将后给公开收益，形成节奏差。",
			"注意与 character.js 的 isUnseen 字段配合，角色本身要标暗置。",
			"translate 里要写 _info，否则技能在列表里不可见（lib.filter.skillDisabled）。",
		],
		api: ["player.isUnseen(0) / isUnseen(2)", "hiddenSkill: true", "character.js 的 isUnseen", "trigger + filter 分支", "mark: true 记录已亮将"],
	},
	formation: {
		summary: "描述含「阵法技」，或在代码里用 formation / frequent 表达的阵法类频繁触发；围绕站位、攻击范围、相邻关系做持续效果。源码里这类技能多以 frequent:true 的频繁触发实现。",
		design: [
			"阵法类技能要围绕「位置」写：get.distance、next/previous、player.getNext() 决定谁吃到效果。",
			"频繁触发（frequent:true）适合做小额度、可重复的阵法收益，别给一次性大爆发。",
			"效果作用域要显式：game.filterPlayer() 里再按距离/座位过滤，别默认全场。",
			"阵法技最好有「破阵」反制口子（如目标离开范围即失效），否则会变成静态数值。",
		],
		api: ["frequent: true", "formation: true（若版本支持）", "get.distance(player, target)", "player.getNext() / next", "game.filterPlayer(...)"],
	},
	persist: {
		summary: "描述含「持恒技」或 persistSkill / equipSkill 常驻；技能一旦获得就长期存在，不随回合或阶段消失，典型是装备技。",
		design: [
			"常驻效果优先用 equipSkill:true 或 subSkill 挂在装备/标记上，避免反复 addSkill/removeSkill。",
			"持恒技的 filter 要能处理「技能在但条件不满足」的静默情况，不要报错。",
			"用 marktext 或 mark 让玩家看到当前常驻状态。",
			"移除条件要写清楚（装备离场、标记清空），否则会残留成幽灵技能。",
		],
		api: ["equipSkill: true", "persistSkill: true", "marktext 描述状态", "player.hasSkill 判断", "onremove / removeSkill 清理"],
	},
	derivation: {
		summary: "描述含「衍生技」或有 derivation 字段；由主技能派生出来的子技能，玩家不能直接获得，只在特定条件下临时挂上。",
		design: [
			"衍生技用 derivation 声明来源，UI 会把它折叠在主技能下面，不要单独写进角色 skills。",
			"临时挂载用 player.addTempSkill(id, \"phaseUse\") 并指定失效时机。",
			"衍生技的 id 建议 `<主技能id>_<用途>`，方便排查与 translate 对应。",
			"衍生技也要写 _info，否则在技能详情里显示为空。",
		],
		api: ["derivation: \"主技能id\"", "player.addTempSkill(id, event)", "subSkill 内定义", "translate 里同步 _info", "removeSkill 清理"],
	},
	trigger: {
		summary: "有 trigger 字段：监听某个时机（phaseZhunbeiBegin / damageEnd / useCard …）后决定是否发动。数量最多的一类，几乎所有武将都至少有一个。",
		design: [
			"三段式：trigger 定时机、cost 做选择、content 出结果。cost 里用 event.result 传参给 content。",
			"时机要挑准：Begin 早于结算，End 晚于结算；damageEnd 才能拿到最终伤害值。",
			"filter 尽量只做布尔判断，把开销大的计算（get.attitude、get.damageEffect）放进 cost 的 set 里缓存。",
			"多个时机用数组：trigger: { player: [\"phaseZhunbeiBegin\", \"damageEnd\"] }。",
		],
		api: ["trigger: { player: \"damageEnd\" }", "async cost(event, trigger, player) { event.result = ... }", "async content(event, trigger, player)", "filter(event, player)", "forced: true 表示不可取消"],
	},
	active: {
		summary: "有 enable 字段：玩家主动点击发动，常见 enable:'phaseUse'（出牌阶段）、'chooseToUse'（当作使用牌）、'chooseToRespond'（当作打出牌）。",
		design: [
			"主动技的最小骨架是 enable + usable + filter + async content，四件套缺一不可用。",
			"chooseToUse/chooseToRespond 类要写 viewAs 或 filterCard，让引擎知道这张「虚拟牌」长什么样。",
			"content 里第一件事通常是 player.logSkill(id)（或由 logTarget 代劳），否则没有技能语音与日志。",
			"ai: { order, result } 决定 AI 什么时候用，不写 AI 就基本不会主动发动。",
		],
		api: ["enable: \"phaseUse\"", "usable: 1", "filter(event, player)", "async content(event, trigger, player)", "ai: { order: 1, result: { player: 1 } }"],
	},
	phase: {
		summary: "enable:'phaseUse' 且带 usable 计数：出牌阶段限一次/每回合一次的标准写法，是无名杀里最常见的主动技形态。",
		design: [
			"「出牌阶段限一次」= enable:'phaseUse' + usable:1；「每回合限一次」要在 filter 里再加回合判断。",
			"usable 计数在回合结束时由引擎重置，需要跨回合累计就用 mark 自己记。",
			"filter 里同时判断资源与目标合法性，避免玩家点开后发现「没有合法目标」。",
			"prompt/prompt2 决定按钮文案，写清代价与收益，AI 与玩家都靠它判断。",
		],
		api: ["enable: \"phaseUse\"", "usable: 1", "filter 判断 countCards / hasUseTarget", "prompt2 按钮文案", "content 里 await player.chooseToDiscard(...).forResult()"],
	},
	global: {
		summary:
			"技能不属于某个角色，而是对任意角色的同一时机生效（如任意角色受伤后、任意回合结束后）。引擎里没有 `global: true` 这个字段，全局技一律用 `trigger: { global: \"...\" }` 表达，本库按后者统计。",
		design: [
			"全局技要极其克制：它会改变所有角色的结算，写错就是全服 bug。",
			"filter 里务必排除自身重复触发（event.player !== player 或加 mark 防重）。",
			"常与 trigger 的 global 时机（phaseAfter / useCardAfter）搭配，注意递归触发。",
			"把影响面写进 _info：玩家需要知道这条规则一直存在。",
		],
		api: ["trigger: { global: \"phaseAfter\" }", "filter 里判断 event.player", "game.filterPlayer()", "mark: true 防重"],
	},
	equip: {
		summary: "有 equipSkill:true：技能绑定在装备牌上，装备在场上时才生效，离场即失效。",
		design: [
			"装备技写成 equipSkill:true，并把主逻辑放进 subSkill，随装备进出自动挂载/卸载。",
			"攻击范围、距离修正常用 get.attackRange / get.distance 的钩子，而不是改角色属性。",
			"装备技的 filter 要考虑「装备在判定区/被弃置」的瞬间状态，避免读到已离场的牌。",
			"多个装备技叠加时要防止数值重复计算（用 mark 记一次）。",
		],
		api: ["equipSkill: true", "subSkill 挂主逻辑", "player.getEquip(slot)", "get.attackRange / get.distance 钩子", "onlose / removeSkill 清理"],
	},
};

// ---------------------------------------------------------------------------
// subcategories — effect / trigger / structure
// ---------------------------------------------------------------------------

// `src` is the detection regex source (kept as a string so we can build a
// counting version too); `events` lists the trigger events a trigger-kind
// subcategory matches; `all` requires every pattern to be present.
const SUBCATS = [
	// --- effect -----------------------------------------------------------
	{
		id: "draw", name: "摸牌", kind: "effect", src: "\\.draw\\s*\\(",
		summary: "要补手牌、放大摸牌收益就写 player.draw；它是资源型技能最常用的入口，也能一次摸多张。",
		note: "示范点：用 await player.draw(n) 结算，n 可以是数字/数组/函数结果",
	},
	{
		id: "discard", name: "弃牌", kind: "effect", src: "chooseToDiscard\\s*\\(|discardPlayerCard\\s*\\(|\\.discard\\s*\\(",
		summary: "要削对手手牌/装备，或让发动者付出弃牌代价，用 chooseToDiscard（自己）/ discardPlayerCard（别人）。",
		note: "示范点：弃牌既是效果也是代价，.forResult() 拿弃牌结果再结算",
	},
	{
		id: "damage", name: "造成伤害", kind: "effect", src: "\\.damage\\s*\\(",
		summary: "要直接扣血就走 player.damage；带属性/来源的伤害必须传 nature 与 cards，否则后续加成与传导会算错。",
		note: "示范点：player.damage(num, nature, cards, options) 的完整参数与后续事件依赖",
	},
	{
		id: "recover", name: "回复体力", kind: "effect", src: "\\.recover\\s*\\(",
		summary: "救人、续航用 player.recover；记得在 filter 里挡住已满体力的目标，避免白发动。",
		note: "示范点：recover 与「已受伤」判断成对出现",
	},
	{
		id: "loseHp", name: "失去体力", kind: "effect", src: "loseHp\\s*\\(",
		summary: "做代价或纯负面用 loseHp（不可闪避、不走伤害结算），与 damage 的语义完全不同。",
		note: "示范点：loseHp(1) 用于代价/负面，不触发伤害相关技能",
	},
	{
		id: "gain", name: "获得牌", kind: "effect", src: "\\.gain\\s*\\(|gainPlayerCard\\s*\\(",
		summary: "把牌拿到手（含从弃牌堆、他人区域）用 gain/gainPlayerCard，和「摸牌」的触发链不一样。",
		note: "示范点：gain(cards, player) 的对象显式写出，避免牌进错人手里",
	},
	{
		id: "useCard", name: "视为使用", kind: "effect", src: "viewAs\\s*:|\\.useCard\\s*\\(|chooseToUse\\s*\\(",
		summary: "要让技能「当作使用一张牌」，用 viewAs + enable:'chooseToUse'，或在结算里直接 .useCard。",
		note: "示范点：viewAs 返回 {name, cards} 虚拟牌，由引擎接管目标与结算",
	},
	{
		id: "judge", name: "判定", kind: "effect", src: "\\.judge\\s*\\(",
		summary: "需要用判定牌做随机结果时写 player.judge，并把判定牌与结果一起带进后续分支。",
		note: "示范点：await player.judge(card => ...) 之后读 result.card / result.judge",
	},
	{
		id: "mark", name: "标记", kind: "effect", src: "\\.addMark\\s*\\(|\\.setMark\\s*\\(|\\.countMark\\s*\\(|mark\\s*:\\s*true",
		summary: "要记账（层数/次数/一次性）用 addMark/setMark，配 mark:true 才会显示在武将牌上。",
		note: "示范点：mark:true 声明 + addMark/countMark 读写，marktext 负责展示",
	},
	{
		id: "flip", name: "翻面", kind: "effect", src: "turnOver\\s*\\(",
		summary: "翻面（跳过下个回合）用 player.turnOver()，多半和强制/负面效果搭配。",
		note: "示范点：turnOver() 前后对「已翻面」的判断与日志",
	},
	{
		id: "link", name: "横置", kind: "effect", src: "\\.link\\s*\\(|\\.setLink\\s*\\(",
		summary: "铁索连环的横置/重置用 player.link()，注意之后属性伤害会沿横置链传导。",
		note: "示范点：link(true/false) 与 isLinked 判断成对出现",
	},
	{
		id: "pindian", name: "拼点", kind: "effect", src: "chooseToCompare\\s*\\(|canCompare\\s*\\(",
		summary: "拼点用 chooseToCompare（旧文档叫 pindian），赢/没赢在 result 的 winner 里分支。",
		note: "示范点：chooseToCompare(target).forResult() 后按 result.winner 分支",
	},
	{
		id: "moveCard", name: "移动牌", kind: "effect", src: "moveCard\\s*\\(|\\.give\\s*\\(",
		summary: "把牌在区域间搬运用 give/moveCard；注意目标区域与可见性（give 会让对方知道你给了什么）。",
		note: "示范点：give(cards, target) / moveCard 指定目标区域",
	},
	{
		id: "changeMaxHp", name: "改体力上限", kind: "effect", src: "gainMaxHp\\s*\\(|loseMaxHp\\s*\\(|maxHp\\s*[-+]=|maxHp\\s*:",
		summary: "觉醒/变身常改上限：gainMaxHp、loseMaxHp，注意体力与上限要同步处理（否则出现 0/0 的怪状态）。",
		note: "示范点：改上限后同步 hp，避免体力超过上限或变成空壳",
	},
	{
		id: "addSkill", name: "获得技能", kind: "effect", src: "addSkill\\s*\\(|addTempSkill\\s*\\(",
		summary: "临时/永久能力用 addSkill、addTempSkill；必须给失效时机，否则会残留成幽灵技能。",
		note: "示范点：addSkills([...]) 或 addTempSkill(id, 时机) 一次挂全套",
	},
	{
		id: "loseSkill", name: "失去技能", kind: "effect", src: "removeSkill\\s*\\(",
		summary: "变身、失效、结算完收回技能用 removeSkill，配合 mark 防止重复调用。",
		note: "示范点：removeSkill 与 hasSkill 判断成对，避免移除不存在的技能",
	},
	{
		id: "extraTurn", name: "额外回合", kind: "effect", src: "gainNextTurn|insertPhase\\s*\\(|changePhase|gainNextPhase",
		summary: "额外回合/插入阶段用 insertPhase 或 gainNextTurn；它改的是回合序列，注意与回合开始事件的连锁。",
		note: "示范点：insertPhase('phaseUse') 插入阶段，gainNextTurn 追加整回合",
	},
	{
		id: "recast", name: "重铸", kind: "effect", src: "recast\\s*\\(",
		summary: "重铸（弃一张换一张，不进入弃牌堆触发）用 recast，多与装备/牌堆检索搭配。",
		note: "示范点：recast 前先确认牌，重铸后从牌堆顶补牌",
	},
	{
		id: "searchDeck", name: "检索牌堆", kind: "effect", src: "get\\.cardPile2?\\s*\\(|game\\.createCard2?\\s*\\(",
		summary: "从牌堆找特定牌用 get.cardPile（找不到返回 undefined，必须判空），凭空造牌用 game.createCard。",
		note: "示范点：get.cardPile(card => ...) 的过滤条件与判空处理",
	},
	{
		id: "exchange", name: "交换手牌", kind: "effect", src: "swapHandcards|swapEquip|\\.exchange\\s*\\(",
		summary: "交换手牌/装备用 swapHandcards、swapEquip；交换会同时改变两边的牌区，触发顺序要留意。",
		note: "示范点：swapHandcards(target) 之后两边的牌区都已变化",
	},

	// --- trigger ----------------------------------------------------------
	{
		id: "damageEnd", name: "受伤后", kind: "trigger", events: ["damageEnd"],
		summary: "「当你受到伤害后」是最常见的防御触发点，用 damageEnd 才能拿到最终伤害值。",
		note: "示范点：player: 'damageEnd' + trigger.num / trigger.cards 取伤害信息",
	},
	{
		id: "damageSource", name: "造成伤害后", kind: "trigger", events: ["damageSource"],
		summary: "「你造成伤害后」用 source: 'damageSource'，注意属性伤害与铁索传导也会走到这里。",
		note: "示范点：source 作用域声明 + trigger.player 取被打的人",
	},
	{
		id: "useCardAfter", name: "用牌后", kind: "trigger", events: ["useCardAfter", "useCardAfter2"],
		summary: "「你使用牌后」用 useCardAfter；此时牌已结算完，适合追加效果。",
		note: "示范点：useCardAfter + trigger.card 取刚使用的牌",
	},
	{
		id: "useCardToTargeted", name: "成为目标时", kind: "trigger", events: ["useCardToTargeted", "useCardToTarget"],
		summary: "「当你成为牌的目标时」用 useCardToTargeted，可改判、取消目标或提前给牌。",
		note: "示范点：targeted 作用域 + trigger.card / trigger.target",
	},
	{
		id: "phaseZhunbeiBegin", name: "准备阶段开始", kind: "trigger", events: ["phaseZhunbeiBegin"],
		summary: "准备阶段开始时做资源积累、持续伤害或状态检查，是回合内第一枪。",
		note: "示范点：player: 'phaseZhunbeiBegin' 的回合内首触发点",
	},
	{
		id: "phaseJieshuBegin", name: "结束阶段开始", kind: "trigger", events: ["phaseJieshuBegin"],
		summary: "结束阶段开始时做收尾：弃牌、给牌、结算本回合的账。",
		note: "示范点：phaseJieshuBegin 常用于「本回合结束时」类结算",
	},
	{
		id: "phaseUseBegin", name: "出牌阶段开始", kind: "trigger", events: ["phaseUseBegin"],
		summary: "出牌阶段开始时给一次性增益/限制，例如本阶段杀无距离限制。",
		note: "示范点：phaseUseBegin + addTempSkill 挂本阶段限定技",
	},
	{
		id: "loseAfter", name: "失去牌后", kind: "trigger", events: ["loseAfter", "loseAsyncAfter"],
		summary: "「当你失去牌后」用 loseAfter，注意区分弃置/被拿/使用，靠 trigger.type 判断。",
		note: "示范点：loseAfter 里用 trigger.type 过滤「弃置」还是「使用」",
	},
	{
		id: "gainAfter", name: "获得牌后", kind: "trigger", events: ["gainAfter", "gainAsyncAfter"],
		summary: "「当你获得牌后」用 gainAfter，可做二次转化或记录花色。",
		note: "示范点：gainAfter + trigger.cards 取刚获得的牌",
	},
	{
		id: "judgeEnd", name: "判定后", kind: "trigger", events: ["judgeEnd", "judge"],
		summary: "「判定后」改写判定结果或按花色结算，是判定流的第二段。",
		note: "示范点：judgeEnd 里读 trigger.judge 的花色点数",
	},
	{
		id: "dying", name: "濒死与死亡", kind: "trigger", events: ["dying", "dyingAfter", "die", "dieAfter"],
		summary: "濒死/死亡时触发（dying、dyingAfter、die），做救援、遗言、亡语与离场结算。",
		note: "示范点：dying 里救人，die 里做离场结算",
	},
	{
		id: "roundStart", name: "轮次开始", kind: "trigger", events: ["roundStart", "roundBegin"],
		summary: "每轮开始（roundStart）结算的全局节奏技能，用来刷新「每轮限一次」的资源。",
		note: "示范点：roundStart + storage 重置每轮计数",
	},
	{
		id: "enterGame", name: "登场", kind: "trigger", events: ["enterGame"],
		summary: "登场/换将时（enterGame）初始化标记、给初始牌，属于一次性开局钩子。",
		note: "示范点：enterGame 一次性的初始化逻辑",
	},

	// --- structure --------------------------------------------------------
	{
		id: "multiStage", name: "分阶段结算", kind: "structure", src: "\\.step\\s*\\(|step\\s*:|event\\.step|\\.step\\s*===",
		summary: "一次发动要分几步、每一步都要重新问一次目标或选择时，用 `.step()` 链式分段（或 step 计数），别把 content 写成一大坨。",
		note: "示范点：event 链 `.step(...)` 分步结算，每步都能拿到上一步的 event 结果",
	},
	{
		id: "chain", name: "连锁触发", kind: "structure", src: "\\.useSkill\\s*\\(|\\._trigger\\s*\\(|game\\.createEvent\\s*\\(",
		summary: "技能再触发技能（useSkill/_trigger）时要防递归、理清结算顺序，否则容易死循环或重复结算。",
		note: "示范点：主技能用 useSkill 让子技能在同一时机再触发",
	},
	{
		id: "subSkill", name: "子技能", kind: "structure", src: "subSkill\\s*:|groupSkill\\s*:",
		summary: "主技能挂 subSkill：装备、变身、临时能力都用它，技能随来源进出自动挂载/卸载。",
		note: "示范点：主技能声明 subSkill，子技能自己写 trigger/enable",
	},
	{
		id: "teamAura", name: "团队光环", kind: "structure", src: "global\\s*:\\s*[\"']phase|\\.group\\s*[!=]==|filterPlayer\\s*\\([^)]*group",
		summary: "对同势力或整队持续生效要写 global 触发 + group/座位过滤，作用域必须显式写死。",
		note: "示范点：global 时机 + group 判断，只对同势力生效",
	},
	{
		id: "choice", name: "多选项", kind: "structure", src: "chooseControl\\s*\\(|chooseButton\\s*\\(|chooseBool\\s*\\(",
		summary: "「选择一项」用 chooseControl / chooseButton / chooseBool，选项文案与 AI 排序都要写。",
		note: "示范点：chooseControl(['选项1','选项2']) 后按 result.control 分支",
	},
	{
		id: "costThenContent", name: "代价+效果", kind: "structure", all: ["async\\s+cost\\s*\\(", "async\\s+content\\s*\\("],
		summary: "有代价的触发技一律拆 cost（做选择）与 content（出结果），中间用 event.result 传参。",
		note: "示范点：cost 里选牌赋给 event.result，content 里读 event.cards",
	},
	{
		id: "storageCounter", name: "计数记录", kind: "structure", all: ["player\\.storage|\\.storage\\[", "addMark|countMark|\\.set\\("],
		summary: "要跨回合累计（层数/次数/进度）用 storage 或 mark；读写要成对，清理时机要写清楚。",
		note: "示范点：storage 存跨回合状态，进出都改同一份数据",
	},
];

const SUB_BY_ID = new Map(SUBCATS.map(s => [s.id, s]));
for (const sub of SUBCATS) {
	sub.re = sub.src ? new RegExp(sub.src) : null;
	sub.countRe = sub.src ? new RegExp(sub.src, "g") : null;
	sub.allRes = sub.all ? sub.all.map(src => new RegExp(src)) : null;
}

function subHit(sub, skill) {
	if (sub.events) return sub.events.some(ev => skill.eventSet.has(ev));
	if (sub.allRes) return sub.allRes.every(re => re.test(skill.code));
	return sub.re.test(skill.code);
}

function subHits(sub, skill) {
	if (!sub.countRe) return 1;
	const m = skill.code.match(sub.countRe);
	return m ? m.length : 0;
}

/** pick `count` examples for one subcategory, pack-diverse, best first */
function pickSubExamples(list, sub, count = 5) {
	const ranked = list
		.map(s => {
			const hits = Math.min(subHits(sub, s), 8);
			let score = hits * 10;
			if (s.desc) score += 15;
			if (s.code.length >= 350 && s.code.length <= 3200) score += 20;
			else if (s.code.length < 350) score += 4;
			else score -= 10;
			if (MAIN_PACKS.has(s.pack)) score += 8;
			if (field(s.code, "ai")) score += 3;
			return { s, score };
		})
		.sort((a, b) => b.score - a.score || a.s.id.localeCompare(b.s.id));
	const out = [];
	const used = new Set();
	const packUse = new Map();
	const take = strict => {
		for (const { s } of ranked) {
			if (out.length >= count) return;
			if (used.has(s.id)) continue;
			if (strict && (packUse.get(s.pack) || 0) >= 2) continue;
			used.add(s.id);
			packUse.set(s.pack, (packUse.get(s.pack) || 0) + 1);
			out.push(s);
		}
	};
	take(true);
	if (out.length < count) take(false);
	return out;
}

function makeSubNote(skill, sub) {
	const { fields, apis } = features(skill);
	const body = fields.slice(0, 5).join(" + ") || "最小字段集";
	const tail = apis.length ? `；调用 ${apis.slice(0, 3).join("、")}` : "";
	const hits = subHits(sub, skill);
	const freq = sub.countRe ? `（本次扫描该写法命中 ${hits} 次）` : "";
	return `${sub.note}${freq}；字段 ${body}${tail}。`;
}

function buildSubcategories(all) {
	return SUBCATS.map(sub => {
		const list = all.filter(s => subHit(sub, s));
		const picks = pickSubExamples(list, sub, 5);
		return {
			id: sub.id,
			name: sub.name,
			kind: sub.kind,
			summary: sub.summary,
			count: list.length,
			examples: picks.map(s => ({
				skill: s.id,
				name: s.name || s.id,
				pack: s.pack,
				description: s.desc.slice(0, 500),
				code: s.code,
				note: makeSubNote(s, sub),
			})),
		};
	});
}

// ---------------------------------------------------------------------------
// timing matrix (event × effect)
// ---------------------------------------------------------------------------

const EVENT_LABELS = {
	phaseZhunbeiBegin: "准备阶段开始时",
	phaseZhunbeiEnd: "准备阶段结束时",
	phaseJudgeBegin: "判定阶段开始时",
	phaseJudgeEnd: "判定阶段结束时",
	phaseDrawBegin: "摸牌阶段开始时",
	phaseDrawEnd: "摸牌阶段结束时",
	phaseDrawAfter: "摸牌阶段后",
	phaseUseBegin: "出牌阶段开始时",
	phaseUseEnd: "出牌阶段结束时",
	phaseUseBefore: "出牌阶段开始前",
	phaseDiscardBegin: "弃牌阶段开始时",
	phaseDiscardEnd: "弃牌阶段结束时",
	phaseDiscardBefore: "弃牌阶段开始前",
	phaseJieshuBegin: "结束阶段开始时",
	phaseJieshuEnd: "结束阶段结束时",
	phaseBegin: "回合开始时",
	phaseEnd: "阶段结束时",
	phaseBefore: "回合开始前",
	phaseAfter: "回合结束后",
	phaseChange: "阶段变更时",
	useCard: "使用牌时",
	useCardBefore: "使用牌前",
	useCardAfter: "使用牌后",
	useCardToBefore: "成为目标前",
	useCardToPlayer: "指定目标时",
	useCardToPlayered: "指定目标后",
	useCardToTarget: "成为目标时",
	useCardToTargeted: "成为目标后",
	useCardToTargeted2: "成为目标后",
	damageBefore: "造成伤害前",
	damageBegin1: "伤害结算前",
	damageBegin2: "伤害结算中",
	damage: "受到伤害时",
	damageEnd: "受到伤害后",
	damageSource: "造成伤害后",
	damageAfter: "伤害结算后",
	addToExpansionAfter: "牌加入扩展包后",
	phaseAnyEnd: "任意阶段结束时",
	recoverBefore: "回复体力前",
	recoverEnd: "回复体力后",
	recoverAfter: "回复体力后",
	loseHpBefore: "失去体力前",
	loseHpEnd: "失去体力后",
	loseAfter: "失去牌后",
	loseAsyncAfter: "失去牌后（异步）",
	gainBefore: "获得牌前",
	gainAfter: "获得牌后",
	gainAsyncAfter: "获得牌后（异步）",
	judge: "判定时",
	judgeEnd: "判定后",
	judgeBefore: "判定前",
	dying: "濒死时",
	dyingAfter: "濒死结算后",
	die: "死亡时",
	dieAfter: "死亡后",
	changeHp: "体力变化时",
	changeHpAfter: "体力变化后",
	changeMaxHp: "上限变化时",
	changeSkillsAfter: "技能变更后",
	changeSkills: "技能变更时",
	roundStart: "轮次开始时",
	roundEnd: "轮次结束时",
	roundBegin: "轮次开始时",
	enterGame: "登场时",
	showCharacterAfter: "亮将后",
	compare: "拼点时",
	compareCardShowBefore: "拼点亮牌前",
	shaMiss: "【杀】被闪避后",
	cardMoveBefore: "牌移动前",
	cardMoveAfter: "牌移动后",
	equipAfter: "装备后",
	useSkillAfter: "使用技能后",
	gainMaxHp: "体力上限增加时",
	loseMaxHp: "体力上限减少时",
	linkAfter: "横置状态改变后",
	damageEnd2: "受到伤害后",
	chooseToUseBefore: "选择使用牌前",
	chooseToRespondBefore: "选择打出牌前",
	chooseToUseEnd: "选择使用牌后",
	chooseToRespondEnd: "选择打出牌后",
	gameStart: "游戏开始时",
	gameDrawAfter: "游戏摸牌后",
};

const EVENT_LABEL_FALLBACK = ev => (EVENT_LABELS[ev] || ev);

function sliceObject(code, openIdx) {
	let depth = 0;
	let i = openIdx;
	while (i < code.length) {
		const c = code[i];
		if (c === '"' || c === "'") {
			i = skipString(code, i, c);
			continue;
		}
		if (c === "`") {
			i = skipTemplate(code, i);
			continue;
		}
		if (c === "/" && code[i + 1] === "/") {
			const e = code.indexOf("\n", i);
			i = e < 0 ? code.length : e;
			continue;
		}
		if (c === "/" && code[i + 1] === "*") {
			const e = code.indexOf("*/", i + 2);
			i = e < 0 ? code.length : e + 2;
			continue;
		}
		if (c === "/" && isRegexStart(code, i)) {
			i = skipRegex(code, i);
			continue;
		}
		if (c === "{") depth++;
		else if (c === "}") {
			depth--;
			if (depth === 0) return code.slice(openIdx, i + 1);
		}
		i++;
	}
	return code.slice(openIdx);
}

function skipTemplate(src, i) {
	let j = i + 1;
	while (j < src.length) {
		const c = src[j];
		if (c === "\\") {
			j += 2;
			continue;
		}
		if (c === "`") return j + 1;
		if (c === "$" && src[j + 1] === "{") {
			const inner = sliceObject(src, j + 1);
			j += inner.length + 1;
			continue;
		}
		j++;
	}
	return src.length;
}

const SCOPE_RE = /(?:^|[\s,{])(player|global|source|target|targets)\s*:\s*(\[[^\]]*\]|"[^"]*"|`[^`]*`)/g;

/** every {scope, event} pair declared under a `trigger: { ... }` block */
function triggerEvents(code) {
	const out = [];
	for (let i = 0; i < code.length; i++) {
		if (code[i] !== "t") continue;
		if (!code.startsWith("trigger", i)) continue;
		const prev = code[i - 1];
		if (prev && /[\w$]/.test(prev)) continue;
		let j = i + 7;
		while (j < code.length && /[\s:]/.test(code[j])) j++;
		if (code[j] !== "{") continue;
		const block = sliceObject(code, j);
		SCOPE_RE.lastIndex = 0;
		let m;
		while ((m = SCOPE_RE.exec(block))) {
			for (const raw of m[2].match(/"[^"]*"|`[^`]*`/g) || []) {
				const ev = raw.slice(1, -1);
				if (ev && /^[A-Za-z][\w]*$/.test(ev)) out.push({ scope: m[1], event: ev });
			}
		}
		i = j + block.length - 1;
	}
	return out;
}

function quality(s) {
	let v = 0;
	const len = s.code.length;
	if (len >= 400 && len <= 3200) v += 30;
	else if (len < 400) v += 6;
	else v -= 10;
	if (s.desc) v += 12;
	if (MAIN_PACKS.has(s.pack)) v += 8;
	if (field(s.code, "ai")) v += 4;
	v += Math.min(20, s.subs.length * 4);
	return v;
}

function buildMatrix(all, limit = 60) {
	const byEvent = new Map();
	for (const s of all) {
		for (const { event } of s.events) {
			if (!byEvent.has(event)) byEvent.set(event, []);
			const list = byEvent.get(event);
			if (!list.includes(s)) list.push(s);
		}
	}
	const effectIds = SUBCATS.filter(s => s.kind === "effect").map(s => s.id);
	const rows = [...byEvent.entries()]
		.map(([event, list]) => {
			const tagCount = new Map();
			for (const id of effectIds) {
				const n = list.filter(s => s.subs.includes(id)).length;
				if (n) tagCount.set(id, n);
			}
			const tags = {};
			for (const [id, n] of [...tagCount.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6)) tags[id] = n;
			const picks = list
				.slice()
				.sort((a, b) => quality(b) - quality(a) || a.id.localeCompare(b.id))
				.slice(0, 3);
			return {
				event,
				name: EVENT_LABEL_FALLBACK(event),
				count: list.length,
				tags,
				examples: picks.map(s => ({ skill: s.id, name: s.name || s.id, pack: s.pack, event })),
			};
		})
		.sort((a, b) => b.count - a.count || a.event.localeCompare(b.event))
		.slice(0, limit);
	return rows;
}

// ---------------------------------------------------------------------------
// codes — verbatim skill source keyed by skill id
// ---------------------------------------------------------------------------

function buildCodes(all, seed, target = 2000, budget = 4.3 * 1024 * 1024) {
	const codes = new Map();
	let bytes = 0;
	const put = s => {
		if (!s || codes.has(s.id)) return;
		const size = s.code.length + s.id.length + 16;
		if (bytes + size > budget) return;
		codes.set(s.id, s.code);
		bytes += size;
	};
	for (const s of seed) put(s);

	const packs = [...new Set(all.map(s => s.pack))].sort();
	const byPack = new Map();
	const byCat = new Map();
	for (const s of all) {
		if (!byPack.has(s.pack)) byPack.set(s.pack, []);
		byPack.get(s.pack).push(s);
		for (const c of s.cats) {
			if (!byCat.has(c)) byCat.set(c, []);
			byCat.get(c).push(s);
		}
	}

	// one representative slice per pack, then per category, then global fill
	for (const pack of packs) {
		const list = byPack.get(pack).slice().sort((a, b) => quality(b) - quality(a) || a.id.localeCompare(b.id));
		for (const s of list.slice(0, 40)) put(s);
	}
	for (const [, list] of byCat) {
		const top = list.slice().sort((a, b) => quality(b) - quality(a) || a.id.localeCompare(b.id));
		for (const s of top.slice(0, 60)) put(s);
	}
	const global = all.slice().sort((a, b) => quality(b) - quality(a) || a.id.localeCompare(b.id));
	for (const s of global) {
		if (codes.size >= target) break;
		put(s);
	}
	return codes;
}

// ---------------------------------------------------------------------------
// core snippets (verbatim fragments pulled from real skills)
// ---------------------------------------------------------------------------

/** verbatim window covering as many `needles` as possible (<= maxLines apart) */
function bestWindow(code, needles, maxLines = 8) {
	const lines = code.split("\n");
	const hits = [];
	lines.forEach((l, i) => {
		if (needles.some(n => l.includes(n))) hits.push(i);
	});
	if (!hits.length) return "";
	const start = hits[0];
	let end = start;
	for (const i of hits) if (i - start <= maxLines) end = i;
	const out = lines.slice(start, end + 1);
	while (out.length && !out[out.length - 1].trim()) out.pop();
	return out.join("\n");
}

const SNIPPET_SPECS = [
	{
		title: "主动技骨架（enable:'phaseUse' + usable + filter + async content）",
		pick: [
			s => /enable\s*:\s*["'`]phaseUse["'`]/.test(s.code) && field(s.code, "usable") && method(s.code, "filter") && /async content\s*\(/.test(s.code) && /\.draw\s*\(/.test(s.code),
			s => /enable\s*:\s*["'`]phaseUse["'`]/.test(s.code) && field(s.code, "usable") && /async content\s*\(/.test(s.code),
		],
		min: 260, max: 1800,
	},
	{
		title: "触发技骨架（trigger + async cost + async content）",
		pick: [
			s => field(s.code, "trigger") && /async cost\s*\(/.test(s.code) && /async content\s*\(/.test(s.code) && !/forced\s*:\s*true/.test(s.code),
		],
		min: 300, max: 2200,
	},
	{
		title: "锁定技写法（forced:true，无 cost 无选择）",
		pick: [
			s => s.tags.includes("锁定技") && /forced\s*:\s*true/.test(s.code) && !field(s.code, "enable") && !/async cost\s*\(/.test(s.code) && /async content\s*\(/.test(s.code),
		],
		min: 260, max: 1500,
	},
	{
		title: "觉醒技写法（juexingji + init + skillAnimation + 触发条件）",
		pick: [
			s => s.tags.includes("觉醒技") && /juexingji\s*:\s*true/.test(s.code) && method(s.code, "init") && /skillAnimation/.test(s.code),
			s => method(s.code, "init") && /skillAnimation/.test(s.code) && field(s.code, "mark"),
		],
		min: 300, max: 3400,
	},
	{
		title: "限定技写法（limited / mark 记录已发动，不可重复）",
		pick: [
			s => s.tags.includes("限定技") && field(s.code, "mark") && field(s.code, "usable"),
			s => /limited\s*:\s*true/.test(s.code) && field(s.code, "usable"),
		],
		min: 300, max: 2600,
	},
	{
		title: "主公技写法（zhuSkill:true + filter 限定势力）",
		pick: [
			s => /zhuSkill\s*:\s*true/.test(s.code) && method(s.code, "filter") && /\bgroup\b/.test(s.code),
			s => /zhuSkill\s*:\s*true/.test(s.code) && method(s.code, "filter"),
		],
		min: 300, max: 2600,
	},
	{
		title: "转换技写法（zhuanhuanji + changeZhuanhuanji 翻面）",
		pick: [
			s => /zhuanhuanji\s*:\s*true/.test(s.code) && /changeZhuanhuanji\s*\(/.test(s.code),
			s => /zhuanhuanji\s*:\s*true/.test(s.code),
		],
		min: 300, max: 2600,
	},
	{
		title: "使命技写法（dutySkill 成功 / 失败双分支）",
		pick: [
			s => /dutySkill\s*:\s*true/.test(s.code) && /async content\s*\(/.test(s.code),
			s => s.tags.includes("使命技"),
		],
		min: 300, max: 3200,
	},
	{
		title: "隐匿技写法（hiddenSkill / isUnseen 暗置分支）",
		pick: [
			s => /hiddenSkill\s*:\s*true/.test(s.code) || /isUnseen\s*\(/.test(s.code),
			s => s.tags.includes("隐匿技"),
		],
		min: 240, max: 3000,
	},
	{
		title: "阵法技写法（frequent:true + 位置/距离作用域）",
		pick: [
			s => /frequent\s*:\s*true/.test(s.code) && /distance|getNext|next|previous/.test(s.code),
			s => /frequent\s*:\s*true/.test(s.code),
		],
		min: 240, max: 3000,
	},
	{
		title: "持恒技写法（equipSkill 常驻 + subSkill 挂载）",
		pick: [
			s => s.tags.includes("持恒技") && /equipSkill\s*:\s*true/.test(s.code),
			s => s.tags.includes("持恒技"),
			s => /equipSkill\s*:\s*true/.test(s.code) && field(s.code, "subSkill"),
		],
		min: 240, max: 3000,
	},
	{
		title: "衍生技写法（derivation 声明来源 + 临时挂载）",
		pick: [
			s => field(s.code, "derivation") && /async content\s*\(/.test(s.code),
			s => field(s.code, "derivation"),
		],
		min: 240, max: 3000,
	},
	{
		title: "装备技写法（equipSkill:true + subSkill 主逻辑）",
		pick: [
			s => /equipSkill\s*:\s*true/.test(s.code) && field(s.code, "subSkill"),
			s => /equipSkill\s*:\s*true/.test(s.code),
		],
		min: 200, max: 3200,
	},
	{
		title: "全局触发写法（trigger: { global: ... }）",
		pick: [
			s => /trigger\s*:\s*\{[^{}]*global\s*:/.test(s.code) && /async content\s*\(/.test(s.code),
		],
		min: 260, max: 2600,
	},
	{ title: "摸牌（player.draw）", pick: [s => /await player\.draw\(/.test(s.code)], needles: ["await player.draw(", ".draw("], min: 300, max: 4000 },
	{ title: "弃牌（chooseToDiscard / discardPlayerCard）", pick: [s => /chooseToDiscard\s*\(/.test(s.code)], needles: ["chooseToDiscard(", "forResult("], min: 300, max: 4000 },
	{ title: "造成伤害（player.damage + nature）", pick: [s => /\.damage\s*\(/.test(s.code) && /nature/.test(s.code), s => /\.damage\s*\(/.test(s.code)], needles: [".damage(", "nature"], min: 300, max: 4000 },
	{ title: "回复体力（player.recover）", pick: [s => /\.recover\s*\(/.test(s.code)], needles: [".recover("], min: 260, max: 4000 },
	{ title: "判定（player.judge + result）", pick: [s => /\.judge\(/.test(s.code)], needles: [".judge(", "result"], min: 260, max: 4000 },
	{ title: "获得牌（gain / gainPlayerCard）", pick: [s => /\.gain\s*\(/.test(s.code)], needles: [".gain(", "cards"], min: 260, max: 4000 },
	{ title: "视为使用（viewAs + enable:'chooseToUse'）", pick: [s => /viewAs\s*:/.test(s.code) && /chooseToUse/.test(s.code), s => /viewAs\s*:/.test(s.code)], needles: ["viewAs:", "chooseToUse"], min: 260, max: 4000 },
	{ title: "拼点（chooseToCompare）", pick: [s => /chooseToCompare\s*\(/.test(s.code), s => /canCompare\s*\(/.test(s.code)], needles: ["chooseToCompare(", "canCompare"], min: 240, max: 4000 },
	{ title: "翻面（player.turnOver）", pick: [s => /turnOver\s*\(/.test(s.code)], needles: ["turnOver("], min: 200, max: 4000 },
	{ title: "横置（player.link）", pick: [s => /\.link\s*\(/.test(s.code)], needles: [".link(", "isLinked"], min: 200, max: 4000 },
	{ title: "改体力上限（gainMaxHp / loseMaxHp）", pick: [s => /gainMaxHp\s*\(|loseMaxHp\s*\(/.test(s.code)], needles: ["gainMaxHp(", "loseMaxHp(", "maxHp"], min: 220, max: 4000 },
	{ title: "获得技能（addSkill / addTempSkill）", pick: [s => /addTempSkill\s*\(/.test(s.code), s => /addSkill\s*\(/.test(s.code)], needles: ["addSkill(", "addTempSkill(", "addSkills("], min: 220, max: 4000 },
	{ title: "失去技能（removeSkill）", pick: [s => /removeSkill\s*\(/.test(s.code)], needles: ["removeSkill("], min: 220, max: 4000 },
	{ title: "额外回合 / 插入阶段（insertPhase / gainNextTurn）", pick: [s => /insertPhase\s*\(/.test(s.code), s => /gainNextTurn/.test(s.code)], needles: ["insertPhase(", "gainNextTurn", "changePhase"], min: 200, max: 4000 },
	{ title: "牌堆检索（get.cardPile / createCard）", pick: [s => /get\.cardPile2?\s*\(/.test(s.code), s => /game\.createCard2?\s*\(/.test(s.code)], needles: ["get.cardPile", "createCard"], min: 240, max: 4000 },
	{ title: "多选项（chooseControl / chooseButton）", pick: [s => /chooseControl\s*\(/.test(s.code), s => /chooseButton\s*\(/.test(s.code)], needles: ["chooseControl(", "chooseButton(", "control"], min: 260, max: 4000 },
	{ title: "子技能（subSkill + 主技能挂载）", pick: [s => field(s.code, "subSkill") && /async content\s*\(/.test(s.code), s => field(s.code, "subSkill")], needles: ["subSkill:", "subSkill"], min: 240, max: 3600 },
	{ title: "重铸（recast）", pick: [s => /recast\s*\(/.test(s.code)], needles: ["recast("], min: 200, max: 4000 },
	{ title: "交换手牌 / 装备（swapHandcards / swapEquip）", pick: [s => /swapHandcards|swapEquip/.test(s.code), s => /\.give\s*\(/.test(s.code)], needles: ["swapHandcards", "swapEquip", ".give("], min: 200, max: 4000 },
	{ title: "连锁触发（useSkill 让子技能再触发）", pick: [s => /\.useSkill\s*\(/.test(s.code)], needles: [".useSkill(", "_trigger("], min: 200, max: 4000 },
	{ title: "logSkill / get.prompt2 / ai:{order,result}", pick: [s => /logSkill\s*\(/.test(s.code) && (/get\.prompt2\s*\(/.test(s.code) || /ai\s*:\s*\{[\s\S]*?order\s*:/.test(s.code))], needles: ["logSkill(", "get.prompt2(", "ai: {", "order:", "result:"], min: 300, max: 4000 },
];

function buildSnippets(all) {
	const core = [];
	const pool = all.filter(s => s.desc && s.code.length >= 180 && s.code.length <= 4200);
	const rank = spec => {
		const min = spec.min || 240;
		const max = spec.max || 3200;
		for (const pred of spec.pick) {
			const cands = all
				.filter(s => s.code.length >= min && s.code.length <= max)
				.filter(pred)
				.sort((a, b) => quality(b) - quality(a) || a.code.length - b.code.length || a.id.localeCompare(b.id));
			if (cands.length) return cands[0];
		}
		// relax the length band once before giving up
		for (const pred of spec.pick) {
			const cands = pool.filter(pred).sort((a, b) => quality(b) - quality(a) || a.id.localeCompare(b.id));
			if (cands.length) return cands[0];
		}
		return null;
	};
	const used = new Set();
	for (const spec of SNIPPET_SPECS) {
		const s = rank(spec);
		if (!s) continue;
		const code = spec.needles ? bestWindow(s.code, spec.needles, spec.maxLines || 10) : s.code;
		if (!code) continue;
		core.push({ title: `${spec.title} — ${s.pack}/${s.id}`, source: `${s.pack}/${s.id}`, code });
		used.add(s.id);
	}
	return { core };
}

// ---------------------------------------------------------------------------
// summary.md — generated from the JSON so every number stays in sync
// ---------------------------------------------------------------------------

const PITFALLS = [
	"别把 `trigger` 写成 `trigger: \"damageEnd\"`：必须是对象 `{ player: \"damageEnd\" }`，作用域不能省。",
	"`cost` 里忘了 `event.result` 赋值，`content` 里拿到的永远是 undefined。",
	"`filter` 里做重计算（get.attitude、get.damageEffect）会让 AI 卡顿；放进 cost 的 set 里缓存。",
	"锁定技里写 `usable`：引擎不会再问「是否发动」，usable 只会让日志变乱。",
	"限定技/觉醒技用 `player.storage` 记状态却不清理，复活/换将后状态残留。",
	"`addTempSkill` 不写失效时机，技能永久残留，重开一局还在。",
	"`removeSkill` 前不判断 `hasSkill`，对不存在的技能调用会报错。",
	"`player.damage` 不传 `cards`，导致「受到伤害的牌」相关技能永远拿不到牌。",
	"`player.recover` 不判「已受伤」，满血目标也进结算，日志出现 0 回复。",
	"`chooseToDiscard` 忘了 `.forResult()`，await 出来的是事件不是结果。",
	"`player.draw` 忘了 `await`，后续结算读到空数组。",
	"全局技（`trigger: { global: ... }`）里不排除自己，`event.player === player` 时被重复触发。",
	"`judge` 里改写 `trigger.judge` 后没有同步 `result.card`，展示与结算不一致。",
	"拼点用 `chooseToCompare` 后只读 `bool`，忘了 `result.winner`，平点分支丢失。",
	"`mark` 用了但不写 `marktext`，玩家看不到层数，体验为「技能没反应」。",
	"`mark: true` 与 `marktext` 同时缺失时，`addMark` 的数量在 UI 上完全不可见。",
	"转换技不用 `changeZhuanhuanji` 手动改 `player.storage`，引擎不知道翻面，两面会卡死。",
	"`viewAs` 返回的对象缺 `name`，虚拟牌在日志里显示为 undefined。",
	"`enable: \"chooseToUse\"` 没写 `filterCard`/`selectCard`，玩家可以无限点。",
	"`subSkill` 里的子技能写了 `_info` 但主技能没 `derivation`，UI 折叠错位。",
	"`equipSkill` 的 filter 读到已离场的装备牌，`player.getEquip` 返回 undefined 后崩溃。",
	"主公技只写 `zhuSkill: true` 而 filter 里不判势力，非主公也吃满效果。",
	"`inherit` 技能里重复声明 `trigger`，与父技能时机冲突导致双触发。",
	"多选项用 `chooseControl` 时不写 `ai` 的 control 排序，AI 永远选第一项。",
	"`loseHp` 当成伤害用：它不触发伤害相关技能，也不吃伤害加成，语义完全不同。",
	"`gainMaxHp` 后不同步 `hp`，出现「体力 > 上限」或「0/0」的异常状态。",
	"`insertPhase` 不判重（同一回合多次插入），阶段顺序会乱。",
	"在 `content` 里直接改 `player.hp`，绕过 recover/damage，相关触发全部丢失。",
	"`storage` 用字符串键与数字键混用，`player.storage[id]` 读到旧值。",
	"`frequent: true` 的阵法技没有距离/座位过滤，等于给全场发牌。",
	"描述里写「锁定技」但代码没 `forced: true`，玩家会以为不能取消，实际每次都要点。",
	"`_info` 与 `_info_<mode>` 同时存在时只改一处，双将模式下描述不一致。",
	"技能 id 与 `translate.js` 的键不一致（大小写/下划线），描述显示为空。",
];

function buildSummary(json) {
	const lines = [];
	const L = s => lines.push(s);
	const stats = json.source;
	const core = json.snippets.core;
	const cats = json.categories;
	const subs = json.subcategories;
	const matrix = json.matrix;

	L("# 无名杀技能参考库 · 人读摘要（v2 细分版）");
	L("");
	L(`> 由 \`scripts/build-library.mjs\` 扫描 \`${stats.root}\` 自动生成（${json.generatedAt}）。`);
	L(`> ${stats.packs.filter(p => p.skills > 0).length} 个包 / ${stats.filesScanned} 个技能文件 / ${stats.skillsTotal} 条技能定义，其中 ${stats.withDescription} 条有 \`_info\` 描述；机器可读版本见 \`library/reference.json\`（v${json.version}，${cats.length} 类 / ${subs.length} 个细分标签 / 时机矩阵 ${matrix.length} 行 / 源码 ${Object.keys(json.codes).length} 条 / 片段 ${core.length} 段 / 索引 ${json.index.length} 条）。`);
	L(`> 本文件里的每个数字都取自同一份 JSON，重跑脚本会同步刷新。`);
	L("");
	L("## 一、分类目录（16 类）");
	L("");
	L("| 类别 | id | kind | 数量 | 一句话 | 典型范例 |");
	L("| --- | --- | --- | ---: | --- | --- |");
	for (const c of cats) {
		const names = c.examples.slice(0, 3).map(e => `${e.name || e.skill}(${e.skill})`).join("、") || "—";
		L(`| ${c.name} | \`${c.id}\` | ${c.kind} | ${c.count} | ${c.summary.replace(/\|/g, "\\|")} | ${names} |`);
	}
	L("");
	L("说明：`marker` 类（lock/zhu/awake/limited/convert/mission/hidden/formation/persist/derivation）按官方描述标记或对应代码字段判定；`mechanic` 类（trigger/active/phase/global/equip）按代码结构归纳；`default` 类（normal）是面板默认项，表示描述里没有官方标记。");
	L(`一个技能可同时属于多个类别，因此各类别数量之和 ≥ 技能总数；\`index\` 中只命中 \`normal\`、没有任何结构或官方标记的展示型技能 ${json.index.filter(e => e.cats.length === 1 && e.cats[0] === "normal").length} 条。`);
	L("");
	L("## 二、细分标签（effect / trigger / structure）");
	L("");
	L("| 标签 | id | kind | 数量 | 什么时候用它 |");
	L("| --- | --- | --- | ---: | --- |");
	for (const s of subs) {
		L(`| ${s.name} | \`${s.id}\` | ${s.kind} | ${s.count} | ${s.summary.replace(/\|/g, "\\|")} |`);
	}
	L("");
	L("`effect` = 效果动词（写「做什么」），`trigger` = 触发时机（写「什么时候」），`structure` = 代码结构（写「怎么组织」）。同一个技能可命中多个标签，`index[].tags` 就是这份标签表里的 id 数组。");
	L("");
	L("## 三、时机矩阵摘录（event × effect）");
	L("");
	L("| 时机 | event | 技能数 | 高频效果（top 6） |");
	L("| --- | --- | ---: | --- |");
	const named = matrix.filter(r => EVENT_LABELS[r.event]);
	const excerpt = (named.length >= 12 ? named : matrix).slice(0, 18);
	for (const row of excerpt) {
		const tags = Object.entries(row.tags).map(([id, n]) => `${id}(${n})`).join("、") || "—";
		L(`| ${row.name} | \`${row.event}\` | ${row.count} | ${tags} |`);
	}
	L("");
	L(`完整矩阵共 ${matrix.length} 行，见 \`reference.json → matrix\`；每行含 3 个范例（skill / pack）。`);
	L("");
	L("## 四、每类制作要点");
	L("");
	for (const c of cats) {
		L(`### ${c.name}（\`${c.id}\`，${c.count} 条）`);
		L("");
		for (const d of c.design.slice(0, 4)) L(`- ${d}`);
		L(`- 关键字段：${c.api.map(a => "`" + a + "`").join(" · ")}`);
		L("");
	}
	L("## 五、公共写法片段（reference.json → snippets.core）");
	L("");
	L("| # | 片段 | 来源技能 |");
	L("| ---: | --- | --- |");
	core.forEach((s, i) => {
		L(`| ${i + 1} | ${s.title.replace(/ — [\w]+\/[\w$]+$/, "").replace(/\|/g, "\\|")} | ${s.source || "—"} |`);
	});
	L("");
	L("## 六、常见坑");
	L("");
	for (const p of PITFALLS) L(`- ${p}`);
	L("");
	L("## 七、怎么用这份库");
	L("");
	L("- 按类别查范例：`categories[i].examples[]`（16 类 × 10 条，含完整 `code` 与 `note`）。");
	L("- 按写法查细分：`subcategories[i].examples[]`（effect / trigger / structure 三类共 40 个标签 × 5 条）。");
	L("- 按时机查写法：`matrix[]`（某个触发时机下最常搭配哪些效果，附 3 个范例）。");
	L("- 按源码查实现：`codes[<skillId>]` 是逐字源码，源码目录不可用时也能读。");
	L("- 按 id 查索引：`index[]`（id / name / pack / cats / tags / event / desc / len / file）。");
	L("- 写新技能的顺序：先定 `cats` 与 `event` → 抄同 `tags` 的 `snippets.core` 片段 → 用 `codes` 对一遍真实实现 → 自查「常见坑」。");
	L("");
	return lines.join("\n");
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

function walk(dir, out = []) {
	for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, e.name);
		if (e.isDirectory()) walk(p, out);
		else out.push(p);
	}
	return out;
}

function isSkillFile(file, packDir) {
	const rel = path.relative(packDir, file).split(path.sep);
	if (!file.toLowerCase().endsWith(".js")) return false;
	const base = rel[rel.length - 1];
	if (/^skill.*\.js$/i.test(base)) return true;
	return rel.slice(0, -1).some(seg => seg.toLowerCase() === "skill");
}

function isTranslateFile(file, packDir) {
	const rel = path.relative(packDir, file).split(path.sep);
	if (!file.toLowerCase().endsWith(".js")) return false;
	const base = rel[rel.length - 1];
	if (/^translate.*\.js$/i.test(base)) return true;
	return rel.slice(0, -1).some(seg => seg.toLowerCase() === "translate");
}

function readJsonSafe(file) {
	try {
		return JSON.parse(fs.readFileSync(file, "utf8"));
	} catch {
		return null;
	}
}

function main() {
	const t0 = Date.now();
	const opts = parseArgs(process.argv.slice(2));
	const charRoot = path.join(opts.root, "apps", "core", "character");
	if (!fs.existsSync(charRoot)) {
		console.error(`[build-library] character root not found: ${charRoot}`);
		process.exit(1);
	}
	const coreRoot = path.join(opts.root, "apps", "core");

	const packs = fs
		.readdirSync(charRoot, { withFileTypes: true })
		.filter(e => e.isDirectory())
		.map(e => e.name)
		.sort();

	const all = [];
	const packStats = [];
	let filesScanned = 0;

	for (const pack of packs) {
		const packDir = path.join(charRoot, pack);
		const files = walk(packDir);
		const skillFiles = files.filter(f => isSkillFile(f, packDir)).sort();
		const translateFiles = files.filter(f => isTranslateFile(f, packDir)).sort();
		if (!skillFiles.length) {
			packStats.push({ id: pack, skills: 0 });
			continue;
		}

		// translate data for this pack
		const trans = new Map();
		for (const tf of translateFiles) parseTranslate(fs.readFileSync(tf, "utf8"), trans);

		let count = 0;
		for (const file of skillFiles) {
			filesScanned++;
			const src = fs.readFileSync(file, "utf8");
			const blocks = scanTopLevelBlocks(src);
			for (const block of blocks) {
				const code = block.code.replace(/[ \t]+$/gm, "").replace(/\s+$/, "");
				if (code.length < 20) continue;
				if (!SKILL_SIGNAL.test(code)) continue;
				if (CHAR_SIGNAL.test(code)) continue; // character definition, not a skill
				const info = trans.get(block.key);
				const variants = info ? Object.values(info.variants) : [];
				const desc = info ? [info.desc, info.append].filter(Boolean).join(" ").trim() : "";
				const parts = [info?.desc, info?.append, ...variants].filter(Boolean);
				const skill = {
					id: block.key,
					name: info?.name || "",
					pack,
					desc,
					tags: [...new Set(parts.flatMap(tagPrefix))],
					code,
					len: code.length,
					file: path.relative(coreRoot, file).split(path.sep).join("/"),
				};
				skill.cats = classify(skill);
				all.push(skill);
				count++;
			}
		}
		packStats.push({ id: pack, skills: count });
	}

	// `inherit: "other"` skills redeclare only their differences, so they carry no
	// trigger/enable of their own — inherit the categories of the target skill
	const byId = new Map();
	for (const s of all) {
		if (!byId.has(s.id)) byId.set(s.id, s);
		const prev = byId.get(s.id);
		if (prev && prev.pack !== s.pack) byId.set(s.pack + "/" + s.id, s);
	}
	const resolveInherit = (s, depth = 0, seen = new Set()) => {
		if (depth > 4 || seen.has(s.id)) return [];
		seen.add(s.id);
		const m = /(^|[\s,{(])inherit\s*:\s*["'`]([\w$]+)["'`]/m.exec(s.code);
		if (!m) return [];
		const target = byId.get(s.pack + "/" + m[2]) || byId.get(m[2]);
		if (!target) return [];
		return [...new Set([...target.cats, ...resolveInherit(target, depth + 1, seen)])];
	};
	for (const s of all) {
		if (s.cats.length) continue;
		const inherited = resolveInherit(s);
		if (inherited.length) s.cats = inherited;
		// last resort for inherited cost/content skills: the cost+content pair is
		// the trigger-skill skeleton
		else if (/async cost\s*\(/.test(s.code) && /async content\s*\(/.test(s.code)) s.cats = ["trigger"];
	}
	// 普通技 = 描述里没有任何官方类别标记；它在 inherit 解析之后再补，避免把
	// 「只覆写差异」的继承技误判成没有结构（normal 与结构类共存时 Host 会剔除）
	for (const s of all) if (!s.tags.length && !s.cats.includes("normal")) s.cats.unshift("normal");

	// ---- subcategory tags + trigger events -------------------------------
	for (const s of all) {
		s.events = triggerEvents(s.code);
		s.eventSet = new Set(s.events.map(e => e.event));
		s.subs = SUBCATS.filter(sub => subHit(sub, s)).map(sub => sub.id);
		s.event = s.events.length ? s.events[0].event : field(s.code, "enable") ? "enable" : "none";
	}

	// ---- categories ------------------------------------------------------
	const categories = CATEGORIES.map(meta => {
		const list = all.filter(s => s.cats.includes(meta.id));
		const picks = pickExamples(list, meta.id, 10);
		const text = CAT_TEXT[meta.id];
		return {
			id: meta.id,
			name: meta.name,
			kind: meta.kind,
			summary: text.summary,
			design: text.design,
			api: text.api,
			count: list.length,
			examples: picks.map(s => ({
				skill: s.id,
				name: s.name || s.id,
				pack: s.pack,
				description: s.desc.slice(0, 600),
				code: s.code,
				note: makeNote(s, meta.id),
			})),
		};
	});

	// ---- subcategories / matrix / codes ----------------------------------
	const subcategories = buildSubcategories(all);
	const matrix = buildMatrix(all);

	const seed = [];
	for (const c of categories) {
		for (const e of c.examples) seed.push(all.find(s => s.id === e.skill && s.pack === e.pack));
	}
	for (const sub of subcategories) {
		for (const e of sub.examples) seed.push(all.find(s => s.id === e.skill && s.pack === e.pack));
	}
	for (const row of matrix) {
		for (const e of row.examples) seed.push(all.find(s => s.id === e.skill && s.pack === e.pack));
	}
	const codes = buildCodes(all, seed.filter(Boolean));

	// ---- index -----------------------------------------------------------
	const index = all
		.slice()
		.sort((a, b) => a.pack.localeCompare(b.pack) || a.id.localeCompare(b.id))
		.map(s => ({
			id: s.id,
			name: s.name || s.id,
			pack: s.pack,
			cats: s.cats,
			tags: s.subs,
			event: s.event,
			desc: s.desc.slice(0, 200),
			len: s.len,
			file: s.file,
		}));

	const snippets = buildSnippets(all);

	const json = {
		version: 2,
		generatedAt: new Date().toISOString(),
		source: {
			root: opts.root,
			packs: packStats,
			filesScanned,
			skillsTotal: all.length,
			withDescription: all.filter(s => s.desc).length,
			codes: codes.size,
		},
		categories,
		subcategories,
		matrix,
		codes: Object.fromEntries(codes),
		index,
		snippets,
	};

	// ---- idempotent timestamp -------------------------------------------
	const prev = readJsonSafe(opts.out);
	if (prev && prev.generatedAt) {
		const a = JSON.stringify({ ...json, generatedAt: "" });
		const b = JSON.stringify({ ...prev, generatedAt: "" });
		if (a === b) json.generatedAt = prev.generatedAt;
	}

	// ---- size guard ------------------------------------------------------
	let bytes = Buffer.byteLength(JSON.stringify(json, null, 0), "utf8");
	for (const cap of [160, 120, 96, 72]) {
		if (bytes <= 8.4 * 1024 * 1024) break;
		for (const e of index) e.desc = e.desc.slice(0, cap);
		bytes = Buffer.byteLength(JSON.stringify(json, null, 0), "utf8");
	}

	fs.mkdirSync(path.dirname(opts.out), { recursive: true });
	fs.writeFileSync(opts.out, JSON.stringify(json, null, 0), "utf8");

	const summaryPath = path.join(path.dirname(opts.out), "summary.md");
	const summary = buildSummary(json);
	fs.writeFileSync(summaryPath, summary, "utf8");

	// ---- report ----------------------------------------------------------
	const livePacks = packStats.filter(p => p.skills > 0).length;
	console.log(`[build-library] root        ${opts.root}`);
	console.log(`[build-library] packs       ${livePacks} (dirs ${packStats.length})`);
	console.log(`[build-library] files       ${filesScanned}`);
	console.log(`[build-library] skills      ${all.length}`);
	console.log(`[build-library] withDesc    ${json.source.withDescription}`);
	for (const c of categories) {
		console.log(`[build-library]   ${c.id.padEnd(12)} ${String(c.count).padStart(5)}  examples=${c.examples.length}  kind=${c.kind}`);
	}
	const catSum = categories.reduce((a, c) => a + c.count, 0);
	console.log(`[build-library] cats sum    ${catSum} (>= skills ${all.length}: ${catSum >= all.length})`);
	for (const k of ["effect", "trigger", "structure"]) {
		const grp = subcategories.filter(s => s.kind === k);
		console.log(`[build-library] subs ${k.padEnd(9)} ${grp.length} tags: ${grp.map(s => `${s.id}(${s.count})`).join(" ")}`);
	}
	console.log(`[build-library] matrix      ${matrix.length} rows`);
	console.log(`[build-library] codes       ${codes.size}`);
	console.log(`[build-library] core snips  ${snippets.core.length}`);
	console.log(`[build-library] json        ${bytes} bytes (${(bytes / 1024 / 1024).toFixed(2)} MB) -> ${opts.out}`);
	console.log(`[build-library] summary     ${summary.split("\n").length} lines -> ${summaryPath}`);
	console.log(`[build-library] elapsed     ${((Date.now() - t0) / 1000).toFixed(2)}s`);
}

main();
