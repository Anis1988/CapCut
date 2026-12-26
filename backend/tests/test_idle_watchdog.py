from __future__ import annotations

import sys
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from services.idle_watchdog import IdleWatchdog


def test_idle_watchdog_triggers_after_timeout() -> None:
    fired = threading.Event()
    wd = IdleWatchdog(
        timeout_seconds=1,
        check_interval=0.1,
        shutdown_fn=fired.set,
    )
    wd.start(lambda: False)
    try:
        assert fired.wait(timeout=3.0), "Expected idle watchdog to trigger shutdown after 1s"
    finally:
        wd.stop()
    print("[PASS] IdleWatchdog triggers shutdown after inactivity timeout")


def test_idle_watchdog_respects_active_jobs_and_touches() -> None:
    fired = threading.Event()
    busy = {"active": True}
    wd = IdleWatchdog(
        timeout_seconds=1,
        check_interval=0.1,
        shutdown_fn=fired.set,
    )
    wd.start(lambda: busy["active"])
    try:
        time.sleep(1.3)
        assert not fired.is_set(), "IdleWatchdog must NOT shut down while an active job is running"
        busy["active"] = False
        assert fired.wait(timeout=2.5), "IdleWatchdog should shut down once active job finishes and idle elapses"
    finally:
        wd.stop()
    print("[PASS] IdleWatchdog pauses while jobs run and shuts down after completion")


if __name__ == "__main__":
    test_idle_watchdog_triggers_after_timeout()
    test_idle_watchdog_respects_active_jobs_and_touches()
    print("ALL IDLE WATCHDOG TESTS PASSED")
