import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import type { WebViewMessageEvent } from "react-native-webview";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../../components/LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import {
  CoachApiError,
  fetchCoachChatToken,
  type CoachChatRoom,
  type CoachSession,
} from "../../lib/coachApi";
import {
  WHOP_CHAT_BASE_URL,
  buildWhopEmbeddedChatHtml,
  emptyCopyForCoachRoom,
} from "../../lib/whopEmbeddedChatHtml";
import { WhopChatEmptyOverlay, whopChatComposerBottomInset } from "../../components/coach/WhopChatEmptyOverlay";

interface CoachRoomChatScreenProps {
  session: CoachSession;
  room: CoachChatRoom;
  onBack: () => void;
  themeMode?: ThemeMode;
}

export function CoachRoomChatScreen({
  session,
  room,
  onBack,
  themeMode = "dark",
}: CoachRoomChatScreenProps) {
  const theme = getTheme(themeMode);
  const insets = useSafeAreaInsets();
  const composerBottomInset = whopChatComposerBottomInset(insets.bottom);
  const styles = createStyles(theme, composerBottomInset);
  const webViewRef = useRef<WebView>(null);

  const channelId = room.whop_channel_id;
  const [error, setError] = useState<string | null>(
    channelId ? null : "This chat isn't set up yet.",
  );
  const [webReady, setWebReady] = useState(false);
  const [hasMessages, setHasMessages] = useState(false);
  const [nonce, setNonce] = useState(0);

  const emptyCopy = useMemo(
    () => emptyCopyForCoachRoom(room.room_type, room.name),
    [room.room_type, room.name],
  );

  const chatAppearance = themeMode === "dark" ? "dark" : "light";

  const fulfillTokenRequest = useCallback(
    async (requestId: string) => {
      const safeRequestId = JSON.stringify(requestId);
      try {
        const { token } = await fetchCoachChatToken(session.token);
        webViewRef.current?.injectJavaScript(
          `window.__resolveWhopToken(${safeRequestId}, ${JSON.stringify(token)}, null); true;`,
        );
      } catch (e: unknown) {
        const message =
          e instanceof CoachApiError ? e.message : "Could not refresh chat token.";
        webViewRef.current?.injectJavaScript(
          `window.__resolveWhopToken(${safeRequestId}, null, ${JSON.stringify(message)}); true;`,
        );
      }
    },
    [session.token],
  );

  const handleWebViewMessage = useCallback(
    (event: WebViewMessageEvent) => {
      try {
        const data = JSON.parse(event.nativeEvent.data) as { type: string; payload?: string };
        if (data.type === "needToken" && data.payload) {
          void fulfillTokenRequest(data.payload);
          return;
        }
        if (data.type === "ready") {
          setWebReady(true);
          return;
        }
        if (data.type === "messageState") {
          setHasMessages(data.payload === "hasMessages");
          return;
        }
        if (data.type === "error") {
          setError(data.payload ?? "Chat failed to load.");
        }
      } catch {
        /* ignore */
      }
    },
    [fulfillTokenRequest],
  );

  const html = useMemo(
    () =>
      channelId
        ? buildWhopEmbeddedChatHtml({
            channelId,
            appearance: chatAppearance,
            empty: emptyCopy,
          })
        : null,
    [channelId, chatAppearance, emptyCopy, nonce],
  );

  useEffect(() => {
    setWebReady(false);
    setHasMessages(false);
    setError(channelId ? null : "This chat isn't set up yet.");
  }, [channelId, nonce]);

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: 8 }]}>
        <Pressable onPress={onBack} hitSlop={8} style={styles.back}>
          <Ionicons color={theme.colors.textMuted} name="chevron-back" size={22} />
        </Pressable>
        <Text numberOfLines={1} style={styles.headerName}>
          {room.name}
        </Text>
      </View>

      {error ? (
        <View style={styles.centered}>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable onPress={() => setNonce((n) => n + 1)} style={styles.retry}>
            <Text style={styles.retryText}>Retry</Text>
          </Pressable>
        </View>
      ) : !html ? (
        <View style={styles.centered}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : (
        <View style={styles.webWrap}>
          {!webReady ? (
            <View style={styles.centeredOverlay}>
              <ActivityIndicator color={theme.colors.primary} />
            </View>
          ) : null}
          <WebView
            key={`${channelId}-${nonce}`}
            ref={webViewRef}
            hideKeyboardAccessoryView
            keyboardDisplayRequiresUserAction={false}
            originWhitelist={["*"]}
            source={{ html, baseUrl: WHOP_CHAT_BASE_URL }}
            javaScriptEnabled
            domStorageEnabled
            sharedCookiesEnabled
            thirdPartyCookiesEnabled
            allowsInlineMediaPlayback
            mediaPlaybackRequiresUserAction={false}
            automaticallyAdjustContentInsets={false}
            contentInsetAdjustmentBehavior="never"
            nestedScrollEnabled
            style={styles.web}
            onMessage={handleWebViewMessage}
            onShouldStartLoadWithRequest={(req) => {
              if (
                req.url.startsWith("http") &&
                !req.url.includes("whop.com") &&
                !req.url.startsWith(WHOP_CHAT_BASE_URL)
              ) {
                void Linking.openURL(req.url);
                return false;
              }
              return true;
            }}
          />
          <WhopChatEmptyOverlay copy={emptyCopy} themeMode={themeMode} visible={webReady && !hasMessages} />
        </View>
      )}
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>, composerBottomInset: number) {
  const { colors } = theme;
  return StyleSheet.create({
    container: { backgroundColor: colors.background, flex: 1 },
    header: {
      alignItems: "center",
      borderBottomColor: colors.borderSoft,
      borderBottomWidth: 1,
      flexDirection: "row",
      gap: 8,
      paddingBottom: 10,
      paddingHorizontal: 12,
    },
    back: { padding: 2 },
    headerName: { color: colors.textPrimary, flex: 1, fontFamily: F.bold, fontSize: 17 },
    centered: { alignItems: "center", flex: 1, gap: 14, justifyContent: "center", padding: 24 },
    centeredOverlay: {
      ...StyleSheet.absoluteFillObject,
      alignItems: "center",
      backgroundColor: colors.background,
      justifyContent: "center",
      zIndex: 2,
    },
    webWrap: { flex: 1, paddingBottom: composerBottomInset, position: "relative" },
    web: { backgroundColor: colors.background, flex: 1 },
    errorText: { color: colors.error, fontFamily: F.medium, fontSize: 15, textAlign: "center" },
    retry: {
      borderColor: colors.borderSoft,
      borderRadius: 4,
      borderWidth: 1,
      paddingHorizontal: 18,
      paddingVertical: 10,
    },
    retryText: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 14 },
  });
}
