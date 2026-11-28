"use client";

import { useEffect, useRef, useState } from "react";

interface Spring {
  x: number;
  v: number;
  t: number;
  k: number;
  c: number;
}

const makeSpring = (x: number, k = 400, c = 30, reduce = false): Spring => ({
  x,
  v: 0,
  t: x,
  k,
  c: reduce ? 2 * Math.sqrt(k) : c,
});

const stepSpring = (s: Spring, dt: number) => {
  const a = -s.k * (s.x - s.t) - s.c * s.v;
  s.v += a * dt;
  s.x += s.v * dt;
};

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

const IDLE_W = 176;
const LOAD_W = 36;
const DONE_W = 112;
const TICK_LEN = 22;

export default function RefineSignnithButton({
  onClick,
  isDark = true,
}: {
  onClick: () => void;
  isDark?: boolean;
}) {
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const txtRef = useRef<HTMLSpanElement | null>(null);
  const spinRef = useRef<HTMLSpanElement | null>(null);
  const doneRef = useRef<HTMLSpanElement | null>(null);
  const tickRef = useRef<SVGPathElement | null>(null);
  const [sentLabel, setSentLabel] = useState(false);

  const stateRef = useRef<{
    phase: "idle" | "load" | "done";
    rot: number;
    raf: number;
    last: number;
    timers: ReturnType<typeof setTimeout>[];
    W: Spring;
    T: Spring;
    P: Spring;
    D: Spring;
    G: Spring;
    K: Spring;
  } | null>(null);

  useEffect(() => {
    const reduce =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    stateRef.current = {
      phase: "idle",
      rot: 0,
      raf: 0,
      last: 0,
      timers: [],
      W: makeSpring(IDLE_W, 300, 22, reduce),
      T: makeSpring(1, 400, 30, reduce),
      P: makeSpring(0, 300, 28, reduce),
      D: makeSpring(0, 220, 20, reduce),
      G: makeSpring(0, 200, 30, reduce),
      K: makeSpring(0, 120, 20, reduce),
    };
    return () => {
      const st = stateRef.current;
      if (!st) return;
      st.timers.forEach(clearTimeout);
      if (st.raf) cancelAnimationFrame(st.raf);
    };
  }, []);

  const inverse = isDark ? "#ffffff" : "#0e0f11";
  const onInverse = isDark ? "#000000" : "#f4f3f1";

  const renderDom = () => {
    const st = stateRef.current;
    const btn = btnRef.current;
    const txt = txtRef.current;
    const spin = spinRef.current;
    const done = doneRef.current;
    const tick = tickRef.current;
    if (!st || !btn || !txt || !spin || !done || !tick) return;

    btn.style.width = st.W.x.toFixed(2) + "px";
    const g = clamp(st.G.x, 0, 1);
    btn.style.background =
      g > 0.01 ? `color-mix(in srgb, #34d17a ${(g * 100).toFixed(1)}%, ${inverse})` : inverse;
    txt.style.opacity = clamp(st.T.x, 0, 1).toFixed(3);
    txt.style.transform = `translateY(${((1 - st.T.x) * 14).toFixed(2)}px)`;
    spin.style.opacity = clamp(st.P.x, 0, 1).toFixed(3);
    spin.style.transform = `rotate(${st.rot % 360}deg) scale(${(
      0.6 +
      0.4 * clamp(st.P.x, 0, 1.2)
    ).toFixed(3)})`;
    done.style.opacity = clamp(st.D.x, 0, 1).toFixed(3);
    done.style.transform = `translateY(${((1 - st.D.x) * 12).toFixed(2)}px)`;
    tick.style.strokeDashoffset = (TICK_LEN * (1 - clamp(st.K.x, 0, 1))).toFixed(2);
  };

  const startLoop = () => {
    const st = stateRef.current;
    if (!st || st.raf) return;
    st.last = performance.now();
    const tick = (now: number) => {
      const cur = stateRef.current;
      if (!cur) return;
      const dt = Math.min((now - cur.last) / 1000, 1 / 30);
      cur.last = now;
      cur.rot += dt * 360 * 1.4;
      const springs = [cur.W, cur.T, cur.P, cur.D, cur.G, cur.K];
      for (let i = 0; i < 4; i++) springs.forEach((s) => stepSpring(s, dt / 4));
      renderDom();
      const settled =
        cur.phase === "idle" &&
        springs.every((s) => Math.abs(s.x - s.t) < 0.01 && Math.abs(s.v) < 0.01);
      if (!settled) {
        cur.raf = requestAnimationFrame(tick);
      } else {
        cur.raf = 0;
      }
    };
    st.raf = requestAnimationFrame(tick);
  };

  const handleClick = () => {
    const st = stateRef.current;
    if (!st || st.phase !== "idle") return;
    st.timers.forEach(clearTimeout);
    st.timers = [];
    st.phase = "load";
    st.T.t = 0;
    st.W.t = LOAD_W;
    st.P.t = 1;
    startLoop();
    st.timers.push(
      setTimeout(() => {
        st.phase = "done";
        st.P.t = 0;
        st.W.t = DONE_W;
        st.G.t = 1;
        st.D.t = 1;
        setSentLabel(true);
        st.timers.push(
          setTimeout(() => {
            st.K.t = 1;
          }, 140),
        );
        st.timers.push(
          setTimeout(() => {
            onClick();
          }, 350),
        );
      }, 900),
    );
    st.timers.push(
      setTimeout(() => {
        st.phase = "idle";
        st.D.t = 0;
        st.G.t = 0;
        st.K.t = 0;
        st.W.t = IDLE_W;
        setSentLabel(false);
        st.timers.push(
          setTimeout(() => {
            st.T.t = 1;
          }, 120),
        );
      }, 2800),
    );
  };

  return (
    <button
      ref={btnRef}
      type="button"
      onClick={handleClick}
      aria-live="polite"
      aria-label={sentLabel ? "Sent" : undefined}
      style={{
        position: "relative",
        width: IDLE_W,
        height: 36,
        border: 0,
        borderRadius: 999,
        background: inverse,
        color: onInverse,
        cursor: "pointer",
        overflow: "hidden",
        flexShrink: 0,
        fontFamily: 'Inter, "Helvetica Neue", Arial, sans-serif',
        fontSize: 13,
        fontWeight: 600,
        userSelect: "none",
        WebkitUserSelect: "none",
      }}
    >
      <span
        ref={txtRef}
        style={{
          position: "absolute",
          inset: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          whiteSpace: "nowrap",
          willChange: "transform, opacity",
        }}
      >
        Refine with Signnith
      </span>
      <span
        ref={spinRef}
        aria-hidden="true"
        style={{
          position: "absolute",
          left: "50%",
          top: "50%",
          width: 18,
          height: 18,
          margin: "-9px 0 0 -9px",
          borderRadius: "50%",
          background: `conic-gradient(from 0deg, rgba(0,0,0,0) 0 10%, ${onInverse} 85%, rgba(0,0,0,0) 85%)`,
          WebkitMaskImage: "radial-gradient(circle closest-side, transparent 68%, #000 72%)",
          maskImage: "radial-gradient(circle closest-side, transparent 68%, #000 72%)",
          opacity: 0,
          willChange: "transform, opacity",
        }}
      />
      <span
        ref={doneRef}
        style={{
          position: "absolute",
          inset: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          whiteSpace: "nowrap",
          color: "#04140a",
          opacity: 0,
          willChange: "transform, opacity",
        }}
      >
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          style={{
            width: 17,
            height: 17,
            fill: "none",
            stroke: "currentColor",
            strokeWidth: 2.6,
            strokeLinecap: "round",
            strokeLinejoin: "round",
          }}
        >
          <path
            ref={tickRef}
            d="M5 12.5l4.5 4.5L19 7.5"
            strokeDasharray={TICK_LEN}
            strokeDashoffset={TICK_LEN}
          />
        </svg>
        <b>Sent</b>
      </span>
    </button>
  );
}
