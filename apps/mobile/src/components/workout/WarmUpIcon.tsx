import Svg, { Rect } from "react-native-svg";

interface WarmUpIconProps {
  color?: string;
  size?: number;
}

/** Ascending bars — ramp-up sets, distinct from streak flame iconography. */
export function WarmUpIcon({ color = "#FF6B2C", size = 18 }: WarmUpIconProps) {
  const stroke = 1.75;
  const barWidth = 4;
  const gap = 2;
  const x1 = 3;
  const x2 = x1 + barWidth + gap;
  const x3 = x2 + barWidth + gap;
  const baseY = 20;
  const heights = [6, 10, 14];

  return (
    <Svg fill="none" height={size} viewBox="0 0 24 24" width={size}>
      <Rect
        height={heights[0]}
        rx={1}
        stroke={color}
        strokeWidth={stroke}
        width={barWidth}
        x={x1}
        y={baseY - heights[0]}
      />
      <Rect
        height={heights[1]}
        rx={1}
        stroke={color}
        strokeWidth={stroke}
        width={barWidth}
        x={x2}
        y={baseY - heights[1]}
      />
      <Rect
        height={heights[2]}
        rx={1}
        stroke={color}
        strokeWidth={stroke}
        width={barWidth}
        x={x3}
        y={baseY - heights[2]}
      />
    </Svg>
  );
}
