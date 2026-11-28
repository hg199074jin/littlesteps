"""The versioned, reviewed activity catalog shipped with the application."""

from functools import lru_cache
import json
from pathlib import Path


KNOWLEDGE = Path(__file__).resolve().parents[1] / "knowledge"
DOMAIN_LABELS = {
    "cognitive": "认知与问题解决",
    "imitation": "社交互动",
    "social": "社交互动",
    "motor_gross": "大运动",
    "motor_fine": "精细运动",
    "language": "语言理解及表达",
    "self_care": "生活自理",
    "exploration": "感官与探索",
    "english": "英语启蒙",
}


@lru_cache(maxsize=1)
def load_catalog():
    cards = []
    for name in ("activities-a.json", "activities-b.json"):
        for card in json.loads((KNOWLEDGE / name).read_text(encoding="utf-8")):
            raw_domain = card.get("domain")
            key = raw_domain.strip().lower() if isinstance(raw_domain, str) else ""
            cards.append({**card, "domain": DOMAIN_LABELS.get(key, raw_domain)})
    return cards
