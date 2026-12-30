import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown, ChevronUp, Terminal } from 'lucide-react';
import type { AppLogEvent } from '../../shared/types';
import { MOTION_DISCLOSURE } from './lib/motionTokens';
import { explainError, stripAnsi } from './lib/errorHints';
import { useI18n } from './lib/i18nContext';

export type LogEntry = AppLogEvent & { id?: number };

interface ConsoleDrawerProps {
  logs: LogEntry[];
  title?: string;
  defaultOpen?: boolean;
}

export const ConsoleDrawer = React.memo(function ConsoleDrawer({
  logs,
  title,
  defaultOpen = false,
}: ConsoleDrawerProps) {
  const { locale } = useI18n();
  const resolvedTitle = title ?? (locale === 'en' ? 'Activity log' : 'Лог работы');
  const emptyLogsText = locale === 'en' ? 'Operation logs will appear here...' : 'Логи операций появятся здесь...';
  const [open, setOpen] = useState(defaultOpen);
  useEffect(() => {
    if (defaultOpen) setOpen(true);
  }, [defaultOpen]);
  const bodyRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const lastLog = logs.length > 0 ? logs[logs.length - 1] : null;
  const errorCount = useMemo(() => logs.filter((l) => l.level === 'error').length, [logs]);

  useEffect(() => {
    const el = bodyRef.current;
    if (!open || !el || !stickToBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [open, logs]);

  const handleScroll = () => {
    const el = bodyRef.current;
    if (!el) return;
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  };

  return (
    <section className="console-drawer" aria-label={resolvedTitle}>
      <button
        type="button"
        className="console-drawer-toggle"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="console-drawer-left">
          <Terminal size={15} className="console-drawer-icon" />
          <span className="console-drawer-title">{resolvedTitle}</span>
          <span className={`console-pill ${errorCount > 0 ? 'console-pill-err' : ''}`}>
            {logs.length}
          </span>
        </span>
        {lastLog && !open && (
          <span className={`console-preview ds-mono ${lastLog.level}`}>
            [{lastLog.time}] [{lastLog.source}] {stripAnsi(lastLog.message)}
          </span>
        )}
        <span className="console-drawer-chevron">
          {open ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
        </span>
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="console-body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={MOTION_DISCLOSURE}
            className="console-drawer-motion"
          >
            <div ref={bodyRef} className="console-drawer-body ds-mono" onScroll={handleScroll}>
              {logs.length === 0 ? (
                <div className="muted">{emptyLogsText}</div>
              ) : (
                logs.map((l, idx) => {
                  const cleanMsg = stripAnsi(l.message);
                  const hint = l.level === 'error' || l.level === 'warn' ? explainError(cleanMsg) : null;
                  return (
                    <div key={l.id ?? idx} className={`log-line ${l.level}`}>
                      <div>
                        [{l.time}] [{l.source}] {cleanMsg}
                      </div>
                      {hint && <div className="log-hint">→ {hint}</div>}
                    </div>
                  );
                })
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
});
