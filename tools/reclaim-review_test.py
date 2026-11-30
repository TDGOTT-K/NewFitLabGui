import contextlib
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest


spec = importlib.util.spec_from_file_location("reclaim_review", Path(__file__).with_name("reclaim-review.py"))
reclaim = importlib.util.module_from_spec(spec)
spec.loader.exec_module(reclaim)


class RotationTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="review-rotation-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.active = self.root / "review"
        self.cold = self.root / "review-archive" / "reviewed"
        self.selected = {"12-1"}
        self.unique = self.object(b"reviewed only")
        self.shared = self.object(b"also in surviving run")
        self.held = self.object(b"also part of a held run")
        self.orphan = self.object(b"unreferenced since interrupted CI")
        self.manifest("12-1", [self.unique, self.shared, self.held])
        self.manifest("13-1", [self.shared])

    def put(self, root, name, data):
        file = root / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(data)
        return file

    def object(self, data):
        sha = hashlib.sha256(data).hexdigest()
        path = self.put(self.active, reclaim.object_name(sha), data)
        return path

    def manifest(self, run, objects):
        entries = [{"path": f"test-results/{index}.png", "sha256": file.name, "bytes": file.stat().st_size}
                   for index, file in enumerate(objects)]
        data = {"head": "a" * 40, "run": run, "pack": "success", "entries": entries}
        self.put(self.active, f"runs/{run}.json", json.dumps(data).encode())

    def plan(self, needed=0):
        return reclaim.plan(self.root, "reviewed", self.selected, {self.held.name}, needed)

    def archive(self):
        for item in self.plan()["archiveFiles"]:
            name = item["path"]
            self.put(self.cold, name, (self.active / name).read_bytes())

    def apply(self, token, needed=0):
        return reclaim.apply_plan(self.root, "reviewed", self.selected, {self.held.name}, needed,
                                  token, contextlib.nullcontext)

    def test_dry_run_preserves_referenced_and_unreferenced_objects(self):
        before = dict(reclaim.files(self.active))
        details = self.plan()
        self.assertEqual(before, dict(reclaim.files(self.active)))
        self.assertFalse(self.cold.exists())
        self.assertEqual(len(details["missingArchivePaths"]), 4)
        self.assertEqual({item["path"] for item in details["removeFiles"]},
                         {"runs/12-1.json", reclaim.object_name(self.unique.name)})
        with self.assertRaisesRegex(ValueError, "verified cold copies"):
            self.apply(details["token"])

    def test_apply_uses_verified_generation_and_preserves_all_other_files(self):
        self.archive()
        self.apply(self.plan()["token"])
        self.assertFalse(self.unique.exists())
        self.assertFalse((self.active / "runs/12-1.json").exists())
        self.assertTrue((self.active / "runs/13-1.json").exists())
        self.assertTrue(all(path.exists() for path in (self.held, self.shared, self.orphan)))
        self.assertEqual(len(list(reclaim.files(self.cold))), 4)

    def test_cold_corruption_and_missing_active_objects_block_rotation(self):
        self.archive()
        (self.cold / reclaim.object_name(self.unique.name)).write_bytes(b"x" * self.unique.stat().st_size)
        with self.assertRaisesRegex(ValueError, "digest mismatch"):
            self.plan()
        self.shared.unlink()
        with self.assertRaisesRegex(ValueError, "Missing or wrong-size active"):
            self.plan()
        self.assertTrue(self.unique.exists())

    def test_cold_hardlinks_are_not_an_independent_copy(self):
        self.archive()
        duplicate = self.cold / reclaim.object_name(self.unique.name)
        duplicate.unlink()
        os.link(self.unique, duplicate)
        with self.assertRaisesRegex(ValueError, "aliased"):
            self.plan()

    def test_capacity_changed_manifest_and_active_lease_block_apply(self):
        self.archive()
        with self.assertRaisesRegex(ValueError, "sufficient capacity"):
            self.apply(self.plan(reclaim.LIMIT)["token"], reclaim.LIMIT)
        token = self.plan()["token"]
        self.manifest("14-1", [self.unique])
        with self.assertRaisesRegex(ValueError, "current plan"):
            self.apply(token)
        self.put(self.root, "ci-lease.json", b"{}")
        with self.assertRaisesRegex(ValueError, "lease is active"):
            self.apply(self.plan()["token"])
        self.assertTrue(self.unique.exists())


if __name__ == "__main__":
    unittest.main()
