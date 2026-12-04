"""Plan or manually rotate reviewed runs from the active review store."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile

from review_storage import POLICY, ROOT, installed_storage, peak_bytes, require_growth

LIMIT = POLICY["reviewLimit"]
RUN = re.compile(r"[1-9][0-9]*-[1-9][0-9]*")
SHA = re.compile(r"[0-9a-f]{64}")
HEAD = re.compile(r"[0-9a-f]{40}")


def checked(path, missing_ok=False):
    """Reject symlinks and Windows junctions in every component."""
    for part in (*reversed(path.parents), path):
        try:
            info = part.lstat()
        except FileNotFoundError:
            if missing_ok:
                return None
            raise
        if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & 1024:
            raise ValueError(f"Linked evidence path: {part}")
    return info


def files(root):
    info = checked(root)
    if not stat.S_ISDIR(info.st_mode):
        raise ValueError(f"Expected directory: {root}")
    for item in root.iterdir():
        info = checked(item)
        if stat.S_ISDIR(info.st_mode):
            yield from files(item)
        elif stat.S_ISREG(info.st_mode):
            yield item, info.st_size
        else:
            raise ValueError(f"Unsupported evidence path: {item}")


def digest(path, size):
    info = checked(path)
    if not stat.S_ISREG(info.st_mode) or info.st_size != size:
        raise ValueError(f"Unexpected evidence file or size: {path}")
    sha = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            sha.update(chunk)
    return sha.hexdigest()


def object_name(sha):
    return f"objects/{sha[:2]}/{sha}"


def inventory(data, run):
    if data["run"] != run or not RUN.fullmatch(run) or not HEAD.fullmatch(data["head"]):
        raise ValueError(f"Invalid review manifest identity: {run}")
    objects = {}
    for entry in data["entries"]:
        sha, size = entry["sha256"], entry["bytes"]
        if not SHA.fullmatch(sha) or type(size) is not int or not 0 <= size <= LIMIT:
            raise ValueError(f"Invalid review object in {run}")
        if objects.setdefault(sha, size) != size:
            raise ValueError(f"Conflicting review object size in {run}")
    return objects


def canonical_bytes(data):
    return json.dumps(data, sort_keys=True, separators=(",", ":")).encode()


def pending_held(root):
    """Inventory original evidence in every held GUI checkout, including failed runs."""
    held = root / "held"
    found = {}
    if checked(held, missing_ok=True) is None:
        return found
    for job in sorted(held.iterdir()):
        if not job.name.lower().startswith("newfitlabgui-"):
            continue
        run = job.name.split("-", 1)[1]
        if not RUN.fullmatch(run) or not stat.S_ISDIR(checked(job).st_mode):
            raise ValueError(f"Unrecognized held GUI run: {job.name}")
        work = job / "checkout"
        entries = []
        for base in (work / "output" / "review-evidence", work / "test-results"):
            if checked(base, missing_ok=True) is None:
                continue
            for item, size in files(base):
                entries.append({"path": item.relative_to(work).as_posix(), "bytes": size,
                                "sha256": digest(item, size)})
        if entries:
            found[run] = sorted(entries, key=lambda entry: entry["path"])
    return found


def protection(root, snapshot, reviewed):
    # The supplied file is an attestation of the live held inventory, never a
    # substitute for it. Resolve it inside the lock when applying.
    pending = pending_held(root)
    if pending and snapshot is None:
        raise ValueError("Pending held GUI evidence requires --protect-inventory")
    if snapshot is not None:
        checked(snapshot)
        if json.loads(snapshot.read_bytes()) != pending:
            raise ValueError("Held protection inventory is stale or incomplete")
    if reviewed.intersection(pending):
        raise ValueError("A held GUI run cannot be selected for rotation")
    hashes = {entry["sha256"] for entries in pending.values() for entry in entries}
    return hashes, hashlib.sha256(canonical_bytes(pending)).hexdigest()


def plan(root, generation, reviewed, protection_file, needed, limit=LIMIT):
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,79}", generation):
        raise ValueError("Use a single archive generation name")
    if not reviewed or any(not RUN.fullmatch(run) for run in reviewed):
        raise ValueError("Supply exact reviewed run-attempt IDs")
    if not 0 <= needed <= limit:
        raise ValueError("Invalid required free bytes")
    protected, protection_digest = protection(root, protection_file, reviewed)
    store = root / "review"
    archive = root / "review-archive" / generation
    active = {item.relative_to(store).as_posix(): size for item, size in files(store)}
    manifests, selected_objects, surviving, sizes = {}, {}, set(protected), {}
    for name, size in sorted(active.items()):
        if not re.fullmatch(r"runs/[1-9][0-9]*-[1-9][0-9]*\.json", name):
            if name.startswith("runs/") and name.endswith(".json"):
                raise ValueError(f"Unrecognized manifest: {name}")
            continue
        run = Path(name).stem
        payload = (store / name).read_bytes()
        objects = inventory(json.loads(payload), run)
        for sha, size_expected in objects.items():
            if sizes.setdefault(sha, size_expected) != size_expected:
                raise ValueError(f"Conflicting review object size: {sha}")
            if active.get(object_name(sha)) != size_expected:
                raise ValueError(f"Missing or wrong-size active review object: {sha}")
        manifests[run] = {"path": name, "bytes": size, "sha256": hashlib.sha256(payload).hexdigest()}
        if run in reviewed:
            selected_objects.update(objects)
        else:
            surviving.update(objects)
    if reviewed - manifests.keys():
        raise ValueError("Missing selected run: " + ", ".join(sorted(reviewed - manifests.keys())))

    selected_manifests = [manifests[run] for run in sorted(reviewed)]
    selected_files = [
        {"path": object_name(sha), "bytes": size, "sha256": sha}
        for sha, size in sorted(selected_objects.items())
    ]
    to_archive = selected_manifests + selected_files
    to_remove = selected_manifests + [item for item in selected_files if item["sha256"] not in surviving]
    missing_archive = []
    for item in to_archive:
        name, size, sha = item["path"], item["bytes"], item["sha256"]
        source, cold = store / name, archive / name
        if digest(source, size) != sha:
            raise ValueError(f"Active evidence digest mismatch: {name}")
        if checked(cold, missing_ok=True) is None:
            missing_archive.append(name)
        elif os.path.samefile(source, cold) or digest(cold, size) != sha:
            raise ValueError(f"Cold evidence is aliased or has a digest mismatch: {name}")

    used = sum(active.values())
    reclaimable = sum(item["bytes"] for item in to_remove)
    free_after = limit - used + reclaimable
    details = {
        "generation": generation,
        "runs": sorted(reviewed),
        "manifests": manifests,
        "protected": sorted(protected),
        "heldInventorySha256": protection_digest,
        "archiveFiles": to_archive,
        "missingArchivePaths": missing_archive,
        "removeFiles": to_remove,
        "usedBytes": used,
        "reclaimableBytes": reclaimable,
        "freeAfterBytes": free_after,
        "requiredFreeBytes": needed,
        "shortfallBytes": max(0, needed - free_after),
    }
    details["token"] = hashlib.sha256(canonical_bytes(details)).hexdigest()
    return details


def require_idle(root):
    if checked(root / "ci-lease.json", missing_ok=True) is not None:
        raise ValueError("The shared storage lease is active")


def apply_plan(root, generation, reviewed, protection_file, needed, token, lock):
    with lock():
        require_idle(root)
        current = plan(root, generation, reviewed, protection_file, needed)
        if current["token"] != token or current["missingArchivePaths"] or current["shortfallBytes"]:
            raise ValueError("Rotation requires a current plan, verified cold copies and sufficient capacity")
        # Remove manifests first. If interrupted, remaining objects stay protected.
        store = root / "review"
        for item in current["removeFiles"]:
            target = store / item["path"]
            checked(target)
            target.unlink()
        return current


def verify_held(work, run, head):
    # The verifier is read-only. Even if this controller is terminated while
    # waiting for Node, no child process can publish after the lock is released.
    verifier = Path(__file__).with_name("verify-held-review.cjs")
    result = subprocess.run(["node", str(verifier), str(work), run, head],
                            check=True, capture_output=True, text=True, encoding="utf-8", timeout=180)
    return json.loads(result.stdout)


def recover_held(root, run, head, lock, verify=verify_held, limit=LIMIT, reserve=POLICY["reviewReserve"],
                 admit=lambda: None, project=lambda logical, physical: None):
    if not RUN.fullmatch(run) or not HEAD.fullmatch(head):
        raise ValueError("Use the exact provider run-attempt and full head")
    with lock():
        require_idle(root)
        admit()
        work = root / "held" / ("NewFitLabGui-" + run) / "checkout"
        checked(work)
        checked(work / "test-results")
        packed = work / "output" / "review-evidence"
        # Reject all links before handing evidence to the read-only verifier.
        for directory in (packed, work / "test-results"):
            for _ in files(directory):
                pass
        manifest = verify(work, run, head)
        if manifest.get("head") != head or manifest.get("pack") != "success":
            raise ValueError("Verified held manifest does not match the requested head and pack outcome")
        sizes = inventory(manifest, run)
        store = root / "review"
        records = {item.relative_to(work).as_posix(): (item, size) for item, size in files(packed)}
        planned = {}
        for entry in manifest["entries"]:
            name, sha, size = entry["path"], entry["sha256"], entry["bytes"]
            source, size_on_disk = records.pop(name)
            if size != size_on_disk or digest(source, size) != sha:
                raise ValueError(f"Held evidence changed after verification: {name}")
            planned[sha] = source
        if records or not planned:
            raise ValueError("Verified held manifest does not cover the complete pack")
        used = sum(size for _, size in files(store)) if checked(store, missing_ok=True) else 0
        missing = {}
        for sha, source in planned.items():
            target = store / object_name(sha)
            if checked(target, missing_ok=True) is None:
                missing[sha] = source
            elif digest(target, sizes[sha]) != sha:
                raise ValueError(f"Corrupt active object: {sha}")
        destination = store / "runs" / (run + ".json")
        data = (json.dumps(manifest, separators=(",", ":"), ensure_ascii=False) + "\n").encode("utf-8")
        exists = checked(destination, missing_ok=True) is not None
        if exists and (destination.read_bytes() != data or missing):
            raise ValueError("Existing manifest is conflicting or has missing objects")
        extra = sum(sizes[sha] for sha in missing) + (0 if exists else len(data))
        if used + extra + reserve > limit:
            raise ValueError(f"Recovery plus reserve needs {extra + reserve} bytes; {limit - used} free")
        writes = [sizes[sha] for sha in sorted(missing)] + [0 if exists else len(data)]
        project(max(peak_bytes(writes), extra + reserve), extra + reserve)
        if not exists:
            store.mkdir(exist_ok=True)
            with tempfile.TemporaryDirectory(prefix=".recover-", dir=store) as staging:
                staged = Path(staging) / "pending"
                for sha, source in sorted(missing.items()):
                    target = store / object_name(sha)
                    target.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(source, staged)
                    if digest(staged, sizes[sha]) != sha:
                        raise ValueError(f"Held evidence changed during copy: {sha}")
                    os.link(staged, target)
                    staged.unlink()
                destination.parent.mkdir(exist_ok=True)
                with staged.open("xb") as stream:
                    stream.write(data)
                os.link(staged, destination)
        return {"manifest": str(destination), "run": run, "head": head, "entries": len(manifest["entries"]),
                "additionalBytes": extra, "freeAfterBytes": limit - used - extra}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="mode", required=True)
    modes.add_parser("inventory", help="Print fresh inventories of all held GUI evidence")
    rotate = modes.add_parser("rotate", help="Plan or apply an operator rotation")
    recover = modes.add_parser("recover-packed", help="Operator only: verify and publish a held full pack")
    recover.add_argument("--run", required=True)
    recover.add_argument("--head", required=True)
    rotate.add_argument("--generation", required=True, help="Name under D:/FitLabData/review-archive")
    rotate.add_argument("--reviewed", action="append", required=True,
                        help="Attest a closed, fully reviewed run-attempt (repeatable)")
    rotate.add_argument("--protect-inventory", type=lambda path: Path(path).absolute(),
                        help="Fresh inventory JSON of every held GUI capture")
    rotate.add_argument("--required-free-bytes", type=int, required=True)
    rotate.add_argument("--apply", metavar="TOKEN", help="Operator only, use the token from the verified plan")
    args = parser.parse_args()
    if args.mode == "inventory":
        require_idle(ROOT)
        result = pending_held(ROOT)
    elif args.mode == "recover-packed":
        storage = installed_storage()
        result = recover_held(ROOT, args.run, args.head, storage.locked, admit=lambda: storage.admit(None),
                              project=lambda logical, physical: require_growth(storage, logical, physical))
    elif args.apply:
        result = apply_plan(ROOT, args.generation, set(args.reviewed), args.protect_inventory,
                            args.required_free_bytes, args.apply, installed_storage().locked)
    else:
        require_idle(ROOT)
        result = plan(ROOT, args.generation, set(args.reviewed), args.protect_inventory, args.required_free_bytes)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        sys.exit(error.stderr or str(error))
    except (OSError, ValueError, TypeError, KeyError, RuntimeError, subprocess.TimeoutExpired) as error:
        sys.exit(str(error))
