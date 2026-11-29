import tempfile
import unittest
from pathlib import Path

from ruleclock import applicable, ask, audit, validate
from ruleclock.importer import import_directory, parse_document


DOCS = [
    {"id": "old", "topic": "refund", "effective_from": "2025-01-01", "text": "Refunds are allowed within 30 days."},
    {"id": "new", "topic": "refund", "effective_from": "2026-01-01", "supersedes": "old", "text": "Refunds are allowed within 14 days."},
]


class RuleClockTests(unittest.TestCase):
    def test_boundary_and_supersession(self):
        self.assertEqual([d["id"] for d in applicable(DOCS, "2025-12-31")], ["old"])
        self.assertEqual([d["id"] for d in applicable(DOCS, "2026-01-01")], ["new"])

    def test_evidence_not_synthesized_answer(self):
        result = ask(DOCS, "refund days", "2026-03-01")
        self.assertEqual(result["matches"][0]["passage"], "Refunds are allowed within 14 days.")
        self.assertEqual(ask(DOCS, "elephant", "2026-03-01")["status"], "no_match")

    def test_cycle_rejected(self):
        docs = [dict(DOCS[0], supersedes="new"), DOCS[1]]
        with self.assertRaisesRegex(ValueError, "cycle"):
            validate(docs)

    def test_parallel_active_rules_are_ambiguous(self):
        docs = DOCS + [{"id": "parallel", "topic": "refund", "effective_from": "2026-02-01", "text": "Refunds are allowed within 7 days."}]
        self.assertEqual(audit(docs)[0]["ids"], ["new", "parallel"])
        result = ask(docs, "refund days", "2026-03-01")
        self.assertEqual(result["status"], "ambiguous")
        self.assertEqual({m["id"] for m in result["matches"]}, {"new", "parallel"})

    def test_exclusive_end_does_not_overlap(self):
        docs = [dict(DOCS[0], effective_to="2026-01-01"), dict(DOCS[1], supersedes=None)]
        self.assertEqual(audit(docs), [])

    def test_import_flags_missing_metadata_and_preserves_source(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "one.md").write_text("---\ntopic: refund\neffective_from: 2026-01-01\n---\nRefund within 14 days.")
            (root / "two.txt").write_text("Some untagged text.")
            result = import_directory(root)
            self.assertTrue(result["review"]["required"])
            self.assertEqual(result["documents"][0]["source"], "one.md")
            self.assertEqual({i["field"] for i in result["review"]["issues"]}, {"topic", "effective_from"})

    def test_import_errors_include_relative_path_and_frontmatter_line(self):
        cases = [
            ("topic refund", "invalid metadata in nested/policy.md:2: topic refund"),
            ("unknown: value", "unknown metadata key in nested/policy.md:2: unknown"),
            (
                "topic: refund\ntopic: returns",
                "duplicate metadata key in nested/policy.md:3: topic",
            ),
        ]
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            path = root / "nested" / "policy.md"
            path.parent.mkdir()
            for frontmatter, expected in cases:
                with self.subTest(frontmatter=frontmatter):
                    path.write_text(f"---\n{frontmatter}\n---\nSynthetic policy.")
                    with self.assertRaises(ValueError) as raised:
                        parse_document(path, root)
                    self.assertEqual(str(raised.exception), expected)

    def test_import_reports_overlap(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name, day in [("a", "2026-01-01"), ("b", "2026-02-01")]:
                (root / f"{name}.md").write_text(f"---\ntopic: refund\neffective_from: {day}\n---\nRefunds in 14 days.")
            result = import_directory(root)
            self.assertEqual(result["review"]["issues"][0]["type"], "overlap")


if __name__ == "__main__":
    unittest.main()
