"use client";

import { useEffect } from "react";
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";

/**
 * A number that animates from its previous value to the next one when the
 * chain updates (e.g. an escrow balance ticking up after a release).
 *
 * Respects prefers-reduced-motion: the value snaps instead of animating.
 * The value is formatted the same way the lobby formats its balances.
 */
export function CountUp({ value, className }: { value: number; className?: string }) {
  const reduced = useReducedMotion();
  const mv = useMotionValue(value);
  const text = useTransform(mv, (v) => v.toLocaleString("en-US", { maximumFractionDigits: 2 }));

  useEffect(() => {
    if (reduced) {
      mv.set(value);
      return;
    }
    const controls = animate(mv, value, { duration: 0.7, ease: "easeOut" });
    return () => controls.stop();
  }, [value, mv, reduced]);

  return <motion.span className={className}>{text}</motion.span>;
}
