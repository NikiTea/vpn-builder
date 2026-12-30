export const MOTION_EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];

export const MOTION_SPRING_NAV = {
  type: 'spring' as const,
  stiffness: 460,
  damping: 36,
};

export const MOTION_SPRING_PRESS = {
  type: 'spring' as const,
  stiffness: 520,
  damping: 32,
};

export const MOTION_ENTER = {
  duration: 0.22,
  ease: MOTION_EASE_OUT,
};

export const MOTION_TAB = {
  duration: 0.12,
  ease: 'easeOut' as const,
};

export const MOTION_DISCLOSURE = {
  duration: 0.22,
  ease: MOTION_EASE_OUT,
};

export const MOTION_SWAP = {
  initial: { opacity: 0, filter: 'blur(2px)', scale: 0.96 },
  animate: { opacity: 1, filter: 'blur(0px)', scale: 1 },
  exit: { opacity: 0, filter: 'blur(2px)', scale: 0.96 },
  transition: { duration: 0.14, ease: MOTION_EASE_OUT },
};
