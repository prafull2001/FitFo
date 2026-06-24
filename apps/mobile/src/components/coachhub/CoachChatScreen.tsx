import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import type { WebViewMessageEvent } from "react-native-webview";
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

/** Whop expects `token` to be an async getter (refreshed by the SDK), not a static string. */
function buildChatHtml(channelId: string, appearance: "light" | "dark"): string {
  const bg = appearance === "dark" ? "#080808" : "#ffffff";
  const chatStyle = appearance === "dark" ? "discord" : "imessage";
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
        overflow: hidden;
      }
      #chat { position: absolute; inset: 0; height: 100%; width: 100%; }
    </style>
    <script src="${WHOP_SCRIPT_URL}"></script>
  </head>
  <body>
    <div id="chat"></div>
    <script>
      var pendingTokens = {};

      window.__resolveWhopToken = function(requestId, token, error) {
        var pending = pendingTokens[requestId];
        if (!pending) return;
        delete pendingTokens[requestId];
        if (error) pending.reject(new Error(error));
        else pending.resolve(token);
      };

      function post(type, payload) {
        if (window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: type, payload: payload }));
        }
      }

      function fetchWhopToken() {
        return new Promise(function(resolve, reject) {
          var requestId = String(Date.now()) + "-" + Math.random().toString(36).slice(2);
          pendingTokens[requestId] = { resolve: resolve, reject: reject };
          post("needToken", requestId);
          setTimeout(function() {
            if (!pendingTokens[requestId]) return;
            delete pendingTokens[requestId];
            reject(new Error("Token request timed out"));
          }, 20000);
        });
      }

      function start() {
        try {
          var whopElements = new window.WhopElements();
          var session = whopElements.createChatSession({ token: fetchWhopToken });
          var el = session.createElement("chat-element", {
            channelId: ${safeChannel},
            style: "${chatStyle}",
            onReady: function () { post("ready"); },
            onEvent: function (event) {
              if (event && event.type === "error") {
                post("error", String(event.message || event.detail || "Chat error"));
              }
            },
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
  const webViewRef = useRef<WebView>(null);

  const [channelId, setChannelId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [webReady, setWebReady] = useState(false);
  const [nonce, setNonce] = useState(0);

  const chatAppearance = themeMode === "dark" ? "dark" : "light";

  const title = kind === "community" ? `${coachName}'s Community` : `Message ${coachName}`;

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setChannelId(null);
    setWebReady(false);

    const open = kind === "community" ? openCommunityRoom : openDirectRoom;
    open(accessToken, coachId)
      .then((room) => {
        if (cancelled) return;
        if (!room.whop_channel_id) {
          setError("This chat isn't set up yet. Check back soon.");
          return;
        }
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

  const fulfillTokenRequest = useCallback(
    async (requestId: string) => {
      const safeRequestId = JSON.stringify(requestId);
      try {
        const { token } = await getClientChatToken(accessToken);
        webViewRef.current?.injectJavaScript(
          `window.__resolveWhopToken(${safeRequestId}, ${JSON.stringify(token)}, null); true;`,
        );
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : "Could not refresh chat token.";
        webViewRef.current?.injectJavaScript(
          `window.__resolveWhopToken(${safeRequestId}, null, ${JSON.stringify(message)}); true;`,
        );
      }
    },
    [accessToken],
  );

  const handleWebViewMessage = useCallback(
    (event: WebViewMessageEvent) => {
      try {
        const data = JSON.parse(event.nativeEvent.data) as {
          type: string;
          payload?: string;
        };
        if (data.type === "needToken" && data.payload) {
          void fulfillTokenRequest(data.payload);
          return;
        }
        if (data.type === "ready") {
          setWebReady(true);
          return;
        }
        if (data.type === "error") {
          setError(data.payload ?? "Chat failed to load.");
        }
      } catch {
        // ignore malformed bridge messages
      }
    },
    [fulfillTokenRequest],
  );

  const html = useMemo(
    () => (channelId ? buildChatHtml(channelId, chatAppearance) : null),
    [channelId, chatAppearance],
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
            key={`${channelId}-${nonce}`}
            ref={webViewRef}
            originWhitelist={["*"]}
            source={{ html, baseUrl: WHOP_BASE_URL }}
            javaScriptEnabled
            domStorageEnabled
            sharedCookiesEnabled
            thirdPartyCookiesEnabled
            allowsInlineMediaPlayback
            mediaPlaybackRequiresUserAction={false}
            automaticallyAdjustContentInsets={false}
            contentInsetAdjustmentBehavior="never"
            nestedScrollEnabled
            style={[s.web, { backgroundColor: theme.colors.background }]}
            onMessage={handleWebViewMessage}
            onShouldStartLoadWithRequest={(req) => {
              if (
                req.url.startsWith("http") &&
                !req.url.includes("whop.com") &&
                !req.url.startsWith(WHOP_BASE_URL)
              ) {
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
