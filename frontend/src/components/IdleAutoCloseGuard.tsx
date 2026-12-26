import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Clock, Power } from 'lucide-react';

interface IdleAutoCloseGuardProps {
  isBusy: boolean;
  timeoutMinutes?: number;
  warningSeconds?: number;
  onBeforeAutoClose?: () => Promise<void> | void;
}

const HEARTBEAT_INTERVAL_MS = 60 * 1000;
const MOUSEMOVE_THROTTLE_MS = 5 * 1000;

export const IdleAutoCloseGuard: React.FC<IdleAutoCloseGuardProps> = ({
  isBusy,
  timeoutMinutes = 20,
  warningSeconds = 60,
  onBeforeAutoClose,
}) => {
  const timeoutMs = Math.max(60_000, timeoutMinutes * 60 * 1000);
  const warningMs = Math.min(timeoutMs - 10_000, Math.max(15_000, warningSeconds * 1000));

  const lastActivityRef = useRef<number>(Date.now());
  const lastMouseMoveRef = useRef<number>(0);
  const lastHeartbeatRef = useRef<number>(Date.now());
  const closingRef = useRef<boolean>(false);
  const isBusyRef = useRef<boolean>(isBusy);
  const onBeforeCloseRef = useRef(onBeforeAutoClose);

  isBusyRef.current = isBusy;
  onBeforeCloseRef.current = onBeforeAutoClose;

  const [remainingSec, setRemainingSec] = useState<number | null>(null);
  const [closedByIdle, setClosedByIdle] = useState<boolean>(false);

  const sendHeartbeat = useCallback(() => {
    lastHeartbeatRef.current = Date.now();
    fetch('/api/system/heartbeat', { method: 'POST', keepalive: true }).catch(() => {});
  }, []);

  const recordActivity = useCallback(
    (forceHeartbeat = false) => {
      if (closingRef.current) return;
      const now = Date.now();
      lastActivityRef.current = now;
      setRemainingSec((prev) => (prev !== null ? null : prev));
      if (forceHeartbeat || now - lastHeartbeatRef.current >= HEARTBEAT_INTERVAL_MS) {
        sendHeartbeat();
      }
    },
    [sendHeartbeat],
  );

  // Track real user interactions anywhere in the window
  useEffect(() => {
    const onActiveEvent = () => recordActivity(false);
    const onMouseMove = () => {
      const now = Date.now();
      if (now - lastMouseMoveRef.current >= MOUSEMOVE_THROTTLE_MS) {
        lastMouseMoveRef.current = now;
        recordActivity(false);
      }
    };

    const events: Array<keyof WindowEventMap> = [
      'pointerdown',
      'keydown',
      'wheel',
      'touchstart',
      'input',
      'change',
      'dragover',
      'drop',
    ];

    events.forEach((ev) => window.addEventListener(ev, onActiveEvent, { passive: true }));
    window.addEventListener('mousemove', onMouseMove, { passive: true });

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, onActiveEvent));
      window.removeEventListener('mousemove', onMouseMove);
    };
  }, [recordActivity]);

  // Monitor idle countdown every second; pause while playback/exports/transcriptions are running
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (closingRef.current) return;
      const now = Date.now();

      if (isBusyRef.current) {
        lastActivityRef.current = now;
        setRemainingSec((prev) => (prev !== null ? null : prev));
        if (now - lastHeartbeatRef.current >= HEARTBEAT_INTERVAL_MS) {
          sendHeartbeat();
        }
        return;
      }

      const idleMs = now - lastActivityRef.current;

      // Keep backend synced while user was active within the last heartbeat window
      if (idleMs < HEARTBEAT_INTERVAL_MS && now - lastHeartbeatRef.current >= HEARTBEAT_INTERVAL_MS) {
        sendHeartbeat();
      }

      if (idleMs >= timeoutMs) {
        closingRef.current = true;
        setRemainingSec(null);
        setClosedByIdle(true);

        const shutdownSequence = async () => {
          try {
            if (onBeforeCloseRef.current) {
              await Promise.race([
                Promise.resolve(onBeforeCloseRef.current()),
                new Promise((resolve) => window.setTimeout(resolve, 2500)),
              ]);
            }
          } catch {
            // Best-effort save before closing
          }

          try {
            await fetch('/api/system/shutdown', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ reason: 'idle', close_windows: true, notify: true }),
              keepalive: true,
            });
          } catch {
            // Backend may already be shutting down via its own watchdog
          }

          try {
            window.close();
          } catch {
            // Fallback screen stays visible if browser blocks script window.close()
          }
        };

        void shutdownSequence();
        return;
      }

      if (idleMs >= timeoutMs - warningMs) {
        const secsLeft = Math.max(1, Math.ceil((timeoutMs - idleMs) / 1000));
        setRemainingSec(secsLeft);
      } else {
        setRemainingSec((prev) => (prev !== null ? null : prev));
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [timeoutMs, warningMs, sendHeartbeat]);

  if (closedByIdle) {
    return (
      <div className="fixed inset-0 z-[100] bg-studio-bg/95 backdrop-blur-md flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl bg-studio-panel border border-studio-border p-6 text-center space-y-3 shadow-2xl">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-cyan-400/15 border border-cyan-400/35 flex items-center justify-center text-cyan-300">
            <Power className="w-6 h-6" />
          </div>
          <h2 className="text-base font-semibold text-white">
            CapCut Studio Closed After {timeoutMinutes} Min of Inactivity
          </h2>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Your project edits were saved and the background engine has stopped to free Mac memory.
            You can close this tab or click <strong>CapCut Studio</strong> in your Dock whenever you are ready to continue.
          </p>
        </div>
      </div>
    );
  }

  if (remainingSec === null) return null;

  return (
    <div className="fixed bottom-9 left-1/2 -translate-x-1/2 z-[90] px-4 py-2.5 rounded-xl bg-amber-500/20 border border-amber-400/60 backdrop-blur-md shadow-2xl flex items-center gap-3 text-xs text-amber-100">
      <Clock className="w-4 h-4 text-amber-300 shrink-0" />
      <span>
        Inactive for {timeoutMinutes - 1} min — saving &amp; closing in{' '}
        <strong className="font-mono text-white">{remainingSec}s</strong> to free memory.
      </span>
      <button
        onClick={() => recordActivity(true)}
        className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-zinc-950 font-semibold transition shrink-0"
      >
        Keep Open
      </button>
    </div>
  );
};
