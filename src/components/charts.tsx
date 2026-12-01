"use client";

import { useId } from "react";
import { cn } from "@/lib/cn";

function smoothPath(points: Array<[number, number]>) {
  if (points.length < 2) return "";
  let d = `M ${points[0][0]} ${points[0][1]}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const current = points[i];
    const next = points[i + 1];
    const midX = (current[0] + next[0]) / 2;
    d += ` C ${midX} ${current[1]}, ${midX} ${next[1]}, ${next[0]} ${next[1]}`;
  }
  return d;
}

export function Sparkline({
  data,
  tone = "var(--accent)",
  width = 84,
  height = 26,
  fill = true,
}: {
  data: number[];
  tone?: string;
  width?: number;
  height?: number;
  fill?: boolean;
}) {
  const id = useId().replace(/:/g, "");
  const max = Math.max(...data);
  const min = Math.min(...data);
  const span = max - min || 1;
  const points = data.map((value, index) => {
    const x = (index / (data.length - 1)) * width;
    const y = height - 3 - ((value - min) / span) * (height - 6);
    return [x, y] as [number, number];
  });
  const line = smoothPath(points);
  const area = `${line} L ${width} ${height} L 0 ${height} Z`;

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden className="overflow-visible">
      <defs>
        <linearGradient id={`sp-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={tone} stopOpacity="0.24" />
          <stop offset="100%" stopColor={tone} stopOpacity="0" />
        </linearGradient>
      </defs>
      {fill ? <path d={area} fill={`url(#sp-${id})`} /> : null}
      <path d={line} fill="none" stroke={tone} strokeWidth="1.6" strokeLinecap="round" />
      <circle cx={points[points.length - 1][0]} cy={points[points.length - 1][1]} r="2.2" fill={tone} />
    </svg>
  );
}

export function AreaChart({
  labels,
  primary,
  secondary,
  className,
  height = 240,
}: {
  labels: string[];
  primary: number[];
  secondary?: number[];
  className?: string;
  height?: number;
}) {
  const id = useId().replace(/:/g, "");
  const width = 720;
  const padLeft = 44;
  const padBottom = 26;
  const padTop = 10;
  const plotW = width - padLeft - 8;
  const plotH = height - padBottom - padTop;

  const maxValue = Math.max(...primary, ...(secondary ?? []));
  const ceiling = Math.ceil(maxValue / 25000) * 25000;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((step) => Math.round(ceiling * step));

  const toPoints = (values: number[]) =>
    values.map((value, index) => {
      const x = padLeft + (index / (values.length - 1)) * plotW;
      const y = padTop + plotH - (value / ceiling) * plotH;
      return [x, y] as [number, number];
    });

  const primaryPoints = toPoints(primary);
  const secondaryPoints = secondary ? toPoints(secondary) : [];
  const primaryLine = smoothPath(primaryPoints);
  const primaryArea = `${primaryLine} L ${padLeft + plotW} ${padTop + plotH} L ${padLeft} ${padTop + plotH} Z`;
  const last = primaryPoints[primaryPoints.length - 1];

  const formatTick = (value: number) => (value === 0 ? "0" : `${Math.round(value / 1000)}k`);

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className={cn("w-full", className)}
      role="img"
      aria-label="Revenue and expenses over the last six months"
    >
      <defs>
        <linearGradient id={`area-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--chart-1)" stopOpacity="0.2" />
          <stop offset="100%" stopColor="var(--chart-1)" stopOpacity="0.01" />
        </linearGradient>
      </defs>

      {ticks.map((tick) => {
        const y = padTop + plotH - (tick / ceiling) * plotH;
        return (
          <g key={tick}>
            <line
              x1={padLeft}
              x2={padLeft + plotW}
              y1={y}
              y2={y}
              stroke="var(--grid)"
              strokeWidth="1"
              strokeDasharray={tick === 0 ? undefined : "3 5"}
            />
            <text x={padLeft - 10} y={y + 4} textAnchor="end" fontSize="10.5" fill="var(--muted)">
              {formatTick(tick)}
            </text>
          </g>
        );
      })}

      <path d={primaryArea} fill={`url(#area-${id})`} />
      <path d={primaryLine} fill="none" stroke="var(--chart-1)" strokeWidth="2.2" strokeLinecap="round" />

      {secondary ? (
        <path
          d={smoothPath(secondaryPoints)}
          fill="none"
          stroke="var(--chart-3)"
          strokeWidth="1.7"
          strokeDasharray="5 5"
          strokeLinecap="round"
        />
      ) : null}

      {labels.map((label, index) => (
        <text
          key={label + index}
          x={padLeft + (index / (labels.length - 1)) * plotW}
          y={height - 8}
          textAnchor={index === 0 ? "start" : index === labels.length - 1 ? "end" : "middle"}
          fontSize="10.5"
          fill="var(--muted)"
        >
          {label}
        </text>
      ))}

      <circle cx={last[0]} cy={last[1]} r="4.5" fill="var(--surface)" stroke="var(--chart-1)" strokeWidth="2.2" />
    </svg>
  );
}

export function GroupedBars({
  labels,
  primary,
  secondary,
  height = 220,
}: {
  labels: string[];
  primary: number[];
  secondary: number[];
  height?: number;
}) {
  const width = 720;
  const padLeft = 44;
  const padBottom = 26;
  const padTop = 12;
  const plotW = width - padLeft - 8;
  const plotH = height - padBottom - padTop;
  const max = Math.max(...primary, ...secondary);
  const ceiling = Math.ceil(max / 20000) * 20000;
  const groupW = plotW / labels.length;
  const barW = Math.min(26, groupW / 2.8);
  const ticks = [0, 0.5, 1].map((step) => Math.round(ceiling * step));

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img" aria-label="Revenue against expenses">
      {ticks.map((tick) => {
        const y = padTop + plotH - (tick / ceiling) * plotH;
        return (
          <g key={tick}>
            <line
              x1={padLeft}
              x2={padLeft + plotW}
              y1={y}
              y2={y}
              stroke="var(--grid)"
              strokeDasharray={tick === 0 ? undefined : "3 5"}
            />
            <text x={padLeft - 10} y={y + 4} textAnchor="end" fontSize="10.5" fill="var(--muted)">
              {tick === 0 ? "0" : `${Math.round(tick / 1000)}k`}
            </text>
          </g>
        );
      })}

      {labels.map((label, index) => {
        const groupX = padLeft + index * groupW;
        const primaryH = (primary[index] / ceiling) * plotH;
        const secondaryH = (secondary[index] / ceiling) * plotH;
        return (
          <g key={label}>
            <rect
              x={groupX + groupW / 2 - barW - 3}
              y={padTop + plotH - primaryH}
              width={barW}
              height={primaryH}
              rx="4"
              fill="var(--chart-1)"
            />
            <rect
              x={groupX + groupW / 2 + 3}
              y={padTop + plotH - secondaryH}
              width={barW}
              height={secondaryH}
              rx="4"
              fill="var(--chart-3)"
              opacity="0.55"
            />
            <text x={groupX + groupW / 2} y={height - 8} textAnchor="middle" fontSize="10.5" fill="var(--muted)">
              {label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function Donut({
  data,
  centerLabel,
  centerValue,
  size = 168,
}: {
  data: { label: string; value: number; tone: string }[];
  centerLabel: string;
  centerValue: string;
  size?: number;
}) {
  const stroke = 18;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const total = data.reduce((sum, item) => sum + item.value, 0);
  let offset = 0;

  return (
    <div className="flex items-center gap-5">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
          <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--surface-3)" strokeWidth={stroke} />
          {data.map((item) => {
            const length = (item.value / total) * circumference;
            const dash = `${Math.max(0, length - 3)} ${circumference}`;
            const element = (
              <circle
                key={item.label}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={item.tone}
                strokeWidth={stroke}
                strokeDasharray={dash}
                strokeDashoffset={-offset}
                strokeLinecap="round"
              />
            );
            offset += length;
            return element;
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-[10.5px] font-medium text-muted">{centerLabel}</span>
          <span className="tnum text-[19px] font-semibold tracking-[-0.03em] text-ink">{centerValue}</span>
        </div>
      </div>
      <ul className="min-w-0 flex-1 space-y-2.5">
        {data.map((item) => (
          <li key={item.label} className="flex items-center gap-2 text-[12px]">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: item.tone }} />
            <span className="min-w-0 flex-1 truncate text-ink-2">{item.label}</span>
            <span className="tnum font-medium text-ink">{item.value}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
