import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { pickPostPhotoFromLibrary } from "../../lib/pickPostPhoto";
import {
  getWeeklyCheckInStatus,
  submitWeeklyCheckIn,
  updateWeeklyCheckIn,
  type WeeklyCheckInRecord,
  type WeeklyCheckInStatus,
} from "../../lib/api";
import { checkInFrequencyLabel } from "../../lib/coachHub";
import { HubScreenHeader } from "./HubScreenHeader";

interface WeeklyCheckInScreenProps {
  accessToken: string;
  coachId: string;
  coachName: string;
  themeMode: ThemeMode;
  onBack: () => void;
  onSubmitted: () => void;
}

interface PickedPhoto {
  uri: string;
  mimeType?: string | null;
  remote?: boolean;
}

type ScreenMode = "summary" | "form";
type FormKind = "create" | "edit";

const MAX_PHOTOS = 6;

export function WeeklyCheckInScreen({
  accessToken,
  coachId,
  coachName,
  themeMode,
  onBack,
  onSubmitted,
}: WeeklyCheckInScreenProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const insets = useSafeAreaInsets();
  const androidBottomInset = Platform.OS === "android" ? insets.bottom : 0;

  const [status, setStatus] = useState<WeeklyCheckInStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [screenMode, setScreenMode] = useState<ScreenMode>("form");
  const [formKind, setFormKind] = useState<FormKind>("create");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [weight, setWeight] = useState("");
  const [notes, setNotes] = useState("");
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshStatus = useCallback(async () => {
    const data = await getWeeklyCheckInStatus(accessToken, coachId);
    setStatus(data);
    if (data.submitted_this_week) {
      setScreenMode("summary");
    } else {
      setScreenMode("form");
      setFormKind("create");
    }
    return data;
  }, [accessToken, coachId]);

  useEffect(() => {
    let cancelled = false;
    refreshStatus()
      .catch(() => {
        if (!cancelled) setStatus(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshStatus]);

  const intervalDays = status?.interval_days ?? 7;
  const screenTitle =
    intervalDays === 7 ? "Weekly Check-In" : `${checkInFrequencyLabel(intervalDays)} Check-In`;
  const last = status?.last_checkin ?? null;
  const canSubmitNew = status?.can_submit_new ?? true;

  const resetForm = () => {
    setWeight("");
    setNotes("");
    setPhotos([]);
    setEditingId(null);
    setError(null);
  };

  const prefillFromCheckin = (checkin: WeeklyCheckInRecord) => {
    setEditingId(checkin.id);
    setWeight(checkin.weight != null ? String(checkin.weight) : "");
    setNotes(checkin.notes ?? "");
    setPhotos(
      (checkin.photo_urls ?? []).map((uri) => ({
        uri,
        remote: true,
      })),
    );
  };

  const openCreate = () => {
    resetForm();
    setFormKind("create");
    setScreenMode("form");
  };

  const openEdit = () => {
    if (!last) return;
    prefillFromCheckin(last);
    setFormKind("edit");
    setScreenMode("form");
  };

  const addPhoto = async () => {
    if (photos.length >= MAX_PHOTOS) return;
    const picked = await pickPostPhotoFromLibrary();
    if (picked) {
      setPhotos((prev) => [...prev, { uri: picked.uri, mimeType: picked.mimeType }]);
    }
  };

  const removePhoto = (index: number) => {
    setPhotos((prev) => prev.filter((_, i) => i !== index));
  };

  const canSubmit = !submitting && (photos.length > 0 || weight.trim().length > 0);

  const submit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      const parsedWeight = weight.trim() ? Number(weight.trim()) : null;
      if (formKind === "edit" && editingId) {
        const newPhotos = photos.filter((photo) => !photo.remote);
        await updateWeeklyCheckIn(accessToken, {
          checkinId: editingId,
          weight: parsedWeight,
          notes,
          retainedPhotoUrls: photos.filter((photo) => photo.remote).map((photo) => photo.uri),
          photos: newPhotos.length ? newPhotos : undefined,
        });
      } else {
        await submitWeeklyCheckIn(accessToken, {
          coachId,
          weight: parsedWeight,
          notes,
          photos: photos.filter((photo) => !photo.remote),
        });
      }
      onSubmitted();
      await refreshStatus();
      resetForm();
    } catch (e) {
      const message =
        e instanceof Error && e.message ? e.message : "Couldn't save your check-in. Try again.";
      if (message.includes("already_submitted_today")) {
        setError("You already submitted a check-in today. Edit today's check-in instead.");
      } else {
        setError(message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const formTitle =
    formKind === "edit"
      ? "Edit check-in"
      : last
        ? "New check-in"
        : screenTitle;

  return (
    <View style={s.container}>
      <HubScreenHeader
        themeMode={themeMode}
        title={screenMode === "form" ? formTitle : screenTitle}
        onBack={
          screenMode === "form" && status?.submitted_this_week
            ? () => {
                resetForm();
                setScreenMode("summary");
              }
            : onBack
        }
      />
      <ScrollView
        contentContainerStyle={[
          s.content,
          androidBottomInset > 0 ? { paddingBottom: 60 + androidBottomInset } : null,
        ]}
        showsVerticalScrollIndicator={false}
      >
        {loading ? (
          <View style={s.center}>
            <ActivityIndicator color={theme.colors.primary} />
          </View>
        ) : screenMode === "summary" && status?.submitted_this_week ? (
          <SubmittedView
            themeMode={themeMode}
            status={status}
            last={last}
            intervalDays={intervalDays}
            canSubmitNew={canSubmitNew}
            onEdit={openEdit}
            onNew={openCreate}
          />
        ) : (
          <>
            <Text style={s.lead}>
              {formKind === "edit"
                ? "Update your weight, photos, or notes for this check-in."
                : `Send ${coachName} your weight, progress photos, and any notes on your ${
                    intervalDays === 7
                      ? "weekly"
                      : checkInFrequencyLabel(intervalDays).toLowerCase()
                  } check-in.`}
            </Text>

            <Text style={s.label}>Current weight</Text>
            <View style={s.weightRow}>
              <TextInput
                value={weight}
                onChangeText={setWeight}
                placeholder="e.g. 182"
                placeholderTextColor={theme.colors.textMuted}
                keyboardType="decimal-pad"
                style={s.input}
                editable={!submitting}
              />
              <Text style={s.unit}>lbs</Text>
            </View>

            <Text style={s.label}>Progress photos</Text>
            <View style={s.photoGrid}>
              {photos.map((photo, index) => (
                <View key={`${photo.uri}-${index}`} style={s.photoThumb}>
                  <Image source={{ uri: photo.uri }} style={s.photoImg} />
                  <Pressable style={s.photoRemove} onPress={() => removePhoto(index)}>
                    <Ionicons name="close" size={14} color="#fff" />
                  </Pressable>
                </View>
              ))}
              {photos.length < MAX_PHOTOS ? (
                <Pressable style={s.photoAdd} onPress={() => void addPhoto()}>
                  <Ionicons name="camera-outline" size={22} color={theme.colors.primary} />
                  <Text style={s.photoAddText}>Add</Text>
                </Pressable>
              ) : null}
            </View>

            <Text style={s.label}>Notes & questions</Text>
            <TextInput
              value={notes}
              onChangeText={setNotes}
              placeholder="How did the week go? Anything for your coach?"
              placeholderTextColor={theme.colors.textMuted}
              multiline
              style={[s.input, s.notesInput]}
              editable={!submitting}
            />

            {error ? <Text style={s.error}>{error}</Text> : null}

            <Pressable
              disabled={!canSubmit}
              onPress={() => void submit()}
              style={[s.submitBtn, !canSubmit ? s.submitBtnDisabled : null]}
            >
              {submitting ? (
                <ActivityIndicator color={theme.colors.surface} />
              ) : (
                <Text style={s.submitText}>
                  {formKind === "edit" ? "Save changes" : "Submit check-in"}
                </Text>
              )}
            </Pressable>
          </>
        )}
      </ScrollView>
    </View>
  );
}

function SubmittedView({
  themeMode,
  status,
  last,
  intervalDays,
  canSubmitNew,
  onEdit,
  onNew,
}: {
  themeMode: ThemeMode;
  status: WeeklyCheckInStatus | null;
  last: WeeklyCheckInRecord | null;
  intervalDays: number;
  canSubmitNew: boolean;
  onEdit: () => void;
  onNew: () => void;
}) {
  const s = createStyles(themeMode);
  const opens = status?.next_opens_at ? new Date(status.next_opens_at) : null;
  const nextLabel =
    intervalDays === 7
      ? "week's update"
      : `${checkInFrequencyLabel(intervalDays).toLowerCase()} update`;

  return (
    <View style={s.submittedCard}>
      <View style={s.submittedIcon}>
        <Ionicons name="checkmark" size={28} color="#fff" />
      </View>
      <Text style={s.submittedTitle}>Check-in complete</Text>
      <Text style={s.submittedBody}>
        Your coach has this {nextLabel}.
        {opens
          ? ` Your next scheduled check-in opens ${opens.toLocaleDateString(undefined, {
              weekday: "long",
              month: "short",
              day: "numeric",
            })}.`
          : ""}
      </Text>
      {last ? (
        <View style={s.lastBlock}>
          {last.weight != null ? (
            <Text style={s.lastLine}>Weight: {last.weight} lbs</Text>
          ) : null}
          {last.photo_urls?.length ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.lastPhotos}>
              {last.photo_urls.map((url) => (
                <Image key={url} source={{ uri: url }} style={s.lastPhoto} />
              ))}
            </ScrollView>
          ) : null}
          {last.notes ? <Text style={s.lastNotes}>{last.notes}</Text> : null}
        </View>
      ) : null}

      <View style={s.actionRow}>
        <Pressable onPress={onEdit} style={s.secondaryBtn}>
          <Text style={s.secondaryBtnText}>Edit</Text>
        </Pressable>
        <Pressable
          onPress={onNew}
          disabled={!canSubmitNew}
          style={[s.primaryOutlineBtn, !canSubmitNew ? s.submitBtnDisabled : null]}
        >
          <Text style={s.primaryOutlineBtnText}>New check-in</Text>
        </Pressable>
      </View>
      {!canSubmitNew ? (
        <Text style={s.limitNote}>You can submit one check-in per day. Edit today&apos;s instead.</Text>
      ) : null}
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    content: { padding: 20, paddingBottom: 60, gap: 12 },
    center: { paddingVertical: 60, alignItems: "center" },
    lead: {
      fontFamily: F.regular,
      fontSize: 15,
      lineHeight: 22,
      color: c.textSecondary,
      marginBottom: 8,
    },
    label: {
      fontFamily: F.bold,
      fontSize: 12,
      letterSpacing: 0.6,
      textTransform: "uppercase",
      color: c.textMuted,
      marginTop: 8,
    },
    weightRow: { flexDirection: "row", alignItems: "center", gap: 10 },
    input: {
      flex: 1,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      borderRadius: theme.radii.medium,
      paddingHorizontal: 16,
      paddingVertical: 14,
      fontFamily: F.medium,
      fontSize: 16,
      color: c.textPrimary,
    },
    unit: { fontFamily: F.semiBold, fontSize: 15, color: c.textSecondary },
    notesInput: { minHeight: 110, textAlignVertical: "top", paddingTop: 14 },
    photoGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
    photoThumb: { width: 84, height: 104, borderRadius: 14, overflow: "hidden" },
    photoImg: { width: "100%", height: "100%" },
    photoRemove: {
      position: "absolute",
      top: 4,
      right: 4,
      width: 22,
      height: 22,
      borderRadius: 999,
      backgroundColor: "rgba(0,0,0,0.6)",
      alignItems: "center",
      justifyContent: "center",
    },
    photoAdd: {
      width: 84,
      height: 104,
      borderRadius: 14,
      borderWidth: 1.5,
      borderStyle: "dashed",
      borderColor: c.border,
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
    },
    photoAddText: { fontFamily: F.semiBold, fontSize: 12, color: c.primary },
    error: { fontFamily: F.medium, fontSize: 13, color: c.error, marginTop: 8 },
    submitBtn: {
      marginTop: 18,
      backgroundColor: c.primary,
      borderRadius: 999,
      paddingVertical: 16,
      alignItems: "center",
      ...theme.shadows.primary,
    },
    submitBtnDisabled: { opacity: 0.5 },
    submitText: { fontFamily: F.bold, fontSize: 16, color: mode === "dark" ? "#1a1208" : "#fff" },
    submittedCard: {
      alignItems: "center",
      gap: 10,
      paddingVertical: 28,
      paddingHorizontal: 20,
      borderRadius: theme.radii.large,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    submittedIcon: {
      width: 56,
      height: 56,
      borderRadius: 999,
      backgroundColor: c.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    submittedTitle: { fontFamily: F.display, fontSize: 22, color: c.textPrimary },
    submittedBody: {
      fontFamily: F.regular,
      fontSize: 15,
      lineHeight: 22,
      color: c.textSecondary,
      textAlign: "center",
    },
    lastBlock: { width: "100%", gap: 8, marginTop: 12 },
    lastLine: { fontFamily: F.semiBold, fontSize: 14, color: c.textPrimary },
    lastPhotos: { flexDirection: "row" },
    lastPhoto: { width: 92, height: 116, borderRadius: 12, marginRight: 8 },
    lastNotes: { fontFamily: F.regular, fontSize: 14, lineHeight: 20, color: c.textSecondary },
    actionRow: {
      flexDirection: "row",
      gap: 10,
      marginTop: 18,
      width: "100%",
    },
    secondaryBtn: {
      flex: 1,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: c.borderSoft,
      paddingVertical: 14,
      alignItems: "center",
      backgroundColor: c.surfaceMuted,
    },
    secondaryBtnText: { fontFamily: F.bold, fontSize: 15, color: c.textPrimary },
    primaryOutlineBtn: {
      flex: 1,
      borderRadius: 999,
      borderWidth: 1.5,
      borderColor: c.primary,
      paddingVertical: 14,
      alignItems: "center",
    },
    primaryOutlineBtnText: { fontFamily: F.bold, fontSize: 15, color: c.primary },
    limitNote: {
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
      color: c.textMuted,
      textAlign: "center",
      marginTop: 4,
    },
  });
}
