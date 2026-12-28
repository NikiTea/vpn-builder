import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { MOTION_DISCLOSURE } from '../lib/motionTokens';

export interface HomeGuideItem {
  id: string;
  label: string;
  actionLabel: string;
  onAction: () => void;
}

export function HomeGuideRow({
  title,
  viewLabel,
  hideLabel,
  items,
  onHide,
}: {
  title: string;
  viewLabel: string;
  hideLabel: string;
  items: HomeGuideItem[];
  onHide: () => void;
}) {
  const [expanded, setExpanded] = useState(false);

  if (items.length === 0) return null;

  return (
    <section className="home-guide-card" aria-label={title}>
      <div className="home-guide-bar">
        <span className="home-guide-title">
          {title} · {items.length}
        </span>
        <div className="row-wrap">
          <button
            type="button"
            className="ds-btn ds-btn-ghost sm"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? hideLabel : viewLabel}
          </button>
          <button type="button" className="ds-btn ds-btn-ghost sm" onClick={onHide}>
            {hideLabel}
          </button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.ul
            key="home-guide-list"
            className="home-guide-list"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={MOTION_DISCLOSURE}
            style={{ overflow: 'hidden' }}
          >
            {items.map((item) => (
              <li key={item.id} className="home-guide-item">
                <span>{item.label}</span>
                <button type="button" className="sm" onClick={item.onAction}>
                  {item.actionLabel}
                </button>
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </section>
  );
}
