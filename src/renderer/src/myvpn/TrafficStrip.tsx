import { memo, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { TrafficStats } from '../../../shared/types';
import { I18N, type I18nStrings } from '../lib/i18n';
import { useI18n } from '../lib/i18nContext';
import { MOTION_DISCLOSURE } from '../lib/motionTokens';

function formatBytes(bytes: number, tr: I18nStrings = I18N.ru): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return `0 ${tr.unitB}`;
  if (bytes < 1024) return `${Math.round(bytes)} ${tr.unitB}`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ${tr.unitKb}`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} ${tr.unitMb}`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} ${tr.unitGb}`;
}

export function formatRate(bps: number, tr: I18nStrings = I18N.ru): string {
  if (!Number.isFinite(bps) || bps <= 0) return `0 ${tr.unitKbs}`;
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(0)} ${tr.unitKbs}`;
  return `${(bps / (1024 * 1024)).toFixed(2)} ${tr.unitMbs}`;
}

export const TrafficStrip = memo(function TrafficStrip({
  active,
  externalTraffic,
  compact = false,
}: {
  active: boolean;
  compact?: boolean;
  externalTraffic?: TrafficStats | null;
}) {
  const { tr } = useI18n();
  const [liveTraffic, setLiveTraffic] = useState<TrafficStats | null>(null);

  useEffect(() => {
    if (!active) {
      setLiveTraffic(null);
      return;
    }
    if (typeof window === 'undefined' || !window.vpnApi?.onTraffic) return;
    const unsub = window.vpnApi.onTraffic((stats) => {
      setLiveTraffic(stats);
    });
    return () => {
      unsub();
    };
  }, [active]);

  const traffic = externalTraffic ?? liveTraffic;

  return (
    <AnimatePresence initial={false}>
      {active && (traffic || compact) && (
        <motion.div
          key="traffic-strip"
          className={compact ? "traffic-strip mono home-rates" : "traffic-strip mono"}
          aria-label={tr.trafficAria}
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          transition={MOTION_DISCLOSURE}
          style={{ overflow: 'hidden' }}
        >
          <span>↓ {formatRate(traffic?.downBps ?? 0, tr)}</span>
          <span>↑ {formatRate(traffic?.upBps ?? 0, tr)}</span>
          {!compact && traffic && <span className="muted">
            {tr.trafficSessionPrefix} ↓ {formatBytes(traffic.totalDown, tr)} / ↑ {formatBytes(traffic.totalUp, tr)}
          </span>}
        </motion.div>
      )}
    </AnimatePresence>
  );
});
