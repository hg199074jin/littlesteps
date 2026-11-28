import unittest
from datetime import date

from littlesteps import domain


class ShippedCatalogTests(unittest.TestCase):
    def test_twenty_cards_have_complete_guides_and_well_formed_levels(self):
        cards = domain.load_catalog()
        self.assertEqual(len({card["id"] for card in cards}), 20)
        self.assertEqual(len(cards), 20)
        for card in cards:
            with self.subTest(activity=card["id"]):
                self.assertIn(card["safety_gate"], {None, "feeding", "drinking", "standing"})
                self.assertTrue(3 <= card["minutes"] <= 10)
                self.assertTrue(card["setup"] and card["safety"] and card["stop"] and card["sources"])
                self.assertGreaterEqual(len(card["levels"]), 2)
                self.assertEqual([level["level"] for level in card["levels"]], list(range(len(card["levels"]))))
                for level in card["levels"]:
                    self.assertGreaterEqual(len(level["steps"]), 2)
                    self.assertGreaterEqual(len(level["responses"]), 3)
                    self.assertTrue(level["easier"] and level["harder"])
                    self.assertLessEqual(set(level["success_behaviors"]), {item["id"] for item in level["behaviors"]})
                    for step in level["steps"]:
                        self.assertTrue(all(step.get(key) for key in ("action", "say", "wait", "observe", "diagram")))

    def test_introductory_catalog_only_has_three_adult_led_games(self):
        state = domain.build_state({"birth_date": "2024-01-20"}, [], [], day=date(2024, 12, 21))
        self.assertEqual({card["id"] for card in state["activities"]}, {"voice-turn", "peekaboo", "shared-reading"})
        self.assertEqual(state["alternatives"], [])

    def test_real_cup_card_advances_to_putting_in_after_documented_successes(self):
        profile = {"birth_date": "2023-03-14", "abilities": {"sit_upright": "stable"}}
        records = [
            {"id": key, "date": when, "activity_id": "stacking-cups", "activity_version": 1,
             "level": 2, "outcome": "independent", "behaviors": ["take_out"], "help": "none"}
            for key, when in [("a", "2024-05-23"), ("b", "2024-05-24"), ("c", "2024-05-24")]
        ]
        state = domain.build_state(profile, records, [], day=date(2024, 5, 24))
        cups = next(card for card in state["activities"] + state["alternatives"] if card["id"] == "stacking-cups")
        self.assertEqual(cups["level"]["level"], 3)
        self.assertIn("放入", cups["level"]["title"])

    def test_cough_observation_blocks_drinking_and_feeding_suggestions(self):
        profile = {"birth_date": "2023-03-14", "abilities": {"sit_upright": "stable"}, "permissions": {"drinking": True, "feeding": True}}
        day = date(2024, 5, 24)
        symptoms = domain.validate_feedback({
            "activity_id": "open-cup", "activity_version": 1, "level": 0, "outcome": "independent",
            "behaviors": ["cough_or_gag"],
        }, profile, day=day)
        self.assertIn("feeding_safety", symptoms["flags"])
        record = {**symptoms, "id": "cup-observation", "date": day.isoformat()}
        state = domain.build_state(profile, [record], [], day=day)
        self.assertIn("cup-observation", state["notices"][0]["evidence_ids"])
        self.assertTrue({entry["id"] for entry in state["activities"] + state["alternatives"]}.isdisjoint({"open-cup", "self-feeding"}))

    def test_unknown_feeding_conditions_are_filtered_even_for_signed_in_family(self):
        state = domain.build_state({"birth_date": "2023-03-14"}, [], [], day=date(2024, 5, 24))
        ids = {card["id"] for card in state["activities"] + state["alternatives"]}
        self.assertTrue(ids.isdisjoint({"supported-stand", "self-feeding", "open-cup"}))


if __name__ == "__main__":
    unittest.main()
