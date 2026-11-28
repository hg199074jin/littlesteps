import calendar
from datetime import date
import unittest
from unittest.mock import patch

from littlesteps import domain


TODAY = date(2024, 5, 24)
PROFILE = {"birth_date": "2023-03-14", "toys": ["叠叠杯"], "interests": ["杯子"]}


def card(key="stacking-cups", *, minimum=12, gate=None, requires=()):
    return {
        "id": key, "title": key, "domain": key, "version": 1,
        "min_months": minimum, "max_months": 18, "minutes": 3,
        "materials": ["叠叠杯"] if key == "stacking-cups" else [],
        "interests": ["杯子"] if key == "stacking-cups" else [],
        "requires": list(requires), "safety_gate": gate,
        "levels": [
            {"level": level, "title": str(level), "requires": [],
             "behaviors": [{"id": "tap", "label": "敲击"}, {"id": "take_out", "label": "取出"}],
             "success_behaviors": ["take_out"]}
            for level in range(4)
        ],
    }


def feedback(key, on, *, level=2, behavior="take_out", outcome="independent", **fields):
    return {"id": key, "date": on, "activity_id": "stacking-cups", "activity_version": 1,
            "level": level, "outcome": outcome, "behaviors": [behavior], "help": "none", **fields}


class ProfileTests(unittest.TestCase):
    def test_nested_intake_preserves_unknowns_and_conflicts(self):
        source = {
            "schema_version": "test/v1",
            "child": {"birth_date": "2023-03-14", "health": {"development_assessment": None}},
            "family": {"naps": None, "toys": ["布球"], "daytime": "合成照护安排"},
            "observations": [{"domain": "精细动作", "items": [{"behavior": "举杯", "reported_state": "曾看到"}]}],
            "uncertainties": ["合成矛盾观察"],
        }
        profile = domain.normalize_profile(source)
        self.assertEqual(profile["_original"], source)
        self.assertEqual(profile["observations"], source["observations"])
        self.assertEqual(profile["conflicts"], source["uncertainties"])
        self.assertIsNone(profile["naps"])
        self.assertEqual(profile["toys"], ["布球"])
        self.assertEqual(domain.age_months(profile, TODAY), 14)
        edited = domain.normalize_profile({"interests": ["翻页"]}, existing=profile)
        self.assertEqual(domain.validate_backup_profile(edited)["_original"], source)
        self.assertEqual(edited["observations"], source["observations"])
        # A full family-form save (which may carry empty observations/conflicts)
        # must never wipe the imported raw observations or conflicts.
        form_save = domain.normalize_profile(
            {"interests": ["翻页"], "observations": [], "conflicts": [], "abilities": {}}, existing=profile
        )
        self.assertEqual(form_save["observations"], source["observations"])
        self.assertEqual(form_save["conflicts"], source["uncertainties"])
        # An explicit non-empty replacement is still allowed.
        replaced = domain.normalize_profile({"conflicts": ["新的待核实项"]}, existing=profile)
        self.assertEqual(replaced["conflicts"], ["新的待核实项"])

    def test_short_month_anniversary_is_clamped_to_last_day(self):
        profile = {"birth_date": "2023-01-31"}
        last = calendar.monthrange(2024, 2)[1]
        self.assertEqual(domain.age_months(profile, date(2024, 2, last - 1)), 12)
        self.assertEqual(domain.age_months(profile, date(2024, 2, last)), 13)

    def test_invalid_birth_date_fails_instead_of_becoming_unknown(self):
        with self.assertRaises(ValueError):
            domain.normalize_profile({"birth_date": "2023-02-31"})


class RecommendationTests(unittest.TestCase):
    def setUp(self):
        fixture = [card(), card("voice-turn", minimum=10), card("open-cup", gate="drinking", requires=["sit_upright"])]
        self.addCleanup(patch.stopall)
        patch("littlesteps.domain.load_catalog", return_value=fixture).start()

    def state(self, profile=PROFILE, records=(), plans=(), mode="day"):
        return domain.build_state(profile, list(records), list(plans), mode, TODAY)

    def test_age_and_explicit_gate_filter_before_scheduling(self):
        self.assertEqual([a["id"] for a in self.state()["activities"]], ["stacking-cups", "voice-turn"])
        younger = self.state({"birth_date": "2023-07-01"})
        self.assertEqual([a["id"] for a in younger["activities"]], ["voice-turn"])
        self.assertEqual(self.state({"birth_date": None})["activities"], [])

    def test_confirmed_permission_never_overrides_relevant_concern(self):
        profile = {**PROFILE, "permissions": {"drinking": True}, "abilities": {"sit_upright": "stable"}}
        self.assertIn("open-cup", [a["id"] for a in self.state(profile)["activities"]])
        profile["health_flags"] = ["feeding_safety"]
        self.assertNotIn("open-cup", [a["id"] for a in self.state(profile)["activities"]])

    def test_household_time_budget_is_respected(self):
        profile = {**PROFILE, "mode_minutes": {"light": 3}}
        self.assertEqual(len(self.state(profile, mode="light")["activities"]), 1)
        profile["mode_minutes"]["light"] = 0
        self.assertEqual(self.state(profile, mode="light")["activities"], [])

    def test_tapping_during_take_out_is_exploration(self):
        taps = feedback("tap-id", "2024-05-24", behavior="tap", outcome="attempted")
        entry = self.state(records=[taps])["activities"][0]
        self.assertEqual(entry["level"]["level"], 1)
        self.assertIn("探索", entry["reason"])

    def test_three_independent_successes_across_two_dates_raise_one_level(self):
        records = [feedback("r1", "2024-05-23"), feedback("r2", "2024-05-24"), feedback("r3", "2024-05-24")]
        self.assertEqual(self.state(records=records[:2])["activities"][0]["level"]["level"], 2)
        self.assertEqual(self.state(records=records)["activities"][0]["level"]["level"], 3)
        self.assertEqual(self.state(records=[{**r, "date": "2024-05-24"} for r in records])["activities"][0]["level"]["level"], 2)

    def test_refusal_and_stop_do_not_count_as_ability_failure(self):
        records = [feedback("r1", "2024-05-23"), feedback("r2", "2024-05-24", outcome="refused", behavior="tap")]
        self.assertEqual(self.state(records=records)["activities"][0]["level"]["level"], 2)
        records[-1].update(outcome="stopped", mood="upset")
        self.assertIn("安抚", self.state(records=records)["activities"][0]["reason"])

    def test_later_success_does_not_erase_regression_referral(self):
        records = [feedback("r0", "2024-04-01", flags=["regression"]), feedback("r1", "2024-05-24")]
        notice = self.state(records=records)["notices"][0]
        self.assertIn("就医", notice["text"])
        self.assertEqual(notice["evidence_ids"], ["r0"])

    def test_strict_feedback_rejects_unknown_behavior_and_ineligible_level(self):
        original = {"activity_id": "stacking-cups", "activity_version": 1, "level": 2,
                    "outcome": "attempted", "behaviors": ["tap"]}
        self.assertEqual(domain.validate_feedback(original, PROFILE, day=TODAY)["behaviors"], ["tap"])
        with self.assertRaises(ValueError):
            domain.validate_feedback({**original, "behaviors": ["invented"]}, PROFILE, day=TODAY)
        with self.assertRaises(ValueError):
            domain.validate_feedback({**original, "level": 40}, PROFILE, day=TODAY)

    def test_plan_rejects_fabricated_evidence_and_imported_instructions(self):
        records = [feedback("r1", "2024-05-23"), feedback("r2", "2024-05-24"), feedback("r3", "2024-05-24")]
        change = {"activity_id": "stacking-cups", "level": 3, "evidence_ids": ["r1", "r2", "r3"]}
        packet = {"schema_version": 1, "changes": [change]}
        self.assertEqual(domain.preview_plan(packet, PROFILE, records, [], day=TODAY)["changes"][0]["level"], 3)
        for bad in [{**change, "evidence_ids": ["unknown"]}, {**change, "evidence_ids": ["r1"]},
                    {**change, "instruction": "导入任意自由文本"}, {**change, "level": True}]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                domain.preview_plan({**packet, "changes": [bad]}, PROFILE, records, [], day=TODAY)

    def test_historical_feedback_survives_changes_to_age_and_health(self):
        old = feedback("test-old", "2024-05-24", created_at="2024-05-24T09:00:00+00:00", caregiver="合成照护", member_id="test-member")
        self.assertEqual(domain.validate_historical_feedback(old)["id"], "test-old")
        with self.assertRaises(ValueError):
            domain.validate_historical_feedback({**old, "outcome": "independent", "help": "physical"})

    def test_rollback_prunes_previously_eligible_activity_after_age_change(self):
        records = [feedback("r1", "2024-05-23"), feedback("r2", "2024-05-24"), feedback("r3", "2024-05-24")]
        changes = [{"activity_id": "stacking-cups", "level": 3, "evidence_ids": ["r1", "r2", "r3"]}]
        self.assertEqual(domain.validate_historical_changes(changes, records), changes)
        self.assertEqual(domain.revalidate_rollback(changes, PROFILE, records, day=TODAY), changes)
        self.assertEqual(domain.revalidate_rollback(changes, PROFILE, records, day=date(2025, 1, 1)), [])

    def test_report_excludes_identity_and_free_text_and_includes_evidence(self):
        record = feedback("test-evidence", "2024-05-24", caregiver="合成姓名", note="任意个人备注", flags=["regression"])
        report = domain.build_report(PROFILE, [record], [], 7, TODAY)
        self.assertEqual(report["schema_version"], 1)
        self.assertEqual(set(report.keys()), {"schema_version", "days", "markdown", "summary"})
        self.assertEqual(
            set(report["summary"].keys()),
            {"observations", "findings", "focus", "proposal", "referral", "insufficient"},
        )
        self.assertIn("test-evidence", report["markdown"])
        self.assertNotIn("合成姓名", report["markdown"])
        self.assertNotIn("任意个人备注", report["markdown"])
        self.assertNotIn(PROFILE["birth_date"], report["markdown"])
        self.assertNotIn("能力倒退", report["markdown"])
        self.assertIn("就医", report["summary"]["referral"][0])
        # A conflict entry with ability_id blocks that prerequisite and its derived alias
        conflicted = {**PROFILE, "conflicts": [{"ability_id": "sit_upright", "text": "合成待核实观察"}]}
        self.assertFalse(domain._prerequisites(conflicted, ["sit_upright"]))
        self.assertFalse(domain._prerequisites(conflicted, ["sit_with_support"]))


if __name__ == "__main__":
    unittest.main()
