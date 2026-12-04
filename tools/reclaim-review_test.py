import contextlib
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import review_storage as capacity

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
        self.held_work = self.root / "held" / "NewFitLabGui-14-1" / "checkout"
        self.held_source = self.put(self.held_work, "test-results/shared.png", self.held.read_bytes())
        self.protection = self.put(self.root, "held-inventory.json",
                                   reclaim.canonical_bytes(reclaim.pending_held(self.root)))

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
        return reclaim.plan(self.root, "reviewed", self.selected, self.protection, needed)

    def archive(self):
        for item in self.plan()["archiveFiles"]:
            name = item["path"]
            self.put(self.cold, name, (self.active / name).read_bytes())

    def apply(self, token, needed=0):
        return reclaim.apply_plan(self.root, "reviewed", self.selected, self.protection, needed,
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

    def test_rotation_uses_review_ceiling_and_reports_exact_shortfall(self):
        details = self.plan()
        self.assertEqual(reclaim.LIMIT, 3_000_000_000)
        self.assertEqual(details["freeAfterBytes"], 3_000_000_000 - details["usedBytes"] + details["reclaimableBytes"])
        self.assertEqual(self.plan(details["freeAfterBytes"])["shortfallBytes"], 0)
        self.assertEqual(self.plan(details["freeAfterBytes"] + 1)["shortfallBytes"], 1)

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

    def test_omitted_or_stale_held_inventory_blocks_apply(self):
        self.archive()
        token = self.plan()["token"]
        with self.assertRaisesRegex(ValueError, "requires --protect-inventory"):
            reclaim.apply_plan(self.root, "reviewed", self.selected, None, 0, token, contextlib.nullcontext)
        # A same-size change cannot hide behind an unchanged inventory filename or byte count.
        self.held_source.write_bytes(b"X" * self.held_source.stat().st_size)
        with self.assertRaisesRegex(ValueError, "stale or incomplete"):
            self.apply(token)
        self.protection.write_bytes(reclaim.canonical_bytes(reclaim.pending_held(self.root)))
        with self.assertRaisesRegex(ValueError, "current plan"):
            self.apply(token)
        self.assertTrue(self.unique.exists() and self.held.exists())

    def test_new_held_run_requires_attestation(self):
        self.archive()
        token = self.plan()["token"]
        self.put(self.root / "held" / "NewFitLabGui-15-1" / "checkout",
                 "test-results/last.png", self.unique.read_bytes())
        with self.assertRaisesRegex(ValueError, "stale or incomplete"):
            self.apply(token)
        self.protection.write_bytes(reclaim.canonical_bytes(reclaim.pending_held(self.root)))
        self.assertNotIn(reclaim.object_name(self.unique.name),
                         {item["path"] for item in self.plan()["removeFiles"]})

    def test_interruption_preserves_verified_cold_and_restores_original_plan(self):
        self.archive()
        before = self.plan()
        unlink = Path.unlink

        def interrupt(path):
            if path == self.unique:
                raise PermissionError("synthetic interruption")
            return unlink(path)

        with patch.object(Path, "unlink", interrupt):
            with self.assertRaisesRegex(PermissionError, "synthetic interruption"):
                self.apply(before["token"])
        self.assertTrue(all(path.exists() for path in (self.unique, self.shared, self.held, self.orphan)))
        with self.assertRaisesRegex(ValueError, "Missing selected run"):
            self.apply(before["token"])
        for item in sorted(before["archiveFiles"], key=lambda item: item["path"].startswith("runs/")):
            name = item["path"]
            self.assertEqual(reclaim.digest(self.cold / name, item["bytes"]), item["sha256"])
            if not (self.active / name).exists():
                self.put(self.active, name, (self.cold / name).read_bytes())
        self.assertEqual(self.plan()["token"], before["token"])

    def test_packed_recovery_excludes_admission_through_publication(self):
        payload = b"synthetic verified pack"
        head = "b" * 40
        rel = "output/review-evidence/settings/sample"
        source = self.put(self.held_work, rel, payload)
        sha = hashlib.sha256(payload).hexdigest()
        manifest = {"head": head, "run": "14-1", "pack": "success",
                    "entries": [{"path": rel, "sha256": sha, "bytes": len(payload)}]}
        guard = threading.Lock()
        dest = self.active / "runs" / "14-1.json"

        def verify(work, run, actual_head):
            self.assertEqual((work, run, actual_head), (self.held_work, "14-1", head))
            self.assertFalse(guard.acquire(blocking=False), "competing admission acquired verification lock")
            self.assertFalse(dest.exists())
            return manifest

        def link(src, target):
            self.assertFalse(guard.acquire(blocking=False), "competing admission acquired publication lock")
            os_link(src, target)

        os_link = os.link
        lease = self.put(self.root, "ci-lease.json", b"{}")
        with self.assertRaisesRegex(ValueError, "lease is active"):
            reclaim.recover_held(self.root, "14-1", head, lambda: guard, verify)
        lease.unlink()
        with self.assertRaisesRegex(ValueError, "reserve needs"):
            reclaim.recover_held(self.root, "14-1", head, lambda: guard, verify, limit=1)

        def project(logical, physical):
            self.assertFalse(guard.acquire(blocking=False), "competing admission acquired projection lock")
            expected = len(payload) + len((json.dumps(manifest, separators=(",", ":")) + "\n").encode())
            self.assertEqual((logical, physical), (expected + 300_000_000, expected + 300_000_000))
            raise ValueError("projected shortfall")

        with self.assertRaisesRegex(ValueError, "projected shortfall"):
            reclaim.recover_held(self.root, "14-1", head, lambda: guard, verify, project=project)
        self.assertFalse(dest.exists())
        self.assertFalse((self.active / reclaim.object_name(sha)).exists())
        with patch.object(os, "link", link):
            result = reclaim.recover_held(self.root, "14-1", head, lambda: guard, verify)
        self.assertEqual(str(dest), result["manifest"])
        self.assertEqual(json.loads(dest.read_bytes()), manifest)
        self.assertEqual(source.read_bytes(), payload)
        self.assertTrue(guard.acquire(blocking=False))
        guard.release()


class SharedCapacityTest(unittest.TestCase):
    def test_checks_exact_shared_and_volume_edges_using_the_installed_admission_accounting(self):
        storage = SimpleNamespace(LIMIT=10_000_000_000, RESERVE=1_000_000_000, admit=lambda _: print(
            "Active CI, checkouts, local scratch and retained review bytes: 8700000000/10000000000"))
        with patch.object(capacity.shutil, "disk_usage", return_value=SimpleNamespace(free=capacity.D_FLOOR + 200_000_000)):
            self.assertEqual(capacity.require_growth(storage, 300_000_000, 200_000_000),
                             {"sharedUsed": 8_700_000_000, "sharedRemaining": 0, "dRemaining": 0})
            with self.assertRaisesRegex(ValueError, "shortfall 1"):
                capacity.require_growth(storage, 300_000_001, 200_000_000)
            with self.assertRaisesRegex(ValueError, "D:.*shortfall 1"):
                capacity.require_growth(storage, 300_000_000, 200_000_001)
            with self.assertRaisesRegex(ValueError, "Invalid projected"):
                capacity.require_growth(storage, 0, 1)
        self.assertEqual(capacity.peak_bytes([6, 2, 3]), 14)

    def test_fails_closed_on_unknown_accounting_or_missing_lease_owner(self):
        storage = SimpleNamespace(LIMIT=10_000_000_000, RESERVE=1_000_000_000, admit=lambda _: print("unknown"))
        with self.assertRaisesRegex(ValueError, "Cannot verify shared active bytes"):
            capacity.require_growth(storage, 0, 0)
        with tempfile.TemporaryDirectory(prefix="review-runner-") as raw:
            workspace = Path(raw)
            lease = workspace / "ci-lease.json"
            lease.write_text(json.dumps({"key": "NewFitLabGui-123-1", "pid": 10, "created": 99}))
            storage.CHECKOUT = {"NewFitLabGui": workspace}
            storage.LEASE = lease
            storage.locked = contextlib.nullcontext
            storage.ordinary = lambda _: None
            storage.worker = lambda: 10
            storage.stamp = lambda _: 100
            with patch.object(capacity.Path, "cwd", return_value=workspace), patch.dict(os.environ, {
                "GITHUB_WORKSPACE": str(workspace), "GITHUB_REPOSITORY": "TDGOTT-K/NewFitLabGui",
                "GITHUB_RUN_ID": "123", "GITHUB_RUN_ATTEMPT": "1",
            }):
                with self.assertRaisesRegex(ValueError, "does not own the shared storage lease"):
                    capacity.require_runner_growth(storage, 0, 0)


if __name__ == "__main__":
    unittest.main()
