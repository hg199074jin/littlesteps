/*!
 * LittleSteps 小小成长 — mobile-first caregiver web app.
 *
 * Scope: this file is the only script of the app. It is written for a strict
 * Content-Security-Policy (no inline JS/CSS, same-origin requests only) and
 * never interprets server or imported text as HTML: every untrusted string is
 * rendered through textContent / createTextNode.
 *
 * All personal data lives on the family's own machine behind the local API;
 * this file only talks to same-origin /api endpoints.
 */
(function (global) {
  'use strict';

  /* ===================================================================== *
   * 1. Contracts (GOAL.md §5, §7 and the coordinator's bridge contract)
   * ===================================================================== */

  var MODES = [
    { id: 'day', label: '祖辈白天', hint: '白天短时段，20 分钟内' },
    { id: 'evening', label: '父母晚上', hint: '晚间陪伴，25 分钟左右' },
    { id: 'weekend', label: '周末共玩', hint: '周末较长时段' },
    { id: 'light', label: '轻量模式', hint: '老人简化：更少活动、更大按钮、更短说明' }
  ];

  var OUTCOMES = ['skipped', 'not_interested', 'refused', 'attempted', 'helped', 'independent', 'stopped'];
  var HELP_LEVELS = ['none', 'verbal', 'gesture', 'physical'];
  var INTERESTS = ['unknown', 'low', 'medium', 'high'];
  var MOODS = ['unknown', 'calm', 'happy', 'tired', 'upset'];
  var RETRIES = ['unknown', 'yes', 'no'];
  var FLAGS = ['regression', 'sound_response', 'unusual_movement', 'weight_bearing', 'other_concern'];
  var PERMISSION_KEYS = ['standing', 'feeding', 'drinking'];
  var ABILITY_STATUS = ['unobserved', 'not_yet', 'occasional', 'prompted', 'independent', 'stable'];
  var ABILITY_STATUS_LABEL = {
    unobserved: '未观察',
    not_yet: '暂未出现',
    occasional: '偶尔出现',
    prompted: '提示后出现',
    independent: '自主出现',
    stable: '多场景稳定出现'
  };
  var ABILITY_LABEL_TO_SLUG = {
    '未观察': 'unobserved',
    '暂未出现': 'not_yet',
    '偶尔出现': 'occasional',
    '提示后出现': 'prompted',
    '自主出现': 'independent',
    '多场景稳定出现': 'stable'
  };

  var OUTCOME_LABEL = {
    skipped: '没有进行',
    not_interested: '不感兴趣',
    refused: '拒绝了',
    attempted: '尝试了但没成功',
    helped: '在提示下完成',
    independent: '自主完成',
    stopped: '中途停止'
  };
  var OUTCOME_HINT = {
    skipped: '今天没有安排或没来得及做，不等于不会。',
    not_interested: '这次兴趣不高，换活动或换物品，不判定能力。',
    refused: '宝宝拒绝了，尊重节奏，下次缩短时间。',
    attempted: '尝试了但没完成，把动作拆更小、多示范一次。',
    helped: '在提示下完成，下次减少一点帮助。',
    independent: '自主完成，可以重复或按规则加一点变化。',
    stopped: '宝宝状态不好，先停止并安抚。'
  };
  var HELP_LABEL = { none: '不需要提示', verbal: '语言提示', gesture: '动作提示', physical: '手把手' };
  var INTEREST_LABEL = { unknown: '未记录', low: '低', medium: '中等', high: '高' };
  var MOOD_LABEL = { unknown: '未记录', calm: '平静', happy: '开心', tired: '累了', upset: '哭闹' };
  var RETRY_LABEL = { unknown: '未记录', yes: '愿意重玩', no: '不愿意' };
  var FLAG_LABEL = {
    regression: '能力倒退',
    sound_response: '对声音反应不足',
    unusual_movement: '异常运动',
    weight_bearing: '承重异常',
    other_concern: '其他担心'
  };
  var PERMISSION_LABEL = {
    standing: '扶站 / 助步',
    feeding: '自主进食',
    drinking: '用杯子喝水'
  };
  var DOMAIN_LABEL = {
    cognitive: '认知与问题解决',
    imitation: '社交互动',
    social: '社交互动',
    motor_gross: '大运动',
    motor_fine: '精细运动',
    language: '语言理解及表达',
    self_care: '生活自理',
    exploration: '感官与探索',
    english: '英语启蒙'
  };

  /* Shipped catalogs use English domain slugs; keep a stable Chinese label for
   * display and filtering, and pass unknown slugs through untouched. */
  function domainLabel(raw) {
    var value = typeof raw === 'string' ? raw.trim() : '';
    if (!value) return '未分类';
    if (DOMAIN_LABEL[value]) return DOMAIN_LABEL[value];
    if (DOMAIN_LABEL[value.toLowerCase()]) return DOMAIN_LABEL[value.toLowerCase()];
    return value;
  }

  /* Defensive readers for a possibly empty profile. */
  function modeMinutesValue(profile, modeId) {
    var minutes = profile && typeof profile.mode_minutes === 'object' && profile.mode_minutes !== null
      ? profile.mode_minutes[modeId]
      : null;
    if (minutes === undefined || minutes === null || minutes === '') return '';
    if (typeof minutes !== 'number' || !isFinite(minutes)) return '';
    return String(minutes);
  }

  function abilityEntry(profile, id) {
    var abilities = profile && typeof profile.abilities === 'object' && profile.abilities !== null ? profile.abilities : null;
    if (!abilities) return null;
    return abilities[id] === undefined ? null : abilities[id];
  }

  function abilityStatusSlug(value) {
    var raw = value && typeof value === 'object' && !Array.isArray(value) ? value.status : value;
    if (typeof raw !== 'string') return null;
    var trimmed = raw.trim();
    if (!trimmed) return null;
    if (ABILITY_STATUS.indexOf(trimmed) !== -1) return trimmed;
    if (ABILITY_LABEL_TO_SLUG[trimmed]) return ABILITY_LABEL_TO_SLUG[trimmed];
    return null;
  }

  function abilityStatusLabel(value) {
    var slug = abilityStatusSlug(value);
    if (slug && ABILITY_STATUS_LABEL[slug]) return ABILITY_STATUS_LABEL[slug];
    var raw = value && typeof value === 'object' && !Array.isArray(value) ? value.status : value;
    if (typeof raw === 'string' && raw.trim() !== '') return raw.trim();
    return '未记录';
  }
  var PERMISSION_HELP = {
    standing: '仅在宝宝已具备相应前置能力、家具稳定、成人全程看护时考虑；不使用坐式学步车，不拉双臂强练走。',
    feeding: '坐直、成人全程看护，食物柔软适龄并避开窒息风险，遵守过敏限制。',
    drinking: '从少量软饮开始，坐好、慢喂、成人看护，避开烫饮和小零件杯子。'
  };

  var DIAGRAM_KEYS = [
    'generic', 'say-answer', 'name-call', 'choice-two', 'point-object', 'peekaboo',
    'hide-seek', 'cup-stack', 'drop-in', 'blocks', 'ball-roll', 'car-play',
    'imitate', 'crawl-treasure', 'pull-to-stand', 'book-read', 'self-feed',
    'cup-drink', 'outdoor-walk', 'english-scene', 'song-rhyme', 'tower-stack'
  ];

  /* Shipped catalogs use short diagram keys (voice, choice, cups, …). They are
   * mapped to the local illustrations below; anything unknown falls back to the
   * generic drawing, and the key is never used as markup. */
  var DIAGRAM_ALIASES = {
    voice: 'say-answer',
    answer: 'say-answer',
    name: 'name-call',
    choice: 'choice-two',
    point: 'point-object',
    peek: 'peekaboo',
    hide: 'hide-seek',
    cups: 'cup-stack',
    stack: 'cup-stack',
    'stacking-cups': 'cup-stack',
    insert: 'drop-in',
    blocks: 'blocks',
    ball: 'ball-roll',
    roll: 'ball-roll',
    car: 'car-play',
    motion: 'imitate',
    crawl: 'crawl-treasure',
    stand: 'pull-to-stand',
    read: 'book-read',
    books: 'book-read',
    food: 'self-feed',
    eat: 'self-feed',
    drink: 'cup-drink',
    outdoor: 'outdoor-walk',
    walk: 'outdoor-walk',
    english: 'english-scene',
    song: 'song-rhyme',
    sing: 'song-rhyme',
    tower: 'tower-stack'
  };

  var NOTICE_KIND_LABEL = {
    safety: '安全提示',
    medical: '需要留意',
    warning: '需要留意',
    regression: '需要留意',
    care: '照护提醒',
    info: '说明'
  };
  var ALERT_KINDS = ['warning', 'medical', 'regression'];

  /* ===================================================================== *
   * 2. Pure helpers (exported as LittleSteps.fn for dependency-free tests)
   * ===================================================================== */

  function safeText(value) {
    if (value === null || value === undefined || value === false) return '';
    if (value === true) return '';
    return String(value);
  }

  function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function trimOrNull(value) {
    if (value === null || value === undefined || typeof value === 'object' || typeof value === 'boolean') return null;
    var text = String(value).trim();
    return text === '' || text === '[object Object]' ? null : text;
  }

  function computeAgeMonths(birth, now) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(birth === null || birth === undefined ? '' : birth).trim());
    if (!m) return null;
    var y = Number(m[1]);
    var mo = Number(m[2]);
    var d = Number(m[3]);
    var birthDate = new Date(Date.UTC(y, mo - 1, d));
    if (isNaN(birthDate.getTime())) return null;
    if (birthDate.getUTCFullYear() !== y || birthDate.getUTCMonth() !== mo - 1 || birthDate.getUTCDate() !== d) return null;
    var end = now instanceof Date ? now : new Date();
    var today = new Date(Date.UTC(end.getFullYear(), end.getMonth(), end.getDate()));
    if (today < birthDate) return null;
    var months = (today.getUTCFullYear() - y) * 12 + (today.getUTCMonth() - (mo - 1));
    var anchorMonth = (mo - 1) + months;
    var anchor = new Date(Date.UTC(y + Math.floor(anchorMonth / 12), anchorMonth % 12, d));
    if (anchor.getUTCMonth() !== ((anchorMonth % 12) + 12) % 12) {
      months -= 1;
      anchorMonth = (mo - 1) + months;
      anchor = new Date(Date.UTC(y + Math.floor(anchorMonth / 12), anchorMonth % 12, d));
    }
    var days = Math.round((today.getTime() - anchor.getTime()) / 86400000);
    if (months < 0) return null;
    return {
      months: months,
      days: days,
      text: days > 0 ? months + ' 个月 ' + days + ' 天' : months + ' 个月'
    };
  }

  function dateParts(value) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value === null || value === undefined ? '' : value).trim());
    if (!m) return null;
    var y = Number(m[1]);
    var mo = Number(m[2]);
    var d = Number(m[3]);
    var date = new Date(Date.UTC(y, mo - 1, d));
    if (isNaN(date.getTime())) return null;
    if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
    return { y: y, m: mo, d: d, date: date };
  }

  var WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

  function formatDate(value) {
    var p = dateParts(value);
    if (p) return p.m + '月' + p.d + '日 周' + WEEKDAYS[p.date.getUTCDay()];
    var dt = new Date(value);
    if (!isNaN(dt.getTime())) return (dt.getMonth() + 1) + '月' + dt.getDate() + '日';
    return '日期未知';
  }

  function formatDateTime(value) {
    var dt = new Date(value);
    if (isNaN(dt.getTime())) return '时间未知';
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    return (dt.getMonth() + 1) + '月' + dt.getDate() + '日 ' + pad(dt.getHours()) + ':' + pad(dt.getMinutes());
  }

  function relativeDayLabel(day) {
    if (day === 0 || day === '0') return '今天';
    if (day === -1 || day === '-1') return '昨天';
    if (day === 1 || day === '1') return '明天';
    if (typeof day === 'number' || (typeof day === 'string' && day !== '' && !isNaN(Number(day)))) {
      return '第 ' + Number(day) + ' 天';
    }
    return '';
  }

  function outcomeLabel(value) {
    return OUTCOME_LABEL[value] || '结果未知';
  }
  function helpLabel(value) {
    return HELP_LABEL[value] || '未记录';
  }
  function interestLabel(value) {
    return INTEREST_LABEL[value] || '未记录';
  }
  function moodLabel(value) {
    return MOOD_LABEL[value] || '未记录';
  }
  function retryLabel(value) {
    return RETRY_LABEL[value] || '未记录';
  }
  function flagLabel(value) {
    return FLAG_LABEL[value] || safeText(value);
  }
  function modeLabel(value) {
    for (var i = 0; i < MODES.length; i += 1) if (MODES[i].id === value) return MODES[i].label;
    return safeText(value) || '未设置';
  }
  function permissionLabel(value) {
    return PERMISSION_LABEL[value] || safeText(value);
  }
  function noticeKindLabel(value) {
    return NOTICE_KIND_LABEL[value] || '提示';
  }

  function resolveDiagram(key) {
    var value = typeof key === 'string' ? key.trim().toLowerCase().replace(/[\s_]+/g, '-') : '';
    if (DIAGRAM_KEYS.indexOf(value) !== -1) return value;
    if (Object.prototype.hasOwnProperty.call(DIAGRAM_ALIASES, value)) return DIAGRAM_ALIASES[value];
    return 'generic';
  }

  function activityTitle(card) {
    return trimOrNull(card && card.title) || '未命名活动';
  }

  function monthsRange(card) {
    var min = card && card.min_months;
    var max = card && card.max_months;
    if (typeof min !== 'number' && typeof max !== 'number') return '月龄未标注';
    if (typeof min === 'number' && typeof max === 'number') return min + '-' + max + ' 个月';
    if (typeof min === 'number') return min + ' 个月起';
    return '到 ' + max + ' 个月';
  }

  function stringList(value) {
    if (!Array.isArray(value)) return [];
    return value.filter(function (item) {
      return typeof item === 'string' && item.trim() !== '';
    }).map(function (item) { return item.trim(); });
  }

  function idList(value) {
    if (!Array.isArray(value)) return [];
    return value.filter(function (item) {
      return (typeof item === 'string' || typeof item === 'number') && String(item).trim() !== '';
    }).map(function (item) { return String(item).trim(); });
  }

  function permissionState(permissions, key) {
    if (!isPlainObject(permissions)) return 'unknown';
    var value = permissions[key];
    if (value === true) return 'granted';
    if (value === false) return 'denied';
    return 'unknown';
  }

  function resolvePrerequisiteSlug(abilities, id) {
    if (!isPlainObject(abilities)) return null;
    var direct = abilityStatusSlug(abilities[id]);
    if (direct) return direct;
    if (id === 'sit_with_support') {
      return abilityStatusSlug(abilities.sit_upright);
    }
    if (id === 'crawl_or_pull_to_stand') {
      var c = abilityStatusSlug(abilities.crawl);
      var p = abilityStatusSlug(abilities.pull_to_stand);
      if (c === 'independent' || c === 'stable') return c;
      if (p === 'independent' || p === 'stable') return p;
      return c || p || null;
    }
    return null;
  }

  /**
   * Eligibility of a catalog card for the current child.
   * Never produces a developmental judgement: only age fit, recorded
   * prerequisites and explicit adult permission gates.
   */
  function describeEligibility(card, ageMonths, abilities, permissions) {
    var min = card && typeof card.min_months === 'number' ? card.min_months : null;
    var max = card && typeof card.max_months === 'number' ? card.max_months : null;
    if (typeof ageMonths !== 'number') {
      return { state: 'unknown', launchable: false, text: '还没有填写出生日期，无法判断月龄是否适合。请到「家庭」补全。' };
    }
    if (min !== null && ageMonths < min) {
      return {
        state: 'young',
        launchable: false,
        text: '参考月龄 ' + monthsRange(card) + '，宝宝还小一点。可以先从自由探索开始，不急着按步骤做。'
      };
    }
    if (max !== null && ageMonths > max) {
      return { state: 'old', launchable: true, text: '超过参考月龄 ' + monthsRange(card) + '，可作为延伸玩法。' };
    }
    var permission = trimOrNull(card && (card.safety_gate || card.permission));
    if (permission && permissionState(permissions, permission) !== 'granted') {
      return {
        state: 'gated',
        launchable: false,
        text: '「' + permissionLabel(permission) + '」需要家庭档案中明确授权后才开始跟练；默认未知＝不开启，也不替代医生建议。'
      };
    }
    var requires = idList(card && card.requires);
    if (requires.length && isPlainObject(abilities)) {
      var unseen = [];
      var absent = [];
      var emerging = [];
      requires.forEach(function (id) {
        var slug = resolvePrerequisiteSlug(abilities, id);
        if (!slug || slug === 'unobserved') unseen.push(id);
        else if (slug === 'not_yet') absent.push(id);
        else if (slug !== 'independent' && slug !== 'stable') emerging.push(id);
      });
      if (absent.length) {
        return { state: 'prereq', launchable: false, text: '有前置能力还没有出现（' + absent.join('、') + '），建议先从低难度自由探索开始。' };
      }
      if (emerging.length) {
        return { state: 'prereq', launchable: false, text: '前置能力已出现但还不是自主/稳定完成（' + emerging.join('、') + '）；规则会等它稳定后再排入今日计划，可以先自由玩并继续记录。' };
      }
      if (unseen.length) {
        return { state: 'prereq', launchable: false, text: '前置能力还没有观察记录（' + unseen.join('、') + '），可以边玩边记录，不强行推进。' };
      }
    }
    return { state: 'ok', launchable: true, text: '当前月龄适合，可以从推荐难度开始。' };
  }

  /**
   * What to do next after a feedback record. Deterministic, non-diagnostic.
   */
  function suggestNext(feedback) {
    var fb = isPlainObject(feedback) ? feedback : {};
    var flags = idList(fb.flags);
    var outcome = OUTCOMES.indexOf(fb.outcome) === -1 ? null : fb.outcome;
    var lines = [];
    var tone = 'keep';
    var title = '下次可以这样调整';

    if (flags.length) {
      tone = 'alert';
      title = '先记录，再找专业评估';
      lines.push('你标记了「' + flags.map(flagLabel).join('、') + '」。');
      lines.push('请把具体观察（日期、场景、持续多久）留在记录里，并向专业人员咨询评估；本工具不做诊断。');
      lines.push('在这些疑问弄清楚之前，不需要增加训练量，也不要自行判断原因。');
      if (flags.indexOf('sound_response') !== -1) {
        lines.push('对声音反应不足，建议尽早向医生或听力专业评估说明。');
      }
      if (flags.indexOf('regression') !== -1) {
        lines.push('已经会又消失的能力，建议及时告诉医生，不要等家庭训练结束。');
      }
      return { tone: tone, title: title, lines: lines };
    }

    if (outcome === 'stopped') {
      return {
        tone: 'stop',
        title: '先停止，先安抚',
        lines: [
          '哭闹、疲劳或不舒服时先停止活动，抱一抱、换个环境都可以。',
          '基本吃喝和安抚需求不要拖延，也不用把这次记成「不会」。',
          '等宝宝状态好转，再试更短的版本（1—2 分钟）。'
        ]
      };
    }

    if (fb.mood === 'upset' || fb.mood === 'tired') {
      return {
        tone: 'stop',
        title: '宝宝状态不太好',
        lines: [
          '记录里显示宝宝累了或哭闹，先安抚，不要继续推进这一步。',
          '这次做到哪里就停在哪里，下一次从那一步之前开始。',
          '不把中途停止记成能力问题。'
        ]
      };
    }

    if (outcome === 'skipped') {
      tone = 'keep';
      title = '没有进行，不等于不会';
      lines.push('把「没有做」和「不会」分开记录，这次没有进行就只是没有进行。');
      lines.push('下次换一个更短的时段，或者先只做第一步。');
    } else if (outcome === 'not_interested') {
      tone = 'keep';
      title = '这次兴趣不高';
      lines.push('换一个活动，或者把物品换一换，跟着宝宝当前的兴趣走。');
      lines.push('不因为一次不感兴趣判定能力不足。');
    } else if (outcome === 'refused') {
      tone = 'down';
      title = '宝宝拒绝了，尊重节奏';
      lines.push('下次缩短到 1—2 分钟，先观察宝宝在玩什么，从那里接上去。');
      lines.push('不重复考核同一个动作。');
    } else if (outcome === 'attempted') {
      tone = 'down';
      title = '尝试了，还差一点';
      lines.push('把动作拆成更小一步，家长先示范一次，然后等待约 3—5 秒。');
      lines.push('需要时给最小帮助（语言或手势），不要直接替宝宝做完。');
    } else if (outcome === 'helped') {
      tone = 'keep';
      title = '在提示下完成了';
      lines.push('下次把最后一步留给宝宝，减少一点帮助，等待时间稍微加长。');
      lines.push('连续几次都能在同样帮助下完成，再考虑加一点变化。');
    } else if (outcome === 'independent') {
      tone = 'up';
      title = '自主完成，可以往前一小步';
      lines.push('可以重复这个玩法，或按「升难」规则加一点变化（换物品、加数量、换场景）。');
      lines.push('仍然以宝宝的兴趣为准，不追求一次做对很多次。');
      if (fb.retry === 'yes') lines.push('宝宝愿意重玩，优先重复他喜欢的互动。');
    } else {
      tone = 'keep';
      title = '已记录';
      lines.push('记录本身就是有用的信息。下次从宝宝感兴趣的那一步开始。');
    }

    if (fb.interest === 'high' && outcome === 'independent') {
      lines.push('兴趣很高，明天可以继续玩同一个活动。');
    }
    if (fb.interest === 'high' && (outcome === 'attempted' || outcome === 'helped')) {
      lines.push('有兴趣但还做不到，说明难度合适，保持当前难度多练几次。');
    }
    return { tone: tone, title: title, lines: lines };
  }

  function validateFeedback(input) {
    var fb = isPlainObject(input) ? input : {};
    var errors = [];
    var id = trimOrNull(fb.activity_id);
    if (!id) errors.push('缺少活动 ID');
    var version = fb.activity_version;
    if (typeof version !== 'number' || !isFinite(version)) errors.push('activity_version 必须是数字');
    var level = fb.level;
    if (typeof level !== 'number' || !isFinite(level) || level < 0) errors.push('level 必须是不小于 0 的数字');
    var outcome = fb.outcome;
    if (OUTCOMES.indexOf(outcome) === -1) errors.push('outcome 不在允许的取值内');
    var behaviors = idList(fb.behaviors);
    var help = fb.help === undefined || fb.help === null ? 'none' : fb.help;
    if (HELP_LEVELS.indexOf(help) === -1) errors.push('help 不在允许的取值内');
    var interest = fb.interest === undefined || fb.interest === null ? 'unknown' : fb.interest;
    if (INTERESTS.indexOf(interest) === -1) errors.push('interest 不在允许的取值内');
    var mood = fb.mood === undefined || fb.mood === null ? 'unknown' : fb.mood;
    if (MOODS.indexOf(mood) === -1) errors.push('mood 不在允许的取值内');
    var retry = fb.retry === undefined || fb.retry === null ? 'unknown' : fb.retry;
    if (RETRIES.indexOf(retry) === -1) errors.push('retry 不在允许的取值内');
    var seconds = fb.seconds === undefined || fb.seconds === null ? null : fb.seconds;
    if (seconds !== null && (typeof seconds !== 'number' || !isFinite(seconds) || Math.floor(seconds) !== seconds || seconds < 0 || seconds > 3600)) {
      errors.push('seconds 必须是 0 到 3600 之间的整数或 null');
    }
    var flags = idList(fb.flags).filter(function (f) { return FLAGS.indexOf(f) !== -1; });
    if (flags.length !== idList(fb.flags).length) errors.push('flags 包含未知标记');
    var note = trimOrNull(fb.note);
    if (note && note.length > 1000) errors.push('文字记录过长（最多 1000 字）');
    return {
      ok: errors.length === 0,
      errors: errors,
      payload: {
        activity_id: id,
        activity_version: version,
        level: level,
        outcome: outcome,
        behaviors: behaviors,
        help: help,
        interest: interest,
        mood: mood,
        retry: retry,
        seconds: seconds,
        note: note,
        flags: flags
      }
    };
  }

  var PROFILE_TEXT_FIELDS = [
    'caregivers', 'routine', 'naps', 'outdoor', 'screen', 'self_care',
    'languages', 'health', 'feeding_safety', 'assessment_status'
  ];
  var PROFILE_LIST_FIELDS = ['interests', 'toys', 'books', 'health_flags'];

  function validateProfileImport(input) {
    var raw = input;
    if (typeof raw === 'string') {
      try {
        raw = JSON.parse(raw);
      } catch (err) {
        return { ok: false, errors: ['不是合法的 JSON：' + (err && err.message ? err.message : '解析失败')], profile: null };
      }
    }
    if (!isPlainObject(raw)) {
      return { ok: false, errors: ['档案必须是一个 JSON 对象'], profile: null };
    }
    var errors = [];
    var profile = {};

    if (raw.birth_date === undefined || raw.birth_date === null) {
      profile.birth_date = null;
    } else if (dateParts(raw.birth_date)) {
      profile.birth_date = String(raw.birth_date).trim();
    } else {
      errors.push('birth_date 需要是 YYYY-MM-DD 格式的有效日期');
      profile.birth_date = null;
    }

    PROFILE_TEXT_FIELDS.forEach(function (field) {
      if (raw[field] === undefined || raw[field] === null) {
        profile[field] = null;
        return;
      }
      if (isPlainObject(raw[field]) || Array.isArray(raw[field])) {
        profile[field] = raw[field];
        return;
      }
      if (typeof raw[field] !== 'string' && typeof raw[field] !== 'number') {
        errors.push(field + ' 需要是文字、对象或 null');
        profile[field] = null;
        return;
      }
      profile[field] = trimOrNull(raw[field]);
    });

    PROFILE_LIST_FIELDS.forEach(function (field) {
      if (raw[field] === undefined || raw[field] === null) {
        profile[field] = null;
        return;
      }
      if (!Array.isArray(raw[field])) {
        errors.push(field + ' 需要是文字数组或 null');
        profile[field] = null;
        return;
      }
      profile[field] = stringList(raw[field]);
    });

    if (raw.mode_minutes === undefined || raw.mode_minutes === null) {
      profile.mode_minutes = {};
    } else if (!isPlainObject(raw.mode_minutes)) {
      errors.push('mode_minutes 需要是对象，例如 {"day":20}');
      profile.mode_minutes = {};
    } else {
      profile.mode_minutes = {};
      Object.keys(raw.mode_minutes).forEach(function (key) {
        var value = raw.mode_minutes[key];
        var known = MODES.some(function (mode) { return mode.id === key; });
        if (!known) return;
        if (value === null || value === undefined) return;
        if (typeof value !== 'number' || !isFinite(value) || value < 0 || Math.floor(value) !== value) {
          errors.push('mode_minutes.' + key + ' 需要是不小于 0 的整数分钟');
          return;
        }
        profile.mode_minutes[key] = value;
      });
    }

    if (raw.abilities === undefined || raw.abilities === null) {
      profile.abilities = {};
    } else if (!isPlainObject(raw.abilities)) {
      errors.push('abilities 需要是对象（能力 ID 对应状态）');
      profile.abilities = {};
    } else {
      profile.abilities = {};
      Object.keys(raw.abilities).forEach(function (key) {
        var value = raw.abilities[key];
        if (typeof value === 'string') {
          profile.abilities[key] = trimOrNull(value);
        } else if (isPlainObject(value)) {
          var entry = {};
          if (typeof value.status === 'string') entry.status = trimOrNull(value.status);
          if (typeof value.observation === 'string') entry.observation = value.observation;
          if (typeof value.date === 'string') entry.date = value.date;
          if (typeof value.source === 'string') entry.source = value.source;
          if (typeof value.help === 'string') entry.help = value.help;
          if (typeof value.note === 'string') entry.note = value.note;
          profile.abilities[key] = entry;
        } else if (value === null) {
          profile.abilities[key] = null;
        } else {
          errors.push('abilities.' + key + ' 需要是状态文字或对象');
        }
      });
    }

    if (raw.permissions === undefined || raw.permissions === null) {
      profile.permissions = {};
    } else if (!isPlainObject(raw.permissions)) {
      errors.push('permissions 需要是对象，例如 {"standing":false}');
      profile.permissions = {};
    } else {
      profile.permissions = {};
      PERMISSION_KEYS.forEach(function (key) {
        var value = raw.permissions[key];
        if (value === undefined || value === null) {
          profile.permissions[key] = null;
        } else if (typeof value === 'boolean') {
          profile.permissions[key] = value;
        } else {
          errors.push('permissions.' + key + ' 只能是 true / false / null');
          profile.permissions[key] = null;
        }
      });
    }

    // The family form never edits raw observations/conflicts. When they are
    // absent from the input, leave the keys out so the server's merge keeps
    // the imported values (sending [] would silently wipe them).
    ['observations', 'conflicts'].forEach(function (field) {
      if (raw[field] === undefined || raw[field] === null) {
        return;
      }
      if (!Array.isArray(raw[field])) {
        errors.push(field + ' 需要是数组');
        profile[field] = [];
        return;
      }
      profile[field] = raw[field].filter(function (item) { return isPlainObject(item); });
      if (profile[field].length !== raw[field].length) {
        errors.push(field + ' 中有的条目不是对象，已跳过');
      }
    });

    return { ok: errors.length === 0, errors: errors, profile: profile };
  }

  /**
   * Shape check for a raw handoff/import file. Deliberately minimal: the file
   * must be a non-empty JSON object of reasonable size, and is then forwarded
   * to the server unchanged so unknown/nested fields and the original source
   * are preserved for the server to interpret.
   */
  var IMPORT_MAX_BYTES = 2097152;

  function checkImportShape(input) {
    var raw = input;
    if (typeof raw === 'string') {
      if (raw.length > IMPORT_MAX_BYTES) {
        return { ok: false, errors: ['文件太大（超过 2 MB），请分开导入。'], value: null };
      }
      try {
        raw = JSON.parse(raw);
      } catch (err) {
        return { ok: false, errors: ['不是合法的 JSON：' + (err && err.message ? err.message : '解析失败')], value: null };
      }
    }
    if (!isPlainObject(raw)) {
      return { ok: false, errors: ['档案必须是一个 JSON 对象。'], value: null };
    }
    if (!Object.keys(raw).length) {
      return { ok: false, errors: ['JSON 对象是空的，没有可导入的内容。'], value: null };
    }
    return { ok: true, errors: [], value: raw };
  }

  /**
   * Build the /api/profile body from the editable form draft. Form controls
   * hold strings ('15', 'granted'); the API needs numbers and booleans/null,
   * and unknown stays null.
   */
  function profileSubmitPayload(draft) {
    var d = isPlainObject(draft) ? draft : {};
    var minutes = {};
    MODES.forEach(function (mode) {
      var raw = d.mode_minutes ? d.mode_minutes[mode.id] : null;
      var value = raw === '' || raw === null || raw === undefined ? null : Number(raw);
      minutes[mode.id] = value !== null && !isNaN(value) && value >= 0 ? Math.round(value) : null;
    });
    var permissions = {};
    PERMISSION_KEYS.forEach(function (key) {
      var state_ = d.permissions ? d.permissions[key] : null;
      permissions[key] = state_ === 'granted' ? true : (state_ === 'denied' ? false : null);
    });
    var textValues = {};
    PROFILE_TEXT_FIELDS.forEach(function (field) {
      var val = d[field];
      if (isPlainObject(val) || Array.isArray(val)) {
        textValues[field] = val;
        return;
      }
      if (d._rawStructured && d._rawStructured[field] !== undefined && d._initialText && val === d._initialText[field]) {
        textValues[field] = d._rawStructured[field];
        return;
      }
      if (typeof val === 'string' && d._rawStructured && d._rawStructured[field] !== undefined) {
        var trimmed = val.trim();
        if (!trimmed) {
          textValues[field] = null;
          return;
        }
        try {
          var parsed = JSON.parse(trimmed);
          if (isPlainObject(parsed) || Array.isArray(parsed)) {
            textValues[field] = parsed;
            return;
          }
        } catch (_e) { /* user replaced with plain text */ }
      }
      textValues[field] = trimOrNull(val);
    });
    var cleanAbilities = {};
    if (isPlainObject(d.abilities)) {
      Object.keys(d.abilities).forEach(function (key) {
        var val = d.abilities[key];
        if (val === null) {
          cleanAbilities[key] = null;
          return;
        }
        var slug = abilityStatusSlug(val);
        if (slug) cleanAbilities[key] = slug;
      });
    }
    return {
      birth_date: trimOrNull(d.birth_date),
      caregivers: textValues.caregivers,
      mode_minutes: minutes,
      permissions: permissions,
      routine: textValues.routine,
      naps: textValues.naps,
      outdoor: textValues.outdoor,
      screen: textValues.screen,
      self_care: textValues.self_care,
      languages: textValues.languages,
      health: textValues.health,
      feeding_safety: textValues.feeding_safety,
      assessment_status: textValues.assessment_status,
      interests: Array.isArray(d.interests) ? d.interests.slice() : null,
      toys: Array.isArray(d.toys) ? d.toys.slice() : null,
      books: Array.isArray(d.books) ? d.books.slice() : null,
      health_flags: Array.isArray(d.health_flags) ? d.health_flags.slice() : null,
      abilities: cleanAbilities
    };
  }

  function validatePlanImport(input) {
    var raw = input;
    if (typeof raw === 'string') {
      try {
        raw = JSON.parse(raw);
      } catch (err) {
        return { ok: false, errors: ['不是合法的 JSON：' + (err && err.message ? err.message : '解析失败')], plan: null, warnings: [] };
      }
    }
    if (!isPlainObject(raw)) {
      return { ok: false, errors: ['计划必须是一个 JSON 对象'], plan: null, warnings: [] };
    }
    var errors = [];
    var warnings = [];
    if (raw.schema_version !== 1) {
      errors.push('schema_version 必须是 1（当前为 ' + safeText(raw.schema_version) + '）');
    }
    if (!Array.isArray(raw.changes)) {
      errors.push('changes 必须是数组');
    }
    var changes = [];
    if (Array.isArray(raw.changes)) {
      raw.changes.forEach(function (change, index) {
        if (!isPlainObject(change)) {
          errors.push('changes[' + index + '] 需要是对象');
          return;
        }
        var id = trimOrNull(change.activity_id);
        if (!id) errors.push('changes[' + index + '] 缺少 activity_id');
        if (typeof change.level !== 'number' || !isFinite(change.level) || change.level < 0) {
          errors.push('changes[' + index + '].level 必须是不小于 0 的数字');
        }
        var evidence = idList(change.evidence_ids);
        if (!evidence.length) warnings.push('changes[' + index + '] 没有 evidence_ids，将无法追溯依据');
        changes.push({ activity_id: id, level: change.level, evidence_ids: evidence });
      });
    }
    return {
      ok: errors.length === 0,
      errors: errors,
      warnings: warnings,
      plan: { schema_version: 1, changes: changes }
    };
  }

  function planFromProposal(proposal) {
    return validatePlanImport(proposal);
  }

  function diffPlans(before, after) {
    var from = isPlainObject(before) ? before : {};
    var to = isPlainObject(after) ? after : {};
    var ids = {};
    Object.keys(from).forEach(function (id) { ids[id] = true; });
    Object.keys(to).forEach(function (id) { ids[id] = true; });
    return Object.keys(ids).sort().map(function (id) {
      var a = from[id];
      var b = to[id];
      var kind = 'same';
      if (a === undefined && b !== undefined) kind = 'added';
      else if (a !== undefined && b === undefined) kind = 'removed';
      else if (a !== b) kind = 'changed';
      return { activity_id: id, from: a === undefined ? null : a, to: b === undefined ? null : b, kind: kind };
    });
  }

  function reportBlocks(report) {
    if (!isPlainObject(report)) return [];
    var summary = isPlainObject(report.summary) ? report.summary : null;
    if (!summary) return [];
    var blocks = [];
    if (Array.isArray(summary.observations)) {
      blocks.push({
        key: 'observations',
        title: '今日观察（关联原始记录）',
        items: summary.observations.map(function (obs) {
          var parts = [];
          var day = relativeDayLabel(obs && obs.relative_day);
          if (day) parts.push(day);
          if (obs && obs.activity_id) parts.push(activityTitle({ title: obs.activity_title || obs.activity_id }));
          if (obs && obs.outcome) parts.push(outcomeLabel(obs.outcome));
          var sub = [];
          if (obs && obs.help) sub.push('帮助：' + helpLabel(obs.help));
          if (obs && obs.interest) sub.push('兴趣：' + interestLabel(obs.interest));
          if (obs && obs.mood) sub.push('情绪：' + moodLabel(obs.mood));
          if (obs && obs.retry) sub.push('重玩：' + retryLabel(obs.retry));
          if (obs && obs.behaviors && obs.behaviors.length) sub.push('行为：' + idList(obs.behaviors).join('、'));
          return { text: parts.join(' · '), sub: sub.join('；'), id: obs && obs.id ? obs.id : null };
        })
      });
    }
    [['findings', '值得关注的行为'], ['focus', '可能正在发展的能力'], ['referral', '专业评估提醒'], ['insufficient', '信息不充分']]
      .forEach(function (pair) {
        var list = Array.isArray(summary[pair[0]]) ? summary[pair[0]] : [];
        blocks.push({
          key: pair[0],
          title: pair[1],
          alert: pair[0] === 'referral',
          items: list.filter(function (item) { return typeof item === 'string' && item.trim() !== ''; })
            .map(function (item) { return { text: item.trim() }; })
        });
      });
    if (summary.proposal !== undefined && summary.proposal !== null) {
      var proposal = planFromProposal(summary.proposal);
      blocks.push({
        key: 'proposal',
        title: '下一步计划建议',
        items: proposal.ok
          ? proposal.plan.changes.map(function (change) {
            return {
              text: activityTitle({ title: change.activity_id }) + ' → 难度 ' + change.level,
              sub: change.evidence_ids.length ? '依据记录：' + change.evidence_ids.join('、') : '没有附带依据记录'
            };
          })
          : [{ text: '报告里的计划建议格式不完整，已忽略。' }],
        proposal: proposal.ok ? proposal.plan : null
      });
    }
    return blocks;
  }

  /**
   * Ability tree rows for the growth view. Status is shown as recorded; the
   * app never derives a status from raw observation text.
   */
  function abilityRows(tree, catalog) {
    if (!Array.isArray(tree)) return [];
    var byId = {};
    (Array.isArray(catalog) ? catalog : []).forEach(function (card) { if (card && card.id) byId[card.id] = card; });
    return tree.filter(function (node) {
      return isPlainObject(node) && typeof node.id === 'string';
    }).map(function (node) {
      var activities = idList(node.activities).map(function (id) {
        return { id: id, title: byId[id] ? activityTitle(byId[id]) : id };
      });
      return {
        id: node.id,
        label: trimOrNull(node.label) || node.id,
        status: abilityStatusLabel(node.status),
        observations: Array.isArray(node.observations) ? node.observations.filter(function (o) { return isPlainObject(o); }) : [],
        activities: activities,
        evidence_ids: idList(node.evidence_ids)
      };
    });
  }

  function manualAbilityOptions() {
    var options = [{ value: 'unknown', label: '保持未知（不推断）' }];
    ABILITY_STATUS.forEach(function (slug) {
      options.push({ value: slug, label: ABILITY_STATUS_LABEL[slug] || slug });
    });
    return options;
  }

  function normalizeAbilityEntry(value) {
    if (typeof value === 'string') {
      var slug = abilityStatusSlug(value) || trimOrNull(value);
      return slug ? { status: slug } : null;
    }
    if (isPlainObject(value)) {
      var entry = {};
      if (typeof value.status === 'string') entry.status = abilityStatusSlug(value.status) || trimOrNull(value.status);
      if (typeof value.observation === 'string') entry.observation = value.observation;
      if (typeof value.date === 'string') entry.date = value.date;
      if (typeof value.source === 'string') entry.source = value.source;
      if (typeof value.help === 'string') entry.help = value.help;
      if (typeof value.note === 'string') entry.note = value.note;
      return Object.keys(entry).length ? entry : null;
    }
    return null;
  }

  var Core = {
    version: '1.0.0',
    MODES: MODES,
    OUTCOMES: OUTCOMES,
    HELP_LEVELS: HELP_LEVELS,
    INTERESTS: INTERESTS,
    MOODS: MOODS,
    RETRIES: RETRIES,
    FLAGS: FLAGS,
    PERMISSION_KEYS: PERMISSION_KEYS,
    ABILITY_STATUS: ABILITY_STATUS,
    ABILITY_STATUS_LABEL: ABILITY_STATUS_LABEL,
    DIAGRAM_KEYS: DIAGRAM_KEYS,
    DIAGRAM_ALIASES: DIAGRAM_ALIASES,
    ALERT_KINDS: ALERT_KINDS,
    fn: {
      safeText: safeText,
      computeAgeMonths: computeAgeMonths,
      formatDate: formatDate,
      formatDateTime: formatDateTime,
      relativeDayLabel: relativeDayLabel,
      outcomeLabel: outcomeLabel,
      helpLabel: helpLabel,
      interestLabel: interestLabel,
      moodLabel: moodLabel,
      retryLabel: retryLabel,
      flagLabel: flagLabel,
      modeLabel: modeLabel,
      permissionLabel: permissionLabel,
      domainLabel: domainLabel,
      modeMinutesValue: modeMinutesValue,
      abilityEntry: abilityEntry,
      abilityStatusSlug: abilityStatusSlug,
      abilityStatusLabel: abilityStatusLabel,
      noticeKindLabel: noticeKindLabel,
      resolveDiagram: resolveDiagram,
      activityTitle: activityTitle,
      monthsRange: monthsRange,
      stringList: stringList,
      idList: idList,
      permissionState: permissionState,
      describeEligibility: describeEligibility,
      suggestNext: suggestNext,
      validateFeedback: validateFeedback,
      validateProfileImport: validateProfileImport,
      checkImportShape: checkImportShape,
      profileSubmitPayload: profileSubmitPayload,
      validatePlanImport: validatePlanImport,
      planFromProposal: planFromProposal,
      diffPlans: diffPlans,
      reportBlocks: reportBlocks,
      abilityRows: abilityRows,
      manualAbilityOptions: manualAbilityOptions,
      normalizeAbilityEntry: normalizeAbilityEntry,
      isPlainObject: isPlainObject,
      trimOrNull: trimOrNull
    }
  };

  global.LittleSteps = Core;

  /* ===================================================================== *
   * 3. Browser-only from here on
   * ===================================================================== */

  var doc = global.document;
  if (!doc) {
    if (typeof module !== 'undefined' && module.exports) module.exports = Core;
    return;
  }

  /* --- tiny DOM builder: text nodes only, never HTML -------------------- */

  function h(tag, attrs) {
    var node = doc.createElement(tag);
    var deferredValue = null;
    var attrsCopy = attrs;
    if ((tag === 'select' || tag === 'textarea') && attrs && attrs.value !== undefined) {
      attrsCopy = {};
      Object.keys(attrs).forEach(function (key) {
        if (key === 'value') deferredValue = attrs.value;
        else attrsCopy[key] = attrs[key];
      });
    }
    if (attrsCopy) {
      Object.keys(attrsCopy).forEach(function (key) {
        var value = attrsCopy[key];
        if (value === null || value === undefined || value === false) return;
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = safeText(value);
        else if (key === 'dataset') {
          Object.keys(value).forEach(function (d) { node.dataset[d] = safeText(value[d]); });
        } else if (key === 'value' && tag !== 'textarea') node.value = safeText(value);
        else if (key === 'checked') node.checked = !!value;
        else if (key === 'selected') node.selected = !!value;
        else if (key === 'disabled') node.disabled = !!value;
        else if (key === 'hidden') node.hidden = !!value;
        else if (key.length > 2 && key.slice(0, 2) === 'on' && typeof value === 'function') {
          node.addEventListener(key.slice(2), value);
        } else if (value === true) node.setAttribute(key, '');
        else node.setAttribute(key, safeText(value));
      });
    }
    appendKids(node, Array.prototype.slice.call(arguments, 2));
    if (deferredValue !== null) node.value = deferredValue;
    return node;
  }

  function appendKids(node, kids) {
    (kids || []).forEach(function (kid) {
      if (kid === null || kid === undefined || kid === false || kid === true) return;
      if (Array.isArray(kid)) {
        appendKids(node, kid);
        return;
      }
      node.appendChild(typeof kid === 'object' ? kid : doc.createTextNode(safeText(kid)));
    });
  }

  var SVG_NS = 'http://www.w3.org/2000/svg';

  function s(tag, attrs) {
    var node = doc.createElementNS(SVG_NS, tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        var value = attrs[key];
        if (value === null || value === undefined || value === false) return;
        node.setAttribute(key, value === true ? '' : safeText(value));
      });
    }
    appendKids(node, Array.prototype.slice.call(arguments, 2));
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  /* --- local SVG illustrations (no external images) --------------------- */

  var INK = '#193D33';
  var CREAM = '#FBF7E9';
  var PEAR = '#DDE8AF';
  var RUST = '#914628';
  var SLATE = '#455B54';

  function diagramSvg(kids) {
    return s('svg', {
      class: 'diagram__svg',
      viewBox: '0 0 320 200',
      role: 'img',
      'aria-hidden': 'false',
      focusable: 'false',
      preserveAspectRatio: 'xMidYMid meet'
    },
      s('rect', { x: 0, y: 0, width: 320, height: 200, rx: 18, fill: CREAM }),
      s('path', { d: 'M0 168 H320', stroke: PEAR, 'stroke-width': 6, 'stroke-linecap': 'round' }),
      kids);
  }

  function figure(x, y, scale, color, arms) {
    var k = scale || 1;
    var group = s('g', { fill: color, stroke: color, 'stroke-width': 4 * k, 'stroke-linecap': 'round' });
    group.appendChild(s('circle', { cx: x, cy: y - 34 * k, r: 9 * k, fill: color, stroke: 'none' }));
    group.appendChild(s('path', {
      d: 'M' + (x - 10 * k) + ' ' + (y - 22 * k) + ' L' + (x + 10 * k) + ' ' + (y - 22 * k) +
        ' L' + (x + 7 * k) + ' ' + (y + 12 * k) + ' L' + (x - 7 * k) + ' ' + (y + 12 * k) + ' Z',
      fill: color, stroke: 'none'
    }));
    if (arms === 'up') {
      group.appendChild(s('path', { d: 'M' + (x - 9 * k) + ' ' + (y - 18 * k) + ' L' + (x - 16 * k) + ' ' + (y - 34 * k) + ' M' + (x + 9 * k) + ' ' + (y - 18 * k) + ' L' + (x + 16 * k) + ' ' + (y - 34 * k), fill: 'none' }));
    } else if (arms === 'out') {
      group.appendChild(s('path', { d: 'M' + (x - 9 * k) + ' ' + (y - 16 * k) + ' L' + (x - 22 * k) + ' ' + (y - 8 * k) + ' M' + (x + 9 * k) + ' ' + (y - 16 * k) + ' L' + (x + 22 * k) + ' ' + (y - 8 * k), fill: 'none' }));
    } else {
      group.appendChild(s('path', { d: 'M' + (x - 9 * k) + ' ' + (y - 16 * k) + ' L' + (x - 11 * k) + ' ' + (y - 2 * k) + ' M' + (x + 9 * k) + ' ' + (y - 16 * k) + ' L' + (x + 11 * k) + ' ' + (y - 2 * k), fill: 'none' }));
    }
    group.appendChild(s('path', { d: 'M' + (x - 5 * k) + ' ' + (y + 12 * k) + ' L' + (x - 6 * k) + ' ' + (y + 28 * k) + ' M' + (x + 5 * k) + ' ' + (y + 12 * k) + ' L' + (x + 6 * k) + ' ' + (y + 28 * k), fill: 'none' }));
    return group;
  }

  function cupShape(x, y, w, hgt, fill, stroke) {
    return s('path', {
      d: 'M' + x + ' ' + y + ' L' + (x + w) + ' ' + y + ' L' + (x + w - 4) + ' ' + (y + hgt) + ' L' + (x + 4) + ' ' + (y + hgt) + ' Z',
      fill: fill, stroke: stroke || INK, 'stroke-width': 3
    });
  }

  function ballShape(x, y, r, fill) {
    return s('circle', { cx: x, cy: y, r: r, fill: fill, stroke: INK, 'stroke-width': 3 });
  }

  function blockShape(x, y, w, hgt, fill) {
    return s('rect', { x: x, y: y, width: w, height: hgt, rx: 4, fill: fill, stroke: INK, 'stroke-width': 3 });
  }

  function label(x, y, text, color, size) {
    return s('text', { x: x, y: y, fill: color || SLATE, 'font-size': size || 13, 'text-anchor': 'middle', 'font-family': 'sans-serif' }, text);
  }

  var DIAGRAMS = {
    generic: function () {
      return diagramSvg([
        figure(120, 130, 1, INK, 'out'),
        figure(200, 130, 0.7, SLATE, 'down'),
        ballShape(250, 150, 12, PEAR),
        label(160, 40, '家长坐在地板上，和宝宝平视', INK, 14)
      ]);
    },
    'say-answer': function () {
      return diagramSvg([
        figure(96, 132, 1, INK, 'out'),
        figure(214, 132, 0.7, SLATE, 'down'),
        s('path', { d: 'M118 108 q22 -14 44 0', stroke: RUST, 'stroke-width': 3, fill: 'none', 'stroke-dasharray': '5 5' }),
        label(96, 44, '「哒哒」', RUST, 18),
        label(214, 44, '宝宝发声', SLATE, 14),
        label(160, 186, '等 3—5 秒，看他是否再次发声', SLATE, 12)
      ]);
    },
    'name-call': function () {
      return diagramSvg([
        figure(100, 130, 1, INK, 'out'),
        figure(220, 132, 0.7, SLATE, 'down'),
        s('path', { d: 'M126 96 q30 -26 60 0 q-30 26 -60 0', fill: 'none', stroke: RUST, 'stroke-width': 3 }),
        label(160, 44, '自然叫一次名字', RUST, 15),
        label(160, 186, '不连续考核，不追逐呼喊', SLATE, 12)
      ]);
    },
    'choice-two': function () {
      return diagramSvg([
        blockShape(96, 120, 46, 34, PEAR),
        blockShape(180, 120, 46, 34, CREAM),
        figure(70, 130, 0.9, INK, 'out'),
        label(119, 112, '苹果', SLATE, 13),
        label(203, 112, '球', SLATE, 13),
        label(160, 44, '两样放面前，等宝宝指', RUST, 15),
        label(160, 186, '手指向哪样就说哪样', SLATE, 12)
      ]);
    },
    'point-object': function () {
      return diagramSvg([
        figure(96, 130, 1, INK, 'out'),
        ballShape(226, 146, 14, PEAR),
        s('path', { d: 'M112 116 L206 142', stroke: RUST, 'stroke-width': 3, 'stroke-dasharray': '5 5' }),
        label(160, 44, '「球在哪里？」', RUST, 16),
        label(160, 186, '指出来就算，不要求说话', SLATE, 12)
      ]);
    },
    peekaboo: function () {
      return diagramSvg([
        figure(120, 130, 1, INK, 'up'),
        s('rect', { x: 100, y: 66, width: 44, height: 34, rx: 6, fill: CREAM, stroke: INK, 'stroke-width': 3 }),
        figure(216, 132, 0.7, SLATE, 'up'),
        label(160, 40, '用手或布遮脸', RUST, 15),
        label(160, 186, '布不遮口鼻，遮一下就拿开', SLATE, 12)
      ]);
    },
    'hide-seek': function () {
      return diagramSvg([
        figure(96, 130, 1, INK, 'out'),
        s('path', { d: 'M150 150 q34 -30 68 0 q-34 22 -68 0', fill: PEAR, stroke: INK, 'stroke-width': 3 }),
        ballShape(184, 142, 10, RUST),
        figure(248, 132, 0.7, SLATE, 'out'),
        label(160, 44, '当着面藏到布下', RUST, 15),
        label(160, 186, '露出一角，等宝宝自己找', SLATE, 12)
      ]);
    },
    'cup-stack': function () {
      return diagramSvg([
        cupShape(112, 108, 40, 46, PEAR),
        cupShape(150, 118, 40, 36, CREAM),
        cupShape(188, 128, 40, 26, PEAR),
        figure(258, 132, 0.7, SLATE, 'out'),
        label(160, 44, '大杯套小杯', RUST, 16),
        label(160, 186, '宽口杯开始，成人看护', SLATE, 12)
      ]);
    },
    'drop-in': function () {
      return diagramSvg([
        cupShape(126, 116, 46, 44, CREAM),
        ballShape(150, 92, 11, PEAR),
        s('path', { d: 'M150 104 L150 122', stroke: SLATE, 'stroke-width': 3, 'stroke-dasharray': '4 4' }),
        figure(232, 132, 0.7, SLATE, 'out'),
        label(160, 40, '放进去，拿出来', RUST, 16),
        label(160, 186, '先示范一次，再等待', SLATE, 12)
      ]);
    },
    blocks: function () {
      return diagramSvg([
        blockShape(112, 132, 40, 26, PEAR),
        blockShape(158, 132, 40, 26, CREAM),
        blockShape(135, 104, 40, 26, PEAR),
        figure(252, 132, 0.7, SLATE, 'out'),
        label(160, 44, '敲一敲，叠一块', RUST, 16),
        label(160, 186, '积木大小要适合月龄', SLATE, 12)
      ]);
    },
    'ball-roll': function () {
      return diagramSvg([
        figure(84, 130, 1, INK, 'out'),
        ballShape(150, 152, 16, PEAR),
        figure(238, 132, 0.7, SLATE, 'out'),
        s('path', { d: 'M104 152 H218', stroke: RUST, 'stroke-width': 3, 'stroke-dasharray': '6 6' }),
        label(160, 44, 'Roll the ball!', RUST, 16),
        label(160, 186, '轻轻滚过去，等宝宝回滚', SLATE, 12)
      ]);
    },
    'car-play': function () {
      return diagramSvg([
        s('rect', { x: 116, y: 132, width: 60, height: 22, rx: 6, fill: PEAR, stroke: INK, 'stroke-width': 3 }),
        s('circle', { cx: 130, cy: 158, r: 8, fill: CREAM, stroke: INK, 'stroke-width': 3 }),
        s('circle', { cx: 162, cy: 158, r: 8, fill: CREAM, stroke: INK, 'stroke-width': 3 }),
        figure(232, 132, 0.7, SLATE, 'out'),
        label(160, 44, '嘀嘀——开过去', RUST, 16),
        label(160, 186, '跟宝宝的玩法接上去', SLATE, 12)
      ]);
    },
    imitate: function () {
      return diagramSvg([
        figure(96, 130, 1, INK, 'up'),
        figure(214, 132, 0.7, SLATE, 'up'),
        s('path', { d: 'M132 104 q34 -20 66 0', stroke: RUST, 'stroke-width': 3, fill: 'none' }),
        label(160, 40, '拍手，等宝宝跟着拍', RUST, 15),
        label(160, 186, '不拉着宝宝的手做', SLATE, 12)
      ]);
    },
    'crawl-treasure': function () {
      return diagramSvg([
        s('path', { d: 'M60 150 q60 -26 120 0', stroke: PEAR, 'stroke-width': 8, fill: 'none' }),
        ballShape(178, 142, 12, RUST),
        figure(96, 148, 0.7, SLATE, 'out'),
        label(160, 44, '爬过去拿喜欢的玩具', RUST, 15),
        label(160, 186, '清掉路上的硬物和电线', SLATE, 12)
      ]);
    },
    'pull-to-stand': function () {
      return diagramSvg([
        s('rect', { x: 210, y: 84, width: 56, height: 74, rx: 6, fill: PEAR, stroke: INK, 'stroke-width': 3 }),
        figure(140, 140, 0.8, INK, 'out'),
        figure(196, 128, 0.62, SLATE, 'up'),
        label(120, 40, '扶稳固定家具', RUST, 15),
        label(160, 186, '不拉双臂、不用学步车', SLATE, 12)
      ]);
    },
    'book-read': function () {
      return diagramSvg([
        s('path', { d: 'M108 128 L160 112 L212 128 L160 144 Z', fill: PEAR, stroke: INK, 'stroke-width': 3 }),
        figure(88, 130, 0.9, INK, 'down'),
        figure(232, 132, 0.7, SLATE, 'down'),
        label(160, 44, '「看，小猫！」', RUST, 16),
        label(160, 186, '宝宝想翻就让他翻', SLATE, 12)
      ]);
    },
    'self-feed': function () {
      return diagramSvg([
        s('rect', { x: 196, y: 120, width: 62, height: 40, rx: 6, fill: PEAR, stroke: INK, 'stroke-width': 3 }),
        figure(140, 140, 0.8, INK, 'out'),
        s('path', { d: 'M156 122 L192 128', stroke: RUST, 'stroke-width': 3, 'stroke-dasharray': '5 5' }),
        label(140, 44, '自己拿勺子', RUST, 15),
        label(160, 186, '坐直、成人看护、食物剪碎', SLATE, 12)
      ]);
    },
    'cup-drink': function () {
      return diagramSvg([
        cupShape(196, 112, 34, 44, CREAM),
        figure(140, 140, 0.8, INK, 'out'),
        s('path', { d: 'M158 118 L192 122', stroke: RUST, 'stroke-width': 3, 'stroke-dasharray': '5 5' }),
        label(140, 44, '双手扶杯喝一口', RUST, 15),
        label(160, 186, '少量、慢喂、不看手机', SLATE, 12)
      ]);
    },
    'outdoor-walk': function () {
      return diagramSvg([
        figure(96, 130, 1, INK, 'out'),
        figure(214, 132, 0.7, SLATE, 'out'),
        s('circle', { cx: 262, cy: 60, r: 14, fill: PEAR }),
        s('path', { d: 'M40 132 q20 -18 40 0', stroke: SLATE, 'stroke-width': 3, fill: 'none' }),
        label(160, 40, '边走边说看到的东西', RUST, 15),
        label(160, 186, '牵手、避开车流', SLATE, 12)
      ]);
    },
    'english-scene': function () {
      return diagramSvg([
        figure(96, 130, 1, INK, 'out'),
        ballShape(214, 148, 15, PEAR),
        label(160, 44, 'There it is!', RUST, 17),
        label(160, 186, '边说边做动作，中文继续丰富输入', SLATE, 12)
      ]);
    },
    'song-rhyme': function () {
      return diagramSvg([
        s('circle', { cx: 150, cy: 78, r: 10, fill: RUST }),
        s('path', { d: 'M160 78 v34', stroke: INK, 'stroke-width': 5 }),
        s('path', { d: 'M196 60 v46', stroke: INK, 'stroke-width': 5 }),
        figure(104, 130, 1, INK, 'up'),
        figure(236, 132, 0.7, SLATE, 'up'),
        label(160, 40, '拍手唱儿歌', RUST, 16),
        label(160, 186, '不要求跟唱，节奏优先', SLATE, 12)
      ]);
    },
    'tower-stack': function () {
      return diagramSvg([
        blockShape(128, 138, 42, 22, PEAR),
        blockShape(140, 114, 42, 22, CREAM),
        blockShape(128, 90, 42, 22, PEAR),
        figure(246, 132, 0.7, SLATE, 'out'),
        label(160, 44, '一起叠高', RUST, 16),
        label(160, 186, '倒了就笑一笑再来', SLATE, 12)
      ]);
    }
  };

  function renderDiagram(key) {
    var resolved = resolveDiagram(key);
    var draw = DIAGRAMS[resolved] || DIAGRAMS.generic;
    var svg = draw();
    svg.setAttribute('class', 'diagram__svg');
    return svg;
  }

  /* ===================================================================== *
   * 4. State, storage, API layer (CSRF, network-only for /api)
   * ===================================================================== */

  var PREF_KEY = 'littlesteps.ui.v1';

  var state = {
    connected: false,
    bootError: null,
    session: null,
    csrf: null,
    mode: 'day',
    elder: false,
    speech: false,
    speechVoices: [],
    speechVoice: null,
    data: null,
    catalog: null,
    reportDays: 7,
    report: null,
    reportDraft: '',
    preview: null,
    planText: '',
    route: 'today',
    activityId: null,
    levelIndex: -1,
    stepIndex: 0,
    busy: false,
    featuredOverride: null,
    gamesQuery: '',
    gamesDomain: '',
    gamesOnly: false,
    filters: { caregiver: '', activity: '', outcome: '', days: 30 },
    suggestion: null,
    profileDraft: null,
    profileDraftSource: null,
    modalCleanup: null,
    toastTimer: null
  };

  var logoutState = { pending: false, error: null };

  function loadPrefs() {
    try {
      var raw = global.localStorage.getItem(PREF_KEY);
      if (!raw) return;
      var prefs = JSON.parse(raw);
      if (prefs && typeof prefs === 'object') {
        if (MODES.some(function (m) { return m.id === prefs.mode; })) state.mode = prefs.mode;
        if (typeof prefs.elder === 'boolean') state.elder = prefs.elder;
        if (typeof prefs.speech === 'boolean') state.speech = prefs.speech;
        if (prefs.reportDays === 30 || prefs.reportDays === 7) state.reportDays = prefs.reportDays;
      }
    } catch (err) { /* preferences are optional */ }
  }

  function savePrefs() {
    try {
      global.localStorage.setItem(PREF_KEY, JSON.stringify({
        mode: state.mode, elder: state.elder, speech: state.speech, reportDays: state.reportDays
      }));
    } catch (err) { /* private mode or storage disabled */ }
  }

  function apiError(message, status) {
    var err = new Error(message);
    err.littlesteps = true;
    err.status = status || 0;
    return err;
  }

  function friendlyHttpError(status, payload) {
    var detail = payload && typeof payload.error === 'string' ? payload.error.trim() : '';
    if (status === 401) return '需要重新登录。';
    if (status === 403) return detail || '安全校验没有通过，请重新打开页面再试。';
    if (status === 404) return detail || '本地服务还没有这个接口。';
    if (status === 409) return detail || '数据和当前状态冲突，请刷新后重试。';
    if (status === 413) return detail || '内容太大，导入被拒绝。';
    if (status >= 500) return detail || '本地服务出错了，请稍后再试。';
    return detail || ('请求没有成功（' + status + '）。');
  }

  function request(method, path, body) {
    var headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (method !== 'GET' && path !== '/api/login' && state.csrf) {
      headers['X-CSRF-Token'] = state.csrf;
    }
    return fetch(path, {
      method: method,
      headers: headers,
      credentials: 'same-origin',
      body: body === undefined ? undefined : JSON.stringify(body)
    }).then(function (response) {
      return response.text().then(function (text) {
        var payload = null;
        if (text) {
          try { payload = JSON.parse(text); } catch (err) { payload = null; }
        }
        if (!response.ok) throw apiError(friendlyHttpError(response.status, payload), response.status);
        return payload;
      });
    }).catch(function (err) {
      if (err && err.littlesteps) throw err;
      throw apiError('连不上本地服务。请确认服务已启动，并且你用同一地址打开页面。', 0);
    });
  }

  /* ===================================================================== *
   * 5. App chrome: banners, toast, modal, speech
   * ===================================================================== */

  var els = {};

  function captureEls() {
    els.view = doc.getElementById('view');
    els.tabbar = doc.getElementById('tabbar');
    els.title = doc.getElementById('topbar-title');
    els.sub = doc.getElementById('topbar-sub');
    els.side = doc.getElementById('topbar-side');
    els.offline = doc.getElementById('offline-banner');
    els.offlineText = doc.getElementById('offline-text');
    els.modal = doc.getElementById('modal');
    els.toast = doc.getElementById('toast');
  }

  function toast(message) {
    if (!els.toast) return;
    clear(els.toast);
    els.toast.appendChild(doc.createTextNode(safeText(message)));
    els.toast.hidden = false;
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { els.toast.hidden = true; }, 4000);
  }

  function closeModal() {
    if (!els.modal) return;
    clear(els.modal);
    els.modal.hidden = true;
    if (state.modalCleanup) {
      state.modalCleanup();
      state.modalCleanup = null;
    }
  }

  function openModal(title, bodyNodes, footerNodes) {
    if (!els.modal) return;
    closeModal();
    var sheet = h('div', { class: 'sheet' },
      h('div', { class: 'sheet__head' },
        h('h2', { class: 'sheet__title', text: title }),
        h('button', { class: 'btn btn--icon', type: 'button', 'aria-label': '关闭', onclick: closeModal }, '×')),
      h('div', { class: 'sheet__body' }, bodyNodes),
      footerNodes ? h('div', { class: 'sheet__foot' }, footerNodes) : null);
    els.modal.appendChild(sheet);
    els.modal.hidden = false;
    var first = sheet.querySelector('input, textarea, select, button');
    if (first) first.focus();
  }

  function confirmDialog(options) {
    openModal(
      options.title,
      [h('p', { class: 'sheet__text', text: options.body })],
      [
        h('button', {
          class: 'btn btn--ghost', type: 'button', text: options.cancelLabel || '取消',
          onclick: closeModal
        }),
        h('button', {
          class: 'btn ' + (options.danger ? 'btn--danger' : 'btn--primary'), type: 'button',
          text: options.confirmLabel || '确认',
          onclick: function () {
            closeModal();
            if (typeof options.onConfirm === 'function') options.onConfirm();
          }
        })
      ]);
  }

  function logout() {
    confirmDialog({
      title: '退出登录',
      body: '退出后需要重新输入名称和密码。本机的数据不会丢失。',
      confirmLabel: '退出',
      onConfirm: attemptLogout
    });
  }

  /* Logout must be confirmed by the server before the UI claims to be signed
   * out. On any failure the rendered private data is cleared from the DOM and
   * an explicit failure stays on screen until connectivity returns. */
  function clearPrivateDom() {
    state.data = null;
    state.catalog = null;
    state.report = null;
    state.reportDraft = '';
    state.suggestion = null;
    state.featuredOverride = null;
    state.preview = null;
    state.planText = '';
    state.profileDraft = null;
    state.profileDraftSource = null;
    closeModal();
  }

  function attemptLogout() {
    clearPrivateDom();
    logoutState.pending = true;
    logoutState.error = null;
    paint([logoutPendingNode()]);
    request('POST', '/api/logout', {}).then(function () {
      logoutState.pending = false;
      finishLogout('已退出登录。');
    }).catch(function (err) {
      if (err.status === 401) {
        logoutState.pending = false;
        finishLogout('服务端已经结束这个登录。');
        return;
      }
      logoutState.pending = false;
      logoutState.error = safeText(err.message) || '退出请求没有成功。';
      render();
    });
  }

  function finishLogout(message) {
    state.session = { authenticated: false };
    state.csrf = null;
    toast(message);
    render();
  }

  function logoutPendingNode() {
    return section(null, null, [
      h('h2', { class: 'card__title', text: '正在退出登录…' }),
      h('p', { class: 'card__body', text: '已经清空页面上的家庭数据，正在通知本地服务结束登录。' })
    ]);
  }

  function logoutFailedNode() {
    return section('退出登录没有完成', '为了安全，页面上的家庭数据已经清空', [
      h('p', { class: 'card__body', text: safeText(logoutState.error) }),
      h('p', { class: 'card__body', text: '本地服务可能仍然保持这个登录状态。在网络恢复之前，请不要把这台设备交给他人使用；恢复后请重试退出，或直接关闭浏览器。' }),
      h('div', { class: 'card__actions' },
        btn('重试退出', 'primary', attemptLogout),
        btn('重新加载页面', 'ghost', function () { global.location.reload(); })),
      note('如果这是你自己的 Mac 且本地服务在运行，请检查地址和端口是否一致。', 'info')
    ], 'card--warn');
  }

  function updateChrome() {
    if (els.title) els.title.textContent = '小小成长';
    var authed = isAuthenticated();
    var sub = '';
    if (state.data) {
      var age = Core.fn.computeAgeMonths(state.data.profile && state.data.profile.birth_date, new Date());
      sub = age ? age.text + ' · ' + modeLabel(state.mode) : modeLabel(state.mode);
    } else if (authed) {
      sub = '正在读取今天…';
    } else {
      sub = '今天玩什么、怎么做';
    }
    if (els.sub) els.sub.textContent = sub;
    if (els.tabbar) els.tabbar.hidden = !authed;
    if (authed) doc.body.dataset.elder = state.elder ? 'on' : 'off';
    if (els.side) {
      clear(els.side);
      if (authed) {
        var member = state.data && state.data.member ? state.data.member : (state.session ? state.session.member : null);
        appendKids(els.side, [
          member && member.name ? h('span', { class: 'topbar__member', text: safeText(member.name) }) : null,
          h('button', { class: 'topbar__logout', type: 'button', text: '退出', onclick: logout })
        ]);
      }
    }
    Array.prototype.forEach.call(els.tabbar ? els.tabbar.querySelectorAll('.tabbar__item') : [], function (link) {
      var active = link.dataset.route === state.route;
      link.classList.toggle('is-active', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
  }

  function updateOffline() {
    if (!els.offline) return;
    var offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    els.offline.hidden = !offline;
    if (offline && els.offlineText) {
      els.offlineText.textContent = '当前离线：只能看到已缓存的界面，新的记录和修改不会保存。如果这是你自己的 Mac 且本地网络正常，可点击重新加载或重启浏览器。';
    }
  }

  /* --- browser speech (local voices only) -------------------------------- */

  function speechSupported() {
    return typeof global.speechSynthesis !== 'undefined' && typeof global.SpeechSynthesisUtterance !== 'undefined';
  }

  function localVoices() {
    if (!speechSupported()) return [];
    try {
      return global.speechSynthesis.getVoices().filter(function (voice) { return voice.localService === true; });
    } catch (err) {
      return [];
    }
  }

  function refreshVoices() {
    state.speechVoices = localVoices();
    state.speechVoice = null;
    for (var i = 0; i < state.speechVoices.length; i += 1) {
      var lang = String(state.speechVoices[i].lang || '');
      if (lang.toLowerCase().indexOf('en') === 0) { state.speechVoice = state.speechVoices[i]; break; }
    }
    if (!state.speechVoice && state.speechVoices.length) state.speechVoice = state.speechVoices[0];
    if (!state.speechVoices.length && state.speech) {
      state.speech = false;
      savePrefs();
      toast('这台设备没有可用的本地语音，朗读已关闭。');
    }
    return state.speechVoices;
  }

  function speak(text) {
    if (!state.speech) return;
    if (!speechSupported()) { toast('这个浏览器不支持语音合成。'); return; }
    var voices = refreshVoices();
    if (!voices.length) { toast('没有本地语音可用，已跳过朗读。'); return; }
    try {
      global.speechSynthesis.cancel();
      var utterance = new global.SpeechSynthesisUtterance(safeText(text));
      utterance.voice = state.speechVoice;
      utterance.lang = state.speechVoice ? state.speechVoice.lang : 'en-US';
      utterance.rate = 0.9;
      utterance.pitch = 1;
      global.speechSynthesis.speak(utterance);
    } catch (err) {
      toast('朗读没有成功，可以改用自己读。');
    }
  }

  /* ===================================================================== *
   * 6. Shared UI building blocks
   * ===================================================================== */

  function btn(label, kind, onClick, extra) {
    var attrs = { class: 'btn btn--' + (kind || 'ghost'), type: 'button' };
    if (extra) Object.keys(extra).forEach(function (k) { attrs[k] = extra[k]; });
    if (onClick) attrs.onclick = onClick;
    return h('button', attrs, label);
  }

  function chip(label, active, onClick, extra) {
    var attrs = { class: 'chip' + (active ? ' is-on' : ''), type: 'button' };
    if (extra) Object.keys(extra).forEach(function (k) { attrs[k] = extra[k]; });
    if (onClick) attrs.onclick = onClick;
    return h('button', attrs, label);
  }

  function badge(text, kind) {
    return h('span', { class: 'badge' + (kind ? ' badge--' + kind : '') }, text);
  }

  function section(title, subtitle, nodes, extraClass) {
    var head = null;
    if (title) {
      head = h('div', { class: 'card__head' },
        h('h2', { class: 'card__title', text: title }),
        subtitle ? h('p', { class: 'card__sub', text: subtitle }) : null);
    }
    return h('section', { class: 'card' + (extraClass ? ' ' + extraClass : '') }, head, nodes);
  }

  function note(text, kind) {
    return h('p', { class: 'note note--' + (kind || 'info') }, text);
  }

  function noticeNode(notice, compact) {
    var kind = notice && notice.kind ? String(notice.kind) : 'info';
    var alert = ALERT_KINDS.indexOf(kind) !== -1;
    var evidence = Core.fn.idList(notice && notice.evidence_ids);
    var text = h('p', { class: 'notice__text' });
    if (compact) {
      text.appendChild(h('span', { class: 'notice__kind-inline', text: noticeKindLabel(kind) + ' ' }));
    }
    text.appendChild(doc.createTextNode(safeText(notice && notice.text)));
    return h('div', { class: 'notice' + (alert ? ' notice--alert' : '') + (compact ? ' notice--compact' : '') },
      compact ? null : h('p', { class: 'notice__kind', text: noticeKindLabel(kind) }),
      text,
      evidence.length ? h('p', { class: 'notice__meta', text: '关联记录：' + evidence.join('、') }) : null);
  }

  function eligibilityBadge(elig) {
    if (!elig) return null;
    var kind = elig.state === 'ok' ? 'ok' : (elig.state === 'old' ? 'muted' : 'warn');
    var text = elig.state === 'ok' ? '可以开始' : (elig.state === 'old' ? '延伸玩法' : (elig.state === 'gated' ? '需家长授权' : '先看说明'));
    return badge(text, kind);
  }

  function outcomeBadge(outcome) {
    var kind = outcome === 'independent' ? 'ok' : (outcome === 'stopped' || outcome === 'refused' ? 'warn' : 'muted');
    return badge(outcomeLabel(outcome), kind);
  }

  function kv(labelText, value) {
    return h('div', { class: 'kv' },
      h('dt', { class: 'kv__key', text: labelText }),
      h('dd', { class: 'kv__val' }, value === null || value === undefined || value === '' ? '未知' : value));
  }

  function listBlock(title, items, emptyText) {
    if (!items || !items.length) {
      return h('div', { class: 'list' }, h('p', { class: 'list__empty', text: emptyText || '暂无' }));
    }
    return h('div', { class: 'list' }, items.map(function (item) {
      return h('p', { class: 'list__item' }, item);
    }));
  }

  function emptyNode(title, body, actionLabel, action) {
    return h('div', { class: 'empty' },
      h('p', { class: 'empty__title', text: title }),
      body ? h('p', { class: 'empty__body', text: body }) : null,
      actionLabel ? btn(actionLabel, 'primary', action) : null);
  }

  function errorNode(err) {
    return h('div', { class: 'card card--warn' },
      h('h2', { class: 'card__title', text: '没有加载成功' }),
      h('p', { class: 'card__body', text: safeText(err && err.message ? err.message : err) }),
      btn('重试', 'primary', function () { render(); }));
  }

  function busyNode(text) {
    return h('div', { class: 'card card--busy' },
      h('p', { class: 'card__body', text: text || '正在读取…' }));
  }

  /* ===================================================================== *
   * 7. Router / render loop
   * ===================================================================== */

  var renderToken = 0;

  function isAuthenticated() {
    return !!(state.session && state.session.authenticated);
  }

  function parseRoute() {
    var hash = String(global.location.hash || '').replace(/^#\/?/, '');
    var parts = hash.split('/').filter(Boolean);
    if (!parts.length) return { name: 'today' };
    if (parts[0] === 'games' && parts[1]) {
      return { name: 'activity', id: safeText(parts[1]), step: parts[2] === 'step' ? Number(parts[3] || 0) : null };
    }
    if (['today', 'games', 'records', 'growth', 'family'].indexOf(parts[0]) !== -1) return { name: parts[0] };
    return { name: 'today' };
  }

  function go(path) {
    if (String(global.location.hash).replace(/^#/, '') === path) render();
    else global.location.hash = path;
  }

  function paint(nodes) {
    clear(els.view);
    appendKids(els.view, nodes);
    global.scrollTo(0, 0);
  }

  /* Repaint after data has loaded: the header (月龄 / 模式 / 成员) must be
   * refreshed too, not only the main view. */
  function paintLoaded(nodes) {
    updateChrome();
    paint(nodes);
  }

  function ensureState(force) {
    if (!force && state.data && state.data.mode === state.mode) return Promise.resolve(state.data);
    return request('GET', '/api/state?mode=' + encodeURIComponent(state.mode)).then(function (payload) {
      var previousMode = state.data ? state.data.mode : null;
      state.data = payload || {};
      // A suggestion belongs to the mode it was recorded in: keep it when the
      // state is refreshed right after saving a record, drop it when the mode
      // or the day actually changes.
      if (force && previousMode === state.mode) return state.data;
      state.suggestion = null;
      return state.data;
    });
  }

  function ensureCatalog() {
    if (state.catalog) return Promise.resolve(state.catalog);
    return request('GET', '/api/catalog').then(function (payload) {
      state.catalog = (payload && Array.isArray(payload.activities)) ? payload.activities : [];
      return state.catalog;
    });
  }

  function findCard(id) {
    if (!state.catalog) return null;
    for (var i = 0; i < state.catalog.length; i += 1) {
      if (state.catalog[i] && state.catalog[i].id === id) return state.catalog[i];
    }
    return null;
  }

  function entryFor(card) {
    if (!card || !state.data) return null;
    var lists = [state.data.activities];
    if (state.data.alternatives && !Array.isArray(state.data.alternatives)) {
      Object.keys(state.data.alternatives).forEach(function (key) {
        lists.push(state.data.alternatives[key]);
      });
    } else if (Array.isArray(state.data.alternatives)) {
      lists.push(state.data.alternatives);
    }
    for (var i = 0; i < lists.length; i += 1) {
      var list = lists[i];
      if (!Array.isArray(list)) continue;
      for (var j = 0; j < list.length; j += 1) {
        if (list[j] && list[j].id === card.id) return list[j];
      }
    }
    return null;
  }

  function ageMonthsNow() {
    var birth = state.data && state.data.profile ? state.data.profile.birth_date : null;
    var age = Core.fn.computeAgeMonths(birth, new Date());
    return age ? age.months : null;
  }

  function abilities() {
    return (state.data && state.data.profile && state.data.profile.abilities) || {};
  }

  function permissions() {
    return (state.data && state.data.profile && state.data.profile.permissions) || {};
  }

  function eligibilityOf(card) {
    return Core.fn.describeEligibility(card, ageMonthsNow(), abilities(), permissions());
  }

  function render() {
    var token = (renderToken += 1);
    captureEls();
    state.route = parseRoute().name;
    updateChrome();
    updateOffline();
    if (!state.connected) {
      paint([connectErrorNode()]);
      return;
    }
    // A failed logout keeps the private DOM cleared and blocks normal views
    // until the user retries or the network comes back.
    if (logoutState.pending || logoutState.error) {
      paint([logoutState.pending ? logoutPendingNode() : logoutFailedNode()]);
      return;
    }
    if (!isAuthenticated()) {
      paint([loginView()]);
      return;
    }
    ensureState().then(function () {
      if (token !== renderToken) return;
      var route = parseRoute();
      if (route.name === 'games') {
        return ensureCatalog().then(function () {
          if (token === renderToken) paintLoaded([gamesView()]);
        });
      }
      if (route.name === 'activity') {
        return ensureCatalog().then(function () {
          if (token === renderToken) paintLoaded([activityView(route.id, route.step)]);
        });
      }
      if (route.name === 'records') {
        paintLoaded([recordsView()]);
        return;
      }
      if (route.name === 'growth') {
        paintLoaded([growthView()]);
        return;
      }
      if (route.name === 'family') {
        paintLoaded([familyView()]);
        return;
      }
      paintLoaded([todayView()]);
    }).catch(function (err) {
      if (token === renderToken) paint([errorNode(err)]);
    });
  }

  /* ===================================================================== *
   * 8. Today
   * ===================================================================== */

  function modeChips() {
    return h('div', { class: 'chips', role: 'group', 'aria-label': '今天的模式' },
      MODES.map(function (mode) {
        return chip(mode.label, state.mode === mode.id, function () {
          if (state.mode === mode.id) return;
          state.mode = mode.id;
          savePrefs();
          render();
        }, { 'data-mode': mode.id, title: mode.hint });
      }));
  }

  function ageCard() {
    var profile = (state.data && state.data.profile) || {};
    var age = Core.fn.computeAgeMonths(profile.birth_date, new Date());
    var minutes = profile.mode_minutes && profile.mode_minutes[state.mode];
    var plan = state.data ? state.data.active_plan : null;
    var today = state.data && state.data.today ? state.data.today : new Date().toISOString().slice(0, 10);
    return section(null, null, [
      h('div', { class: 'agenda' },
        h('div', { class: 'agenda__meta' },
          h('p', { class: 'agenda__age', text: age ? age.text : '还没有出生日期' }),
          h('p', { class: 'agenda__mode', text: Core.fn.formatDate(today) + ' · ' + modeLabel(state.mode) + (typeof minutes === 'number' ? ' · 约 ' + minutes + ' 分钟' : ' · 时间未设置') })),
        h('div', { class: 'agenda__mode-picker' }, modeChips())),
      plan && plan.reason ? h('p', { class: 'agenda__focus', text: '当前重点：' + plan.reason }) : null,
      !age ? h('p', { class: 'note note--warn' }, '到「家庭」填写出生日期。') : null
    ]);
  }

  function noticesBlock(notices) {
    if (!notices || !notices.length) return null;
    var alerts = notices.filter(function (n) { return ALERT_KINDS.indexOf(String(n && n.kind)) !== -1; });
    if (!alerts.length) return null;
    // Compact single block on the home agenda: the primary action must stay
    // above the fold on 360/390 phones.
    return h('div', { class: 'notices' }, alerts.map(function (n) { return noticeNode(n, true); }));
  }

  function startStep(card, levelIndex) {
    var elig = eligibilityOf(card);
    if (!elig.launchable) {
      openModal('还不能开始跟练', [
        h('p', { class: 'sheet__text', text: elig.text }),
        h('p', { class: 'sheet__text', text: '你仍然可以看完整指导，按宝宝的状态自由玩；跟练模式只在活动适合当前月龄、前置能力和家长授权时才开启。' })
      ], [
        h('button', { class: 'btn btn--ghost', type: 'button', text: '知道了', onclick: closeModal }),
        h('button', {
          class: 'btn btn--primary', type: 'button', text: '看完整指导',
          onclick: function () { closeModal(); go('#/games/' + encodeURIComponent(card.id)); }
        })
      ]);
      return;
    }
    state.activityId = card.id;
    state.levelIndex = typeof levelIndex === 'number' && levelIndex >= 0 ? levelIndex : -1;
    state.stepIndex = 0;
    go('#/games/' + encodeURIComponent(card.id) + '/step/0');
  }

  /* Level shown when the caregiver has not picked one explicitly: the level
   * the local service recommended for today, otherwise the easiest level. */
  function currentLevelIndex(card) {
    var levels = levelList(card);
    if (!levels.length) return 0;
    if (state.levelIndex >= 0 && state.levelIndex < levels.length) return state.levelIndex;
    var entry = entryFor(card);
    if (entry && entry.level && typeof entry.level === 'object') {
      for (var i = 0; i < levels.length; i += 1) {
        if (levels[i] === entry.level || (levels[i].level === entry.level.level && levels[i].title === entry.level.title)) return i;
      }
    }
    return 0;
  }

  function featuredCard(entry) {
    var card = entry;
    var level = entry.level && typeof entry.level === 'object' ? entry.level : (card.levels ? card.levels[0] : null);
    var elig = eligibilityOf(card);
    var minutes = typeof card.minutes === 'number' ? card.minutes + ' 分钟' : '时长未标注';
    var media = renderDiagram(level && level.steps && level.steps[0] ? level.steps[0].diagram : card.diagram);
    // On the home agenda the illustration is a compact cropped banner so the
    // primary action stays above the fold on 360/390 phones; the full-size
    // drawing is used on the guide and step screens.
    media.setAttribute('preserveAspectRatio', 'xMidYMid slice');
    media.setAttribute('class', 'diagram__svg diagram__svg--banner');
    return h('article', { class: 'feature' },
      h('div', { class: 'feature__media' }, media),
      h('div', { class: 'feature__body' },
        h('div', { class: 'feature__tags' },
          badge(Core.fn.domainLabel(card.domain), 'muted'),
          badge(minutes, 'muted'),
          level && level.title ? badge('难度 ' + level.level + ' · ' + level.title, 'pear') : null,
          eligibilityBadge(elig)),
        h('h2', { class: 'feature__title', text: Core.fn.activityTitle(card) }),
        entry.reason ? h('p', { class: 'feature__reason', text: '为什么是它：' + entry.reason }) : null,
        Core.fn.stringList(card.materials).length
          ? h('p', { class: 'feature__meta', text: '物品：' + Core.fn.stringList(card.materials).join('、') })
          : null,
        h('div', { class: 'feature__actions' },
          btn('开始陪宝宝玩', 'primary', function () { startStep(card, card.levels && level ? card.levels.indexOf(level) : -1); }, { class: 'btn btn--primary btn--lg' }),
          h('div', { class: 'feature__actions-row' },
            btn('换一个', 'ghost', function () { showAlternatives(card); }),
            btn('完整指导', 'ghost', function () { go('#/games/' + encodeURIComponent(card.id)); }))),
        elig.launchable ? null : h('p', { class: 'note note--warn', text: elig.text })));
  }

  function showAlternatives(card) {
    var rawAlts = state.data && state.data.alternatives;
    var list = Array.isArray(rawAlts)
      ? rawAlts
      : (rawAlts && card && Array.isArray(rawAlts[card.id]) ? rawAlts[card.id] : []);
    var extra = state.data && Array.isArray(state.data.activities) ? state.data.activities : [];
    var seen = {};
    if (card && card.id) seen[card.id] = true;
    var items = [];
    list.concat(extra).forEach(function (alt) {
      if (alt && alt.id && !seen[alt.id]) {
        seen[alt.id] = true;
        items.push(alt);
      }
    });
    openModal('换个活动', items.length
      ? items.map(function (alt) {
        return h('div', { class: 'alt' },
          h('p', { class: 'alt__title', text: Core.fn.activityTitle(alt) }),
          h('p', { class: 'alt__meta', text: Core.fn.monthsRange(alt) + ' · ' + (typeof alt.minutes === 'number' ? alt.minutes + ' 分钟' : '时长未标注') }),
          h('p', { class: 'alt__reason', text: safeText(alt.reason || '') }),
          btn('用这个', 'primary', function () {
            state.featuredOverride = alt;
            closeModal();
            render();
          }));
      })
      : [h('p', { class: 'sheet__text', text: '当前模式下没有其他适合的活动。可以切换到另一个模式，或者去「游戏」里看看全部活动。' })],
      [h('button', { class: 'btn btn--ghost', type: 'button', text: '关闭', onclick: closeModal })]);
  }

  function activityRow(entry) {
    var card = entry;
    var level = entry.level && typeof entry.level === 'object' ? entry.level : null;
    var elig = eligibilityOf(card);
    return h('div', { class: 'row' },
      h('button', {
        class: 'row__main', type: 'button',
        onclick: function () { go('#/games/' + encodeURIComponent(card.id)); },
        'aria-label': Core.fn.activityTitle(card) + '，查看指导'
      },
        h('span', { class: 'row__title', text: Core.fn.activityTitle(card) }),
        h('span', { class: 'row__meta', text: Core.fn.domainLabel(card.domain) + ' · ' + (level && level.title ? '难度 ' + level.level : '自由玩') + ' · ' + (typeof card.minutes === 'number' ? card.minutes + ' 分钟' : '') }),
        entry.reason ? h('span', { class: 'row__reason', text: entry.reason }) : null),
      h('div', { class: 'row__side' },
        eligibilityBadge(elig),
        btn('开始', 'primary', function () {
          startStep(card, card.levels && level ? card.levels.indexOf(level) : 0);
        })));
  }

  function englishCard() {
    var list = state.data && Array.isArray(state.data.english) ? state.data.english : [];
    if (!list.length) return null;
    var voiceInfo = state.speechVoices.length
      ? '本地语音可用：' + state.speechVoices.length + ' 个（只用本机语音）'
      : '这台设备没有本地语音，朗读会自动跳过，你可以自己读。';
    return section('今天的英语场景', '家长读唱为主，不让宝宝看屏幕', [
      h('div', { class: 'speech' },
        h('button', {
          class: 'chip' + (state.speech ? ' is-on' : ''), type: 'button',
          'aria-pressed': state.speech ? 'true' : 'false',
          onclick: function () {
            state.speech = !state.speech;
            if (state.speech) {
              var voices = refreshVoices();
              if (!voices.length) toast('没有本地语音，朗读保持关闭。');
              else toast('朗读已开启，只用本机语音。');
            }
            savePrefs();
            render();
          }
        }, state.speech ? '朗读：开' : '朗读：关（默认关闭）'),
        h('p', { class: 'speech__info', text: voiceInfo })),
      h('div', { class: 'english' }, list.map(function (item) {
        return h('div', { class: 'english__item' },
          h('p', { class: 'english__scene', text: safeText(item.scene) }),
          h('p', { class: 'english__en', text: safeText(item.en) }),
          h('p', { class: 'english__zh', text: safeText(item.zh) }),
          item.action ? h('p', { class: 'english__line', text: '动作：' + safeText(item.action) }) : null,
          item.response ? h('p', { class: 'english__line', text: '宝宝可能：' + safeText(item.response) }) : null,
          item.no_response ? h('p', { class: 'english__line', text: '没有回应时：' + safeText(item.no_response) }) : null,
          btn('读一句', 'ghost', function () { speak(item.en); }));
      }))
    ]);
  }

  function observeCard() {
    var activities = state.data && Array.isArray(state.data.activities) ? state.data.activities : [];
    var entry = state.featuredOverride || activities[0];
    if (!entry) return null;
    var level = entry.level && typeof entry.level === 'object' ? entry.level : null;
    var behaviors = level && Array.isArray(level.behaviors) ? level.behaviors : [];
    if (!behaviors.length) return null;
    return section('今天可以观察这些行为', '记录时勾选实际看到的，没看到就不勾', [
      h('div', { class: 'chips' }, behaviors.map(function (b) {
        return h('span', { class: 'chip chip--static', text: safeText(b.label || b.id) });
      })),
      note('看不到不代表不会；只记录这一次真实发生的事。', 'info')
    ]);
  }

  function todayRecordsCard() {
    var records = state.data && Array.isArray(state.data.feedback) ? state.data.feedback : [];
    var today = state.data && state.data.today ? state.data.today : new Date().toISOString().slice(0, 10);
    var mine = records.filter(function (r) { return r && r.date === today; });
    return section('今天的记录', '约 2 分钟就能记完', [
      mine.length
        ? h('div', { class: 'list' }, mine.map(function (r) { return recordRow(r); }))
        : h('p', { class: 'list__empty', text: '今天还没有记录。' }),
      h('div', { class: 'card__actions' },
        btn('记录一次互动', 'primary', function () {
          var activities = state.data.activities || [];
          var entry = state.featuredOverride || activities[0];
          if (!entry) { toast('今天还没有推荐活动。'); return; }
          openFeedback(entry);
        }),
        btn('查看全部记录', 'ghost', function () { go('#/records'); }))
    ]);
  }

  function suggestionCard() {
    var s = state.suggestion;
    if (!s) return null;
    return section('记录后的建议', '规则给出，不替代你的观察', [
      h('div', { class: 'suggest suggest--' + s.tone },
        h('p', { class: 'suggest__title', text: s.title }),
        h('div', { class: 'list' }, s.lines.map(function (line) {
          return h('p', { class: 'list__item', text: line });
        })))
    ]);
  }

  function todayView() {
    var data = state.data || {};
    var activities = Array.isArray(data.activities) ? data.activities : [];
    var alternatives = Array.isArray(data.alternatives) ? data.alternatives : [];
    var pool = activities.concat(alternatives);
    var featured = state.featuredOverride && pool.some(function (a) { return a && a.id === state.featuredOverride.id; })
      ? state.featuredOverride
      : activities[0];
    var rest = activities.filter(function (a) { return a && (!featured || a.id !== featured.id); }).slice(0, 2);
    return [
      noticesBlock(data.notices),
      ageCard(),
      featured
        ? h('section', { class: 'feature-wrap' }, featuredCard(featured))
        : emptyNode('今天还没有推荐活动', '可以在「游戏」里挑一个适合的活动，或者切换模式再看看。', '去游戏库', function () { go('#/games'); }),
      rest.length ? section('还可以玩', '不要求全部完成', rest.map(activityRow)) : null,
      englishCard(),
      observeCard(),
      todayRecordsCard(),
      suggestionCard()
    ].filter(Boolean);
  }

  /* ===================================================================== *
   * 9. Games library, activity guide, step-by-step mode
   * ===================================================================== */

  function gameCard(card) {
    var elig = eligibilityOf(card);
    var materials = Core.fn.stringList(card.materials);
    return h('article', { class: 'card card--activity' },
      h('button', {
        class: 'activity__hit', type: 'button',
        onclick: function () { go('#/games/' + encodeURIComponent(card.id)); },
        'aria-label': Core.fn.activityTitle(card) + '，查看完整指导'
      },
        h('span', { class: 'activity__tags' },
          badge(Core.fn.domainLabel(card.domain), 'muted'),
          badge(Core.fn.monthsRange(card), 'muted'),
          typeof card.minutes === 'number' ? badge(card.minutes + ' 分钟', 'muted') : null,
          eligibilityBadge(elig)),
        h('span', { class: 'activity__title', text: Core.fn.activityTitle(card) }),
        card.goal ? h('span', { class: 'activity__goal', text: card.goal }) : null,
        materials.length ? h('span', { class: 'activity__meta', text: '物品：' + materials.join('、') }) : null,
        (card.safety_gate || card.permission) ? h('span', { class: 'activity__gate', text: '安全门槛：' + Core.fn.permissionLabel(card.safety_gate || card.permission) }) : null,
        h('span', { class: 'activity__note', text: elig.text })),
      h('div', { class: 'activity__actions' },
        btn('完整指导', 'ghost', function () { go('#/games/' + encodeURIComponent(card.id)); }),
        btn(elig.launchable ? '一步一步跟练' : (elig.state === 'gated' ? '需家长授权' : '暂不能开始'), elig.launchable ? 'primary' : 'ghost', function () {
          if (!elig.launchable) { openModal('还不能开始跟练', [h('p', { class: 'sheet__text', text: elig.text })], [h('button', { class: 'btn btn--primary', type: 'button', text: '知道了', onclick: closeModal })]); return; }
          startStep(card, 0);
        })));
  }

  function gamesView() {
    state.gamesQuery = state.gamesQuery || '';
    state.gamesDomain = state.gamesDomain || '';
    state.gamesOnly = state.gamesOnly || false;
    var list = h('div', { class: 'cards' });
    var domains = [];
    (state.catalog || []).forEach(function (card) {
      var domain = Core.fn.domainLabel(card.domain);
      if (domains.indexOf(domain) === -1) domains.push(domain);
    });

    function matches(card) {
      if (state.gamesDomain && Core.fn.domainLabel(card.domain) !== state.gamesDomain) return false;
      if (state.gamesOnly && !eligibilityOf(card).launchable) return false;
      var q = state.gamesQuery.trim().toLowerCase();
      if (!q) return true;
      var hay = [card.title, Core.fn.domainLabel(card.domain), card.domain, card.goal].concat(Core.fn.stringList(card.materials), Core.fn.stringList(card.interests))
        .join(' ').toLowerCase();
      return hay.indexOf(q) !== -1;
    }

    function paintList() {
      var cards = (state.catalog || []).filter(matches);
      clear(list);
      if (!cards.length) {
        appendKids(list, [emptyNode('没有符合的活动', '换个关键词，或者关掉筛选看看全部。')]);
        return;
      }
      appendKids(list, cards.map(gameCard));
    }

    var input = h('input', {
      class: 'input', type: 'search', value: state.gamesQuery,
      placeholder: '搜索活动、物品或兴趣',
      'aria-label': '搜索活动',
      oninput: function (event) { state.gamesQuery = event.target.value; paintList(); }
    });

    paintList();

    return [
      section('游戏库', '共 ' + (state.catalog || []).length + ' 类活动，先看完整指导，适合才开始跟练', [
        input,
        h('div', { class: 'chips' },
          [chip('全部领域', !state.gamesDomain, function () { state.gamesDomain = ''; paintList(); })]
            .concat(domains.map(function (domain) {
              return chip(domain, state.gamesDomain === domain, function () { state.gamesDomain = domain; paintList(); });
            }))),
        h('div', { class: 'chips' },
          chip('只看现在能开始的', state.gamesOnly, function () { state.gamesOnly = !state.gamesOnly; paintList(); })),
        note('全部活动都可以浏览；跟练模式只在适合当前月龄、前置能力已记录、且家长已授权时开启。', 'info')
      ]),
      list
    ];
  }

  function levelList(card) {
    return Array.isArray(card.levels) ? card.levels : [];
  }

  function stepNodes(step, index) {
    return h('li', { class: 'step' },
      h('div', { class: 'step__media' }, renderDiagram(step.diagram)),
      h('div', { class: 'step__body' },
        h('p', { class: 'step__index', text: '第 ' + (index + 1) + ' 步' }),
        h('p', { class: 'step__action', text: safeText(step.action) }),
        step.say ? h('p', { class: 'step__say' }, h('span', { class: 'step__say-label', text: '可以说：' }), h('span', { class: 'step__say-text', text: safeText(step.say) })) : null,
        step.wait ? h('p', { class: 'step__wait', text: '等待：' + safeText(step.wait) }) : null,
        step.observe ? h('p', { class: 'step__observe', text: '观察：' + safeText(step.observe) }) : null));
  }

  function activityView(id, stepIndex) {
    var card = findCard(id);
    if (!card) {
      return [h('div', { class: 'card card--warn' },
        h('h2', { class: 'card__title', text: '没有找到这个活动' }),
        h('p', { class: 'card__body', text: '可能活动库已更新。返回列表再看看。' }),
        btn('返回游戏库', 'primary', function () { go('#/games'); }))];
    }
    var entry = entryFor(card);
    var elig = eligibilityOf(card);
    var levels = levelList(card);
    var levelIndex = currentLevelIndex(card);
    var level = levels[levelIndex] || null;

    if (typeof stepIndex === 'number' && elig.launchable && level && Array.isArray(level.steps) && level.steps.length) {
      return [stepModeView(card, level, levelIndex, stepIndex)];
    }

    var behaviors = level && Array.isArray(level.behaviors) ? level.behaviors : [];
    return [
      h('div', { class: 'detail__nav' },
        btn('返回今天', 'ghost', function () { go('#/today'); }),
        btn('返回游戏库', 'ghost', function () { go('#/games'); })),
      h('article', { class: 'card' },
        h('div', { class: 'detail__head' },
          h('div', { class: 'detail__media' }, renderDiagram(card.diagram)),
          h('div', null,
            h('h2', { class: 'detail__title', text: Core.fn.activityTitle(card) }),
            h('div', { class: 'detail__tags' },
              badge(Core.fn.domainLabel(card.domain), 'muted'),
              badge(Core.fn.monthsRange(card), 'muted'),
              badge('版本 ' + (typeof card.version === 'number' ? card.version : '未知'), 'muted'),
              typeof card.minutes === 'number' ? badge(card.minutes + ' 分钟', 'muted') : null,
              eligibilityBadge(elig)),
            h('p', { class: 'detail__elig', text: elig.text }),
            card.goal ? h('p', { class: 'detail__goal', text: '目标：' + card.goal }) : null,
            entry && entry.reason ? h('p', { class: 'detail__reason', text: '推荐理由：' + entry.reason }) : null)),
        h('div', { class: 'detail__actions' },
          btn(elig.launchable ? '一步一步跟练' : '暂不能开始跟练', elig.launchable ? 'primary' : 'ghost', function () {
            if (!elig.launchable) {
              openModal('还不能开始跟练', [h('p', { class: 'sheet__text', text: elig.text })], [h('button', { class: 'btn btn--primary', type: 'button', text: '知道了', onclick: closeModal })]);
              return;
            }
            startStep(card, levelIndex);
          }, { class: 'btn btn--lg' }),
          btn('记录这次互动', 'ghost', function () { openFeedback(Object.assign({}, card, { level: level })); }))),

      (card.safety_gate || card.permission) ? h('div', { class: 'notice notice--alert' },
        h('p', { class: 'notice__kind', text: '安全门槛' }),
        h('p', { class: 'notice__text', text: '「' + Core.fn.permissionLabel(card.safety_gate || card.permission) + '」需要家庭档案中明确授权后才开始跟练。' })) : null,

      levels.length > 1 ? section('选择难度', '从宝宝现在的水平开始，不追求通关', [
        h('div', { class: 'chips' }, levels.map(function (lv, index) {
          return chip('难度 ' + lv.level + ' · ' + (lv.title || ''), index === levelIndex, function () {
            state.levelIndex = index;
            render();
          });
        }))]) : null,

      section('准备', null, [
        kv('物品', Core.fn.stringList(card.materials).length ? Core.fn.stringList(card.materials).join('、') : '不需要特别物品'),
        kv('摆放', safeText(card.setup)),
        kv('家长位置', '和宝宝平视，坐在他舒服的距离，不挡光')
      ]),

      level ? section('一步一步怎么做', '完整阅读模式', [
        h('ol', { class: 'steps' }, level.steps.map(function (step, index) { return stepNodes(step, index); })),
        h('div', { class: 'detail__split' },
          section('宝宝可能这样反应', '按看到的情况选一种处理', (level.responses || []).map(function (r) {
            return h('div', { class: 'branch' },
              h('p', { class: 'branch__when', text: '如果：' + safeText(r.when) }),
              h('p', { class: 'branch__then', text: '那么：' + safeText(r.then) }));
          }), 'card--sub'),
          section('调整难度', null, [
            kv('降难', safeText(level.easier)),
            kv('升难', safeText(level.harder))
          ], 'card--sub')),
        behaviors.length ? section('可以记录的行为', '只记实际看到的', [
          h('div', { class: 'chips' }, behaviors.map(function (b) {
            return h('span', { class: 'chip chip--static', text: safeText(b.label || b.id) });
          }))]) : null
      ]) : null,

      section('安全与停止', '任何时候都可以停下来', [
        kv('安全注意', safeText(card.safety)),
        kv('立即停止', safeText(card.stop)),
        (card.safety_gate || card.permission) ? kv('家长授权', '「' + Core.fn.permissionLabel(card.safety_gate || card.permission) + '」需要家庭档案中明确授权后才跟练') : null
      ], 'card--warn'),

      Array.isArray(card.sources) && card.sources.length
        ? section('来源', '本地活动库登记的来源编号', [h('p', { class: 'list__item', text: card.sources.join('、') })])
        : note('这个界面没有附来源编号；正式活动库由本地服务提供，并附权威来源。', 'info')
    ].filter(Boolean);
  }

  function stepModeView(card, level, levelIndex, index) {
    var steps = Array.isArray(level.steps) ? level.steps : [];
    var safeIndex = index >= 0 && index < steps.length ? index : 0;
    var step = steps[safeIndex];
    var elder = state.elder;
    return [
      h('div', { class: 'stepper', 'data-elder': elder ? 'on' : 'off' },
        h('div', { class: 'stepper__top' },
          h('button', { class: 'btn btn--ghost', type: 'button', text: '退出跟练', onclick: function () { go('#/games/' + encodeURIComponent(card.id)); } }),
          h('p', { class: 'stepper__count', text: '第 ' + (safeIndex + 1) + ' / ' + steps.length + ' 步' })),
        h('div', { class: 'stepper__dots', 'aria-hidden': 'true' }, steps.map(function (_, i) {
          return h('span', { class: 'dot' + (i === safeIndex ? ' is-on' : (i < safeIndex ? ' is-done' : '')) });
        })),
        h('h2', { class: 'stepper__title', text: Core.fn.activityTitle(card) + ' · ' + (level.title || '难度 ' + level.level) }),
        h('div', { class: 'stepper__media' }, renderDiagram(step.diagram)),
        h('div', { class: 'stepper__body' },
          h('p', { class: 'stepper__action', text: safeText(step.action) }),
          step.say ? h('div', { class: 'stepper__say' },
            h('p', { class: 'stepper__say-label', text: '你可以这样说' }),
            h('p', { class: 'stepper__say-text', text: safeText(step.say) }),
            btn('读一句', 'ghost', function () { speak(step.say); })) : null,
          step.wait ? h('p', { class: 'stepper__wait', text: '等待：' + safeText(step.wait) }) : null,
          step.observe ? h('p', { class: 'stepper__observe', text: '观察：' + safeText(step.observe) }) : null),
        h('details', { class: 'stepper__reactions' },
          h('summary', { text: '宝宝可能这样反应（点开看）' }),
          h('div', { class: 'list' }, (level.responses || []).map(function (r) {
            return h('div', { class: 'branch' },
              h('p', { class: 'branch__when', text: '如果：' + safeText(r.when) }),
              h('p', { class: 'branch__then', text: '那么：' + safeText(r.then) }));
          }))),
        h('div', { class: 'stepper__foot' },
          h('p', { class: 'stepper__safety', text: '安全：' + safeText(card.safety) }),
          h('p', { class: 'stepper__stop', text: '停止：' + safeText(card.stop) })),
        h('div', { class: 'stepper__nav' },
          btn(safeIndex === 0 ? '已是第一步' : '上一步', 'ghost', function () {
            if (safeIndex === 0) return;
            go('#/games/' + encodeURIComponent(card.id) + '/step/' + (safeIndex - 1));
          }, { disabled: safeIndex === 0 }),
          safeIndex < steps.length - 1
            ? btn('下一步', 'primary', function () { go('#/games/' + encodeURIComponent(card.id) + '/step/' + (safeIndex + 1)); }, { class: 'btn btn--lg' })
            : btn('结束并记录', 'primary', function () { openFeedback(Object.assign({}, card, { level: level })); }, { class: 'btn btn--lg' })))
      ];
  }

  /* ===================================================================== *
   * 10. Feedback sheet (target: under 30 seconds)
   * ===================================================================== */

  function openFeedback(entry) {
    var card = entry;
    var level = entry.level && typeof entry.level === 'object' ? entry.level : (levelList(card)[0] || null);
    var draft = {
      outcome: null,
      behaviors: [],
      help: 'none',
      interest: 'unknown',
      mood: 'unknown',
      retry: 'unknown',
      seconds: '',
      note: '',
      flags: []
    };
    var body = h('div', { class: 'feedback' });

    function paintBody() {
      clear(body);
      appendKids(body, [
        h('p', { class: 'feedback__title', text: Core.fn.activityTitle(card) + (level ? ' · 难度 ' + level.level : '') }),
        h('p', { class: 'feedback__hint', text: '先选结果，其他都可以不填。' }),

        h('fieldset', { class: 'feedback__group' },
          h('legend', { text: '这次结果' }),
          h('div', { class: 'chips chips--big' }, OUTCOMES.map(function (outcome) {
            return chip(outcomeLabel(outcome), draft.outcome === outcome, function () {
              draft.outcome = outcome;
              paintBody();
            }, { 'data-outcome': outcome });
          })),
          draft.outcome ? h('p', { class: 'feedback__hint', text: OUTCOME_HINT[draft.outcome] }) : null),

        level && Array.isArray(level.behaviors) && level.behaviors.length ? h('fieldset', { class: 'feedback__group' },
          h('legend', { text: '看到哪些行为（可多选）' }),
          h('div', { class: 'chips' }, level.behaviors.map(function (b) {
            var on = draft.behaviors.indexOf(b.id) !== -1;
            return chip(b.label || b.id, on, function () {
              if (on) draft.behaviors = draft.behaviors.filter(function (x) { return x !== b.id; });
              else draft.behaviors.push(b.id);
              paintBody();
            });
          }))) : null,

        h('fieldset', { class: 'feedback__group' },
          h('legend', { text: '帮助程度' }),
          h('div', { class: 'chips' }, HELP_LEVELS.map(function (value) {
            return chip(helpLabel(value), draft.help === value, function () { draft.help = value; paintBody(); });
          }))),

        h('fieldset', { class: 'feedback__group' },
          h('legend', { text: '兴趣' }),
          h('div', { class: 'chips' }, INTERESTS.map(function (value) {
            return chip(interestLabel(value), draft.interest === value, function () { draft.interest = value; paintBody(); });
          }))),

        h('fieldset', { class: 'feedback__group' },
          h('legend', { text: '情绪' }),
          h('div', { class: 'chips' }, MOODS.map(function (value) {
            return chip(moodLabel(value), draft.mood === value, function () { draft.mood = value; paintBody(); });
          }))),

        h('fieldset', { class: 'feedback__group' },
          h('legend', { text: '愿意重玩吗' }),
          h('div', { class: 'chips' }, RETRIES.map(function (value) {
            return chip(retryLabel(value), draft.retry === value, function () { draft.retry = value; paintBody(); });
          }))),

        h('label', { class: 'field' },
          h('span', { class: 'field__label', text: '玩了多久（分钟，可选）' }),
          h('input', {
            class: 'input', type: 'number', inputmode: 'numeric', min: '0', max: '60', step: '1',
            value: draft.seconds, placeholder: '例如 4',
            oninput: function (event) { draft.seconds = event.target.value; }
          })),

        h('label', { class: 'field' },
          h('span', { class: 'field__label', text: '想记一句话（可选）' }),
          h('textarea', {
            class: 'input input--area', rows: '2', maxlength: '1000', value: draft.note,
            placeholder: '例如：先示范一次就接上了',
            oninput: function (event) { draft.note = event.target.value; }
          })),

        h('fieldset', { class: 'feedback__group feedback__group--flags' },
          h('legend', { text: '需要留意的情况（不填就不标记）' }),
          h('div', { class: 'chips' }, FLAGS.map(function (flag) {
            var on = draft.flags.indexOf(flag) !== -1;
            return chip(flagLabel(flag), on, function () {
              if (on) draft.flags = draft.flags.filter(function (x) { return x !== flag; });
              else draft.flags.push(flag);
              paintBody();
            });
          })),
          note('标记后系统只会建议记录并咨询专业评估，不做诊断。', 'info'))
      ]);
    }

    paintBody();

    openModal('记录这次互动', [body], [
      h('button', { class: 'btn btn--ghost', type: 'button', text: '取消', onclick: closeModal }),
      h('button', {
        class: 'btn btn--primary', type: 'button', text: '保存记录',
        onclick: function () {
          if (!draft.outcome) { toast('先选一个这次的结果。'); return; }
          var minutes = draft.seconds === '' || draft.seconds === null ? null : Number(draft.seconds);
          var payload = {
            activity_id: card.id,
            activity_version: typeof card.version === 'number' ? card.version : 1,
            level: level && typeof level.level === 'number' ? level.level : 0,
            outcome: draft.outcome,
            behaviors: draft.behaviors,
            help: draft.help,
            interest: draft.interest,
            mood: draft.mood,
            retry: draft.retry,
            seconds: minutes === null || isNaN(minutes) ? null : Math.round(minutes * 60),
            note: draft.note,
            flags: draft.flags
          };
          var check = Core.fn.validateFeedback(payload);
          if (!check.ok) { toast('有内容没有填对：' + check.errors.join('；')); return; }
          request('POST', '/api/feedback', check.payload).then(function (result) {
            state.suggestion = Core.fn.suggestNext(check.payload);
            state.report = null;
            closeModal();
            toast('已记录，大约用了几十秒。');
            return ensureState(true);
          }).then(function () {
            // Return to the agenda so the caregiver sees the record and the
            // next-step suggestion right away.
            go('#/today');
            render();
          }).catch(function (err) { toast(safeText(err.message)); });
        }
      })]);
  }

  /* ===================================================================== *
   * 11. Records
   * ===================================================================== */

  function recordRow(record) {
    var card = findCard(record.activity_id);
    var title = card ? Core.fn.activityTitle(card) : safeText(record.activity_id);
    var behaviors = Core.fn.idList(record.behaviors).map(function (id) {
      var level = card && card.levels ? card.levels[record.level] || card.levels[0] : null;
      if (level && Array.isArray(level.behaviors)) {
        for (var i = 0; i < level.behaviors.length; i += 1) {
          if (level.behaviors[i].id === id) return level.behaviors[i].label || id;
        }
      }
      return id;
    });
    return h('article', { class: 'record' },
      h('div', { class: 'record__head' },
        h('p', { class: 'record__date', text: Core.fn.formatDate(record.date) + ' · ' + safeText(record.caregiver) }),
        outcomeBadge(record.outcome)),
      h('p', { class: 'record__title', text: title + (typeof record.level === 'number' ? ' · 难度 ' + record.level : '') }),
      h('p', { class: 'record__meta', text: '帮助：' + helpLabel(record.help) + ' · 兴趣：' + interestLabel(record.interest) + ' · 情绪：' + moodLabel(record.mood) + ' · 重玩：' + retryLabel(record.retry) }),
      typeof record.seconds === 'number' ? h('p', { class: 'record__meta', text: '持续 ' + Math.round(record.seconds / 60) + ' 分钟' }) : null,
      behaviors.length ? h('p', { class: 'record__behaviors', text: '行为：' + behaviors.join('、') }) : null,
      Core.fn.idList(record.flags).length
        ? h('p', { class: 'record__flags', text: '需留意：' + Core.fn.idList(record.flags).map(flagLabel).join('、') })
        : null,
      record.note ? h('p', { class: 'record__note', text: safeText(record.note) }) : null,
      h('p', { class: 'record__id', text: '记录编号 ' + safeText(record.id) }));
  }

  function recordsView() {
    var records = (state.data && Array.isArray(state.data.feedback)) ? state.data.feedback.slice() : [];
    var list = h('div', { class: 'cards' });

    function filtered() {
      var f = state.filters;
      return records.filter(function (r) {
        if (f.caregiver && r.caregiver !== f.caregiver) return false;
        if (f.activity && r.activity_id !== f.activity) return false;
        if (f.outcome && r.outcome !== f.outcome) return false;
        if (f.days !== 'all') {
          var cutoff = new Date();
          cutoff.setDate(cutoff.getDate() - Number(f.days));
          var day = String(r.date || '');
          if (day && day < cutoff.toISOString().slice(0, 10)) return false;
        }
        return true;
      });
    }

    function paintList() {
      var rows = filtered();
      clear(list);
      if (!rows.length) {
        appendKids(list, [emptyNode('没有符合条件的记录', '调整筛选，或者先去「今天」记录一次互动。', '去今天', function () { go('#/today'); })]);
        return;
      }
      appendKids(list, rows.map(recordRow));
    }

    var caregivers = [];
    var activities = [];
    records.forEach(function (r) {
      if (r.caregiver && caregivers.indexOf(r.caregiver) === -1) caregivers.push(r.caregiver);
      if (r.activity_id && activities.indexOf(r.activity_id) === -1) activities.push(r.activity_id);
    });

    paintList();

    var profile = (state.data && state.data.profile) || {};
    var observations = Array.isArray(profile.observations) ? profile.observations : [];
    var conflicts = Array.isArray(profile.conflicts) ? profile.conflicts : [];

    return [
      noticesBlock(state.data && state.data.notices),
      section('筛选记录', null, [
        h('label', { class: 'field' },
          h('span', { class: 'field__label', text: '时间' }),
          h('select', {
            class: 'input', value: state.filters.days,
            onchange: function (e) { state.filters.days = e.target.value; paintList(); }
          },
            [h('option', { value: '7', text: '近 7 天' }), h('option', { value: '30', text: '近 30 天' }), h('option', { value: 'all', text: '全部' })])),
        h('label', { class: 'field' },
          h('span', { class: 'field__label', text: '照护者' }),
          h('select', {
            class: 'input', value: state.filters.caregiver,
            onchange: function (e) { state.filters.caregiver = e.target.value; paintList(); }
          },
            [h('option', { value: '', text: '全部' })].concat(caregivers.map(function (name) {
              return h('option', { value: name, text: name });
            })))),
        h('label', { class: 'field' },
          h('span', { class: 'field__label', text: '活动' }),
          h('select', {
            class: 'input', value: state.filters.activity,
            onchange: function (e) { state.filters.activity = e.target.value; paintList(); }
          },
            [h('option', { value: '', text: '全部' })].concat(activities.map(function (id) {
              var card = findCard(id);
              return h('option', { value: id, text: card ? Core.fn.activityTitle(card) : id });
            })))),
        h('label', { class: 'field' },
          h('span', { class: 'field__label', text: '结果' }),
          h('select', {
            class: 'input', value: state.filters.outcome,
            onchange: function (e) { state.filters.outcome = e.target.value; paintList(); }
          },
            [h('option', { value: '', text: '全部' })].concat(OUTCOMES.map(function (o) {
              return h('option', { value: o, text: outcomeLabel(o) });
            })))),
        note('没有做、不感兴趣、拒绝、尝试未成功、帮助后完成、自主完成、中途停止，这几种状态互不替换。', 'info')
      ]),
      list,
      observations.length ? section('原始观察', '按你记录的样子保留，可追溯', observations.map(function (obs) {
        return h('div', { class: 'obs' },
          h('p', { class: 'obs__text', text: safeText(obs.text || obs.observation) }),
          h('p', { class: 'obs__meta', text: [Core.fn.formatDate(obs.date), safeText(obs.source), safeText(obs.status)].filter(Boolean).join(' · ') }));
      })) : null,
      conflicts.length ? section('需要核实的矛盾记录', '保留原样，不合并成结论', conflicts.map(function (c) {
        return h('div', { class: 'obs obs--conflict' },
          h('p', { class: 'obs__text', text: safeText(c.text) }),
          h('p', { class: 'obs__meta', text: '矛盾记录 · ' + safeText(c.date || c.id) }));
      }), 'card--warn') : null,
      h('div', { class: 'card__actions' }, btn('去看成长报告', 'primary', function () { go('#/growth'); }))
    ].filter(Boolean);
  }

  /* ===================================================================== *
   * 12. Growth: report, ability tree, plans, backup
   * ===================================================================== */

  function downloadText(filename, text, mime) {
    try {
      var blob = new Blob([text], { type: mime || 'application/json;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var link = h('a', { href: url, download: filename });
      doc.body.appendChild(link);
      link.click();
      doc.body.removeChild(link);
      setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
      toast('已开始下载：' + filename);
    } catch (err) {
      toast('这个浏览器不允许自动下载，请改用复制。');
    }
  }

  function copyText(text) {
    if (global.navigator && global.navigator.clipboard && global.navigator.clipboard.writeText) {
      return global.navigator.clipboard.writeText(text).then(function () {
        toast('已复制到剪贴板。');
      }, function () { fallbackCopy(text); });
    }
    fallbackCopy(text);
    return Promise.resolve();
  }

  function fallbackCopy(text) {
    try {
      var helper = h('textarea', { class: 'copy-helper', value: text, readonly: true });
      doc.body.appendChild(helper);
      helper.select();
      var ok = doc.execCommand('copy');
      doc.body.removeChild(helper);
      toast(ok ? '已复制。' : '请手动选择文字复制。');
    } catch (err) {
      toast('这个浏览器不允许自动复制，请手动选择文字复制。');
    }
  }

  function readFileText(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(apiError('读取文件失败。', 0)); };
      reader.readAsText(file);
    });
  }

  function reportPanel() {
    var days = state.reportDays;
    if (!state.report || state.report.days !== days) {
      request('GET', '/api/report?days=' + days).then(function (payload) {
        state.report = payload;
        state.reportDraft = payload && typeof payload.markdown === 'string' ? payload.markdown : '';
        render();
      }).catch(function (err) { toast(safeText(err.message)); render(); });
      return busyNode('正在生成本地报告…');
    }
    var blocks = Core.fn.reportBlocks(state.report);
    var draft = state.reportDraft;
    return section('成长报告 · 近 ' + days + ' 天', '先预览，再自己删减，然后复制给外部 AI', [
      h('div', { class: 'chips' },
        chip('近 7 天', days === 7, function () { state.reportDays = 7; savePrefs(); state.report = null; render(); }),
        chip('近 30 天', days === 30, function () { state.reportDays = 30; savePrefs(); state.report = null; render(); })),
      blocks.length ? h('div', { class: 'report' }, blocks.map(function (block) {
        return h('div', { class: 'report__block' + (block.alert ? ' report__block--alert' : '') },
          h('h3', { class: 'report__title', text: block.title }),
          h('div', { class: 'list' }, block.items.map(function (item) {
            return h('div', { class: 'report__item' },
              h('p', { class: 'report__text', text: item.text }),
              item.sub ? h('p', { class: 'report__sub', text: item.sub }) : null);
          })),
          block.key === 'proposal' && block.proposal
            ? h('div', { class: 'card__actions' },
              btn('用这个建议生成计划预览', 'primary', function () {
                state.planText = JSON.stringify(block.proposal, null, 2);
                toast('已填入计划 JSON，请到下面「计划」里确认差异。');
                render();
              }))
            : null);
      })) : h('p', { class: 'list__empty', text: '这份报告只有 Markdown 文本，没有结构化摘要。' }),
      h('h3', { class: 'report__title', text: 'Markdown 预览' }),
      h('pre', { class: 'markdown', text: draft }),
      h('label', { class: 'field' },
        h('span', { class: 'field__label', text: '可以编辑后再复制（发给外部 AI 前请自己删减）' }),
        h('textarea', {
          class: 'input input--area', rows: '8', value: draft, spellcheck: 'false',
          oninput: function (event) { state.reportDraft = event.target.value; }
        })),
      h('div', { class: 'card__actions' },
        btn('复制 Markdown', 'primary', function () { copyText(state.reportDraft); }),
        btn('下载 .md', 'ghost', function () { downloadText('littlesteps-report-' + days + 'd-' + new Date().toISOString().slice(0, 10) + '.md', state.reportDraft, 'text/markdown;charset=utf-8'); })),
      note('发送给 ChatGPT 等外部 AI 前，请自行删减；不要在公共渠道粘贴真实儿童信息。本工具不会自动外传任何数据。', 'warn')
    ]);
  }

  function abilityPanel() {
    var tree = state.data && Array.isArray(state.data.ability_tree) ? state.data.ability_tree : [];
    if (!tree.length) return null;
    var rows = Core.fn.abilityRows(tree, state.catalog || []);
    return section('能力记录', '按记录显示状态，不从原文推断', rows.map(function (row) {
      return h('div', { class: 'ability' },
        h('div', { class: 'ability__head' },
          h('p', { class: 'ability__label', text: row.label }),
          badge(row.status, ABILITY_STATUS.indexOf(Core.fn.abilityStatusSlug(row.status)) >= 3 ? 'ok' : 'muted')),
        row.observations.length
          ? h('div', { class: 'list' }, row.observations.map(function (obs) {
            return h('p', { class: 'list__item', text: safeText(obs.text || obs.observation) + (obs.date ? '（' + Core.fn.formatDate(obs.date) + '）' : '') });
          }))
          : h('p', { class: 'list__empty', text: '还没有观察记录。' }),
        row.activities.length
          ? h('p', { class: 'ability__meta' }, '相关活动：',
            row.activities.map(function (act, index) {
              return h('button', {
                class: 'link', type: 'button', text: act.title,
                onclick: function () { go('#/games/' + encodeURIComponent(act.id)); }
              });
            }))
          : null,
        row.evidence_ids.length
          ? h('p', { class: 'ability__meta' }, '依据记录：',
            row.evidence_ids.map(function (id) {
              return h('button', { class: 'link', type: 'button', text: id, onclick: function () { showRecord(id); } });
            }))
          : null);
    }));
  }

  function showRecord(id) {
    var records = (state.data && Array.isArray(state.data.feedback)) ? state.data.feedback : [];
    var found = null;
    records.forEach(function (r) { if (r && r.id === id) found = r; });
    if (!found) {
      openModal('没有找到这条记录', [h('p', { class: 'sheet__text', text: '编号 ' + id + ' 不在当前记录列表里，可能已被删除或在更早的备份中。' })],
        [h('button', { class: 'btn btn--primary', type: 'button', text: '知道了', onclick: closeModal })]);
      return;
    }
    openModal('记录 ' + id, [recordRow(found)],
      [h('button', { class: 'btn btn--primary', type: 'button', text: '关闭', onclick: closeModal })]);
  }

  function planPanel() {
    var plans = state.data && Array.isArray(state.data.plans) ? state.data.plans.slice() : [];
    var active = state.data ? state.data.active_plan : null;
    var body = [];

    body.push(h('div', { class: 'plan-current' },
      h('p', { class: 'plan-current__label', text: '当前生效的计划' }),
      active
        ? h('div', null,
          h('p', { class: 'plan-current__title', text: '版本 ' + safeText(active.version || active.id || '未知') + (active.created_at ? ' · ' + Core.fn.formatDateTime(active.created_at) : '') }),
          h('p', { class: 'plan-current__reason', text: safeText(active.reason || (active.source ? '来源：' + active.source : '')) }),
          h('div', { class: 'list' }, (Array.isArray(active.changes) ? active.changes : []).map(function (c) {
            return h('p', { class: 'list__item', text: '难度 ' + safeText(c.level) + ' · ' + safeText(c.activity_id) + (c.evidence_ids && c.evidence_ids.length ? '（依据 ' + c.evidence_ids.join('、') + '）' : '') });
          })))
        : h('p', { class: 'list__empty', text: '还没有生效的计划，今天会按规则推荐活动。' })));

    if (plans.length > 1) {
      body.push(h('div', { class: 'plan-history' },
        h('p', { class: 'plan-current__label', text: '历史版本（可回滚）' }),
        plans.map(function (plan) {
          var isActive = Boolean(plan.active || (active && plan.id === active.id));
          var verLabel = safeText(plan.version || plan.id || '未知');
          return h('div', { class: 'plan-row' },
            h('div', null,
              h('p', { class: 'plan-row__title', text: '版本 ' + verLabel + (isActive ? ' · 生效中' : '') }),
              h('p', { class: 'plan-row__meta', text: [safeText(plan.reason || plan.source), plan.created_at ? Core.fn.formatDateTime(plan.created_at) : ''].filter(Boolean).join(' · ') })),
            isActive ? null : btn('回滚到这个版本', 'ghost', function () {
              confirmDialog({
                title: '确认回滚计划',
                body: '回滚后今天起按版本 ' + verLabel + ' 推荐活动。历史记录不会被修改。',
                confirmLabel: '回滚',
                onConfirm: function () {
                  request('POST', '/api/plan/rollback', { id: plan.id }).then(function () {
                    state.report = null;
                    toast('已回滚。');
                    return ensureState(true);
                  }).then(function () { render(); }).catch(function (err) { toast(safeText(err.message)); });
                }
              });
            }));
        })));
    }

    body.push(h('div', { class: 'plan-import' },
      h('p', { class: 'plan-current__label', text: '导入外部 AI 生成的计划（JSON）' }),
      h('textarea', {
        class: 'input input--area', rows: '6', spellcheck: 'false', value: state.planText,
        placeholder: '{"schema_version":1,"changes":[{"activity_id":"stacking-cups","level":2,"evidence_ids":["fb-1003"]}]}',
        oninput: function (event) { state.planText = event.target.value; }
      }),
      h('div', { class: 'card__actions' },
        h('label', { class: 'btn btn--ghost btn--file' },
          '选择 .json 文件',
          h('input', {
            class: 'sr-file', type: 'file', accept: '.json,application/json',
            onchange: function (event) {
              var file = event.target.files && event.target.files[0];
              if (!file) return;
              readFileText(file).then(function (text) {
                state.planText = text;
                render();
              }).catch(function (err) { toast(safeText(err.message)); });
            }
          })),
        btn('校验并预览差异', 'primary', function () { previewPlan(); })),
      note('导入的文本只会被当作数据校验，不会被执行。差异预览确认后才生效，生效后仍可回滚。', 'info')));

    return section('计划与调整', '规则负责安全与难度，AI 只给建议', body);
  }

  function previewPlan() {
    var text = state.planText.trim();
    if (!text) { toast('先粘贴或选择计划 JSON。'); return; }
    var check = Core.fn.validatePlanImport(text);
    if (!check.ok) {
      openModal('计划没有通过检查', [
        h('p', { class: 'sheet__text', text: '为了不落入虚构或危险内容，这个计划不会被保存：' }),
        h('div', { class: 'list' }, check.errors.map(function (e) { return h('p', { class: 'list__item', text: e }); }))
      ], [h('button', { class: 'btn btn--primary', type: 'button', text: '知道了', onclick: closeModal })]);
      return;
    }
    if (check.warnings.length) toast('提示：' + check.warnings.join('；'));
    request('POST', '/api/plan/preview', { schema_version: 1, changes: check.plan.changes }).then(function (result) {
      state.preview = result;
      var diff = Array.isArray(result.diff) ? result.diff : [];
      openModal('确认计划变更', [
        h('p', { class: 'sheet__text', text: '下面是与当前生效计划的差异。确认后才写入，之后仍可回滚。' }),
        h('table', { class: 'diff' },
          h('thead', null, h('tr', null,
            h('th', { text: '活动' }), h('th', { text: '当前' }), h('th', { text: '改为' }), h('th', { text: '依据' }))),
          h('tbody', null, diff.length
            ? diff.map(function (row) {
              var change = null;
              (result.changes || []).forEach(function (c) { if (c.activity_id === row.activity_id) change = c; });
              return h('tr', null,
                h('td', { text: row.activity_id }),
                h('td', { text: row.from === null ? '—' : '难度 ' + row.from }),
                h('td', { text: row.to === null ? '移除' : '难度 ' + row.to }),
                h('td', { text: change && change.evidence_ids && change.evidence_ids.length ? change.evidence_ids.join('、') : '无' }));
            })
            : [h('tr', null, h('td', { colspan: '4', text: '没有差异：与当前计划一致。' }))]))
      ], [
        h('button', { class: 'btn btn--ghost', type: 'button', text: '取消', onclick: closeModal }),
        h('button', {
          class: 'btn btn--primary', type: 'button', text: '确认生效',
          onclick: function () {
            request('POST', '/api/plan/apply', { preview_id: result.preview_id }).then(function () {
              closeModal();
              state.planText = '';
              state.preview = null;
              state.report = null;
              toast('计划已生效。');
              return ensureState(true);
            }).then(function () { render(); }).catch(function (err) {
              toast(safeText(err.message));
              openModal('没有生效', [h('p', { class: 'sheet__text', text: safeText(err.message) })], [h('button', { class: 'btn btn--primary', type: 'button', text: '知道了', onclick: closeModal })]);
            });
          }
        })
      ]);
    }).catch(function (err) { toast(safeText(err.message)); });
  }

  function backupPanel() {
    var restoreText = '';
    return section('备份与恢复', '备份文件包含真实儿童信息，只保存在本机', [
      h('div', { class: 'card__actions' },
        btn('下载完整备份（JSON）', 'primary', function () {
          confirmDialog({
            title: '下载完整备份',
            body: '备份文件包含家庭档案、反馈记录和计划版本，属于敏感信息。请保存在本机加密位置，不要上传到公共网盘或发给他人。',
            confirmLabel: '下载',
            onConfirm: function () {
              request('GET', '/api/export').then(function (payload) {
                downloadText('littlesteps-backup-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(payload, null, 2));
              }).catch(function (err) { toast(safeText(err.message)); });
            }
          });
        })),
      h('p', { class: 'plan-current__label', text: '从备份恢复' }),
      h('textarea', {
        class: 'input input--area', rows: '4', spellcheck: 'false', value: restoreText,
        placeholder: '粘贴备份 JSON，或选择下面的文件',
        oninput: function (event) { restoreText = event.target.value; }
      }),
      h('div', { class: 'card__actions' },
        h('label', { class: 'btn btn--ghost btn--file' },
          '选择备份文件',
          h('input', {
            class: 'sr-file', type: 'file', accept: '.json,application/json',
            onchange: function (event) {
              var file = event.target.files && event.target.files[0];
              if (!file) return;
              readFileText(file).then(function (text) { restoreText = text; restoreFromText(text); })
                .catch(function (err) { toast(safeText(err.message)); });
            }
          })),
        btn('恢复', 'danger', function () {
          if (!restoreText.trim()) { toast('先粘贴或选择备份文件。'); return; }
          restoreFromText(restoreText);
        })),
      note('恢复会覆盖当前档案。建议先下载一份备份再恢复。', 'warn')
    ]);
  }

  function restoreFromText(text) {
    var parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      toast('不是合法的 JSON，无法恢复。');
      return;
    }
    if (!Core.fn.isPlainObject(parsed)) { toast('备份必须是 JSON 对象。'); return; }
    confirmDialog({
      title: '确认恢复备份',
      body: '恢复会用备份里的档案、记录和计划版本覆盖当前数据。此操作不可撤销，建议先下载当前备份。',
      confirmLabel: '确认恢复',
      danger: true,
      onConfirm: function () {
        request('POST', '/api/restore', { backup: parsed }).then(function () {
          toast('恢复完成。');
          state.report = null;
          return ensureState(true);
        }).then(function () { render(); }).catch(function (err) { toast(safeText(err.message)); });
      }
    });
  }

  function growthView() {
    return [
      reportPanel(),
      abilityPanel(),
      planPanel(),
      backupPanel(),
      section('给外部 AI 的提示词', '复制后自行删减', [
        h('p', { class: 'list__item', text: '你是家庭早教助手。请只依据下面提供的记录给建议，不要编造没有出现的的行为，不要计算发育商或诊断，遇到能力倒退、对声音反应不足、异常运动、承重异常，请建议尽快咨询专业评估。' }),
        h('div', { class: 'card__actions' },
          btn('复制提示词', 'ghost', function () {
            copyText('你是家庭早教助手。请只依据我提供的记录给建议：\n' + (state.reportDraft || '') + '\n要求：不编造记录里没有的行为；不算发育商、不诊断；涉及能力倒退、声音反应、异常运动、承重，建议尽快专业评估；输出「今天可以试的一步」。');
          }))
      ])
    ].filter(Boolean);
  }

  /* ===================================================================== *
   * 13. Family: login/logout, profile, import, inventory, safeguards
   * ===================================================================== */

  function loginView() {
    var nameInput = h('input', { class: 'input', type: 'text', name: 'name', autocomplete: 'username', maxlength: '60', placeholder: '家庭成员名称' });
    var passInput = h('input', { class: 'input', type: 'password', name: 'password', autocomplete: 'current-password', maxlength: '200', placeholder: '密码' });
    var error = h('p', { class: 'form-error', hidden: true });
    var submit = function () {
      var name = nameInput.value.trim();
      var password = passInput.value;
      if (!name || !password) { error.hidden = false; error.textContent = '请填写名称和密码。'; return; }
      error.hidden = true;
      request('POST', '/api/login', { name: name, password: password }).then(function (payload) {
        state.session = payload;
        state.csrf = payload && payload.csrf ? payload.csrf : null;
        state.connected = true;
        toast('已进入。');
        render();
      }).catch(function (err) {
        error.hidden = false;
        error.textContent = err.status === 401 ? '名称或密码不正确。' : safeText(err.message);
      });
    };
    return [
      section(null, null, [
        h('h2', { class: 'card__title', text: '进入小小成长' }),
        h('p', { class: 'card__body', text: '数据只保存在你自己的电脑上。首次使用请先在「家庭」里完成初始化问卷，或导入本地 JSON 档案。' }),
        h('form', {
          class: 'form', novalidate: true,
          onsubmit: function (event) { event.preventDefault(); submit(); }
        },
          h('label', { class: 'field' },
            h('span', { class: 'field__label', text: '名称' }), nameInput),
          h('label', { class: 'field' },
            h('span', { class: 'field__label', text: '密码' }), passInput),
          error,
          h('button', { class: 'btn btn--primary btn--lg', type: 'submit', text: '进入' })),
        note('如果本地服务没有启动，页面会显示连接提示和启动说明；这个页面不会连接任何外部服务器。', 'info')
      ])
    ];
  }

  function connectErrorNode() {
    return section(null, null, [
      h('h2', { class: 'card__title', text: '没有连接到本地服务' }),
      h('p', { class: 'card__body', text: safeText(state.bootError || '请在本机启动 LittleSteps 服务，然后用它给出的地址（例如 http://127.0.0.1:8421）打开页面。这个页面只连接你自己电脑上的服务，不会访问任何外部服务器。') }),
      h('div', { class: 'card__actions' },
        btn('重试连接', 'primary', function () { state.bootError = null; render(); })),
      note('界面里没有内置示例数据：活动、档案和记录都来自本地服务，避免演示数据和真实家庭数据混在一起。', 'info'),
      note('如果这是你自己的 Mac 且服务已在运行，请检查地址和端口是否一致，或重启浏览器后重试。', 'info')
    ]);
  }

  function memberCard() {
    var member = state.data ? state.data.member : (state.session ? state.session.member : null);
    return section('家庭成员', null, [
      h('div', { class: 'member' },
        h('div', null,
          h('p', { class: 'member__name', text: member && member.name ? member.name : '未登录' }),
          h('p', { class: 'member__role', text: member && member.role ? '角色：' + member.role : '' })),
        btn('退出登录', 'ghost', logout)),
      h('label', { class: 'switch' },
        h('input', {
          type: 'checkbox', checked: state.elder,
          onchange: function (event) { state.elder = event.target.checked; savePrefs(); render(); }
        }),
        h('span', { class: 'switch__label', text: '老人简化模式（更大字、更大按钮、更短说明）' })),
      note('「轻量模式」和「老人简化」可以一起用：一个减少活动数量，一个放大界面。', 'info')
    ]);
  }

  function chipEditor(labelText, values, placeholder) {
    var box = h('div', { class: 'chips' });
    var input = h('input', { class: 'input', type: 'text', maxlength: '40', placeholder: placeholder || '输入后按回车' });
    function paint() {
      clear(box);
      appendKids(box, values.map(function (value, index) {
        return h('span', { class: 'chip chip--removable' }, value,
          h('button', {
            class: 'chip__x', type: 'button', 'aria-label': '删除 ' + value,
            onclick: function () { values.splice(index, 1); paint(); }
          }, '×'));
      }));
      if (!values.length) appendKids(box, [h('span', { class: 'chips__empty', text: '还没有内容，留空表示未知' })]);
    }
    input.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      var value = input.value.trim();
      if (!value) return;
      if (values.indexOf(value) === -1) values.push(value);
      input.value = '';
      paint();
    });
    paint();
    return h('div', { class: 'field' },
      h('span', { class: 'field__label', text: labelText }),
      box, input);
  }

  var MANUAL_ABILITIES = [
    { id: 'sit_upright', label: '独坐' },
    { id: 'crawl', label: '爬行' },
    { id: 'pull_to_stand', label: '自主扶站' }
  ];

  function formatDraftTextValue(value) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    if (isPlainObject(value) || Array.isArray(value)) {
      try { return JSON.stringify(value); } catch (_e) { return ''; }
    }
    return '';
  }

  /* The profile draft lives in module state so unsaved edits survive the
   * re-renders caused by the permission chips, ability selects and chip
   * editors; it is rebuilt only when the loaded profile changes. */
  function buildProfileDraft(profile) {
    var src = isPlainObject(profile) ? profile : {};
    var rawStructured = {};
    var initialText = {};
    PROFILE_TEXT_FIELDS.forEach(function (field) {
      if (isPlainObject(src[field]) || Array.isArray(src[field])) {
        rawStructured[field] = src[field];
      }
      initialText[field] = formatDraftTextValue(src[field]);
    });
    var abilitiesDraft = {};
    if (isPlainObject(src.abilities)) {
      Object.keys(src.abilities).forEach(function (key) {
        var slug = abilityStatusSlug(src.abilities[key]);
        if (slug) abilitiesDraft[key] = slug;
      });
    }
    var draft = {
      birth_date: src.birth_date || '',
      caregivers: initialText.caregivers,
      routine: initialText.routine,
      naps: initialText.naps,
      outdoor: initialText.outdoor,
      screen: initialText.screen,
      self_care: initialText.self_care,
      languages: initialText.languages,
      health: initialText.health,
      feeding_safety: initialText.feeding_safety,
      assessment_status: initialText.assessment_status,
      mode_minutes: {},
      interests: Core.fn.stringList(src.interests).slice(),
      toys: Core.fn.stringList(src.toys).slice(),
      books: Core.fn.stringList(src.books).slice(),
      health_flags: Core.fn.stringList(src.health_flags).slice(),
      permissions: {},
      abilities: abilitiesDraft,
      _rawStructured: rawStructured,
      _initialText: initialText
    };
    MODES.forEach(function (mode) {
      draft.mode_minutes[mode.id] = Core.fn.modeMinutesValue(src, mode.id);
    });
    PERMISSION_KEYS.forEach(function (key) {
      draft.permissions[key] = Core.fn.permissionState(src.permissions, key);
    });
    return draft;
  }

  function profileDraft() {
    if (!state.profileDraft || state.profileDraftSource !== state.data) {
      state.profileDraft = buildProfileDraft((state.data && state.data.profile) || {});
      state.profileDraftSource = state.data;
    }
    return state.profileDraft;
  }

  function familyView() {
    var draft = profileDraft();

    var formError = h('p', { class: 'form-error', hidden: true });

    function submitProfile() {
      var payload = Core.fn.profileSubmitPayload(draft);
      var check = Core.fn.validateProfileImport(payload);
      if (!check.ok) {
        formError.hidden = false;
        formError.textContent = '有内容没有填对：' + check.errors.join('；');
        return;
      }
      formError.hidden = true;
      request('POST', '/api/profile', check.profile).then(function () {
        toast('家庭档案已保存。');
        state.report = null;
        state.profileDraft = null;
        state.profileDraftSource = null;
        return ensureState(true);
      }).then(function () { render(); }).catch(function (err) {
        formError.hidden = false;
        formError.textContent = safeText(err.message);
      });
    }

    var form = h('form', {
      class: 'form', novalidate: true,
      onsubmit: function (event) { event.preventDefault(); submitProfile(); }
    });

    appendKids(form, [
      section('出生日期', '用来计算实时月龄；未知就留空', [
        h('label', { class: 'field' },
          h('span', { class: 'field__label', text: '出生日期' }),
          h('input', {
            class: 'input', type: 'date', value: draft.birth_date, max: '2100-12-31',
            oninput: function (event) { draft.birth_date = event.target.value; }
          })),
        h('p', { class: 'field__hint', text: '当前月龄：' + (Core.fn.computeAgeMonths(draft.birth_date, new Date()) ? Core.fn.computeAgeMonths(draft.birth_date, new Date()).text : '未知') })
      ]),
      section('照护者与时间', null, [
        h('label', { class: 'field' },
          h('span', { class: 'field__label', text: '照护者（例如：妈妈晚间、外婆白天）' }),
          h('input', { class: 'input', type: 'text', maxlength: '200', value: draft.caregivers, oninput: function (e) { draft.caregivers = e.target.value; } })),
        h('div', { class: 'grid' }, MODES.map(function (mode) {
          return h('label', { class: 'field' },
            h('span', { class: 'field__label', text: mode.label + '（分钟）' }),
            h('input', {
              class: 'input', type: 'number', inputmode: 'numeric', min: '0', max: '180', step: '5',
              value: draft.mode_minutes[mode.id], placeholder: '未知',
              oninput: function (e) { draft.mode_minutes[mode.id] = e.target.value; }
            }));
        }))
      ]),
      section('作息与生活', '未知就留空，不推断', [
        h('label', { class: 'field' }, h('span', { class: 'field__label', text: '日常作息' }), h('textarea', { class: 'input input--area', rows: '2', maxlength: '500', value: draft.routine, oninput: function (e) { draft.routine = e.target.value; } })),
        h('label', { class: 'field' }, h('span', { class: 'field__label', text: '午睡' }), h('textarea', { class: 'input input--area', rows: '2', maxlength: '300', value: draft.naps, oninput: function (e) { draft.naps = e.target.value; } })),
        h('label', { class: 'field' }, h('span', { class: 'field__label', text: '户外' }), h('textarea', { class: 'input input--area', rows: '2', maxlength: '300', value: draft.outdoor, oninput: function (e) { draft.outdoor = e.target.value; } })),
        h('label', { class: 'field' }, h('span', { class: 'field__label', text: '屏幕' }), h('textarea', { class: 'input input--area', rows: '2', maxlength: '300', value: draft.screen, oninput: function (e) { draft.screen = e.target.value; } })),
        h('label', { class: 'field' }, h('span', { class: 'field__label', text: '生活自理' }), h('textarea', { class: 'input input--area', rows: '2', maxlength: '500', value: draft.self_care, oninput: function (e) { draft.self_care = e.target.value; } })),
        h('label', { class: 'field' }, h('span', { class: 'field__label', text: '语言目标（中英文安排）' }), h('textarea', { class: 'input input--area', rows: '2', maxlength: '300', value: draft.languages, oninput: function (e) { draft.languages = e.target.value; } }))
      ]),
      section('兴趣与物品', '活动会优先用家里已有的东西', [
        chipEditor('兴趣', draft.interests, '例如：球、杯子、翻书'),
        chipEditor('已有玩具', draft.toys, '例如：叠叠杯、软球'),
        chipEditor('已有绘本', draft.books, '例如：蹦！、抱抱')
      ]),
      section('家长授权（默认未知＝不开启）', '涉及站立、进食、喝水的活动需要你在这里明确同意', PERMISSION_KEYS.map(function (key) {
        var current = draft.permissions[key];
        return h('div', { class: 'permission' },
          h('p', { class: 'permission__label', text: Core.fn.permissionLabel(key) }),
          h('div', { class: 'chips' },
            chip('保持未知', current === 'unknown', function () { draft.permissions[key] = 'unknown'; render(); }, { 'data-permission': key }),
            chip('同意', current === 'granted', function () { draft.permissions[key] = 'granted'; render(); }, { 'data-permission': key }),
            chip('暂不', current === 'denied', function () { draft.permissions[key] = 'denied'; render(); }, { 'data-permission': key })),
          h('p', { class: 'permission__help', text: PERMISSION_HELP[key] }));
      })),
      section('手动填写能力状态', '可选；只记录你确定看到的', MANUAL_ABILITIES.map(function (item) {
        var savedEntry = Core.fn.abilityEntry(state.data && state.data.profile, item.id);
        var savedSlug = Core.fn.abilityStatusSlug(savedEntry);
        var draftVal = draft.abilities && Object.prototype.hasOwnProperty.call(draft.abilities, item.id)
          ? draft.abilities[item.id]
          : savedSlug;
        var currentSlug = Core.fn.abilityStatusSlug(draftVal) || 'unknown';
        return h('div', { class: 'ability-edit' },
          h('label', { class: 'field' },
            h('span', { class: 'field__label', text: item.label + '（' + item.id + '）' }),
            h('select', {
              class: 'input', value: currentSlug,
              onchange: function (event) {
                var value = event.target.value;
                if (value === 'unknown') {
                  if (savedSlug) draft.abilities[item.id] = null;
                  else delete draft.abilities[item.id];
                } else {
                  draft.abilities[item.id] = value;
                }
                render();
              }
            }, Core.fn.manualAbilityOptions().map(function (option) {
              return h('option', { value: option.value, text: option.label, selected: currentSlug === option.value });
            }))),
          h('p', { class: 'field__hint', text: '本地记录：' + (savedSlug ? Core.fn.abilityStatusLabel(savedSlug) : '未知') }));
      })),
      section('健康与进食安全', '按原文记录，本工具不做医学解读', [
        h('label', { class: 'field' }, h('span', { class: 'field__label', text: '健康注意事项（原文）' }), h('textarea', { class: 'input input--area', rows: '3', maxlength: '1000', value: draft.health, oninput: function (e) { draft.health = e.target.value; } })),
        h('label', { class: 'field' }, h('span', { class: 'field__label', text: '进食安全' }), h('textarea', { class: 'input input--area', rows: '3', maxlength: '1000', value: draft.feeding_safety, oninput: function (e) { draft.feeding_safety = e.target.value; } })),
        h('label', { class: 'field' }, h('span', { class: 'field__label', text: '发育评估状态' }), h('input', { class: 'input', type: 'text', maxlength: '200', value: draft.assessment_status, oninput: function (e) { draft.assessment_status = e.target.value; } })),
        healthFlagsPanel((state.data && state.data.profile) || {}, draft)
      ]),
      h('div', { class: 'card__actions' },
        h('button', { class: 'btn btn--primary btn--lg', type: 'submit', text: '保存家庭档案' }),
        formError)
    ]);

    return [
      memberCard(),
      form,
      importPanel(),
      inventoryPanel(),
      safeguardsPanel()
    ].filter(Boolean);
  }

  function healthFlagsPanel(profile, draft) {
    var options = state.data && Array.isArray(state.data.health_flag_options) ? state.data.health_flag_options.slice() : [];
    var body = [];
    if (options.length) {
      body.push(h('p', { class: 'field__hint', text: '这些是本地服务提供的结构化选项，勾选后才会记录。' }));
      body.push(h('div', { class: 'chips' }, options.map(function (option) {
        var on = draft.health_flags.indexOf(option) !== -1;
        return chip(option, on, function () {
          if (on) draft.health_flags = draft.health_flags.filter(function (x) { return x !== option; });
          else draft.health_flags.push(option);
          render();
        });
      })));
    } else {
      body.push(h('p', { class: 'field__hint', text: '本地服务没有提供结构化症状选项，因此这里只显示已经记录下来的条目；系统不会从健康原文里推断症状。' }));
      body.push(h('div', { class: 'chips' }, draft.health_flags.length
        ? draft.health_flags.map(function (flag, index) {
          return h('span', { class: 'chip chip--removable' }, flag,
            h('button', { class: 'chip__x', type: 'button', 'aria-label': '删除 ' + flag, onclick: function () { draft.health_flags.splice(index, 1); render(); } }, '×'));
        })
        : [h('span', { class: 'chips__empty', text: '没有记录' })]));
    }
    return h('div', { class: 'field' },
      h('span', { class: 'field__label', text: '结构化健康提示（可选）' }, body));
  }

  function importPanel() {
    var text = '';
    var result = h('p', { class: 'field__hint' });
    var area = h('textarea', {
      class: 'input input--area', rows: '5', spellcheck: 'false',
      placeholder: '粘贴本地 JSON 档案，或选择下面的文件',
      oninput: function (event) { text = event.target.value; }
    });
    return section('导入本地 JSON 档案', '按原样发送，未知字段和原始来源由本地服务保留', [
      area,
      h('div', { class: 'card__actions' },
        h('label', { class: 'btn btn--ghost btn--file' },
          '选择 .json 文件',
          h('input', {
            class: 'sr-file', type: 'file', accept: '.json,application/json',
            onchange: function (event) {
              var file = event.target.files && event.target.files[0];
              if (!file) return;
              readFileText(file).then(function (content) {
                text = content;
                area.value = content;
                result.textContent = '已读入文件，请先校验再导入。';
                result.className = 'field__hint';
              }).catch(function (err) { toast(safeText(err.message)); });
            }
          })),
        btn('校验', 'ghost', function () {
          var shape = Core.fn.checkImportShape(text);
          if (!shape.ok) {
            result.textContent = '校验没有通过：' + shape.errors.join('；');
            result.className = 'field__hint field__hint--error';
            return;
          }
          var keys = Object.keys(shape.value);
          result.textContent = '校验通过：' + keys.length + ' 个顶层字段（' + keys.slice(0, 8).join('、') + (keys.length > 8 ? ' 等' : '') + '）。将按原样发送。';
          result.className = 'field__hint';
        }),
        btn('导入', 'danger', function () {
          var shape = Core.fn.checkImportShape(text);
          if (!shape.ok) {
            result.textContent = '校验没有通过：' + shape.errors.join('；');
            result.className = 'field__hint field__hint--error';
            return;
          }
          confirmDialog({
            title: '确认导入档案',
            body: '导入会用文件里的档案覆盖当前家庭档案，未识别的字段会原样交给本地服务保留。建议先下载一份备份。',
            confirmLabel: '导入',
            danger: true,
            onConfirm: function () {
              request('POST', '/api/profile/import', { raw: shape.value }).then(function () {
                toast('档案已导入。');
                state.report = null;
                return ensureState(true);
              }).then(function () { render(); }).catch(function (err) { toast(safeText(err.message)); });
            }
          });
        })),
      result,
      note('界面只检查是不是一个非空的 JSON 对象和大小，不修改、不删除任何字段；导入的内容只作为数据处理，不会被执行。', 'info')
    ]);
  }

  function inventoryPanel() {
    var profile = (state.data && state.data.profile) || {};
    var toys = Core.fn.stringList(profile.toys);
    var books = Core.fn.stringList(profile.books);
    var interests = Core.fn.stringList(profile.interests);
    var missing = [];
    (state.catalog || []).forEach(function (card) {
      Core.fn.stringList(card.materials).forEach(function (material) {
        if (material.indexOf('不需要') === 0 || material === '家里已有物品' || material === '家里常见物品 3 件') return;
        if (toys.indexOf(material) === -1 && books.indexOf(material) === -1 && missing.indexOf(material) === -1) missing.push(material);
      });
    });
    return section('玩具与绘本清单', '以家庭档案为唯一来源', [
      h('div', { class: 'inv' },
        h('div', null, h('p', { class: 'inv__label', text: '已有玩具（' + toys.length + '）' }), h('p', { class: 'inv__value', text: toys.length ? toys.join('、') : '还没有录入' })),
        h('div', null, h('p', { class: 'inv__label', text: '已有绘本（' + books.length + '）' }), h('p', { class: 'inv__value', text: books.length ? books.join('、') : '还没有录入' })),
        h('div', null, h('p', { class: 'inv__label', text: '兴趣（' + interests.length + '）' }), h('p', { class: 'inv__value', text: interests.length ? interests.join('、') : '还没有录入' }))),
      missing.length
        ? h('div', null,
          h('p', { class: 'inv__label', text: '活动提到、档案里还没有的物品' }),
          h('p', { class: 'inv__value', text: missing.join('、') }),
          note('这些只是活动用到的材料，不是采购建议；多数可以用家里的安全物品替代。', 'info'))
        : null,
      note('图片和采购分类为后续功能；当前只登记名称、类别和关联活动。', 'info')
    ]);
  }

  function safeguardsPanel() {
    return section('隐私与设备安全', '请和家人一起读一遍', [
      h('div', { class: 'list' },
        h('p', { class: 'list__item', text: '数据只保存在这台设备上，由本机服务管理；页面不会连接外部服务器，也不会上传任何资料。' }),
        h('p', { class: 'list__item', text: '建议开启整机加密（Mac 用 FileVault，Windows 用 BitLocker），并设置登录密码和自动锁屏。' }),
        h('p', { class: 'list__item', text: '备份文件包含真实儿童信息，只保存在本机加密位置；不要上传公共网盘、不要发给他人、不要提交到 Git 或 issue。' }),
        h('p', { class: 'list__item', text: '局域网访问需要登录和 CSRF 校验；未授权设备无法读取档案。' }),
        h('p', { class: 'list__item', text: '如果要发外部 AI，请先预览并自行删减；本工具不会自动外传，也不会记录密钥。' }),
        h('p', { class: 'list__item', text: '家庭早教不是医学诊断、治疗、康复或筛查的替代品；有发育疑虑请及时专业评估，不要等训练结束。' }))
    ], 'card--warn');
  }

  /* ===================================================================== *
   * 14. Boot
   * ===================================================================== */

  function registerServiceWorker() {
    if (!global.navigator || !global.navigator.serviceWorker) return;
    if (String(global.location.protocol).indexOf('http') !== 0) return;
    global.navigator.serviceWorker.register('./sw.js').catch(function () { /* offline-first is optional */ });
  }

  function boot() {
    captureEls();
    loadPrefs();

    if (speechSupported()) {
      refreshVoices();
      if (typeof global.speechSynthesis.addEventListener === 'function') {
        global.speechSynthesis.addEventListener('voiceschanged', refreshVoices);
      } else {
        global.speechSynthesis.onvoiceschanged = refreshVoices;
      }
    }

    global.addEventListener('online', function () {
      updateOffline();
      // A logout that failed while offline is retried as soon as we are back.
      if (logoutState.error) { attemptLogout(); return; }
      render();
    });
    global.addEventListener('offline', updateOffline);
    global.addEventListener('hashchange', render);
    if (els.offline && doc.getElementById('offline-retry')) {
      doc.getElementById('offline-retry').addEventListener('click', function () { global.location.reload(); });
    }

    registerServiceWorker();
    render();

    request('GET', '/api/session').then(function (payload) {
      state.connected = true;
      state.bootError = null;
      state.session = payload || { authenticated: false };
      state.csrf = state.session && state.session.csrf ? state.session.csrf : null;
      render();
    }).catch(function (err) {
      if (err.status === 401) {
        state.connected = true;
        state.session = { authenticated: false };
        state.csrf = null;
      } else if (err.status === 0 || err.status >= 500 || err.status === 404) {
        state.connected = false;
        state.session = null;
        state.csrf = null;
      } else {
        state.connected = true;
        state.bootError = err.message;
      }
      render();
    });
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();

})(typeof globalThis !== 'undefined' ? globalThis : this);
