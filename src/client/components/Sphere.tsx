import { useEffect, useRef } from "react";
import type { AssistantState } from "../../shared/types";

interface Props {
  state: AssistantState;
  /** Returns the current audio level 0..1 (mic while listening, voice while speaking). */
  level?: () => number;
  size?: number;
  reducedMotion?: boolean;
  onClick?: () => void;
  label?: string;
}

type RGB = [number, number, number];

function cssRgb(name: string, fallback: RGB): RGB {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const parts = v.split(/\s+/).map(Number);
  return parts.length === 3 && parts.every((n) => Number.isFinite(n)) ? (parts as RGB) : fallback;
}

const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const rgba = (c: RGB, a: number) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

const ERROR: RGB = [255, 72, 92];
const THINK: RGB = [90, 200, 255];
const EXEC: RGB = [255, 196, 70];

// Fibonacci sphere points for the particle shell.
const POINTS = (() => {
  const n = 180;
  const out: [number, number, number][] = [];
  const g = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2;
    const r = Math.sqrt(1 - y * y);
    out.push([Math.cos(g * i) * r, y, Math.sin(g * i) * r]);
  }
  return out;
})();

/**
 * The assistant's "face": a living orb drawn on a canvas. Each state has its own
 * motion signature so it's readable at a glance without any text.
 */
export function Sphere({ state, level, size = 260, reducedMotion = false, onClick, label }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef(state);
  const levelRef = useRef(level);
  const changedAt = useRef(performance.now());
  stateRef.current = state;
  levelRef.current = level;

  useEffect(() => {
    changedAt.current = performance.now();
  }, [state]);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const W = size * 1.5; // room for glow and rings
    canvas.width = W * dpr;
    canvas.height = W * dpr;
    canvas.style.width = `${W}px`;
    canvas.style.height = `${W}px`;
    ctx.scale(dpr, dpr);

    let accent = cssRgb("--accent", [16, 214, 140]);
    let accent2 = cssRgb("--accent-2", [52, 245, 180]);
    const observer = new MutationObserver(() => {
      accent = cssRgb("--accent", accent);
      accent2 = cssRgb("--accent-2", accent2);
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-accent"] });

    let raf = 0;
    let smoothLevel = 0;
    let color: RGB = accent;
    let energy = 0.2;
    let spin = 0;
    let last = performance.now();
    let running = true;

    const draw = (now: number) => {
      if (!running) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const t = now / 1000;
      const st = stateRef.current;
      const sinceChange = (now - changedAt.current) / 1000;
      const lvl = Math.max(0, Math.min(1, levelRef.current?.() ?? 0));
      smoothLevel += (lvl - smoothLevel) * Math.min(1, dt * 12);

      // Target look per state.
      let target: RGB = accent;
      let targetEnergy = 0.18;
      let spinSpeed = 0.15;
      if (st === "listening") {
        target = accent2;
        targetEnergy = 0.35 + smoothLevel * 0.9;
        spinSpeed = 0.35;
      } else if (st === "thinking") {
        target = mix(accent, THINK, 0.55);
        targetEnergy = 0.45;
        spinSpeed = 1.3;
      } else if (st === "speaking") {
        target = accent2;
        targetEnergy = 0.3 + smoothLevel * 0.8;
        spinSpeed = 0.5;
      } else if (st === "executing") {
        target = mix(accent, EXEC, 0.55);
        targetEnergy = 0.5;
        spinSpeed = 2.2;
      } else if (st === "error") {
        target = ERROR;
        targetEnergy = 0.4;
        spinSpeed = 0.1;
      } else if (st === "success") {
        target = mix(accent2, [255, 255, 255], 0.15);
        targetEnergy = 0.55 * Math.max(0, 1 - sinceChange / 1.2) + 0.2;
        spinSpeed = 0.6;
      }
      if (reducedMotion) {
        spinSpeed *= 0.25;
        targetEnergy *= 0.5;
      }
      color = mix(color, target, Math.min(1, dt * 5));
      energy += (targetEnergy - energy) * Math.min(1, dt * 6);
      spin += spinSpeed * dt;

      const cx = W / 2;
      const cy = W / 2;
      const R = size * 0.34;
      let shakeX = 0;
      if (st === "error" && sinceChange < 0.5 && !reducedMotion) shakeX = Math.sin(sinceChange * 60) * 6 * (1 - sinceChange / 0.5);

      ctx.clearRect(0, 0, W, W);
      ctx.save();
      ctx.translate(shakeX, 0);

      // Outer glow.
      const glowR = R * (2.1 + energy * 0.5);
      const glow = ctx.createRadialGradient(cx, cy, R * 0.4, cx, cy, glowR);
      glow.addColorStop(0, rgba(color, 0.32 + energy * 0.2));
      glow.addColorStop(0.45, rgba(color, 0.1 + energy * 0.06));
      glow.addColorStop(1, rgba(color, 0));
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, W, W);

      // Listening ripples react to the voice level.
      if (st === "listening" || (st === "speaking" && !reducedMotion)) {
        for (let i = 0; i < 3; i++) {
          const phase = (t * (st === "listening" ? 0.7 : 0.9) + i / 3) % 1;
          const rr = R * (1.05 + phase * (0.55 + smoothLevel * 0.5));
          ctx.beginPath();
          ctx.arc(cx, cy, rr, 0, Math.PI * 2);
          ctx.strokeStyle = rgba(color, (1 - phase) * (0.25 + smoothLevel * 0.4));
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }

      // Success: single expanding ring.
      if (st === "success" && sinceChange < 1.4) {
        const p = sinceChange / 1.4;
        ctx.beginPath();
        ctx.arc(cx, cy, R * (1 + p * 0.9), 0, Math.PI * 2);
        ctx.strokeStyle = rgba(color, (1 - p) * 0.7);
        ctx.lineWidth = 3 * (1 - p) + 0.5;
        ctx.stroke();
      }

      // Liquid membrane: radius modulated by a few travelling sine waves.
      const steps = 120;
      const amp = R * (0.025 + energy * 0.09);
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const wobble =
          Math.sin(a * 3 + t * 1.7) * 0.5 +
          Math.sin(a * 5 - t * 2.3 + 1.3) * 0.3 +
          Math.sin(a * 7 + t * 3.1 + 0.7) * (0.15 + smoothLevel * 0.4) +
          Math.sin(a * 2 - t * 0.9) * 0.25;
        const r = R + wobble * amp + (st === "speaking" || st === "listening" ? smoothLevel * R * 0.08 : 0);
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      const body = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.4, R * 0.05, cx, cy, R * 1.15);
      body.addColorStop(0, rgba(mix(color, [255, 255, 255], 0.55), 0.95));
      body.addColorStop(0.25, rgba(color, 0.75));
      body.addColorStop(0.7, rgba(mix(color, [0, 0, 0], 0.65), 0.9));
      body.addColorStop(1, rgba([2, 6, 5], 0.95));
      ctx.fillStyle = body;
      ctx.shadowColor = rgba(color, 0.8);
      ctx.shadowBlur = 30 + energy * 30;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = rgba(mix(color, [255, 255, 255], 0.3), 0.55);
      ctx.stroke();

      // Particle shell rotating in 3D.
      const tilt = 0.45 + Math.sin(t * 0.3) * 0.1;
      const cosT = Math.cos(tilt);
      const sinT = Math.sin(tilt);
      const cosS = Math.cos(spin);
      const sinS = Math.sin(spin);
      const shellR = R * (0.8 + energy * 0.06);
      for (const [px, py, pz] of POINTS) {
        const x1 = px * cosS - pz * sinS;
        const z1 = px * sinS + pz * cosS;
        const y2 = py * cosT - z1 * sinT;
        const z2 = py * sinT + z1 * cosT;
        const depth = (z2 + 1) / 2; // 0 back .. 1 front
        const jitter = st === "thinking" || st === "executing" ? Math.sin(t * 4 + px * 9) * 0.04 : 0;
        const sx = cx + x1 * shellR * (1 + jitter);
        const sy = cy + y2 * shellR * (1 + jitter);
        ctx.beginPath();
        ctx.arc(sx, sy, 0.5 + depth * 1.4, 0, Math.PI * 2);
        ctx.fillStyle = rgba(mix(color, [255, 255, 255], 0.5 * depth), 0.12 + depth * 0.6);
        ctx.fill();
      }

      // Specular highlight.
      const spec = ctx.createRadialGradient(cx - R * 0.38, cy - R * 0.45, 0, cx - R * 0.38, cy - R * 0.45, R * 0.55);
      spec.addColorStop(0, "rgba(255,255,255,0.35)");
      spec.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = spec;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fill();

      // Orbit arcs for thinking / executing.
      if (st === "thinking" || st === "executing") {
        const n = st === "executing" ? 3 : 2;
        for (let i = 0; i < n; i++) {
          const rr = R * (1.22 + i * 0.12);
          const start = spin * (i % 2 ? -1.4 : 1) + (i * Math.PI * 2) / n;
          ctx.beginPath();
          ctx.arc(cx, cy, rr, start, start + Math.PI * (st === "executing" ? 0.5 : 0.75));
          ctx.strokeStyle = rgba(color, 0.65 - i * 0.15);
          ctx.lineWidth = 2;
          ctx.lineCap = "round";
          ctx.stroke();
        }
      }

      // Idle: a faint orbit ring.
      if (st === "idle") {
        ctx.beginPath();
        ctx.ellipse(cx, cy, R * 1.28, R * 0.32, -0.35 + Math.sin(t * 0.25) * 0.05, 0, Math.PI * 2);
        ctx.strokeStyle = rgba(color, 0.14);
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      ctx.restore();
      raf = requestAnimationFrame(draw);
    };

    const onVis = () => {
      if (document.hidden) {
        running = false;
        cancelAnimationFrame(raf);
      } else if (!running) {
        running = true;
        last = performance.now();
        raf = requestAnimationFrame(draw);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    raf = requestAnimationFrame(draw);
    return () => {
      running = false;
      cancelAnimationFrame(raf);
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [size, reducedMotion]);

  const W = size * 1.5;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label ?? "Ассистент"}
      className="relative grid place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent"
      style={{ width: size, height: size }}
      data-state={state}
      data-testid="sphere"
    >
      <canvas ref={canvasRef} className="pointer-events-none absolute" style={{ width: W, height: W, left: (size - W) / 2, top: (size - W) / 2 }} />
    </button>
  );
}
