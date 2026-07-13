import Svg, { Line, Rect } from "react-native-svg";

interface BarbellPlatesIconProps {
  color?: string;
  size?: number;
}

/** Outlined barbell with plates — used on the plate calculator FAB. */
export function BarbellPlatesIcon({
  color = "#FFFFFF",
  size = 20,
}: BarbellPlatesIconProps) {
  const stroke = 1.6;
  const plateStroke = 1.5;

  return (
    <Svg fill="none" height={size} viewBox="0 0 24 24" width={size}>
      <Line
        stroke={color}
        strokeLinecap="round"
        strokeWidth={stroke}
        x1={4}
        x2={20}
        y1={12}
        y2={12}
      />
      <Rect
        height={5}
        rx={0.8}
        stroke={color}
        strokeWidth={plateStroke}
        width={2.2}
        x={9.4}
        y={9.5}
      />
      <Rect
        height={5}
        rx={0.8}
        stroke={color}
        strokeWidth={plateStroke}
        width={2.2}
        x={12.4}
        y={9.5}
      />
      <Rect
        height={9}
        rx={1}
        stroke={color}
        strokeWidth={plateStroke}
        width={2.8}
        x={5.2}
        y={7.5}
      />
      <Rect
        height={7}
        rx={1}
        stroke={color}
        strokeWidth={plateStroke}
        width={2.4}
        x={2.4}
        y={8.5}
      />
      <Rect
        height={9}
        rx={1}
        stroke={color}
        strokeWidth={plateStroke}
        width={2.8}
        x={16}
        y={7.5}
      />
      <Rect
        height={7}
        rx={1}
        stroke={color}
        strokeWidth={plateStroke}
        width={2.4}
        x={19.2}
        y={8.5}
      />
    </Svg>
  );
}
