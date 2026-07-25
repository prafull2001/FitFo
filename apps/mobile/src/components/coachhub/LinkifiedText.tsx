import { useEffect, useRef, useState } from "react";
import {
  Linking,
  Pressable,
  StyleSheet,
  type StyleProp,
  type TextStyle,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";

const URL_RE = /(https?:\/\/[^\s<>"']+)/gi;

type Segment =
  | { type: "text"; value: string }
  | { type: "url"; value: string };

function splitLinkSegments(input: string): Segment[] {
  const segments: Segment[] = [];
  let lastIndex = 0;
  for (const match of input.matchAll(URL_RE)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      segments.push({ type: "text", value: input.slice(lastIndex, index) });
    }
    segments.push({ type: "url", value: match[0] });
    lastIndex = index + match[0].length;
  }
  if (lastIndex < input.length) {
    segments.push({ type: "text", value: input.slice(lastIndex) });
  }
  return segments.length > 0 ? segments : [{ type: "text", value: input }];
}

/** True when the message is only a single http(s) URL (optional surrounding whitespace). */
export function extractStandaloneUrl(content: string): string | null {
  const trimmed = content.trim();
  if (!trimmed) {
    return null;
  }
  const match = trimmed.match(/^https?:\/\/[^\s<>"']+$/i);
  return match ? trimmed : null;
}

/** True for video-call / meeting links (Meet, Zoom, Teams) — a higher-tier perk. */
export function isMeetingUrl(url: string): boolean {
  return /meet\.google\.com|zoom\.us|teams\.microsoft\.com/i.test(url);
}

function meetingButtonLabel(url: string): string {
  return isMeetingUrl(url) ? "Join meeting" : "Open link";
}

interface LinkifiedTextProps {
  children: string;
  style?: StyleProp<TextStyle>;
  linkStyle?: StyleProp<TextStyle>;
  onCopied?: () => void;
  /**
   * Low-tier surfaces: live calls are a higher-tier perk, so meeting links are
   * rendered as inert plain text (no tap-to-join) instead of an active link.
   */
  hideMeetingLinks?: boolean;
}

/** Renders plain text with http(s) URLs that open on press and copy on long-press. */
export function LinkifiedText({
  children,
  style,
  linkStyle,
  onCopied,
  hideMeetingLinks = false,
}: LinkifiedTextProps) {
  const segments = splitLinkSegments(children);
  const hasUrl = segments.some((segment) => segment.type === "url");

  if (!hasUrl) {
    return (
      <Text style={style} selectable>
        {children}
      </Text>
    );
  }

  return (
    <Text style={style} selectable>
      {segments.map((segment, index) => {
        if (segment.type === "text") {
          return <Text key={`t-${index}`}>{segment.value}</Text>;
        }
        // Strip the join affordance from meeting links on low-tier surfaces.
        if (hideMeetingLinks && isMeetingUrl(segment.value)) {
          return <Text key={`u-${index}`}>{segment.value}</Text>;
        }
        return (
          <Text
            key={`u-${index}`}
            style={[styles.link, linkStyle]}
            onPress={() => {
              void Linking.openURL(segment.value).catch(() => undefined);
            }}
            onLongPress={() => {
              void Clipboard.setStringAsync(segment.value).then(() => onCopied?.());
            }}
            accessibilityRole="link"
            accessibilityHint="Opens link. Long press to copy."
          >
            {segment.value}
          </Text>
        );
      })}
    </Text>
  );
}

interface ChatMeetingButtonProps {
  url: string;
  colors: JoinUrlRowProps["colors"];
  darkMode?: boolean;
  /** User's own message bubble (orange) — invert button colors for contrast. */
  mine?: boolean;
}

/** Single CTA for chat messages that are only a meeting / external link. */
export function ChatMeetingButton({
  url,
  colors,
  darkMode = false,
  mine = false,
}: ChatMeetingButtonProps) {
  const label = meetingButtonLabel(url);
  const iconColor = mine ? colors.primary : darkMode ? "#1a1208" : "#fff";
  const textColor = iconColor;

  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={() => void Linking.openURL(url).catch(() => undefined)}
      onLongPress={() => void Clipboard.setStringAsync(url)}
      style={[
        styles.meetingBtn,
        mine
          ? { backgroundColor: "rgba(255,255,255,0.18)", borderColor: "rgba(255,255,255,0.28)" }
          : { backgroundColor: colors.primary, borderColor: colors.primary },
      ]}
    >
      <Ionicons color={textColor} name="videocam-outline" size={16} />
      <Text style={[styles.meetingBtnText, { fontFamily: F.bold, color: textColor }]}>
        {label}
      </Text>
    </Pressable>
  );
}

interface JoinUrlRowProps {
  url: string;
  colors: {
    primary: string;
    textPrimary: string;
    textSecondary: string;
    surfaceMuted: string;
    borderSoft: string;
  };
  darkMode?: boolean;
}

/** Visible join URL with Open + Copy actions for external Meet/Zoom links. */
export function JoinUrlRow({ url, colors, darkMode = false }: JoinUrlRowProps) {
  const [copied, setCopied] = useState(false);
  const copiedTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(copiedTimeout.current), []);

  return (
    <View
      style={[
        styles.joinBox,
        {
          backgroundColor: colors.surfaceMuted,
          borderColor: colors.borderSoft,
        },
      ]}
    >
      <Text
        style={[styles.joinUrl, { color: colors.textSecondary, fontFamily: F.regular }]}
        numberOfLines={2}
        selectable
      >
        {url}
      </Text>
      <View style={styles.joinActions}>
        <Pressable
          accessibilityRole="link"
          onPress={() => void Linking.openURL(url).catch(() => undefined)}
          style={[styles.joinActionBtn, { backgroundColor: colors.primary }]}
        >
          <Text
            style={[
              styles.joinActionText,
              {
                fontFamily: F.bold,
                color: darkMode ? "#1a1208" : "#fff",
              },
            ]}
          >
            Open
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            void Clipboard.setStringAsync(url).then(() => {
              setCopied(true);
              clearTimeout(copiedTimeout.current);
              copiedTimeout.current = setTimeout(() => setCopied(false), 1800);
            });
          }}
          style={[
            styles.joinActionBtn,
            styles.joinCopyBtn,
            { borderColor: colors.borderSoft },
          ]}
        >
          <Text
            style={[
              styles.joinActionText,
              { fontFamily: F.bold, color: colors.textPrimary },
            ]}
          >
            {copied ? "Copied" : "Copy"}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  link: {
    textDecorationLine: "underline",
  },
  joinBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 10,
  },
  joinUrl: {
    fontSize: 13,
    lineHeight: 18,
  },
  joinActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  joinActionBtn: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 999,
  },
  joinCopyBtn: {
    backgroundColor: "transparent",
    borderWidth: 1,
  },
  joinActionText: {
    fontSize: 13,
  },
  meetingBtn: {
    alignItems: "center",
    alignSelf: "flex-start",
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  meetingBtnText: {
    fontSize: 14,
  },
});
