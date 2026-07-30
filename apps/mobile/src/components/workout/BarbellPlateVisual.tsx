import { View } from "react-native";
import Svg, { Rect } from "react-native-svg";

interface BarbellPlateVisualProps {
  /** Plates on ONE side, biggest first (as returned by the plate calculator). */
  platesPerSide: number[];
  unit: "lb" | "kg";
  height?: number;
  /** Rendered width. Omit to fill the parent. */
  width?: number;
}

const BAR_COLOR = "#9096A0";
const COLLAR_COLOR = "#6C7178";
const DEFAULT_PLATE_COLOR = { fill: "#FF6F22", stroke: "#FF9A55" };
const PLATE_COLORS: Record<string, { fill: string; stroke: string }> = {
  "25": { fill: "#DC2626", stroke: "#F87171" },
  "20": { fill: "#2563EB", stroke: "#60A5FA" },
  "15": { fill: "#FACC15", stroke: "#FDE047" },
  "10": { fill: "#16A34A", stroke: "#4ADE80" },
  "5": { fill: "#F8FAFC", stroke: "#CBD5E1" },
  "2.5": { fill: "#171717", stroke: "#737373" },
};

/**
 * A realistic barbell: the bar runs the full width with an exposed knurled
 * center, a collar on each side, and the actual computed plates stacked
 * outward on both ends (mirrored), sized by plate weight.
 */
export function BarbellPlateVisual({
  platesPerSide,
  unit,
  height = 64,
  width,
}: BarbellPlateVisualProps) {
  const maxPlate = unit === "kg" ? 25 : 45;
  const midY = height / 2;
  const barThickness = 5;
  const gripHalf = 24; // half-width of the exposed center grip
  const collarW = 6;
  const plateW = 12;
  const plateGap = 3;

  // Size the drawing to its content so heavy loads scale down instead of clipping.
  const perSideContent =
    gripHalf + collarW + platesPerSide.length * (plateW + plateGap);
  const vbWidth = Math.max(220, perSideContent * 2 + 24);
  const centerX = vbWidth / 2;

  const renderSide = (dir: 1 | -1) => {
    let cursor = centerX + dir * (gripHalf + collarW);
    return platesPerSide.map((plate, index) => {
      const plateColor = PLATE_COLORS[String(plate)] ?? DEFAULT_PLATE_COLOR;
      const frac = 0.42 + 0.58 * Math.min(1, plate / maxPlate);
      const plateH = height * frac;
      const x = dir === 1 ? cursor : cursor - plateW;
      const rect = (
        <Rect
          key={`${dir}-${plate}-${index}`}
          x={x}
          y={midY - plateH / 2}
          width={plateW}
          height={plateH}
          rx={2.5}
          fill={plateColor.fill}
          stroke={plateColor.stroke}
          strokeWidth={1}
        />
      );
      cursor += dir * (plateW + plateGap);
      return rect;
    });
  };

  return (
    <View>
      <Svg
        width={width ?? "100%"}
        height={height}
        viewBox={`0 0 ${vbWidth} ${height}`}
      >
        {/* the bar itself, spanning full width with an exposed center */}
        <Rect
          x={0}
          y={midY - barThickness / 2}
          width={vbWidth}
          height={barThickness}
          rx={barThickness / 2}
          fill={BAR_COLOR}
        />
        {/* collars flanking the grip */}
        <Rect
          x={centerX - gripHalf - collarW}
          y={midY - 9}
          width={collarW}
          height={18}
          rx={2}
          fill={COLLAR_COLOR}
        />
        <Rect
          x={centerX + gripHalf}
          y={midY - 9}
          width={collarW}
          height={18}
          rx={2}
          fill={COLLAR_COLOR}
        />
        {renderSide(1)}
        {renderSide(-1)}
      </Svg>
    </View>
  );
}
