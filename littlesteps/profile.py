"""Private intake normalization. Original observations are retained verbatim."""

import calendar
from copy import deepcopy
from datetime import date
import math


MODES = {"day": 18, "evening": 15, "weekend": 24, "light": 9}
GATES = ("standing", "feeding", "drinking")
ABILITY_STATES = {
    "unobserved", "not_yet", "occasional", "prompted", "independent", "stable",
}
HEALTH_FLAGS = {
    "regression", "sound_response", "unusual_movement", "weight_bearing", "other_concern",
    "feeding_safety",
}
PROFILE_FIELDS = {
    "birth_date", "caregivers", "mode_minutes", "routine", "naps", "outdoor", "screen",
    "self_care", "interests", "toys", "books", "languages", "health", "feeding_safety",
    "assessment_status", "observations", "abilities", "conflicts", "permissions",
    "health_flags", "observation_date", "source",
}
LIST_FIELDS = {"interests", "toys", "books"}


def parse_date(value):
    if not isinstance(value, str) or len(value) != 10:
        raise ValueError("日期应使用 YYYY-MM-DD 格式。")
    try:
        return date.fromisoformat(value)
    except ValueError as error:
        raise ValueError("日期应使用有效的 YYYY-MM-DD 格式。") from error


def age_months(profile, day=None):
    birth = (profile or {}).get("birth_date")
    if birth is None:
        return None
    birth = parse_date(birth)
    today = day or date.today()
    if birth > today:
        return None
    anniversary_day = min(birth.day, calendar.monthrange(today.year, today.month)[1])
    return (today.year - birth.year) * 12 + today.month - birth.month - (today.day < anniversary_day)


def _names(value):
    if value is None:
        return None
    if not isinstance(value, list) or len(value) > 200:
        raise ValueError("兴趣、玩具和绘本应使用名称列表。")
    names = []
    for entry in value:
        name = entry.get("name") if isinstance(entry, dict) else entry
        if not isinstance(name, str) or not name.strip() or len(name) > 160:
            raise ValueError("物品列表需要简短而非空的名称。")
        if name.strip() not in names:
            names.append(name.strip())
    return names


def _check(value, depth=0):
    if depth > 12:
        raise ValueError("档案嵌套过深。")
    if isinstance(value, str) and len(value) > 12_000:
        raise ValueError("档案有一项文字过长。")
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError("档案包含无效的 JSON 数值。")
    if isinstance(value, dict):
        if len(value) > 250 or any(not isinstance(k, str) or len(k) > 160 for k in value):
            raise ValueError("档案字段过多或字段名无效。")
        for item in value.values():
            _check(item, depth + 1)
    elif isinstance(value, list):
        if len(value) > 500:
            raise ValueError("档案列表过长。")
        for item in value:
            _check(item, depth + 1)
    elif value is not None and type(value) not in (str, bool, int, float):
        raise ValueError("档案包含无效的 JSON 值。")


def _intake_fields(payload):
    child, family = payload.get("child"), payload.get("family")
    if not isinstance(child, dict) or not isinstance(family, dict):
        if any(key in payload for key in ("child", "family")):
            raise ValueError("交接档案需要 child 和 family 对象。")
        if set(payload) - PROFILE_FIELDS - {"schema_version"}:
            raise ValueError("无法识别档案格式。")
        return {k: v for k, v in payload.items() if k in PROFILE_FIELDS}

    def subset(obj, keys):
        return {key: obj[key] for key in keys if key in obj} or None

    health = child.get("health")
    if health is not None and not isinstance(health, dict):
        raise ValueError("交接档案的健康项应为对象或空值。")
    health_fields = health or {}
    mapped = {
        "birth_date": child.get("birth_date"),
        "caregivers": family.get("caregivers", subset(family, ("daytime", "midday", "evening", "weekend"))),
        "routine": family.get("routine", subset(family, ("wake", "bedtime"))),
        "languages": family.get("languages", subset(family, ("english_context", "english_exposure", "english_goal"))),
        "health": health,
        "feeding_safety": health_fields.get("food_safety"),
        "assessment_status": health_fields.get("development_assessment"),
        "conflicts": payload.get("conflicts", payload.get("uncertainties")),
    }
    for key in ("mode_minutes", "naps", "outdoor", "screen", "self_care", "interests", "toys", "books"):
        mapped[key] = family.get(key)
    for key in ("observations", "observation_date", "source", "abilities", "permissions", "health_flags"):
        mapped[key] = payload.get(key)
    return mapped


def _validate_fields(values):
    _check(values)
    fields = deepcopy(values)
    if fields.get("birth_date") is not None:
        birth = parse_date(fields["birth_date"])
        if birth > date.today():
            raise ValueError("出生日期不能晚于今天。")
    if fields.get("observation_date") is not None:
        parse_date(fields["observation_date"])
    for key in LIST_FIELDS & fields.keys():
        fields[key] = _names(fields[key])
    for key in ("observations", "conflicts"):
        if fields.get(key) is not None and not isinstance(fields[key], list):
            raise ValueError("观察和待核实项应为列表。")
    minutes = fields.get("mode_minutes")
    if minutes is not None and (
        not isinstance(minutes, dict) or set(minutes) - MODES.keys()
        or any(n is not None and (type(n) is not int or not 0 <= n <= 180) for n in minutes.values())
    ):
        raise ValueError("可用时间应为 0 至 180 分钟或留空。")
    permissions = fields.get("permissions")
    if permissions is not None and (
        not isinstance(permissions, dict) or set(permissions) - set(GATES)
        or any(v is not None and type(v) is not bool for v in permissions.values())
    ):
        raise ValueError("安全前置条件应明确选择已确认、未确认或留空。")
    abilities = fields.get("abilities")
    if abilities is not None and (
        not isinstance(abilities, dict)
        or any(v is not None and (not isinstance(v, str) or v not in ABILITY_STATES) for v in abilities.values())
    ):
        raise ValueError("能力状态未识别。")
    flags = fields.get("health_flags")
    if flags is not None and (
        not isinstance(flags, list) or any(not isinstance(v, str) or v not in HEALTH_FLAGS for v in flags)
    ):
        raise ValueError("待观察事项未识别。")
    return fields


def normalize_profile(payload, *, existing=None):
    if not isinstance(payload, dict) or not payload or "_original" in payload:
        raise ValueError("档案应为非空 JSON 对象。")
    _check(payload)
    if existing is None:
        normalized = _validate_fields(_intake_fields(payload))
        return {**normalized, "_original": deepcopy(payload)}
    if set(payload) - PROFILE_FIELDS:
        raise ValueError("档案更新包含未知字段。")
    validated = _validate_fields(payload)
    merged = deepcopy(existing)
    for key, value in validated.items():
        if key == "abilities" and isinstance(value, dict) and isinstance(merged.get("abilities"), dict):
            merged_abilities = {**merged["abilities"], **value}
            merged["abilities"] = {k: v for k, v in merged_abilities.items() if v is not None}
        elif value == "[object Object]" and isinstance(merged.get(key), (dict, list)):
            continue
        elif key in ("observations", "conflicts") and value == [] and merged.get(key):
            # Form updates cannot wipe imported raw observations/conflicts;
            # replacing them requires a fresh profile import.
            continue
        else:
            merged[key] = value
    return merged


def validate_backup_profile(profile):
    if not isinstance(profile, dict) or set(profile) - PROFILE_FIELDS - {"_original"}:
        raise ValueError("备份中的档案格式无效。")
    normalized = _validate_fields({k: v for k, v in profile.items() if k in PROFILE_FIELDS})
    if "_original" in profile:
        original = profile["_original"]
        _check(original)
        if not isinstance(original, dict) or not original or "_original" in original:
            raise ValueError("备份中的原始档案格式无效。")
        _intake_fields(original)
        normalized["_original"] = deepcopy(original)
    return normalized
