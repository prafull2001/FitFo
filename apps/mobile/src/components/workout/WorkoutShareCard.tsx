import { forwardRef, useMemo } from "react";
import { Image, StyleSheet, View } from "react-native";
import Body, { type ExtendedBodyPart, type Slug } from "react-native-body-highlighter";
import Svg, { Circle, Line, Polygon, Text as SvgText } from "react-native-svg";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import {
  buildShareExerciseLines,
  buildWorkoutMuscleShareData,
  SHARE_RADAR_GROUPS,
  type ShareRadarGroup,
} from "../../lib/workoutShareMuscleData";
import type { WorkoutShareStats } from "../../lib/workoutShareStats";
import {
  isFieldVisible,
  WORKOUT_SHARE_CARD_HEIGHT,
  WORKOUT_SHARE_CARD_WIDTH,
  type ShareFieldId,
  type ShareTemplateId,
} from "../../lib/workoutShareTemplates";
import type { ActiveExercisePreview } from "../../types";

const ORANGE = "#FF6B2C";
const CARD_BG = "#0D1420";
const ACCENT = "#4DA3FF";
const TEXT = "#FFF8F5";
const MUTED = "#8B95A5";

export interface WorkoutShareCardProps {
  templateId: ShareTemplateId;
  stats: WorkoutShareStats;
  exercises: readonly ActiveExercisePreview[];
  visibleFields: readonly ShareFieldId[];
  username?: string | null;
  highlightedSetId?: string | null;
  backgroundColor?: string;
}

const WorkoutShareCard = forwardRef<View, WorkoutShareCardProps>(
  function WorkoutShareCard(
    {
      templateId,
      stats,
      exercises,
      visibleFields,
      username = null,
      highlightedSetId = null,
      backgroundColor = CARD_BG,
    },
    ref,
  ) {
    const exerciseLines = useMemo(() => buildShareExerciseLines(exercises), [exercises]);
    const muscleData = useMemo(() => buildWorkoutMuscleShareData(exercises), [exercises]);
    const exerciseCountLabel = `${exerciseLines.length}`;
    const handleLabel = username ? `@${username.replace(/^@/, "")}` : "@fitfo.app";
    const highlightedSet = highlightedSetId
      ? stats.highlightSets.find((set) => set.id === highlightedSetId) ?? null
      : null;

    const show = (field: ShareFieldId) => isFieldVisible(visibleFields, field);

    return (
      <View
        ref={ref}
        collapsable={false}
        style={[styles.card, { backgroundColor }]}
      >
        {show("title") ? (
          <Text style={styles.cardTitle}>Workout</Text>
        ) : (
          <View style={styles.cardTitleSpacer} />
        )}

        <View style={styles.cardBody}>
          {templateId === "classic-stats" ? (
            <ClassicStatsLayout stats={stats} show={show} />
          ) : null}
          {templateId === "exercise-list" ? (
            <ExerciseListLayout exerciseLines={exerciseLines} show={show} stats={stats} />
          ) : null}
          {templateId === "muscle-radar" ? (
            <MuscleRadarLayout radarValues={muscleData.radarValues} show={show} stats={stats} />
          ) : null}
          {templateId === "body-map" ? (
            <BodyMapLayout bodySlugs={muscleData.bodySlugs} show={show} stats={stats} />
          ) : null}
          {templateId === "stats-grid" ? (
            <StatsGridLayout
              exerciseCountLabel={exerciseCountLabel}
              show={show}
              stats={stats}
            />
          ) : null}
          {templateId === "minimal-stack" ? (
            <MinimalStackLayout
              exerciseCountLabel={exerciseCountLabel}
              highlightedSet={highlightedSet}
              show={show}
              stats={stats}
            />
          ) : null}
        </View>

        {show("prBadge") && stats.hasPersonalRecord ? (
          <View style={styles.prBadge}>
            <Text style={styles.prBadgeText}>
              {stats.prCount} PR{stats.prCount === 1 ? "" : "s"}
            </Text>
          </View>
        ) : null}

        <View style={styles.footer}>
          <View style={styles.brandLockup}>
            <Image
              resizeMode="contain"
              source={require("../../../assets/vector-no-bg.png")}
              style={styles.logo}
            />
            <Text style={styles.brandName}>fitfo</Text>
          </View>
          {show("username") ? (
            <Text numberOfLines={1} style={styles.handle}>
              {handleLabel}
            </Text>
          ) : null}
        </View>
      </View>
    );
  },
);

function ClassicStatsLayout({
  stats,
  show,
}: {
  stats: WorkoutShareStats;
  show: (field: ShareFieldId) => boolean;
}) {
  return (
    <View style={styles.classicStatsRow}>
      {show("duration") ? (
        <StatColumn label="Duration" value={stats.durationLabel} />
      ) : null}
      {show("volume") ? (
        <StatColumn label="Volume" value={stats.volumeLabel ?? "—"} />
      ) : null}
      {show("sets") ? (
        <StatColumn label="Sets" value={stats.setsLabel.replace(/\s+sets?$/i, "")} />
      ) : null}
    </View>
  );
}

function ExerciseListLayout({
  stats,
  exerciseLines,
  show,
}: {
  stats: WorkoutShareStats;
  exerciseLines: ReturnType<typeof buildShareExerciseLines>;
  show: (field: ShareFieldId) => boolean;
}) {
  return (
    <View style={styles.exerciseListWrap}>
      <View style={styles.compactStatsRow}>
        {show("duration") ? (
          <StatColumn compact label="Duration" value={stats.durationLabel} />
        ) : null}
        {show("volume") ? (
          <StatColumn compact label="Volume" value={stats.volumeLabel ?? "—"} />
        ) : null}
        {show("sets") ? (
          <StatColumn compact label="Sets" value={stats.setsLabel.replace(/\s+sets?$/i, "")} />
        ) : null}
      </View>
      {show("exercises") ? (
        <View style={styles.exerciseLines}>
          {exerciseLines.map((line) => (
            <View key={line.id} style={styles.exerciseLine}>
              <Text style={styles.exerciseCount}>{line.setCount}x</Text>
              <Text numberOfLines={1} style={styles.exerciseName}>
                {line.label}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function MuscleRadarLayout({
  stats,
  radarValues,
  show,
}: {
  stats: WorkoutShareStats;
  radarValues: Record<ShareRadarGroup, number>;
  show: (field: ShareFieldId) => boolean;
}) {
  return (
    <View style={styles.radarWrap}>
      <View style={styles.compactStatsRow}>
        {show("duration") ? (
          <StatColumn compact label="Duration" value={stats.durationLabel} />
        ) : null}
        {show("volume") ? (
          <StatColumn compact label="Volume" value={stats.volumeLabel ?? "—"} />
        ) : null}
        {show("sets") ? (
          <StatColumn compact label="Sets" value={stats.setsLabel.replace(/\s+sets?$/i, "")} />
        ) : null}
      </View>
      <RadarChart values={radarValues} />
    </View>
  );
}

function BodyMapLayout({
  stats,
  bodySlugs,
  show,
}: {
  stats: WorkoutShareStats;
  bodySlugs: string[];
  show: (field: ShareFieldId) => boolean;
}) {
  const bodyData = useMemo<ExtendedBodyPart[]>(
    () =>
      bodySlugs.map((slug) => ({
        slug: slug as Slug,
        color: ACCENT,
        styles: {
          fill: ACCENT,
          stroke: "rgba(255,255,255,0.35)",
          strokeWidth: 0.6,
        },
      })),
    [bodySlugs],
  );

  return (
    <View style={styles.bodyMapWrap}>
      <View style={styles.bodyRow}>
        <Body
          border="rgba(255,255,255,0.12)"
          data={bodyData}
          defaultFill="rgba(255,255,255,0.08)"
          defaultStroke="rgba(255,255,255,0.12)"
          gender="male"
          scale={0.58}
          side="front"
        />
        <Body
          border="rgba(255,255,255,0.12)"
          data={bodyData}
          defaultFill="rgba(255,255,255,0.08)"
          defaultStroke="rgba(255,255,255,0.12)"
          gender="male"
          scale={0.58}
          side="back"
        />
      </View>
      <View style={styles.compactStatsRow}>
        {show("duration") ? (
          <StatColumn compact label="Duration" value={stats.durationLabel} />
        ) : null}
        {show("volume") ? (
          <StatColumn compact label="Volume" value={stats.volumeLabel ?? "—"} />
        ) : null}
        {show("sets") ? (
          <StatColumn compact label="Sets" value={stats.setsLabel.replace(/\s+sets?$/i, "")} />
        ) : null}
      </View>
    </View>
  );
}

function StatsGridLayout({
  stats,
  exerciseCountLabel,
  show,
}: {
  stats: WorkoutShareStats;
  exerciseCountLabel: string;
  show: (field: ShareFieldId) => boolean;
}) {
  return (
    <View style={styles.statsGrid}>
      {show("duration") ? (
        <StatTile label="Duration" value={stats.durationLabel} />
      ) : null}
      {show("volume") ? (
        <StatTile label="Volume" value={stats.volumeLabel ?? "—"} />
      ) : null}
      {show("exerciseCount") ? (
        <StatTile label="Exercises" value={exerciseCountLabel} />
      ) : null}
      {show("sets") ? (
        <StatTile label="Sets" value={stats.setsLabel.replace(/\s+sets?$/i, "")} />
      ) : null}
      {show("calories") && stats.caloriesLabel ? (
        <StatTile label="Calories" value={stats.caloriesLabel.replace(/\s+cal$/i, "")} />
      ) : null}
    </View>
  );
}

function MinimalStackLayout({
  stats,
  exerciseCountLabel,
  highlightedSet,
  show,
}: {
  stats: WorkoutShareStats;
  exerciseCountLabel: string;
  highlightedSet: WorkoutShareStats["highlightSets"][number] | null;
  show: (field: ShareFieldId) => boolean;
}) {
  return (
    <View style={styles.minimalStack}>
      {show("duration") ? (
        <StatColumn label="Duration" value={stats.durationLabel} large />
      ) : null}
      {show("volume") ? (
        <StatColumn label="Volume" value={stats.volumeLabel ?? "—"} large />
      ) : null}
      {show("sets") ? (
        <StatColumn label="Sets" value={stats.setsLabel.replace(/\s+sets?$/i, "")} large />
      ) : null}
      {show("exerciseCount") ? (
        <StatColumn label="Exercises" value={exerciseCountLabel} large />
      ) : null}
      {show("calories") && stats.caloriesLabel ? (
        <StatColumn label="Calories" value={stats.caloriesLabel.replace(/\s+cal$/i, "")} large />
      ) : null}
      {show("topLift") && highlightedSet ? (
        <View style={styles.topSetBlock}>
          <Text style={styles.topSetLabel}>TOP SET</Text>
          <Text numberOfLines={1} style={styles.topSetName}>
            {highlightedSet.exerciseName}
          </Text>
          <Text numberOfLines={1} style={styles.topSetDetail}>
            {highlightedSet.valueLabel}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function StatColumn({
  label,
  value,
  compact = false,
  large = false,
}: {
  label: string;
  value: string;
  compact?: boolean;
  large?: boolean;
}) {
  return (
    <View style={[styles.statColumn, compact ? styles.statColumnCompact : null]}>
      <Text style={[styles.statValue, large ? styles.statValueLarge : null]}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function StatTile({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.statTile}>
      <Text style={styles.statTileValue}>{value}</Text>
      <Text style={styles.statTileLabel}>{label}</Text>
    </View>
  );
}

function RadarChart({ values }: { values: Record<ShareRadarGroup, number> }) {
  const size = 190;
  const center = size / 2;
  const radius = 72;
  const levels = [0.25, 0.5, 0.75, 1];

  const points = SHARE_RADAR_GROUPS.map((group, index) => {
    const angle = (Math.PI * 2 * index) / SHARE_RADAR_GROUPS.length - Math.PI / 2;
    const value = values[group];
    const distance = radius * Math.max(0.08, value);
    return {
      group,
      x: center + Math.cos(angle) * distance,
      y: center + Math.sin(angle) * distance,
      labelX: center + Math.cos(angle) * (radius + 18),
      labelY: center + Math.sin(angle) * (radius + 18),
    };
  });

  const polygonPoints = points.map((point) => `${point.x},${point.y}`).join(" ");

  return (
    <View style={styles.radarChartWrap}>
      <Svg height={size} width={size}>
        {levels.map((level) => (
          <Circle
            key={level}
            cx={center}
            cy={center}
            fill="none"
            r={radius * level}
            stroke="rgba(255,255,255,0.12)"
            strokeWidth={1}
          />
        ))}
        {SHARE_RADAR_GROUPS.map((group, index) => {
          const angle = (Math.PI * 2 * index) / SHARE_RADAR_GROUPS.length - Math.PI / 2;
          const x = center + Math.cos(angle) * radius;
          const y = center + Math.sin(angle) * radius;
          return (
            <Line
              key={group}
              stroke="rgba(255,255,255,0.12)"
              strokeWidth={1}
              x1={center}
              x2={x}
              y1={center}
              y2={y}
            />
          );
        })}
        <Polygon
          fill="rgba(77, 163, 255, 0.28)"
          points={polygonPoints}
          stroke={ACCENT}
          strokeWidth={2}
        />
        {points.map((point) => (
          <SvgText
            key={point.group}
            fill={MUTED}
            fontFamily={F.medium}
            fontSize={10}
            textAnchor="middle"
            x={point.labelX}
            y={point.labelY + 4}
          >
            {point.group}
          </SvgText>
        ))}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    width: WORKOUT_SHARE_CARD_WIDTH,
    height: WORKOUT_SHARE_CARD_HEIGHT,
    borderRadius: 22,
    overflow: "hidden",
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 14,
  },
  cardTitle: {
    fontFamily: F.bold,
    fontSize: 18,
    color: TEXT,
    letterSpacing: -0.2,
  },
  cardTitleSpacer: {
    height: 18,
  },
  cardBody: {
    flex: 1,
    justifyContent: "center",
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  brandLockup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  logo: {
    width: 24,
    height: 21,
  },
  brandName: {
    fontFamily: F.display,
    fontSize: 20,
    color: TEXT,
    letterSpacing: -0.4,
  },
  handle: {
    flex: 1,
    fontFamily: F.medium,
    fontSize: 13,
    color: TEXT,
    textAlign: "right",
  },
  classicStatsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 8,
  },
  compactStatsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 8,
    marginBottom: 8,
  },
  statColumn: {
    flex: 1,
    alignItems: "center",
    gap: 4,
  },
  statColumnCompact: {
    flex: 1,
  },
  statValue: {
    fontFamily: F.condensedBlack,
    fontSize: 28,
    lineHeight: 30,
    color: TEXT,
    textAlign: "center",
  },
  statValueLarge: {
    fontSize: 34,
    lineHeight: 36,
  },
  statLabel: {
    fontFamily: F.medium,
    fontSize: 11,
    color: MUTED,
    textAlign: "center",
  },
  exerciseListWrap: {
    gap: 10,
  },
  exerciseLines: {
    gap: 8,
    marginTop: 4,
  },
  exerciseLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  exerciseCount: {
    fontFamily: F.bold,
    fontSize: 14,
    color: ACCENT,
    minWidth: 24,
  },
  exerciseName: {
    flex: 1,
    fontFamily: F.semiBold,
    fontSize: 14,
    color: TEXT,
  },
  radarWrap: {
    alignItems: "center",
    gap: 4,
  },
  radarChartWrap: {
    alignItems: "center",
    justifyContent: "center",
  },
  bodyMapWrap: {
    alignItems: "center",
    gap: 2,
  },
  bodyRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 150,
  },
  statsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    justifyContent: "space-between",
  },
  statTile: {
    width: "47%",
    alignItems: "center",
    gap: 4,
    paddingVertical: 8,
  },
  statTileValue: {
    fontFamily: F.condensedBlack,
    fontSize: 30,
    lineHeight: 32,
    color: TEXT,
    textAlign: "center",
  },
  statTileLabel: {
    fontFamily: F.medium,
    fontSize: 11,
    color: MUTED,
    textAlign: "center",
  },
  minimalStack: {
    alignItems: "center",
    gap: 14,
  },
  topSetBlock: {
    alignItems: "center",
    gap: 4,
    marginTop: 4,
  },
  topSetLabel: {
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 2,
    color: ORANGE,
  },
  topSetName: {
    fontFamily: F.semiBold,
    fontSize: 16,
    color: TEXT,
    textAlign: "center",
  },
  topSetDetail: {
    fontFamily: F.medium,
    fontSize: 14,
    color: MUTED,
    textAlign: "center",
  },
  prBadge: {
    position: "absolute",
    top: 14,
    right: 14,
    borderRadius: 999,
    backgroundColor: "rgba(255, 107, 44, 0.18)",
    borderWidth: 1,
    borderColor: "rgba(255, 107, 44, 0.45)",
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  prBadgeText: {
    fontFamily: F.bold,
    fontSize: 11,
    color: ORANGE,
    letterSpacing: 0.4,
  },
});

export default WorkoutShareCard;
