'use client';

import React from 'react';
import { formatScore } from '@/lib/score';

interface ScoreGaugeProps {
  score: number | null | undefined;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  /** Color of the unfilled arc; the default suits the dark theme */
  trackColor?: string;
}

// Colors and glow effects for different score tiers: one warm-to-green ramp (crimson, orange,
// green, deep emerald), so a higher score always reads as "greener" without a hue jump
export const getScoreTier = (score: number) => {
  if (score <= 0) {
    return {
      color: '#64748b',       // Slate 500
      glow: 'transparent',
      label: 'NÖTR',
    };
  }
  if (score <= 25) {
    return {
      color: '#f43f5e',       // Rose 500 (crimson)
      glow: 'rgba(244, 63, 94, 0.25)',
      label: 'ZAYIF',
    };
  }
  if (score <= 50) {
    return {
      color: '#f97316',       // Orange 500
      glow: 'rgba(249, 115, 22, 0.25)',
      label: 'ORTA',
    };
  }
  if (score <= 75) {
    return {
      color: '#4ade80',       // Green 400
      glow: 'rgba(74, 222, 128, 0.22)',
      label: 'GÜÇLÜ',
    };
  }
  return {
    color: '#10b981',         // Emerald 500, deeper than the tier below
    glow: 'rgba(16, 185, 129, 0.4)',
    label: 'MÜKEMMEL',
  };
};

export default function ScoreGauge({
  score,
  size = 'md',
  className = '',
  trackColor = '#1e293b', // slate-800
}: ScoreGaugeProps) {
  const numScore = typeof score === 'number' && !isNaN(score) ? Math.max(0, Math.min(100, score)) : 0;
  const tier = getScoreTier(numScore);

  // Size Settings
  const config = {
    sm: {
      dimension: 38,
      strokeWidth: 3.5,
      fontSize: 'text-[11px]',
    },
    md: {
      dimension: 68,
      strokeWidth: 5.5,
      fontSize: 'text-lg',
    },
    lg: {
      dimension: 100,
      strokeWidth: 8,
      fontSize: 'text-2xl',
    },
  }[size];

  const radius = (config.dimension - config.strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const arcLength = circumference * 0.75;
  const progressLength = (numScore / 100) * arcLength;

  const formattedScore = score === undefined || score === null ? '--' : formatScore(numScore);

  return (
    <div
      className={`relative inline-flex items-center justify-center select-none shrink-0 ${className}`}
      style={{ width: config.dimension, height: config.dimension }}
      title={`Algoritmik Skor: ${formatScore(numScore)} / 100 (${tier.label})`}
    >
      <svg
        width={config.dimension}
        height={config.dimension}
        viewBox={`0 0 ${config.dimension} ${config.dimension}`}
        className="transform -rotate-[225deg]"
      >
        {/* Grey Trace (Track) */}
        <circle
          cx={config.dimension / 2}
          cy={config.dimension / 2}
          r={radius}
          fill="none"
          stroke={trackColor}
          strokeWidth={config.strokeWidth}
          strokeDasharray={`${arcLength} ${circumference}`}
          strokeLinecap="round"
        />

        {/* Colorful Progress Bar */}
        {numScore > 0 && (
          <circle
            cx={config.dimension / 2}
            cy={config.dimension / 2}
            r={radius}
            fill="none"
            stroke={tier.color}
            strokeWidth={config.strokeWidth}
            strokeDasharray={`${progressLength} ${circumference}`}
            strokeLinecap="round"
            className="transition-all duration-700 ease-out"
            style={{
              filter: `drop-shadow(0 0 4px ${tier.glow})`,
            }}
          />
        )}
      </svg>

      {/* Score */}
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span
          className={`font-data font-bold tracking-tighter ${config.fontSize} transition-colors duration-300`}
          style={{ color: tier.color }}
        >
          {formattedScore}
        </span>
      </div>
    </div>
  );
}