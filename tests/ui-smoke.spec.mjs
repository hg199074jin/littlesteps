// LittleSteps web UI smoke test — dependency-free static + pure-logic checks.
// Run: node tests/ui-smoke.spec.mjs
//
// This is NOT a browser test (no Playwright/puppeteer dependency is available in
// this repo). It verifies, without a network or backend:
//   1. every owned web asset exists and parses (node --check, JSON.parse);
//   2. strict CSP hygiene: no inline JS/CSS/event handlers in index.html,
//      no innerHTML/outerHTML/document.write/eval/new Function in app.js;
//   3. the service worker caches only the public static app shell and never
//      caches or serves /api/ requests from cache;
//   4. the pure business helpers (age math, outcome labels, eligibility,
//      post-feedback suggestion, profile/plan import validation, plan diff)
//      behave per GOAL.md requirements.
// The parent agent runs real browser integration once the backend lands.

import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.resolve(here, '..', 'web');
const require = createRequire(import.meta.url);

let passed = 0;
const failures = [];

function check(name, fn) {
  try {
    const result = fn();
    if (result === false) throw new Error('returned false');
    if (typeof result === 'string' && result.length) throw new Error(result);
    passed += 1;
    console.log(`PASS  ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.log(`FAIL  ${name}\n      ${err && err.message ? err.message : err}`);
  }
}

function read(rel) {
  return readFileSync(path.join(web, rel), 'utf8');
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'assertion failed');
  return true;
}

function noMatch(source, re, msg) {
  assert(!re.test(source), msg);
  return true;
}

// ---------------------------------------------------------------- 1. assets
const owned = [
  'index.html',
  'app.js',
  'style.css',
  'icon.svg',
  'manifest.webmanifest',
  'sw.js',
];

for (const f of owned) {
  check(`asset exists: web/${f}`, () => assert(existsSync(path.join(web, f)), `missing web/${f}`));
}

check('app.js parses as a classic script', () => {
  execFileSync(process.execPath, ['--check', path.join(web, 'app.js')], { stdio: 'pipe' });
  return true;
});

check('sw.js parses as a classic script', () => {
  execFileSync(process.execPath, ['--check', path.join(web, 'sw.js')], { stdio: 'pipe' });
  return true;
});

check('manifest.webmanifest is valid JSON with required PWA fields', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert(m.name && m.short_name, 'name/short_name missing');
  assert(m.start_url, 'start_url missing');
  assert(m.display, 'display missing');
  assert(Array.isArray(m.icons) && m.icons.length, 'icons missing');
  assert(m.icons.every((i) => i.src && i.sizes && i.type), 'icon entry incomplete');
  return true;
});

check('icon.svg is a standalone local SVG', () => {
  const svg = read('icon.svg');
  assert(/^<svg[\s>]/.test(svg.trim()), 'not an <svg> document');
  assert(!/xlink:href\s*=\s*"https?:/.test(svg), 'references a remote resource');
  assert(!/<script/i.test(svg), 'contains a script');
  return true;
});

// ------------------------------------------------- 2. CSP / DOM-safe markup
const html = read('index.html');

check('index.html has a strict Content-Security-Policy meta', () => {
  const m = html.match(/<meta[^>]*http-equiv=["']Content-Security-Policy["'][^>]*content="([^"]+)"/i);
  assert(m, 'no CSP meta tag');
  const csp = m[1];
  assert(csp.includes("script-src 'self'"), "script-src must be 'self'");
  assert(csp.includes("style-src 'self'"), "style-src must be 'self'");
  assert(csp.includes("default-src 'self'"), "default-src must be 'self'");
  assert(!/unsafe-inline/.test(csp), 'CSP must not allow unsafe-inline');
  assert(!/unsafe-eval/.test(csp), 'CSP must not allow unsafe-eval');
  assert(csp.includes("connect-src 'self'"), 'connect-src must be same-origin only');
  assert(!/https?:\/\//.test(csp.replace(/w3\.org/g, '')), 'CSP references a remote origin');
  return true;
});

check('index.html loads CSS and JS as external files only', () => {
  assert(/<link[^>]+rel=["']stylesheet["'][^>]*href=["']\.\/style\.css["']/.test(html), 'style.css not linked');
  assert(/<script[^>]+src=["']\.\/app\.js["']/.test(html), 'app.js not linked');
  return true;
});

check('index.html has no inline script blocks', () => {
  noMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, 'found a <script> without src');
  return true;
});

check('index.html has no inline event handler attributes', () => {
  noMatch(html, /\son[a-z]+\s*=\s*["']/i, 'found an inline on* handler');
  return true;
});

check('index.html has no inline style attributes or <style> blocks', () => {
  noMatch(html, /\sstyle\s*=\s*["']/i, 'found an inline style attribute');
  noMatch(html, /<style[\s>]/i, 'found a <style> block');
  return true;
});

check('index.html declares a mobile viewport and zh-CN language', () => {
  assert(/<meta[^>]+name=["']viewport["'][^>]*width=device-width/.test(html), 'viewport missing');
  assert(/<html[^>]+lang=["']zh-CN["']/.test(html), 'lang=zh-CN missing');
  return true;
});

check('bottom navigation exposes the five required labels', () => {
  const nav = html.match(/<nav[\s\S]*?<\/nav>/);
  assert(nav, 'no <nav> found');
  for (const label of ['今天', '游戏', '记录', '成长', '家庭']) {
    assert(nav[0].includes(label), `nav label ${label} missing`);
  }
  return true;
});

check('index.html has one h1 and a main landmark', () => {
  assert((html.match(/<h1[\s>]/g) || []).length === 1, 'expected exactly one h1');
  assert(/<main[\s>]/.test(html), 'no <main>');
  return true;
});

const js = read('app.js');

check('app.js never interprets imported/untrusted content as HTML', () => {
  noMatch(js, /\.innerHTML\b/, 'uses innerHTML');
  noMatch(js, /\.outerHTML\b/, 'uses outerHTML');
  noMatch(js, /insertAdjacentHTML/, 'uses insertAdjacentHTML');
  noMatch(js, /document\.write/, 'uses document.write');
  noMatch(js, /\bsrcdoc\b/, 'uses srcdoc');
  noMatch(js, /\beval\s*\(/, 'uses eval');
  noMatch(js, /new\s+Function\s*\(/, 'uses new Function');
  return true;
});

check('app.js builds DOM nodes and text nodes only', () => {
  assert(/doc\.createElement\(/.test(js) || /createElement\(/.test(js), 'no createElement usage');
  assert(/createTextNode\(/.test(js), 'no createTextNode usage');
  assert(/textContent/.test(js), 'no textContent usage');
  return true;
});

check('app.js sends the CSRF header for mutations', () => {
  assert(/X-CSRF-Token/.test(js), 'no X-CSRF-Token header');
  assert(/\/api\/session/.test(js), 'never calls GET /api/session');
  return true;
});

check('app.js treats /api traffic as network-only (never cached)', () => {
  assert(/credentials\s*:\s*['"]same-origin['"]/.test(js), 'fetch does not use same-origin credentials');
  noMatch(js, /localStorage\.(get|set)Item\(\s*['"][^'"]*(profile|state|backup|plan)/i, 'stores app data in localStorage');
  return true;
});

// --------------------------------------------------------- 3. service worker
const sw = read('sw.js');

check('service worker precaches only the public static app shell', () => {
  for (const f of ['index.html', 'app.js', 'style.css', 'icon.svg', 'manifest.webmanifest']) {
    assert(sw.includes(f), `shell list is missing ${f}`);
  }
  noMatch(sw, /caches\.(open|match|put)[\s\S]{0,400}\/api\//, 'appears to cache /api/ responses');
  return true;
});

check('service worker bypasses cache for /api/ and non-GET requests', () => {
  assert(/['"]\/api\/['"]/.test(sw), 'no /api/ path guard');
  assert(/method\s*!==?\s*['"]GET['"]/.test(sw), 'no non-GET guard');
  return true;
});

check('service worker offers an offline navigation fallback', () => {
  assert(/navigate/.test(sw), 'no navigation request handling');
  assert(/caches\.match/.test(sw), 'no cache fallback');
  return true;
});

// ------------------------------------------------------ 4. pure-logic units
const require2 = require(path.join(web, 'app.js'));
const Core = globalThis.LittleSteps || require2;

check('app.js exposes its pure core for testing', () => assert(Core && Core.fn, 'no exported core'));

check('computeAgeMonths returns months+days and null for unknown birth date', () => {
  const a = Core.fn.computeAgeMonths('2024-05-20', new Date(Date.UTC(2026, 10, 28, 12, 0, 0)));
  assert(a && a.months === 30 && a.days === 8, `unexpected age ${JSON.stringify(a)}`);
  assert(Core.fn.computeAgeMonths(null, new Date()) === null, 'null birth must yield null');
  assert(Core.fn.computeAgeMonths('not-a-date', new Date()) === null, 'invalid birth must yield null');
  assert(Core.fn.computeAgeMonths('2026-13-40', new Date()) === null, 'impossible date must yield null');
  const leap = Core.fn.computeAgeMonths('2025-01-31', new Date(Date.UTC(2026, 1, 28, 12, 0, 0)));
  assert(leap && leap.months === 12, `month-end rollover wrong: ${JSON.stringify(leap)}`);
  return true;
});

check('outcome labels keep 没做/拒绝/不会 independent', () => {
  const map = {
    skipped: '没有进行',
    not_interested: '不感兴趣',
    refused: '拒绝了',
    attempted: '尝试了但没成功',
    helped: '在提示下完成',
    independent: '自主完成',
    stopped: '中途停止',
  };
  for (const [k, v] of Object.entries(map)) {
    assert(Core.fn.outcomeLabel(k) === v, `outcome ${k} label mismatch`);
  }
  const labels = Core.OUTCOMES.map(Core.fn.outcomeLabel);
  assert(new Set(labels).size === Core.OUTCOMES.length, 'outcome labels are not unique');
  return true;
});

check('help/interest/mood/retry/flag enums match the API contract', () => {
  assert(JSON.stringify(Core.HELP_LEVELS) === JSON.stringify(['none', 'verbal', 'gesture', 'physical']), 'help enum');
  assert(JSON.stringify(Core.INTERESTS) === JSON.stringify(['unknown', 'low', 'medium', 'high']), 'interest enum');
  assert(JSON.stringify(Core.MOODS) === JSON.stringify(['unknown', 'calm', 'happy', 'tired', 'upset']), 'mood enum');
  assert(JSON.stringify(Core.RETRIES) === JSON.stringify(['unknown', 'yes', 'no']), 'retry enum');
  assert(JSON.stringify(Core.FLAGS) ===
    JSON.stringify(['regression', 'sound_response', 'unusual_movement', 'weight_bearing', 'other_concern']), 'flags enum');
  return true;
});

check('resolveDiagram maps every shipped short diagram key to a local illustration', () => {
  const expected = {
    voice: 'say-answer', answer: 'say-answer', name: 'name-call', choice: 'choice-two',
    point: 'point-object', peek: 'peekaboo', hide: 'hide-seek', cups: 'cup-stack',
    stack: 'cup-stack', 'stacking-cups': 'cup-stack', insert: 'drop-in', blocks: 'blocks',
    ball: 'ball-roll', roll: 'ball-roll', car: 'car-play', motion: 'imitate',
    crawl: 'crawl-treasure', stand: 'pull-to-stand', read: 'book-read', books: 'book-read',
    food: 'self-feed', eat: 'self-feed', drink: 'cup-drink', outdoor: 'outdoor-walk',
    walk: 'outdoor-walk', english: 'english-scene', song: 'song-rhyme', sing: 'song-rhyme',
    tower: 'tower-stack', generic: 'generic'
  };
  for (const [key, canonical] of Object.entries(expected)) {
    assert(Core.fn.resolveDiagram(key) === canonical, `alias ${key} -> ${Core.fn.resolveDiagram(key)}, expected ${canonical}`);
  }
  assert(Core.fn.resolveDiagram('CUPS') === 'cup-stack', 'keys should be case-insensitive');
  assert(Core.fn.resolveDiagram(' cups ') === 'cup-stack', 'keys should be trimmed');
  assert(Core.fn.resolveDiagram('cups ') === 'cup-stack', 'trailing space must not break lookup');
  // every alias must point at a key that has a registered drawing
  const canonical = new Set(Object.values(Core.DIAGRAM_ALIASES));
  for (const key of canonical) assert(Core.DIAGRAM_KEYS.includes(key), `alias target ${key} has no illustration`);
  for (const key of Core.DIAGRAM_KEYS) assert(Core.fn.resolveDiagram(key) === key, `known key ${key} rejected`);
  for (const file of ['knowledge/activities-a.json', 'knowledge/activities-b.json']) {
    const cards = JSON.parse(readFileSync(path.resolve(here, '..', file), 'utf8'));
    for (const card of cards) {
      for (const level of card.levels || []) {
        for (const step of level.steps || []) {
          const resolved = Core.fn.resolveDiagram(step.diagram);
          assert(resolved !== 'generic' && Core.DIAGRAM_KEYS.includes(resolved), `${card.id} L${level.level} diagram ${step.diagram} resolved to ${resolved}`);
        }
      }
    }
  }
  assert(Core.fn.resolveDiagram('<img src=x onerror=alert(1)>') === 'generic', 'untrusted key accepted');
  assert(Core.fn.resolveDiagram(undefined) === 'generic', 'missing key accepted');
  return true;
});

check('describeEligibility separates age fit, prerequisites and unknown', () => {
  const young = Core.fn.describeEligibility({ min_months: 15, max_months: 24 }, 12, {});
  assert(young.state === 'young', 'expected young');
  assert(young.launchable === false, 'young must not be launchable');
  const old = Core.fn.describeEligibility({ min_months: 12, max_months: 18 }, 26, {});
  assert(old.state === 'old', 'expected old');
  const ok = Core.fn.describeEligibility({ min_months: 12, max_months: 18 }, 15, {});
  assert(ok.state === 'ok', 'expected ok');
  assert(ok.launchable === true, 'ok must be launchable');
  const missing = Core.fn.describeEligibility({ min_months: 12, max_months: 18, requires: ['grasp'] }, 15, { grasp: 'not_yet' });
  assert(missing.state === 'prereq', 'expected prereq for not_yet');
  const missingLegacy = Core.fn.describeEligibility({ min_months: 12, max_months: 18, requires: ['grasp'] }, 15, { grasp: '暂未出现' });
  assert(missingLegacy.state === 'prereq', 'expected prereq for legacy label');
  const derivedSit = Core.fn.describeEligibility({ min_months: 12, max_months: 18, requires: ['sit_with_support'] }, 15, { sit_upright: 'stable' });
  assert(derivedSit.state === 'ok' && derivedSit.launchable === true, 'sit_upright must satisfy sit_with_support');
  // M-8: front-end threshold must match the server — only independent/stable confirm prerequisites
  const emerging = Core.fn.describeEligibility({ min_months: 12, max_months: 18, requires: ['grasp'] }, 15, { grasp: 'occasional' });
  assert(emerging.state === 'prereq' && emerging.launchable === false, 'occasional must not confirm a prerequisite');
  const prompted = Core.fn.describeEligibility({ min_months: 12, max_months: 18, requires: ['grasp'] }, 15, { grasp: 'prompted' });
  assert(prompted.state === 'prereq' && prompted.launchable === false, 'prompted must not confirm a prerequisite');
  const independentReq = Core.fn.describeEligibility({ min_months: 12, max_months: 18, requires: ['grasp'] }, 15, { grasp: 'independent' });
  assert(independentReq.state === 'ok' && independentReq.launchable === true, 'independent must confirm a prerequisite');
  const unknown = Core.fn.describeEligibility({ min_months: 12, max_months: 18 }, null, {});
  assert(unknown.state === 'unknown', 'expected unknown without birth date');
  assert(!/落后|诊断|异常/.test(JSON.stringify([young, old, ok, missing, unknown])), 'must not imply diagnosis or delay');
  return true;
});

check('adult-gated permissions default to unknown and block live guides', () => {
  const card = { min_months: 12, max_months: 18, safety_gate: 'standing' };
  const gated = Core.fn.describeEligibility(card, 15, {}, {});
  assert(gated.state === 'gated' && gated.launchable === false, 'missing safety_gate permission must gate');
  const denied = Core.fn.describeEligibility(card, 15, {}, { standing: false });
  assert(denied.state === 'gated', 'explicit denial must gate');
  const granted = Core.fn.describeEligibility(card, 15, {}, { standing: true });
  assert(granted.state === 'ok' && granted.launchable === true, 'explicit grant must allow');
  const drinkCard = { min_months: 12, max_months: 18, safety_gate: 'drinking' };
  assert(Core.fn.describeEligibility(drinkCard, 15, {}, {}).state === 'gated', 'drinking safety_gate must gate');
  assert(Core.fn.permissionState({}, 'standing') === 'unknown', 'default must be unknown');
  assert(Core.fn.permissionState({ standing: false }, 'standing') === 'denied', 'false must be denied');
  assert(Core.fn.permissionState({ standing: true }, 'standing') === 'granted', 'true must be granted');
  assert(Core.fn.permissionState({ standing: 'yes' }, 'standing') === 'unknown', 'non-boolean must be unknown');
  assert(JSON.stringify(Core.PERMISSION_KEYS) === JSON.stringify(['standing', 'feeding', 'drinking']), 'permission keys');
  assert(!/临床|医生/.test(granted.text) || /授权/.test(gated.text), 'permission wording');
  return true;
});

check('suggestNext reacts to every outcome without inventing ability claims', () => {
  for (const outcome of Core.OUTCOMES) {
    const s = Core.fn.suggestNext({ outcome });
    assert(s && s.title && Array.isArray(s.lines) && s.lines.length, `no suggestion for ${outcome}`);
  }
  const stopped = Core.fn.suggestNext({ outcome: 'stopped', mood: 'upset' });
  assert(stopped.tone === 'stop', 'stopped must be a stop tone');
  assert(/安抚/.test(stopped.lines.join('')), 'stopped must advise comforting');
  const independent = Core.fn.suggestNext({ outcome: 'independent', retry: 'yes' });
  assert(independent.tone === 'up', 'independent should suggest keeping/raising');
  const attempted = Core.fn.suggestNext({ outcome: 'attempted' });
  assert(attempted.tone === 'down', 'attempted should suggest easing');
  assert(!/发育商|智商|落后|诊断/.test(JSON.stringify(Core.OUTCOMES.map((o) => Core.fn.suggestNext({ outcome: o })))),
    'suggestions must not compute DQ/IQ or diagnose');
  return true;
});

check('suggestNext escalates medical flags to professional evaluation', () => {
  for (const flag of Core.FLAGS) {
    const s = Core.fn.suggestNext({ outcome: 'independent', flags: [flag] });
    assert(s.tone === 'alert', `flag ${flag} must raise an alert tone`);
    assert(/专业|医生|评估/.test(s.lines.join('')), `flag ${flag} must advise professional assessment`);
  }
  return true;
});

check('validateProfileImport accepts the documented shape and keeps unknowns null', () => {
  const res = Core.fn.validateProfileImport({
    birth_date: '2025-01-31',
    caregivers: '妈妈、外婆',
    mode_minutes: { day: 20, evening: 30, weekend: 60, light: 8 },
    routine: '七点半起床',
    interests: ['球', '杯子'],
    toys: ['叠叠杯'],
    books: ['蹦！'],
    abilities: { grasp: '偶尔出现', imitate: { status: '未观察', observation: '看到拍手会笑' } },
    observations: [{ id: 'obs-1', text: '自己扶站', date: '2026-11-01' }],
    conflicts: [{ id: 'c-1', text: '妈妈说不爱喝水，外婆说会用杯子' }],
    permissions: { standing: false, feeding: null, drinking: null },
    health: null,
  });
  assert(res.ok, `expected ok, got ${JSON.stringify(res.errors)}`);
  assert(res.profile.health === null, 'unknown field must stay null');
  assert(res.profile.permissions.standing === false, 'explicit permission denial lost');
  assert(res.profile.permissions.feeding === null, 'unknown permission must stay null');
  assert(res.profile.abilities.grasp === '偶尔出现', 'string ability status lost');
  assert(res.profile.abilities.imitate.status === '未观察', 'object ability status lost');
  assert(res.profile.abilities.imitate.observation === '看到拍手会笑', 'raw observation lost');
  assert(Array.isArray(res.profile.observations) && res.profile.observations[0].text === '自己扶站', 'observations lost');
  assert(res.profile.conflicts[0].text.includes('不爱喝水'), 'conflicts lost');
  assert(!Core.fn.validateProfileImport({ permissions: { standing: 'maybe' } }).ok, 'non-boolean permission accepted');
  return true;
});

check('validateProfileImport rejects malformed data with readable errors', () => {
  assert(!Core.fn.validateProfileImport('not json').ok, 'raw string must be rejected');
  const bad = Core.fn.validateProfileImport({ birth_date: '2025-02-30', interests: '球', mode_minutes: { day: 'x' } });
  assert(!bad.ok, 'bad profile accepted');
  assert(bad.errors.length >= 3, `expected several errors, got ${bad.errors.length}`);
  const notObject = Core.fn.validateProfileImport([1, 2, 3]);
  assert(!notObject.ok, 'array accepted');
  return true;
});

check('validateProfileImport normalises a JSON string and drops unknown keys', () => {
  const res = Core.fn.validateProfileImport(JSON.stringify({ birth_date: '2025-06-01', junk: 'x' }));
  assert(res.ok, 'JSON string rejected');
  assert(!('junk' in res.profile), 'unknown key kept');
  return true;
});

check('validatePlanImport enforces schema_version 1 and change shape', () => {
  const good = Core.fn.validatePlanImport({
    schema_version: 1,
    changes: [{ activity_id: 'cup-stack', level: 3, evidence_ids: ['fb-1'] }],
  });
  assert(good.ok, `expected ok: ${JSON.stringify(good.errors)}`);
  assert(!Core.fn.validatePlanImport({ schema_version: 2, changes: [] }).ok, 'schema_version 2 accepted');
  assert(!Core.fn.validatePlanImport({ schema_version: 1 }).ok, 'missing changes accepted');
  assert(!Core.fn.validatePlanImport({ schema_version: 1, changes: [{ activity_id: 'x' }] }).ok, 'change without level accepted');
  assert(!Core.fn.validatePlanImport({ schema_version: 1, changes: [{ activity_id: 'x', level: 'high' }] }).ok, 'non-numeric level accepted');
  assert(!Core.fn.validatePlanImport({ schema_version: 1, changes: 'nope' }).ok, 'non-array changes accepted');
  const noEvidence = Core.fn.validatePlanImport({ schema_version: 1, changes: [{ activity_id: 'x', level: 1 }] });
  assert(noEvidence.ok && noEvidence.warnings.length, 'missing evidence_ids should warn');
  return true;
});

check('diffPlans reports added/removed/changed levels for confirm UI', () => {
  const before = { 'cup-stack': 1, ball: 2 };
  const after = { 'cup-stack': 3, 'hide-seek': 1 };
  const rows = Core.fn.diffPlans(before, after);
  const byId = Object.fromEntries(rows.map((r) => [r.activity_id, r]));
  assert(byId['cup-stack'].kind === 'changed' && byId['cup-stack'].from === 1 && byId['cup-stack'].to === 3, 'changed row wrong');
  assert(byId.ball.kind === 'removed', 'removed row wrong');
  assert(byId['hide-seek'].kind === 'added', 'added row wrong');
  assert(Core.fn.diffPlans({}, {}).length === 0, 'empty diff should be empty');
  return true;
});

check('safeText renders anything as inert text', () => {
  assert(Core.fn.safeText('<script>alert(1)</script>') === '<script>alert(1)</script>', 'safeText must not mutate');
  assert(Core.fn.safeText(undefined) === '', 'undefined must render empty');
  assert(Core.fn.safeText(0) === '0', 'zero must render');
  return true;
});

check('feedback payload validation matches the API enums', () => {
  const ok = Core.fn.validateFeedback({
    activity_id: 'cup-stack', activity_version: 2, level: 1, outcome: 'helped',
    behaviors: ['b1'], help: 'verbal', interest: 'medium', mood: 'calm',
    retry: 'yes', seconds: 180, note: '先示范', flags: [],
  });
  assert(ok.ok, `expected ok: ${JSON.stringify(ok.errors)}`);
  assert(!Core.fn.validateFeedback({ activity_id: 'a', activity_version: 1, level: 1, outcome: 'nope' }).ok, 'bad outcome accepted');
  assert(!Core.fn.validateFeedback({ activity_id: 'a', activity_version: 1, level: 1, outcome: 'helped', seconds: 1.5 }).ok, 'non-int seconds accepted');
  assert(Core.fn.validateFeedback({ activity_id: 'a', activity_version: 1, level: 1, outcome: 'skipped', seconds: null }).ok, 'null seconds rejected');
  assert(!Core.fn.validateFeedback({ activity_id: 'a', activity_version: 1, level: 1, outcome: 'helped', flags: ['bogus'] }).ok, 'unknown flag accepted');
  assert(!Core.fn.validateFeedback({ activity_id: 'a', activity_version: 1, level: 1, outcome: 'helped', seconds: 3601 }).ok, 'seconds > 3600 accepted');
  assert(!Core.fn.validateFeedback({ activity_id: 'a', activity_version: 1, level: 1, outcome: 'helped', note: 'x'.repeat(1001) }).ok, 'note > 1000 accepted');
  return true;
});

check('checkImportShape accepts a nonempty JSON object and passes it through unchanged', () => {
  const raw = { birth_date: '2025-06-01', handoff_source: 'local-file', nested: { keep: [1, 2, { deep: true }] }, unknown_field: 'x' };
  const res = Core.fn.checkImportShape(raw);
  assert(res.ok, `expected ok: ${JSON.stringify(res.errors)}`);
  assert(res.value === raw, 'import must forward the same object, not a copy or a filtered version');
  const fromText = Core.fn.checkImportShape(JSON.stringify(raw));
  assert(fromText.ok && fromText.value.unknown_field === 'x', 'string import must keep unknown fields');
  assert(!Core.fn.checkImportShape('nope').ok, 'invalid JSON must be rejected');
  assert(!Core.fn.checkImportShape([1, 2]).ok, 'array must be rejected');
  assert(!Core.fn.checkImportShape('"text"').ok, 'scalar JSON must be rejected');
  assert(!Core.fn.checkImportShape({}).ok, 'empty object must be rejected');
  assert(!Core.fn.checkImportShape('x'.repeat(2097153)).ok, 'oversized import must be rejected');
  return true;
});

check('catalog card rendering inputs are validated defensively', () => {
  const card = { id: 'x', title: 't', domain: 'd', version: 1, min_months: 12, max_months: 18, minutes: 5 };
  assert(Core.fn.activityTitle(card) === 't', 'title helper');
  assert(Core.fn.activityTitle({}) === '未命名活动', 'missing title fallback');
  assert(Core.fn.monthsRange(card) === '12-18 个月', 'months range');
  assert(Core.fn.monthsRange({}) === '月龄未标注', 'months range fallback');
  return true;
});

check('report summary blocks follow the documented shape', () => {
  const report = {
    days: 7,
    markdown: '# 周报',
    summary: {
      observations: [
        { id: 'fb-1', activity_id: 'cup-stack', level: 2, outcome: 'independent', behaviors: ['take-out'], relative_day: -1, help: 'none', interest: 'high', mood: 'happy', retry: 'yes' },
      ],
      findings: ['能自主把小杯拿出来'],
      focus: ['继续练习放入'],
      referral: [],
      insufficient: ['没有记录语言理解场景'],
      proposal: { schema_version: 1, changes: [{ activity_id: 'cup-stack', level: 3, evidence_ids: ['fb-1'] }] },
    },
  };
  const blocks = Core.fn.reportBlocks(report);
  const keys = blocks.map((b) => b.key);
  assert(keys.includes('observations') && keys.includes('findings') && keys.includes('focus'), 'missing blocks');
  assert(keys.includes('referral') && keys.includes('insufficient'), 'missing referral/insufficient');
  const obs = blocks.find((b) => b.key === 'observations');
  assert(obs.items[0].text.includes('cup-stack'), 'observation must reference the activity');
  assert(obs.items[0].text.includes('自主完成'), 'observation must show the outcome');
  assert(obs.items[0].text.includes('第 -1 天') || /relative|天/.test(obs.items[0].text), 'observation must show relative day');
  const prop = Core.fn.planFromProposal(report.summary.proposal);
  assert(prop.ok && prop.plan.changes[0].level === 3, 'proposal must convert into a plan import');
  assert(!Core.fn.planFromProposal({ schema_version: 2, changes: [] }).ok, 'bad proposal must be rejected');
  assert(Core.fn.reportBlocks({ days: 30, summary: {} }).length > 0, 'empty summary must still render blocks');
  return true;
});

// ------------------------------------------------- 5. startup regression
// The first real browser run caught a deleted helper still referenced at boot
// (`loadPrefs is not defined`). This static guard catches that class of
// regression without a browser: every function the startup/render path calls
// must still be declared, and no removed demo plumbing may be referenced.
const REQUIRED_FUNCTIONS = [
  'loadPrefs', 'savePrefs', 'captureEls', 'updateChrome', 'updateOffline', 'render',
  'request', 'boot', 'speechSupported', 'refreshVoices', 'registerServiceWorker',
  'parseRoute', 'paint', 'toast', 'confirmDialog', 'openModal', 'closeModal',
  'attemptLogout', 'clearPrivateDom', 'logoutPendingNode', 'logoutFailedNode',
  'loginView', 'connectErrorNode', 'todayView', 'gamesView', 'activityView',
  'recordsView', 'growthView', 'familyView', 'ensureState', 'ensureCatalog',
  'findCard', 'entryFor', 'renderDiagram', 'h', 's', 'appendKids', 'clear',
  'openFeedback', 'recordRow', 'reportPanel', 'abilityPanel', 'planPanel',
  'backupPanel', 'memberCard', 'importPanel', 'inventoryPanel', 'safeguardsPanel',
  'previewPlan', 'restoreFromText', 'downloadText', 'copyText', 'fallbackCopy',
  'readFileText', 'showRecord', 'showAlternatives', 'startStep', 'stepModeView',
  'gameCard', 'featuredCard', 'activityRow', 'englishCard', 'observeCard',
  'todayRecordsCard', 'suggestionCard', 'noticesBlock', 'ageCard', 'modeChips',
  'chipEditor', 'healthFlagsPanel', 'logout', 'errorNode', 'busyNode'
];

check('every startup/render helper is still declared in app.js', () => {
  const missing = REQUIRED_FUNCTIONS.filter((name) =>
    !new RegExp(`function\\s+${name}\\s*\\(`).test(js));
  assert(missing.length === 0, `missing declarations: ${missing.join(', ')}`);
  return true;
});

check('demo plumbing and sample data are gone from the production bundle', () => {
  noMatch(js, /demoRequest/, 'demo backend still present');
  noMatch(js, /DEMO_CATALOG|DEMO_PROFILE|DEMO_REPORT|DEMO_FEEDBACK|DEMO_PLANS|DEMO_NOTICES|DEMO_ENGLISH/, 'demo fixtures still present');
  noMatch(js, /state\.demo/, 'state.demo still referenced');
  noMatch(js, /demo\s*=\s*true/, 'demo mode still enabled somewhere');
  noMatch(read('index.html'), /demo-banner/, 'demo banner still in the shell');
  return true;
});

check('index.html CSP uses only meta-safe directives (no frame-ancestors)', () => {
  const m = html.match(/<meta[^>]*http-equiv=["']Content-Security-Policy["'][^>]*content="([^"]+)"/i);
  assert(m, 'no CSP meta tag');
  assert(!/frame-ancestors/.test(m[1]), 'frame-ancestors is ignored in meta and only produces a console warning');
  return true;
});

check('domainLabel maps shipped English domain slugs to Chinese labels', () => {
  const expected = {
    cognitive: '认知与问题解决', imitation: '社交互动', social: '社交互动',
    motor_gross: '大运动', motor_fine: '精细运动', language: '语言理解及表达',
    self_care: '生活自理', exploration: '感官与探索', english: '英语启蒙'
  };
  for (const [slug, label] of Object.entries(expected)) {
    assert(Core.fn.domainLabel(slug) === label, `${slug} -> ${Core.fn.domainLabel(slug)}, expected ${label}`);
  }
  assert(Core.fn.domainLabel('Motor_Gross') === '大运动', 'slugs should be case-insensitive');
  assert(Core.fn.domainLabel('大运动') === '大运动', 'a Chinese domain must pass through');
  assert(Core.fn.domainLabel('brand-new-domain') === 'brand-new-domain', 'unknown slugs pass through');
  assert(Core.fn.domainLabel(undefined) === '未分类', 'missing domain must fall back');
  assert(Core.fn.domainLabel('') === '未分类', 'empty domain must fall back');
  assert(Core.fn.domainLabel(null) === '未分类', 'null domain must fall back');
  return true;
});

check('empty profile readers never throw (family view first-run safety)', () => {
  for (const profile of [undefined, null, {}, { mode_minutes: undefined }, { mode_minutes: null }, { mode_minutes: 'oops' }, { abilities: undefined }]) {
    for (const mode of Core.MODES) {
      assert(Core.fn.modeMinutesValue(profile, mode.id) === '', `modeMinutesValue crashed for ${JSON.stringify(profile)}`);
    }
    for (const id of ['sit_upright', 'crawl', 'pull_to_stand', 'grasp']) {
      const entry = Core.fn.abilityEntry(profile, id);
      assert(entry === null || typeof entry === 'object' || typeof entry === 'string', `abilityEntry crashed for ${JSON.stringify(profile)}`);
      const normalized = Core.fn.normalizeAbilityEntry(entry);
      assert(normalized === null || typeof normalized === 'object', 'normalizeAbilityEntry crashed');
    }
  }
  assert(Core.fn.modeMinutesValue({ mode_minutes: { day: 20 } }, 'day') === '20', 'number minutes lost');
  assert(Core.fn.modeMinutesValue({ mode_minutes: { day: '20' } }, 'day') === '', 'non-numeric minutes rejected');
  assert(Core.fn.modeMinutesValue({ mode_minutes: { day: null } }, 'day') === '', 'null minutes stay empty');
  assert(Core.fn.abilityEntry({ abilities: { grasp: '偶尔出现' } }, 'grasp') === '偶尔出现', 'ability entry lost');
  assert(Core.fn.abilityEntry({ abilities: {} }, 'grasp') === null, 'missing ability must be null');
  assert(Core.fn.abilityEntry({}, 'grasp') === null, 'missing abilities map must be null');
  // regression: `typeof profile.mode_minutes` evaluates to the *string*
  // 'undefined' when the key is missing, and that string is truthy, so the old
  // guard passed and then read `.mode_minutes[mode.id]` off a string.
  const missing = typeof {}.mode_minutes;
  assert(missing === 'undefined' && Boolean(missing), 'sanity: typeof a missing key is a truthy string');
  return true;
});

check('profileSubmitPayload converts form strings to API numbers and booleans', () => {
  const payload = Core.fn.profileSubmitPayload({
    birth_date: '2025-06-01',
    caregivers: '  妈妈、外婆  ',
    mode_minutes: { day: '15', evening: '', weekend: '40', light: null },
    permissions: { standing: 'granted', feeding: 'denied', drinking: 'unknown' },
    routine: '', interests: ['球'], toys: [], books: null, health_flags: [],
    abilities: { grasp: { status: '自主出现' }, sit_upright: 'stable' }
  });
  const check = Core.fn.validateProfileImport(payload);
  assert(check.ok, `payload rejected: ${JSON.stringify(check.errors)}`);
  assert(check.profile.mode_minutes.day === 15 && check.profile.mode_minutes.weekend === 40, 'string minutes not converted');
  assert(check.profile.mode_minutes.evening === undefined, 'empty minutes must stay unknown');
  assert(check.profile.mode_minutes.light === undefined, 'null minutes must stay unknown');
  assert(check.profile.permissions.standing === true, 'granted must become true');
  assert(check.profile.permissions.feeding === false, 'denied must become false');
  assert(check.profile.permissions.drinking === null, 'unknown must become null');
  assert(check.profile.caregivers === '妈妈、外婆', 'text must be trimmed');
  assert(check.profile.routine === null, 'empty text must become null');
  assert(check.profile.toys.length === 0, 'empty list must stay an empty array');
  assert(check.profile.books === null, 'null list must stay null');
  assert(payload.abilities.grasp === 'independent', 'Chinese ability label must normalize to server slug');
  assert(payload.abilities.sit_upright === 'stable', 'server slug ability must be preserved');
  // C-1 regression: structured object fields must never serialize to "[object Object]"
  const structured = Core.fn.profileSubmitPayload({
    birth_date: '2023-03-14',
    caregivers: { daytime: '合成白班' },
    routine: { wake: '7:30' },
    mode_minutes: {},
    permissions: {},
    abilities: { sit_upright: 'stable' }
  });
  assert(typeof structured.caregivers === 'object' && structured.caregivers.daytime === '合成白班', 'structured caregivers corrupted');
  assert(typeof structured.routine === 'object' && structured.routine.wake === '7:30', 'structured routine corrupted');
  assert(!JSON.stringify(structured).includes('[object Object]'), 'must never emit [object Object]');
  assert(Core.fn.validateProfileImport(structured).ok, 'structured profile payload must validate');
  // A family-form save must not carry empty observations/conflicts: the server
  // merge would otherwise wipe the imported raw observations.
  const formProfile = Core.fn.validateProfileImport(Core.fn.profileSubmitPayload({ birth_date: '2025-06-01' })).profile;
  assert(!('observations' in formProfile) && !('conflicts' in formProfile), 'form save must omit observations/conflicts');
  assert(Core.fn.validateProfileImport({ observations: [{ id: 'obs-1', text: '合成观察' }], conflicts: [{ id: 'c-1', text: '合成待核实' }] }).profile.observations.length === 1, 'explicit observations must still be accepted');
  assert(Core.fn.profileSubmitPayload(null).mode_minutes.day === null, 'empty draft must not throw');
  assert(Core.fn.profileSubmitPayload({}).permissions.standing === null, 'missing permissions must default to null');
  // the exact regression: a draft full of strings must still validate
  const raw = Core.fn.profileSubmitPayload({ mode_minutes: { day: '20' }, permissions: { standing: 'granted' } });
  assert(Core.fn.validateProfileImport(raw).ok, 'string draft must produce a valid payload');
  return true;
});

// ------------------------------------------------------------------ summary
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('FAILED CHECKS:');
  for (const f of failures) console.log(` - ${f.name}`);
  process.exit(1);
}
process.exit(0);
