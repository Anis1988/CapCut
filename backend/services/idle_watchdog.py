from __future__ import annotations

import os
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Callable, Optional

DEFAULT_IDLE_TIMEOUT_SECONDS = 20 * 60  # 20 minutes
PID_FILE = Path.home() / "Library" / "Caches" / "CapCutStudio" / "server.pid"


def close_studio_windows_macos(port: int = 8000) -> None:
    """Closes any open CapCut Studio browser app windows/tabs on macOS without touching other tabs."""
    if sys.platform != "darwin":
        return

    script = r'''
on run argv
  set targetPort to item 1 of argv
  set prefixA to "http://127.0.0.1:" & targetPort
  set prefixB to "http://localhost:" & targetPort

  set chromiumApps to {"Google Chrome", "Brave Browser", "Microsoft Edge", "Chromium"}
  repeat with appName in chromiumApps
    set appStr to appName as text
    try
      if application appStr is running then
        tell application appStr
          set winList to every window
          repeat with w in winList
            try
              set tabList to every tab of w
              repeat with ti from (count of tabList) to 1 by -1
                set t to item ti of tabList
                set u to ""
                try
                  set u to URL of t as text
                end try
                if u starts with prefixA or u starts with prefixB then
                  try
                    close t
                  end try
                end if
              end repeat
            end try
          end repeat
        end tell
      end if
    end try
  end repeat

  try
    if application "Safari" is running then
      tell application "Safari"
        set winList to every window
        repeat with w in winList
          try
            set tabList to every tab of w
            repeat with ti from (count of tabList) to 1 by -1
              set t to item ti of tabList
              set u to ""
              try
                set u to URL of t as text
              end try
              if u starts with prefixA or u starts with prefixB then
                try
                  close t
                end try
              end if
            end repeat
          end try
        end repeat
      end tell
    end if
  end try
end run
'''
    try:
        subprocess.run(
            ["osascript", "-", str(port)],
            input=script,
            text=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=5,
        )
    except Exception:
        pass


def notify_auto_close_macos(timeout_minutes: int) -> None:
    if sys.platform != "darwin":
        return
    msg = f"Closed automatically after {timeout_minutes} minutes of inactivity to save memory."
    try:
        subprocess.run(
            [
                "osascript",
                "-e",
                f'display notification "{msg}" with title "CapCut Studio"',
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=4,
        )
    except Exception:
        pass


def cleanup_pid_file() -> None:
    try:
        if PID_FILE.exists():
            PID_FILE.unlink(missing_ok=True)
    except OSError:
        pass


class IdleWatchdog:
    """
    Monitors real user activity and active render/transcription jobs.
    When idle for `timeout_seconds` (default 20 minutes) with no running jobs,
    cleanly closes the CapCut Studio browser window and terminates the backend process.
    """

    def __init__(
        self,
        timeout_seconds: Optional[int] = None,
        port: Optional[int] = None,
        check_interval: float = 10.0,
        shutdown_fn: Optional[Callable[[], None]] = None,
    ) -> None:
        if timeout_seconds is None:
            raw = os.environ.get("CAPCUT_IDLE_TIMEOUT_SEC", str(DEFAULT_IDLE_TIMEOUT_SECONDS))
            try:
                timeout_seconds = int(raw)
            except ValueError:
                timeout_seconds = DEFAULT_IDLE_TIMEOUT_SECONDS

        if port is None:
            try:
                port = int(os.environ.get("CAPCUT_PORT", "8000"))
            except ValueError:
                port = 8000

        self.timeout_seconds = max(0, int(timeout_seconds))
        self.port = port
        self.check_interval = max(0.05, float(check_interval))
        self._shutdown_fn = shutdown_fn
        self._lock = threading.Lock()
        self._last_activity = time.monotonic()
        self._shutting_down = False
        self._started = False
        self._stop_event = threading.Event()

    def touch(self, _source: str = "api") -> None:
        with self._lock:
            self._last_activity = time.monotonic()

    def seconds_idle(self) -> float:
        with self._lock:
            return max(0.0, time.monotonic() - self._last_activity)

    def status(self, has_active_jobs: bool = False) -> dict:
        idle = self.seconds_idle()
        enabled = self.timeout_seconds > 0
        remaining = max(0.0, self.timeout_seconds - idle) if enabled else 0.0
        return {
            "enabled": enabled,
            "timeout_seconds": self.timeout_seconds,
            "idle_seconds": round(idle, 1),
            "remaining_seconds": round(remaining, 1),
            "has_active_jobs": has_active_jobs,
            "shutting_down": self._shutting_down,
        }

    def trigger_shutdown(
        self,
        *,
        reason: str = "idle",
        close_windows: bool = True,
        notify: bool = True,
        delay_seconds: float = 0.25,
    ) -> bool:
        with self._lock:
            if self._shutting_down:
                return False
            self._shutting_down = True

        def _do_shutdown() -> None:
            if delay_seconds > 0:
                time.sleep(delay_seconds)
            if close_windows:
                close_studio_windows_macos(self.port)
            if notify and reason == "idle":
                mins = max(1, int(round(self.timeout_seconds / 60.0)))
                notify_auto_close_macos(mins)
            cleanup_pid_file()
            if self._shutdown_fn is not None:
                self._shutdown_fn()
            else:
                os.kill(os.getpid(), signal.SIGTERM)

        threading.Thread(target=_do_shutdown, daemon=True, name="capcut-shutdown").start()
        return True

    def start(self, has_active_jobs_fn: Callable[[], bool]) -> None:
        if self.timeout_seconds <= 0:
            return
        with self._lock:
            if self._started:
                return
            self._started = True
            self._last_activity = time.monotonic()

        def _loop() -> None:
            while not self._stop_event.wait(self.check_interval):
                if self._shutting_down:
                    return
                try:
                    if has_active_jobs_fn():
                        self.touch("active_job")
                        continue
                except Exception:
                    pass

                if self.seconds_idle() >= self.timeout_seconds:
                    self.trigger_shutdown(reason="idle", close_windows=True, notify=True, delay_seconds=0.1)
                    return

        threading.Thread(target=_loop, daemon=True, name="capcut-idle-watchdog").start()

    def stop(self) -> None:
        self._stop_event.set()


idle_watchdog = IdleWatchdog()
