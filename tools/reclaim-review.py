"""Plan or manually rotate reviewed runs from the active review store."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys


ROOT = Path("D:/FitLabData")
LIMIT = 2_000_000_000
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


def plan(root, generation, reviewed, protected, needed, limit=LIMIT):
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,79}", generation):
        raise ValueError("Use a single archive generation name")
    if not reviewed or any(not RUN.fullmatch(run) for run in reviewed):
        raise ValueError("Supply exact reviewed run-attempt IDs")
    if not 0 <= needed <= limit:
        raise ValueError("Invalid required free bytes")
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


def apply_plan(root, generation, reviewed, protected, needed, token, lock):
    with lock():
        if checked(root / "ci-lease.json", missing_ok=True) is not None:
            raise ValueError("The shared storage lease is active")
        current = plan(root, generation, reviewed, protected, needed)
        if current["token"] != token or current["missingArchivePaths"] or current["shortfallBytes"]:
            raise ValueError("Rotation requires a current plan, verified cold copies and sufficient capacity")
        # Remove manifests first. If interrupted, remaining objects stay protected.
        store = root / "review"
        for item in current["removeFiles"]:
            target = store / item["path"]
            checked(target)
            target.unlink()
        return current


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--generation", required=True, help="Name under D:/FitLabData/review-archive")
    parser.add_argument("--reviewed", action="append", required=True,
                        help="Attest a closed, fully reviewed run-attempt (repeatable)")
    parser.add_argument("--protect-inventory", action="append", type=Path, default=[],
                        help="Retention --plan JSON for any held evidence (repeatable)")
    parser.add_argument("--required-free-bytes", type=int, required=True)
    parser.add_argument("--apply", metavar="TOKEN", help="Operator only, use the token from the verified plan")
    args = parser.parse_args()
    reviewed = set(args.reviewed)
    protected = set()
    for source in args.protect_inventory:
        checked(source.absolute())
        data = json.loads(source.read_bytes())
        if data["run"] in reviewed:
            raise ValueError("A protected run cannot be selected for rotation")
        protected.update(inventory(data, data["run"]))
    if args.apply:
        # Use the installed admission lock so neither runner can acquire the lease
        # between revalidation and the final unlink.
        sys.path.insert(0, "D:/AI/disk-relief")
        from fitlab_job_storage import locked

        result = apply_plan(ROOT, args.generation, reviewed, protected,
                            args.required_free_bytes, args.apply, locked)
    else:
        result = plan(ROOT, args.generation, reviewed, protected, args.required_free_bytes)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, TypeError, KeyError) as error:
        sys.exit(str(error))
