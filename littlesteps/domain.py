"""Deterministic eligibility, recommendations, and constrained plan exchange."""

from datetime import date, datetime, timedelta
import re

from .catalog import load_catalog
from .profile import MODES, age_months, normalize_profile, parse_date, validate_backup_profile


OUTCOMES = {
    "skipped": "没做", "not_interested": "不感兴趣", "refused": "拒绝",
    "attempted": "尝试未成功", "helped": "帮助后完成", "independent": "自主完成",
    "stopped": "中途停止",
}
CHOICES = {
    "help": ("none", "verbal", "gesture", "physical"),
    "interest": ("unknown", "low", "medium", "high"),
    "mood": ("unknown", "calm", "happy", "tired", "upset"),
    "retry": ("unknown", "yes", "no"),
}
ATTEMPTED = {"attempted", "helped", "independent"}
REFERRALS = {
    "regression": "如果注意到已经会的能力不再出现，请尽快与儿科或儿童保健医生联系，说明原来会做什么、从何时开始变化。游戏记录不能代替就医评估。",
    "sound_response": "如果对声音的反应持续不足，请及时咨询儿科或儿童保健医生，了解是否需要听力评估。",
    "unusual_movement": "观察到异常动作，请暂停相关活动并及时咨询儿科或儿童保健医生，描述动作和出现情境。",
    "weight_bearing": "注意到明显不对称或承重异常时，停止扶站及承重活动，并及时咨询医生。",
    "other_concern": "如果有发育方面的担心，请及时向儿童保健医生描述具体观察和发生的情境。",
    "feeding_safety": "先按孩子平常安全的方式照护，暂停新的进食和饮水练习。如反复呛咳、吞咽困难或有过敏疑虑，及时咨询已有照护团队。",
}
GATE_FLAGS = {
    "standing": {"regression", "unusual_movement", "weight_bearing"},
    "feeding": {"regression", "feeding_safety"},
    "drinking": {"regression", "feeding_safety"},
}
ABILITIES = {
    "explore": "主动探索", "social": "社交互动", "imitate": "模仿", "joint_attention": "共同注意",
    "understand": "语言理解", "express": "语言表达", "crawl": "有目的地爬行", "sit_upright": "稳定坐直",
    "sit_with_support": "有支撑时舒服地坐稳", "walk_independent": "已能自己走",
    "pull_to_stand": "自行扶站", "fine_motor": "精细动作", "solve": "探索与解决问题",
    "self_care": "生活自理", "adapt": "情绪适应", "english": "多语言互动",
}
ENGLISH = (
    {"scene": "坐着来回滚球", "en": "Roll the ball.", "zh": "滚球。", "action": "家长把大号软球轻轻滚过去。",
     "response": "看球、碰球、笑或滚回都可以。", "no_response": "说一句就等，宝宝愿意时再玩。"},
    {"scene": "找到玩具", "en": "There it is!", "zh": "找到啦！", "action": "家长拿起宝宝正在看的大玩具，轻声说一句。",
     "response": "观察宝宝是否看向玩具或伸手。", "no_response": "用家里最熟悉的语言继续描述宝宝的兴趣。"},
    {"scene": "家人回到家", "en": "Mommy is home!", "zh": "妈妈回家了！", "action": "面对宝宝舒适地挥手，或按实际照护者换一个称呼。",
     "response": "微笑、动作和发声都是互动。", "no_response": "用熟悉的语言打招呼，跟着宝宝的注意力走。"},
    {"scene": "共同翻看图画", "en": "I see a dog.", "zh": "我看见一只狗。", "action": "成人指宝宝已经在看的图片，轻声说一句。",
     "response": "宝宝看图、摸页或发声都可回应。", "no_response": "继续安静看图或换到宝宝在看的图片。"},
)


def _recent(records, days, today):
    since = (today - timedelta(days=days - 1)).isoformat()
    until = today.isoformat()
    return sorted(
        (r for r in records if since <= r.get("date", "") <= until),
        key=lambda r: (r["date"], r.get("created_at", "")),
    )


def _flags(profile, records):
    flags = set(profile.get("health_flags") or [])
    for record in records:
        flags.update(record.get("flags") or [])
    return flags


def _prerequisites(profile, keys):
    abilities = profile.get("abilities") or {}
    conflicts = {
        item.get("ability_id") for item in (profile.get("conflicts") or [])
        if isinstance(item, dict) and isinstance(item.get("ability_id"), str)
    }
    confirmed = {key for key, status in abilities.items() if status in {"independent", "stable"} and key not in conflicts}
    if "sit_upright" in confirmed and "sit_with_support" not in conflicts:
        confirmed.add("sit_with_support")
    if confirmed & {"crawl", "pull_to_stand"} and "crawl_or_pull_to_stand" not in conflicts:
        confirmed.add("crawl_or_pull_to_stand")
    return all(key in confirmed for key in keys)


def _levels(card, profile, today, flags):
    age = age_months(profile, today)
    if age is None or not card["min_months"] <= age <= card["max_months"]:
        return []
    gate = card["safety_gate"]
    if gate and ((profile.get("permissions") or {}).get(gate) is not True or flags & GATE_FLAGS[gate]):
        return []
    if not _prerequisites(profile, card["requires"]):
        return []
    return [
        level for level in card["levels"]
        if level.get("min_months", card["min_months"]) <= age <= level.get("max_months", card["max_months"])
        and _prerequisites(profile, level["requires"])
    ]


def _lookup(card_id):
    return next((card for card in load_catalog() if card["id"] == card_id), None)


def _strings(items, maximum):
    if not isinstance(items, list) or len(items) > maximum:
        raise ValueError("选项列表格式无效。")
    if any(not isinstance(item, str) or not item or len(item) > 128 for item in items) or len(set(items)) != len(items):
        raise ValueError("选项为空、重复或格式无效。")
    return items[:]


FEEDBACK_FIELDS = {"activity_id", "activity_version", "level", "outcome", "behaviors", "seconds", "note", "flags"} | CHOICES.keys()
HISTORY_FIELDS = {"id", "date", "created_at", "caregiver", "member_id"}


def validate_feedback(payload, profile, *, day=None, history=()):
    if not isinstance(payload, dict) or set(payload) - FEEDBACK_FIELDS:
        raise ValueError("反馈包含未知的字段。")
    today = day or date.today()
    card = _lookup(payload.get("activity_id"))
    if card is None or type(payload.get("activity_version")) is not int or card["version"] != payload["activity_version"]:
        raise ValueError("活动版本已变更，请刷新活动。")
    number = payload.get("level")
    levels = _levels(card, profile or {}, today, _flags(profile or {}, history))
    level = next((level for level in levels if level["level"] == number), None)
    if type(number) is not int or level is None:
        raise ValueError("此玩法目前不可用，请从今天的活动重新选择。")
    return _feedback_values(payload, level)


def _feedback_values(payload, level):
    outcome = payload.get("outcome")
    if not isinstance(outcome, str) or outcome not in OUTCOMES:
        raise ValueError("请选择发生了什么。")
    behaviors = _strings(payload.get("behaviors", []), 24)
    flags = _strings(payload.get("flags", []), len(REFERRALS))
    if (level is not None and set(behaviors) - {b["id"] for b in level["behaviors"]}) or set(flags) - REFERRALS.keys():
        raise ValueError("反馈包含当前活动未定义的选项。")
    if payload["activity_id"] in {"open-cup", "self-feeding"} and "cough_or_gag" in behaviors and "feeding_safety" not in flags:
        flags.append("feeding_safety")
    fields = {key: payload.get(key, values[0]) for key, values in CHOICES.items()}
    if any(value not in CHOICES[key] for key, value in fields.items()):
        raise ValueError("反馈选项无效。")
    if outcome == "independent" and fields["help"] != "none":
        raise ValueError("有帮助的完成应记录为“帮助后完成”。")
    if outcome == "helped" and fields["help"] == "none":
        raise ValueError("请选择提供的帮助类型。")
    if outcome == "skipped" and behaviors:
        raise ValueError("没做的活动不能记录活动中的行为。")
    seconds, note = payload.get("seconds"), payload.get("note", "")
    if seconds is not None and (type(seconds) is not int or not 0 <= seconds <= 3600):
        raise ValueError("活动时长应在一小时以内。")
    if not isinstance(note, str) or len(note) > 1000:
        raise ValueError("备注最多 1000 字。")
    return {
        "activity_id": payload["activity_id"], "activity_version": payload["activity_version"], "level": payload["level"],
        "outcome": outcome, "behaviors": behaviors, "flags": flags, "seconds": seconds, "note": note.strip(), **fields,
    }


def validate_historical_feedback(payload):
    if not isinstance(payload, dict) or not HISTORY_FIELDS <= payload.keys() or set(payload) - (FEEDBACK_FIELDS | HISTORY_FIELDS):
        raise ValueError("备份中的反馈字段无效。")
    for key in ("id", "member_id"):
        if not isinstance(payload[key], str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", payload[key]):
            raise ValueError("备份中有无效的记录标识。")
    caregiver = payload["caregiver"]
    if not isinstance(caregiver, str) or not 1 <= len(caregiver) <= 160:
        raise ValueError("备份中的照护者格式无效。")
    parse_date(payload["date"])
    stamp = payload["created_at"]
    try:
        if not isinstance(stamp, str) or datetime.fromisoformat(stamp).tzinfo is None:
            raise ValueError
    except ValueError as error:
        raise ValueError("备份中的记录时间应包含时区。") from error
    card = _lookup(payload.get("activity_id"))
    version, number = payload.get("activity_version"), payload.get("level")
    if card is None or type(version) is not int or not 1 <= version <= card["version"] or type(number) is not int or not 0 <= number <= 20:
        raise ValueError("备份中的反馈引用未知的活动版本。")
    level = next((level for level in card["levels"] if level["level"] == number), None) if version == card["version"] else None
    if version == card["version"] and level is None:
        raise ValueError("备份中的反馈引用未知的活动难度。")
    return {**{key: payload[key] for key in HISTORY_FIELDS}, **_feedback_values(payload, level)}


def validate_historical_changes(changes, feedback):
    if not isinstance(changes, list) or len(changes) > 7:
        raise ValueError("备份中的计划列表格式无效。")
    by_id = {record["id"]: record for record in feedback}
    seen = set()
    for change in changes:
        if not isinstance(change, dict) or set(change) != {"activity_id", "level", "evidence_ids"}:
            raise ValueError("备份中的计划字段无效。")
        key, level = change["activity_id"], change["level"]
        if not isinstance(key, str) or key in seen or _lookup(key) is None or type(level) is not int or not 0 <= level <= 20:
            raise ValueError("备份中的活动或难度无效。")
        ids = _strings(change["evidence_ids"], 30)
        if not ids or any(evidence not in by_id or by_id[evidence]["activity_id"] != key for evidence in ids):
            raise ValueError("备份中的计划引用无效。")
        seen.add(key)
    return changes


def revalidate_rollback(changes, profile, feedback, *, day=None):
    today = day or date.today()
    candidates = {entry["id"]: entry for entry in _candidates(profile or {}, feedback, [], today)}
    return [
        change for change in validate_historical_changes(changes, feedback)
        if change["activity_id"] in candidates
        and change["level"] <= candidates[change["activity_id"]]["level"]["level"]
        and change["level"] in {level["level"] for level in candidates[change["activity_id"]]["levels"]}
    ]


def _card_records(card, records):
    return [r for r in records if r.get("activity_id") == card["id"] and r.get("activity_version") == card["version"]]


def _successes(records, level):
    signature = set(level.get("success_behaviors", []))
    if not signature:
        return []
    return [
        r for r in records if r["level"] == level["level"] and r["outcome"] == "independent"
        and r.get("help") == "none" and r.get("mood") not in {"tired", "upset"}
        and not r.get("flags") and "cough_or_gag" not in r.get("behaviors", [])
        and signature.issubset(r.get("behaviors", []))
    ]


def _repeated(records):
    return len({r["id"] for r in records}) >= 3 and len({r["date"] for r in records}) >= 2


def _recommend(card, levels, records):
    by_number = {level["level"]: level for level in levels}
    number = min(by_number)
    engaged = [r for r in records if r["outcome"] in ATTEMPTED and r["level"] in by_number]
    last = engaged[-1] if engaged else None
    latest = records[-1] if records else None
    if last:
        number = last["level"]
    if latest and (latest["outcome"] == "stopped" or latest.get("mood") in {"tired", "upset"}):
        return number, "上次需要休息或安抚。先照顾宝宝，平静并主动有兴趣时再试短一点。"
    if latest and latest["outcome"] in {"refused", "not_interested"}:
        return number, "上次宝宝没有兴趣或不愿玩。可以先跟着宝宝的兴趣换一项。"
    if not last:
        return number, "先看宝宝怎么探索，照着示范做一轮就好。"
    if card["id"] == "stacking-cups" and number >= 2 and "tap" in last["behaviors"] and "take_out" not in last["behaviors"] and last["outcome"] == "attempted" and 1 in by_number:
        return 1, "敲杯子也是探索。下次先模仿宝宝敲一敲，再看看是否愿意翻转。"
    if number + 1 in by_number and _repeated(_successes(records, by_number[number])):
        return number + 1, "已有至少两天、三次自主完成记录。宝宝愿意时，可以示范下一种玩法一次。"
    if number - 1 in by_number and len(engaged) >= 2:
        previous = engaged[-2]
        if last["outcome"] == previous["outcome"] == "attempted" and last["level"] == previous["level"] and last["date"] != previous["date"]:
            return number - 1, "两天都尝试过，先把动作拆小一点。观察宝宝是否更愿意继续。"
    return number, "从上次玩过的动作开始。示范一次，等宝宝自己回应。"


def _review_notices(profile, records):
    notices = []
    active_flags = _flags(profile, records)
    for flag, text in REFERRALS.items():
        if flag in active_flags:
            notices.append({"kind": "referral", "text": text, "evidence_ids": [r["id"] for r in records if flag in (r.get("flags") or [])]})
    if profile.get("conflicts"):
        notices.append({"kind": "verify", "text": "档案中有待核实的观察。可以记下不同情境中的实际反应。", "evidence_ids": []})
    return notices


def _score(card, profile, records):
    household = profile.get("toys") or []
    interests = profile.get("interests") or []
    matching = any(term.casefold() in item.casefold() for term in card["materials"] for item in household)
    relevant = any(term.casefold() in item.casefold() or item.casefold() in term.casefold() for term in card["interests"] for item in interests)
    latest = records[-1] if records else {}
    refusal = latest.get("outcome") in {"refused", "not_interested", "stopped"}
    likes = latest.get("retry") == "yes" or latest.get("interest") == "high"
    excluded = latest.get("outcome") == "skipped"
    return 3 * matching + 3 * relevant + 2 * likes - 4 * refusal - excluded + bool(records and not refusal)


def _english(records, age):
    if age is None or not 10 <= age <= 18:
        return []
    latest = next((r for r in reversed(records) if r["activity_id"] in {"family-english", "english-song"}), None)
    if age < 12:
        return [ENGLISH[3], ENGLISH[2]]
    if latest and (latest["outcome"] in {"refused", "not_interested", "stopped"} or latest.get("interest") == "low"):
        return [{**ENGLISH[2], "no_response": "这次先用一个熟悉的招呼和挥手。宝宝转开时就结束。"}, ENGLISH[3]]
    return list(ENGLISH[:3])


def _candidates(profile, feedback, plans, today):
    recent = _recent(feedback, 30, today)
    active = plans[-1] if plans else {}
    changes = {change["activity_id"]: change for change in active.get("changes", [])}
    candidates = []
    for order, card in enumerate(load_catalog()):
        levels = _levels(card, profile, today, _flags(profile, feedback))
        if not levels:
            continue
        records = _card_records(card, recent)
        number, reason = _recommend(card, levels, records)
        selected = next((level for level in levels if level["level"] == number), levels[0])
        change = changes.get(card["id"])
        if change:
            chosen = next((level for level in levels if level["level"] == change["level"]), None)
            if chosen and chosen["level"] <= selected["level"] and not reason.startswith("上次"):
                selected = chosen
                reason = "沿用家庭已确认的玩法。根据宝宝当下的反应随时放慢或结束。"
        score = _score(card, profile, records)
        candidates.append((score, order, {**card, "levels": levels, "level": selected, "reason": reason}))
    return [item for _, _, item in sorted(candidates, key=lambda candidate: (-candidate[0], candidate[1]))]


def ability_tree(profile, feedback):
    choices = profile.get("abilities") or {}
    related = {}
    for card in load_catalog():
        for key in set(card["requires"]).union(*(level["requires"] for level in card["levels"])):
            related.setdefault(key, []).append(card["id"])
    observations = profile.get("observations") or []
    named = {**ABILITIES, **{key: key for key in choices.keys() - ABILITIES.keys()}}
    result = []
    for key, name in named.items():
        matching = [item for item in observations if isinstance(item, dict) and item.get("ability_id") == key]
        result.append({"id": key, "label": name, "status": choices.get(key) or "unobserved", "observations": matching,
                       "activities": related.get(key, []), "evidence_ids": [row["id"] for row in feedback if row.get("activity_id") in related.get(key, [])][-10:]})
    return result


def build_state(profile, feedback, plans, mode="day", day=None):
    if mode not in MODES:
        raise ValueError("不支持的陪伴模式。")
    profile = profile or {}
    today = day or date.today()
    age = age_months(profile, today)
    notices = _review_notices(profile, feedback)
    if age is None:
        notices.append({"kind": "profile", "text": "在家庭页填写出生日期，今天就能按月龄选活动。", "evidence_ids": []})
    elif not 10 <= age <= 18:
        notices.append({"kind": "age", "text": "当前活动库以 12–18 月龄为主，另有少量 10–11 月龄的成人带领活动。你可以继续保留和导出观察。", "evidence_ids": []})
    today_records = _recent(feedback, 1, today)
    if today_records and (today_records[-1]["outcome"] == "stopped" or today_records[-1].get("mood") in {"tired", "upset"}):
        notices.append({"kind": "rest", "text": "先结束活动，安抚宝宝，及时回应吃喝和休息需要。准备好后再考虑是否继续。", "evidence_ids": [today_records[-1]["id"]]})
    candidates = _candidates(profile, feedback, plans, today)
    activities, alternatives = [], []
    minutes = (profile.get("mode_minutes") or {}).get(mode)
    if minutes is None:
        minutes = MODES[mode]
    domains = set()
    for entry in candidates:
        if len(activities) < 3 and entry["minutes"] <= minutes and entry["domain"] not in domains:
            activities.append(entry)
            minutes -= entry["minutes"]
            domains.add(entry["domain"])
        else:
            alternatives.append(entry)
    if len(activities) < 3:
        for entry in alternatives[:]:
            if len(activities) == 3:
                break
            if entry["minutes"] <= minutes:
                activities.append(entry)
                alternatives.remove(entry)
                minutes -= entry["minutes"]
    return {
        "profile": {k: v for k, v in profile.items() if k != "_original"}, "age_months": age,
        "today": today.isoformat(), "mode": mode, "activities": activities, "alternatives": alternatives,
        "english": _english(_recent(feedback, 30, today), age), "notices": notices,
        "feedback": list(reversed(_recent(feedback, 366 * 8, today))), "plans": plans,
        "active_plan": plans[-1] if plans else None, "ability_tree": ability_tree(profile, feedback),
    }


def preview_plan(payload, profile, feedback, plans, *, day=None):
    today = day or date.today()
    profile = profile or {}
    if not isinstance(payload, dict) or set(payload) != {"schema_version", "changes"} or type(payload["schema_version"]) is not int or payload["schema_version"] != 1:
        raise ValueError("计划必须使用 schema_version 1，只能填写支持的字段。")
    changes = payload["changes"]
    if not isinstance(changes, list) or not 1 <= len(changes) <= 7:
        raise ValueError("一次可预览 1 到 7 项调整。")
    records = {r["id"]: r for r in _recent(feedback, 30, today)}
    before = {c["activity_id"]: c["level"] for c in (plans[-1].get("changes", []) if plans else [])}
    result, diff, seen = [], [], set()
    for change in changes:
        if not isinstance(change, dict) or set(change) != {"activity_id", "level", "evidence_ids"} or type(change["level"]) is not int or not isinstance(change["activity_id"], str):
            raise ValueError("计划只能安排活动 ID、难度和已有记录 ID。")
        key, number = change["activity_id"], change["level"]
        if key in seen:
            raise ValueError("同一活动不能重复调整。")
        seen.add(key)
        card = _lookup(key)
        levels = {level["level"]: level for level in _levels(card, profile, today, _flags(profile, feedback))} if card else {}
        if number not in levels:
            raise ValueError("计划含有当前不适用的活动或难度。")
        ids = _strings(change["evidence_ids"], 30)
        if not ids or any(evidence_id not in records for evidence_id in ids):
            raise ValueError("计划必须引用近 30 天内真实存在的观察记录。")
        evidence = [records[evidence_id] for evidence_id in ids]
        if len(_card_records(card, evidence)) != len(evidence) or all(r["outcome"] == "skipped" for r in evidence):
            raise ValueError("证据与拟调整的活动不符或没有进行记录。")
        if number > min(levels):
            proven = number - 1 in levels and _repeated(_successes(evidence, levels[number - 1]))
            played = any(r["level"] == number and r["outcome"] in ATTEMPTED for r in evidence)
            if not (proven or played):
                raise ValueError("调整到这一级需要已经尝试过该级，或至少两天、三次自主完成前一级的证据。")
        prior, reason = _recommend(card, list(levels.values()), _card_records(card, list(records.values())))
        if number > prior:
            raise ValueError("此调整超过当前规则建议的难度。")
        result.append({"activity_id": key, "level": number, "evidence_ids": ids})
        diff.append({"activity_id": key, "title": card["title"], "from": before.get(key, prior), "to": number,
                     "from_level": before.get(key, prior), "to_level": number, "reason": reason, "evidence_ids": ids})
    return {"changes": result, "diff": diff}


def build_report(profile, feedback, plans, days=7, day=None):
    if days not in (7, 30):
        raise ValueError("请选择近 7 天或近 30 天。")
    today = day or date.today()
    profile = profile or {}
    recent = _recent(feedback, days, today)
    candidates = _candidates(profile, feedback, plans, today)
    focus = [f"{item['title']}：{item['reason']}" for item in candidates[:3]]
    titles = {card["id"]: card["title"] for card in load_catalog()}
    findings, observations, lines, changes = [], [], [], []
    # No names, dates, health flags, free-text notes or original intake leave this draft.
    for row in recent:
        item = {key: row[key] for key in ("id", "activity_id", "level", "outcome", "behaviors")}
        item.update({key: row.get(key) for key in ("help", "interest", "mood", "retry")})
        item["relative_day"] = (today - parse_date(row["date"])).days
        observations.append(item)
        when = "今天" if item["relative_day"] == 0 else f"{item['relative_day']} 天前"
        lines.append(f"- `{row['id']}`｜{when}｜{row['activity_id']}｜第 {row['level']} 级｜{row['outcome']}｜{', '.join(row['behaviors']) or '无已选行为'}｜帮助 {row.get('help') or '未知'}")
    for item in candidates:
        records = _card_records(item, recent)
        if not records:
            continue
        level = item["level"]["level"]
        last = records[-1]
        findings.append(f"{titles[item['id']]}：{OUTCOMES[last['outcome']]}。{item['reason']}")
        if len(changes) < 7 and level != last["level"]:
            changes.append({"activity_id": item["id"], "level": level, "evidence_ids": [r["id"] for r in records[-30:]]})
    proposal = None
    if changes:
        packet = {"schema_version": 1, "changes": changes}
        try:
            preview_plan(packet, profile, feedback, plans, day=today)
        except ValueError:
            pass
        else:
            proposal = packet
    ages = age_months(profile, today)
    age_band = "10–11" if ages is not None and 10 <= ages < 12 else "12–18" if ages is not None and 12 <= ages <= 18 else "未提供"
    markdown = "\n".join([
        f"# LittleSteps 近 {days} 天去标识观察草稿", f"月龄范围：{age_band}", "", "## 已记录的事实",
        *(lines or ["此期间没有已记录行为。"]), "", "## 给 ChatGPT 的提示",
        "请只根据上面的事实提出下一次家长可以尝试的玩法，区分观察事实和推断。不要诊断、添加未发生的观察或把拒绝当成能力缺失。",
        '如建议导入，只输出 JSON 对象 {"schema_version":1,"changes":[{"activity_id":"活动 ID","level":0,"evidence_ids":["上面已有记录 ID"]}]}。',
        "只能调整这里已有活动，保守延续已尝试难度。无法支持调整时，在文字中告知缺少什么事实。",
    ])
    return {"schema_version": 1, "days": days, "markdown": markdown, "summary": {
        "observations": observations, "findings": findings, "focus": focus, "proposal": proposal,
        "referral": [n["text"] for n in _review_notices(profile, feedback) if n["kind"] == "referral"],
        "insufficient": ["记录数量有限，继续观察不同情境中的反应。"] if len(recent) < 3 else [],
    }}
