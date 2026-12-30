import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { motion, useSpring, type MotionValue } from 'motion/react';

const Parallax = createContext<{ x: MotionValue<number>; y: MotionValue<number> } | null>(null);
const spring = { stiffness: 65, damping: 20 };

export function StarfieldProvider({ animated, children }: { animated: boolean; children: ReactNode }) {
  const x = useSpring(0, spring);
  const y = useSpring(0, spring);
  const [active, setActive] = useState(false);

  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setActive(animated && !preference.matches && !document.hidden);
    update();
    preference.addEventListener('change', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      preference.removeEventListener('change', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [animated]);

  useEffect(() => {
    if (!active) return;
    const move = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      x.set((0.5 - event.clientX / window.innerWidth) * 14);
      y.set((0.5 - event.clientY / window.innerHeight) * 14);
    };
    const reset = () => { x.set(0); y.set(0); };
    window.addEventListener('pointermove', move, { passive: true });
    document.documentElement.addEventListener('pointerleave', reset);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('pointermove', move);
      document.documentElement.removeEventListener('pointerleave', reset);
      window.removeEventListener('blur', reset);
      x.jump(0);
      y.jump(0);
    };
  }, [active, x, y]);

  return <Parallax.Provider value={active ? { x, y } : null}>{children}</Parallax.Provider>;
}

export function Starfield() {
  const offset = useContext(Parallax);
  return (
    <div className="starfield" aria-hidden="true" data-moving={Boolean(offset)}>
      <motion.div className="starfield-depth" style={offset ?? { x: 0, y: 0 }}>
        <i className="stars-far" /><i className="stars-middle" /><i className="stars-near" />
      </motion.div>
    </div>
  );
}
