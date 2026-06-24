import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import {
  getClientChatToken,
  openCommunityRoom,
  openDirectRoom,
} from "../../lib/api";
import { HubScreenHeader } from "./HubScreenHeader";

const CHAT_ERROR_MESSAGES: Record<string, string> = {
  chat_unavailable:
    "Messaging isn't set up on this server yet. Weekly check-ins and live calls still work.",
  no_entitlement: "You don't have access to this coach's messaging.",
  not_linked: "Link your coaching account before opening chat.",
  client_not_linked: "Your coaching account isn't fully linked yet. Try again in a moment.",
};

function formatCoachChatError(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return CHAT_ERROR_MESSAGES[error.message.trim()] ?? error.message;
  }
  return "Couldn't open chat. Try again.";
}

export type ChatKind = "community" | "direct";

interface CoachChatScreenProps {
  accessToken: string;
  coachId: string;
  coachName: string;
  kind: ChatKind;
  themeMode: ThemeMode;
  onBack: () => void;
}

const WHOP_SCRIPT_URL = "https://apollo.elements.whop.com/release/elements.js";
const WHOP_BASE_URL = "https://fitfo.app";

/** Standalone HTML that embeds Whop's chat element with a static access token. */
function buildChatHtml(
  token: string,
  channelId: string,
  appearance: "light" | "dark",
): string {
  const bg = appearance === "dark" ? "#080808" : "#ffffff";
  const safeToken = JSON.stringify(token);
  const safeChannel = JSON.stringify(channelId);
  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
    <meta name="color-scheme" content="${appearance === "dark" ? "dark" : "light"}" />
    <style>
      html, body {
        margin: 0;
        padding: 0;
        height: 100%;
        background: ${bg};
        color-scheme: ${appearance};
      }
      #chat { position: absolute; inset: 0; }
    </style>
    <script src="${WHOP_SCRIPT_URL}"></script>
  </head>
  <body>
    <div id="chat"></div>
    <script>
      function post(type, message) {
        if (window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: type, message: message }));
        }
      }
      function start() {
        try {
          var whopElements = new window.WhopElements();
          var session = whopElements.createChatSession({ token: ${safeToken} });
          var el = session.createElement("chat-element", {
            channelId: ${safeChannel},
            theme: { appearance: "${appearance}", accentColor: "orange" },
            onReady: function () { post("ready"); },
          });
          el.mount("#chat");
        } catch (e) {
          post("error", String(e));
        }
      }
      (function waitForSdk(attempts) {
        if (window.WhopElements) { start(); return; }
        if (attempts > 100) { post("error", "WhopElements failed to load"); return; }
        setTimeout(function () { waitForSdk(attempts + 1); }, 100);
      })(0);
    </script>
  </body>
</html>`;
}

export function CoachChatScreen({
  accessToken,
  coachId,
  coachName,
  kind,
  themeMode,
  onBack,
}: CoachChatScreenProps) {
  const theme = getTheme(themeMode);
  const insets = useSafeAreaInsets();
  const composerBottomInset = Math.max(insets.bottom, 12);
  const s = createStyles(themeMode, composerBottomInset);

  const [token, setToken] = useState<string | null>(null);
  const [channelId, setChannelId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [webReady, setWebReady] = useState(false);
  const [nonce, setNonce] = useState(0);

  const chatAppearance = themeMode === "dark" ? "dark" : "light";

  const title = kind === "community" ? `${coachName}'s Community` : `Message ${coachName}`;

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setToken(null);
    setChannelId(null);
    setWebReady(false);

    const open = kind === "community" ? openCommunityRoom : openDirectRoom;
    Promise.all([getClientChatToken(accessToken), open(accessToken, coachId)])
      .then(([tok, room]) => {
        if (cancelled) return;
        if (!room.whop_channel_id) {
          setError("This chat isn't set up yet. Check back soon.");
          return;
        }
        setToken(tok.token);
        setChannelId(room.whop_channel_id);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setError(formatCoachChatError(e));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [accessToken, coachId, kind, nonce]);

  const html = useMemo(
    () => (token && channelId ? buildChatHtml(token, channelId, chatAppearance) : null),
    [token, channelId, chatAppearance],
  );

  return (
    <View style={s.container}>
      <HubScreenHeader themeMode={themeMode} title={title} onBack={onBack} />
      {error ? (
        <View style={s.center}>
          <Text style={s.errorText}>{error}</Text>
          <Pressable style={s.retryBtn} onPress={() => setNonce((n) => n + 1)}>
            <Text style={s.retryText}>Retry</Text>
          </Pressable>
        </View>
      ) : !html ? (
        <View style={s.center}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : (
        <View style={s.webWrap}>
          <WebView
            originWhitelist={["*"]}
            source={{ html, baseUrl: WHOP_BASE_URL }}
            javaScriptEnabled
            domStorageEnabled
            keyboardDisplayRequiresUserAction={false}
            automaticallyAdjustContentInsets={false}
            contentInsetAdjustmentBehavior="never"
            style={[s.web, { backgroundColor: theme.colors.background }]}
            onMessage={(event) => {
              try {
                const data = JSON.parse(event.nativeEvent.data) as {
                  type: string;
                  message?: string;
                };
                if (data.type === "ready") setWebReady(true);
                if (data.type === "error") setError(data.message ?? "Chat failed to load.");
              } catch {
                // ignore malformed bridge messages
              }
            }}
            onShouldStartLoadWithRequest={(req) => {
              // Keep the chat in the WebView; open external links in the browser.
              if (req.url.startsWith("http") && !req.url.includes("whop.com") && !req.url.startsWith(WHOP_BASE_URL)) {
                void Linking.openURL(req.url);
                return false;
              }
              return true;
            }}
          />
          {!webReady ? (
            <View style={s.overlay} pointerEvents="none">
              <ActivityIndicator color={theme.colors.primary} />
            </View>
          ) : null}
        </View>
      )}
    </View>
  );
}

function createStyles(mode: ThemeMode, composerBottomInset: number) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    webWrap: { flex: 1, paddingBottom: composerBottomInset },
    web: { flex: 1 },
    overlay: {
      ...StyleSheet.absoluteFillObject,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.background,
    },
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 14, padding: 28 },
    errorText: { fontFamily: F.regular, fontSize: 15, lineHeight: 22, color: c.textSecondary, textAlign: "center" },
    retryBtn: { paddingVertical: 11, paddingHorizontal: 22, borderRadius: 999, borderWidth: 1, borderColor: c.border },
    retryText: { fontFamily: F.semiBold, fontSize: 14, color: c.textPrimary },
  });
}
