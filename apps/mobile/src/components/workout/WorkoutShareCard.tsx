import { forwardRef, useMemo } from "react";
import { Image, StyleSheet, View } from "react-native";
import Body, { type ExtendedBodyPart, type Slug } from "react-native-body-highlighter";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import {
  buildShareExerciseLines,
  buildWorkoutMuscleShareData,
  SHARE_RADAR_GROUPS,
  type ShareRadarGroup,
} from "../../lib/workoutShareMuscleData";
import {
  getShareFieldText,
  type ShareCardCustomization,
  type ShareElementKey,
} from "../../lib/workoutShareEditor";
import type { WorkoutShareStats } from "../../lib/workoutShareStats";
import {
  isFieldVisible,
  WORKOUT_SHARE_CARD_HEIGHT,
  WORKOUT_SHARE_CARD_WIDTH,
  type ShareFieldId,
  type ShareTemplateId,
} from "../../lib/workoutShareTemplates";
import type { ActiveExercisePreview } from "../../types";
import { ShareCustomElementLayer } from "./ShareCustomElementLayer";
import { ShareElementFrame } from "./ShareElementFrame";

const ORANGE = "#FF6F22";
const CARD_BG = "#080808";
const TEXT = "#FFF8F5";
const MUTED = "#8A8078";
const BAR_TRACK = "rgba(255, 255, 255, 0.08)";

export interface WorkoutShareCardProps {
  templateId: ShareTemplateId;
  stats: WorkoutShareStats;
  exercises: readonly ActiveExercisePreview[];
  visibleFields: readonly ShareFieldId[];
  username?: string | null;
  highlightedSetId?: string | null;
  backgroundColor?: string;
  backgroundImageUri?: string | null;
  overlayImageUri?: string | null;
  customization?: ShareCardCustomization;
  editorMode?: boolean;
  selectedElementId?: ShareElementKey | null;
  onSelectElement?: (id: ShareElementKey | null) => void;
  onOffsetChange?: (id: ShareElementKey, offset: { x: number; y: number }) => void;
  onCustomElementMove?: (id: string, x: number, y: number) => void;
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
      backgroundImageUri = null,
      overlayImageUri = null,
      customization,
      editorMode = false,
      selectedElementId = null,
      onSelectElement,
      onOffsetChange,
      onCustomElementMove,
    },
    ref,
  ) {
    const exerciseLines = useMemo(() => buildShareExerciseLines(exercises), [exercises]);
    const muscleData = useMemo(() => buildWorkoutMuscleShareData(exercises), [exercises]);
    const exerciseCountLabel = `${exerciseLines.length}`;
    const handleLabel = username ? `@${username.replace(/^@/, "")}` : "@fitfo.app";
    const titleText = getShareFieldText("title", stats, customization, "Workout");
    const usernameText = getShareFieldText("username", stats, customization, handleLabel);

    const show = (field: ShareFieldId) => isFieldVisible(visibleFields, field);

    const frameProps = (id: ShareElementKey) => ({
      id,
      customization,
      editorMode,
      selected: selectedElementId === id,
      onSelect: onSelectElement,
      onOffsetChange,
    });

    return (
      <View
        ref={ref}
        collapsable={false}
        style={[
          styles.card,
          !backgroundImageUri ? { backgroundColor } : null,
        ]}
      >
        {backgroundImageUri ? (
          <>
            <Image
              resizeMode="cover"
              source={{ uri: backgroundImageUri }}
              style={StyleSheet.absoluteFillObject}
            />
            <View style={styles.backgroundScrim} />
          </>
        ) : null}

        <View style={styles.cardContent}>
        <View style={styles.topAccent} />

        {show("title") ? (
          <ShareElementFrame {...frameProps("title")}>
            <Text style={styles.cardTitle}>{titleText}</Text>
          </ShareElementFrame>
        ) : (
          <View style={styles.cardTitleSpacer} />
        )}

        <View style={styles.cardBody}>
          {templateId === "classic-stats" ? (
            <ClassicStatsLayout
              customization={customization}
              editorMode={editorMode}
              frameProps={frameProps}
              selectedElementId={selectedElementId}
              show={show}
              stats={stats}
            />
          ) : null}
          {templateId === "exercise-list" ? (
            <ExerciseListLayout
              customization={customization}
              editorMode={editorMode}
              exerciseLines={exerciseLines}
              frameProps={frameProps}
              show={show}
              stats={stats}
            />
          ) : null}
          {templateId === "muscle-focus" ? (
            <MuscleFocusLayout
              customization={customization}
              editorMode={editorMode}
              frameProps={frameProps}
              radarValues={muscleData.radarValues}
              show={show}
              stats={stats}
            />
          ) : null}
          {templateId === "body-map" ? (
            <BodyMapLayout
              customization={customization}
              editorMode={editorMode}
              bodySlugs={muscleData.bodySlugs}
              frameProps={frameProps}
              show={show}
              stats={stats}
            />
          ) : null}
          {templateId === "stats-grid" ? (
            <StatsGridLayout
              customization={customization}
              editorMode={editorMode}
              exerciseCountLabel={exerciseCountLabel}
              frameProps={frameProps}
              show={show}
              stats={stats}
            />
          ) : null}
        </View>

        {overlayImageUri ? (
          <View style={styles.overlayPhotoWrap}>
            <Image
              resizeMode="cover"
              source={{ uri: overlayImageUri }}
              style={styles.overlayPhoto}
            />
            <View style={styles.overlayPhotoBorder} />
          </View>
        ) : null}

        {show("prBadge") && stats.hasPersonalRecord ? (
          <ShareElementFrame {...frameProps("prBadge")}>
            <View style={styles.prBadge}>
              <Text style={styles.prBadgeText}>
                {getShareFieldText("prBadge", stats, customization, "")}
              </Text>
            </View>
          </ShareElementFrame>
        ) : null}

        <View style={styles.footer}>
          <ShareElementFrame {...frameProps("brand")}>
            <View style={styles.brandLockup}>
              <Image
                resizeMode="contain"
                source={require("../../../assets/vector-no-bg.png")}
                style={styles.logo}
              />
              <Text style={styles.brandName}>fitfo</Text>
            </View>
          </ShareElementFrame>
          {show("username") ? (
            <ShareElementFrame {...frameProps("username")}>
              <Text numberOfLines={1} style={styles.handle}>
                {usernameText}
              </Text>
            </ShareElementFrame>
          ) : null}
        </View>

        <ShareCustomElementLayer
          customization={customization}
          editorMode={editorMode}
          onMove={onCustomElementMove}
          onSelect={(id) => onSelectElement?.(`custom:${id}`)}
          selectedElementId={selectedElementId}
        />
        </View>
      </View>
    );
  },
);

function ClassicStatsLayout({
  stats,
  show,
  customization,
  frameProps,
}: {
  stats: WorkoutShareStats;
  show: (field: ShareFieldId) => boolean;
  customization?: ShareCardCustomization;
  editorMode?: boolean;
  frameProps: (id: ShareElementKey) => React.ComponentProps<typeof ShareElementFrame>;
}) {
  return (
    <View style={styles.classicStatsRow}>
      {show("duration") ? (
        <ShareElementFrame {...frameProps("duration")}>
          <StatColumn
            customization={customization}
            field="duration"
            label="Duration"
            stats={stats}
          />
        </ShareElementFrame>
      ) : null}
      {show("volume") ? (
        <ShareElementFrame {...frameProps("volume")}>
          <StatColumn
            customization={customization}
            field="volume"
            label="Volume"
            stats={stats}
          />
        </ShareElementFrame>
      ) : null}
      {show("sets") ? (
        <ShareElementFrame {...frameProps("sets")}>
          <StatColumn
            customization={customization}
            field="sets"
            label="Sets"
            stats={stats}
          />
        </ShareElementFrame>
      ) : null}
    </View>
  );
}

function ExerciseListLayout({
  stats,
  exerciseLines,
  show,
  customization,
  frameProps,
}: {
  stats: WorkoutShareStats;
  exerciseLines: ReturnType<typeof buildShareExerciseLines>;
  show: (field: ShareFieldId) => boolean;
  customization?: ShareCardCustomization;
  editorMode?: boolean;
  frameProps: (id: ShareElementKey) => React.ComponentProps<typeof ShareElementFrame>;
}) {
  return (
    <View style={styles.exerciseListWrap}>
      <View style={styles.compactStatsRow}>
        {show("duration") ? (
          <ShareElementFrame {...frameProps("duration")}>
            <StatColumn
              compact
              customization={customization}
              field="duration"
              label="Duration"
              stats={stats}
            />
          </ShareElementFrame>
        ) : null}
        {show("volume") ? (
          <ShareElementFrame {...frameProps("volume")}>
            <StatColumn
              compact
              customization={customization}
              field="volume"
              label="Volume"
              stats={stats}
            />
          </ShareElementFrame>
        ) : null}
        {show("sets") ? (
          <ShareElementFrame {...frameProps("sets")}>
            <StatColumn
              compact
              customization={customization}
              field="sets"
              label="Sets"
              stats={stats}
            />
          </ShareElementFrame>
        ) : null}
      </View>
      {show("exercises") ? (
        <ShareElementFrame {...frameProps("exercises")}>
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
        </ShareElementFrame>
      ) : null}
    </View>
  );
}

function MuscleFocusLayout({
  stats,
  radarValues,
  show,
  customization,
  frameProps,
}: {
  stats: WorkoutShareStats;
  radarValues: Record<ShareRadarGroup, number>;
  show: (field: ShareFieldId) => boolean;
  customization?: ShareCardCustomization;
  editorMode?: boolean;
  frameProps: (id: ShareElementKey) => React.ComponentProps<typeof ShareElementFrame>;
}) {
  const topGroup = useMemo(() => {
    return SHARE_RADAR_GROUPS.reduce<ShareRadarGroup | null>((best, group) => {
      if (radarValues[group] <= 0) {
        return best;
      }
      if (!best || radarValues[group] > radarValues[best]) {
        return group;
      }
      return best;
    }, null);
  }, [radarValues]);

  return (
    <View style={styles.muscleFocusWrap}>
      <View style={styles.compactStatsRow}>
        {show("duration") ? (
          <ShareElementFrame {...frameProps("duration")}>
            <StatColumn
              compact
              customization={customization}
              field="duration"
              label="Duration"
              stats={stats}
            />
          </ShareElementFrame>
        ) : null}
        {show("volume") ? (
          <ShareElementFrame {...frameProps("volume")}>
            <StatColumn
              compact
              customization={customization}
              field="volume"
              label="Volume"
              stats={stats}
            />
          </ShareElementFrame>
        ) : null}
        {show("sets") ? (
          <ShareElementFrame {...frameProps("sets")}>
            <StatColumn
              compact
              customization={customization}
              field="sets"
              label="Sets"
              stats={stats}
            />
          </ShareElementFrame>
        ) : null}
      </View>

      <ShareElementFrame {...frameProps("main")}>
        {topGroup ? (
          <View style={styles.focusHeadline}>
            <Text style={styles.focusEyebrow}>SESSION FOCUS</Text>
            <Text style={styles.focusGroup}>{topGroup}</Text>
          </View>
        ) : null}

        <View style={styles.equalizerRow}>
          {SHARE_RADAR_GROUPS.map((group) => {
            const value = radarValues[group];
            const active = value > 0;
            return (
              <View key={group} style={styles.equalizerColumn}>
                <View style={styles.equalizerTrack}>
                  <View
                    style={[
                      styles.equalizerBar,
                      {
                        height: `${Math.max(active ? 14 : 0, value * 100)}%`,
                        opacity: active ? 0.45 + value * 0.55 : 0,
                      },
                    ]}
                  />
                </View>
                <Text
                  numberOfLines={1}
                  style={[styles.equalizerLabel, active ? styles.equalizerLabelActive : null]}
                >
                  {group}
                </Text>
              </View>
            );
          })}
        </View>
      </ShareElementFrame>
    </View>
  );
}

function BodyMapLayout({
  stats,
  bodySlugs,
  show,
  customization,
  frameProps,
}: {
  stats: WorkoutShareStats;
  bodySlugs: string[];
  show: (field: ShareFieldId) => boolean;
  customization?: ShareCardCustomization;
  editorMode?: boolean;
  frameProps: (id: ShareElementKey) => React.ComponentProps<typeof ShareElementFrame>;
}) {
  const bodyData = useMemo<ExtendedBodyPart[]>(
    () =>
      bodySlugs.map((slug) => ({
        slug: slug as Slug,
        color: ORANGE,
        styles: {
          fill: ORANGE,
          stroke: "rgba(255, 111, 34, 0.45)",
          strokeWidth: 0.6,
        },
      })),
    [bodySlugs],
  );

  return (
    <View style={styles.bodyMapWrap}>
      <ShareElementFrame {...frameProps("main")}>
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
      </ShareElementFrame>
      <View style={styles.compactStatsRow}>
        {show("duration") ? (
          <ShareElementFrame {...frameProps("duration")}>
            <StatColumn
              compact
              customization={customization}
              field="duration"
              label="Duration"
              stats={stats}
            />
          </ShareElementFrame>
        ) : null}
        {show("volume") ? (
          <ShareElementFrame {...frameProps("volume")}>
            <StatColumn
              compact
              customization={customization}
              field="volume"
              label="Volume"
              stats={stats}
            />
          </ShareElementFrame>
        ) : null}
        {show("sets") ? (
          <ShareElementFrame {...frameProps("sets")}>
            <StatColumn
              compact
              customization={customization}
              field="sets"
              label="Sets"
              stats={stats}
            />
          </ShareElementFrame>
        ) : null}
      </View>
    </View>
  );
}

function StatsGridLayout({
  stats,
  exerciseCountLabel,
  show,
  customization,
  frameProps,
}: {
  stats: WorkoutShareStats;
  exerciseCountLabel: string;
  show: (field: ShareFieldId) => boolean;
  customization?: ShareCardCustomization;
  editorMode?: boolean;
  frameProps: (id: ShareElementKey) => React.ComponentProps<typeof ShareElementFrame>;
}) {
  return (
    <View style={styles.statsGrid}>
      {show("duration") ? (
        <ShareElementFrame {...frameProps("duration")}>
          <StatTile
            customization={customization}
            field="duration"
            label="Duration"
            stats={stats}
          />
        </ShareElementFrame>
      ) : null}
      {show("volume") ? (
        <ShareElementFrame {...frameProps("volume")}>
          <StatTile
            customization={customization}
            field="volume"
            label="Volume"
            stats={stats}
          />
        </ShareElementFrame>
      ) : null}
      {show("exerciseCount") ? (
        <ShareElementFrame {...frameProps("exerciseCount")}>
          <StatTile
            customization={customization}
            fallback={exerciseCountLabel}
            field="exerciseCount"
            label="Exercises"
            stats={stats}
          />
        </ShareElementFrame>
      ) : null}
      {show("sets") ? (
        <ShareElementFrame {...frameProps("sets")}>
          <StatTile
            customization={customization}
            field="sets"
            label="Sets"
            stats={stats}
          />
        </ShareElementFrame>
      ) : null}
      {show("calories") && stats.caloriesLabel ? (
        <ShareElementFrame {...frameProps("calories")}>
          <StatTile
            customization={customization}
            field="calories"
            label="Calories"
            stats={stats}
          />
        </ShareElementFrame>
      ) : null}
    </View>
  );
}

function StatColumn({
  label,
  field,
  stats,
  customization,
  compact = false,
  large = false,
  fallback = "",
}: {
  label: string;
  field: ShareFieldId;
  stats: WorkoutShareStats;
  customization?: ShareCardCustomization;
  compact?: boolean;
  large?: boolean;
  fallback?: string;
}) {
  const value = getShareFieldText(field, stats, customization, fallback);
  return (
    <View style={[styles.statColumn, compact ? styles.statColumnCompact : null]}>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.55}
        style={[styles.statValue, large ? styles.statValueLarge : null]}
      >
        {value}
      </Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function StatTile({
  label,
  field,
  stats,
  customization,
  fallback = "",
}: {
  label: string;
  field: ShareFieldId;
  stats: WorkoutShareStats;
  customization?: ShareCardCustomization;
  fallback?: string;
}) {
  const value = getShareFieldText(field, stats, customization, fallback);
  return (
    <View style={styles.statTile}>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.55}
        style={styles.statTileValue}
      >
        {value}
      </Text>
      <Text style={styles.statTileLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    width: WORKOUT_SHARE_CARD_WIDTH,
    height: WORKOUT_SHARE_CARD_HEIGHT,
    // Square corners so Instagram Stories gets a true full-bleed 9:16 frame.
    borderRadius: 0,
    overflow: "hidden",
  },
  cardContent: {
    flex: 1,
    paddingHorizontal: 24,
    // Keep primary content inside Instagram's top/bottom chrome safe zones.
    paddingTop: 48,
    paddingBottom: 36,
  },
  backgroundScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0, 0, 0, 0.52)",
  },
  overlayPhotoWrap: {
    alignSelf: "center",
    width: "72%",
    aspectRatio: 4 / 5,
    maxHeight: 220,
    marginBottom: 12,
    borderRadius: 14,
    overflow: "hidden",
  },
  overlayPhoto: {
    width: "100%",
    height: "100%",
  },
  overlayPhotoBorder: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: "rgba(255, 248, 245, 0.28)",
  },
  topAccent: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 3,
    backgroundColor: ORANGE,
  },
  cardTitle: {
    fontFamily: F.bold,
    fontSize: 28,
    color: TEXT,
    letterSpacing: -0.4,
  },
  cardTitleSpacer: {
    height: 28,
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
    width: 28,
    height: 24,
  },
  brandName: {
    fontFamily: F.display,
    fontSize: 24,
    color: TEXT,
    letterSpacing: -0.4,
  },
  handle: {
    flex: 1,
    fontFamily: F.medium,
    fontSize: 15,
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
    fontSize: 36,
    lineHeight: 38,
    color: TEXT,
    textAlign: "center",
  },
  statValueLarge: {
    fontSize: 44,
    lineHeight: 46,
  },
  statLabel: {
    fontFamily: F.medium,
    fontSize: 12,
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
    color: ORANGE,
    minWidth: 24,
  },
  exerciseName: {
    flex: 1,
    fontFamily: F.semiBold,
    fontSize: 14,
    color: TEXT,
  },
  muscleFocusWrap: {
    alignItems: "center",
    gap: 10,
  },
  focusHeadline: {
    alignItems: "center",
    gap: 2,
  },
  focusEyebrow: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 2,
    color: ORANGE,
  },
  focusGroup: {
    fontFamily: F.condensedBlack,
    fontSize: 36,
    lineHeight: 38,
    color: TEXT,
    letterSpacing: -0.5,
  },
  equalizerRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "center",
    gap: 10,
    width: "100%",
    minHeight: 220,
    paddingTop: 8,
  },
  equalizerColumn: {
    flex: 1,
    alignItems: "center",
    gap: 8,
  },
  equalizerTrack: {
    width: "100%",
    maxWidth: 32,
    height: 180,
    borderRadius: 8,
    backgroundColor: BAR_TRACK,
    justifyContent: "flex-end",
    overflow: "hidden",
  },
  equalizerBar: {
    width: "100%",
    borderRadius: 8,
    backgroundColor: ORANGE,
  },
  equalizerLabel: {
    fontFamily: F.medium,
    fontSize: 9,
    color: MUTED,
    textAlign: "center",
  },
  equalizerLabelActive: {
    color: TEXT,
    fontFamily: F.semiBold,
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
    minHeight: 260,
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
  prBadge: {
    position: "absolute",
    top: 14,
    right: 14,
    borderRadius: 999,
    backgroundColor: "rgba(255, 111, 34, 0.18)",
    borderWidth: 1,
    borderColor: "rgba(255, 111, 34, 0.45)",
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
