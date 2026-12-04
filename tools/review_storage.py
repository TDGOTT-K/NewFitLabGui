"""Project review growth against the installed, unchanged shared runner guard."""

import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import shutil
import sys


ROOT = Path("D:/FitLabData")
GUARD = Path("D:/AI/disk-relief/fitlab_job_storage.py")
REPO = "NewFitLabGui"
D_FLOOR = 10 * 1024**3
SHARED_LIMIT = 10_000_000_000
SHARED_RESERVE = 1_000_000_000
POLICY = json.loads(Path(__file__).with_name("review-capacity.json").read_bytes())


def installed_storage():
    if not GUARD.is_file() or GUARD.resolve(strict=True) != GUARD:
        raise ValueError("Missing or linked installed FitLab storage guard")
    spec = importlib.util.spec_from_file_location("fitlab_job_storage", GUARD)
    storage = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(storage)
    if (storage.ROOT != ROOT or storage.LEASE != ROOT / "ci-lease.json" or
            storage.LIMIT != SHARED_LIMIT or storage.RESERVE != SHARED_RESERVE):
        raise ValueError("Installed FitLab shared storage policy changed")
    return storage


def peak_bytes(chunks):
    """Count both names while each staging hardlink and its final path coexist."""
    extra = peak = 0
    for size in chunks:
        peak = max(peak, extra + 2 * size)
        extra += size
    return peak


def require_growth(storage, logical, physical):
    """Caller holds the installed lock; use its own live aggregate, not a second inventory."""
    if not 0 <= physical <= logical:
        raise ValueError("Invalid projected review growth")
    output = io.StringIO()
    try:
        with contextlib.redirect_stdout(output):
            storage.admit(None)
    except RuntimeError as error:
        if output.getvalue():
            raise ValueError(f"{error} {output.getvalue().strip()}") from error
        raise
    match = re.fullmatch(r"Active CI, checkouts, local scratch and retained review bytes: ([0-9]+)/([0-9]+)\s*",
                         output.getvalue())
    if match is None or int(match[2]) != storage.LIMIT:
        raise ValueError("Cannot verify shared active bytes from the installed guard")
    used = int(match[1])
    available = storage.LIMIT - storage.RESERVE - used
    if logical > available:
        raise ValueError(f"Shared active budget: {used} used + {logical} projected > "
                         f"{storage.LIMIT - storage.RESERVE} bytes (shortfall {logical - available})")
    free_d = shutil.disk_usage("D:/").free
    if physical > free_d - D_FLOOR:
        raise ValueError(f"D: operating headroom: {free_d} free - {physical} projected < "
                         f"{D_FLOOR} bytes (shortfall {D_FLOOR + physical - free_d})")
    return {"sharedUsed": used, "sharedRemaining": available - logical, "dRemaining": free_d - physical - D_FLOOR}


def require_runner_growth(storage, logical, physical):
    """Do not accept worker/local/manual calls for the live JS retention path."""
    workspace = storage.CHECKOUT[REPO]
    run = os.environ.get("GITHUB_RUN_ID", "")
    attempt = os.environ.get("GITHUB_RUN_ATTEMPT", "")
    if (os.environ.get("GITHUB_REPOSITORY") != "TDGOTT-K/" + REPO or
            not all(re.fullmatch(r"[1-9][0-9]*", value) for value in (run, attempt)) or
            Path(os.environ.get("GITHUB_WORKSPACE", "")) != workspace or Path.cwd() != workspace):
        raise ValueError("Expected the admitted GUI runner checkout and exact run identity")
    with storage.locked():
        storage.ordinary(storage.LEASE)
        pid = storage.worker()
        created = storage.stamp(pid)
        expected = {"key": f"{REPO}-{run}-{attempt}", "pid": pid, "created": created}
        if not created or not storage.LEASE.is_file() or json.loads(storage.LEASE.read_bytes()) != expected:
            raise ValueError("GUI runner does not own the shared storage lease")
        return require_growth(storage, logical, physical)


if __name__ == "__main__":
    try:
        if len(sys.argv) != 3 or any(not re.fullmatch(r"[0-9]+", value) for value in sys.argv[1:]):
            raise ValueError("Expected projected logical and physical review bytes")
        result = require_runner_growth(installed_storage(), int(sys.argv[1]), int(sys.argv[2]))
        print("Projected shared review capacity:", json.dumps(result))
    except (OSError, RuntimeError, ValueError, KeyError) as error:
        sys.exit(str(error))
