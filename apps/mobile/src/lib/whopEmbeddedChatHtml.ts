export type WhopChatEmptyCopy = {
  title: string;
  description: string;
};

const WHOP_SCRIPT_URL = "https://apollo.elements.whop.com/release/elements.js";
export const WHOP_CHAT_BASE_URL = "https://fitfo.app";

export function emptyCopyForCoachRoom(roomType: string, roomName?: string): WhopChatEmptyCopy {
  switch (roomType) {
    case "announcement":
      return {
        title: "Broadcast to your community",
        description: "Share updates, wins, and what's coming next. Your members get notified here.",
      };
    case "ask":
      return {
        title: "Open the floor",
        description: "Members post questions here. Answer when you're ready.",
      };
    case "general":
      return {
        title: "Kick things off",
        description: "Start the thread — training talk, wins, and everyday chat live here.",
      };
    case "community":
      return {
        title: roomName ? `${roomName} is ready` : "Your community chat",
        description: "Introduce yourself or share what's on your mind. Be the first to post.",
      };
    default:
      return {
        title: "Start the conversation",
        description: "Drop a note, question, or win — your community sees it here.",
      };
  }
}

export function emptyCopyForMemberChat(kind: "community" | "direct", coachName?: string): WhopChatEmptyCopy {
  if (kind === "direct") {
    const who = coachName?.trim() || "your coach";
    return {
      title: `Message ${who}`,
      description: "Say hello, ask a question, or send a training update. They'll reply here.",
    };
  }
  const label = coachName?.trim() ? `${coachName}'s community` : "Community";
  return {
    title: `${label} is live`,
    description: "Introduce yourself, share a win, or ask the group. Be the first to post.",
  };
}

export function buildWhopEmbeddedChatHtml(input: {
  channelId: string;
  appearance: "light" | "dark";
  empty: WhopChatEmptyCopy;
}): string {
  const { channelId, appearance, empty } = input;
  const bg = appearance === "dark" ? "#080808" : "#F3F6FF";
  const chatStyle = appearance === "dark" ? "discord" : "imessage";
  const safeChannel = JSON.stringify(channelId);
  const safeEmpty = JSON.stringify(empty);
  const safeAppearance = JSON.stringify(appearance);

  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
    <meta name="color-scheme" content="${appearance === "dark" ? "dark" : "light"}" />
    <style>
      @font-face {
        font-family: "Satoshi";
        src: url("/fonts/Satoshi-Regular.ttf") format("truetype");
        font-weight: 400;
        font-style: normal;
        font-display: swap;
      }
      @font-face {
        font-family: "Satoshi";
        src: url("/fonts/Satoshi-Medium.ttf") format("truetype");
        font-weight: 500 700;
        font-style: normal;
        font-display: swap;
      }
      html, body, #chat {
        font-family: "Satoshi", ui-sans-serif, system-ui, -apple-system, sans-serif;
      }
      html, body {
        margin: 0;
        padding: 0;
        height: 100%;
        background: ${bg};
        color-scheme: ${appearance};
        overflow: hidden;
        -webkit-font-smoothing: antialiased;
      }
      #chat {
        position: absolute;
        inset: 0;
        height: 100%;
        width: 100%;
      }
      #chat * {
        font-family: inherit !important;
      }
      #chat [data-empty-state="true"] h1,
      #chat [data-empty-state="true"] h2,
      #chat [data-empty-state="true"] [class*="EmptyStateTitle"] {
        font-weight: 700 !important;
        letter-spacing: -0.03em !important;
      }
      #chat [data-empty-state="true"] p,
      #chat [data-empty-state="true"] [class*="EmptyStateDescription"] {
        font-weight: 500 !important;
        opacity: 0.72 !important;
        line-height: 1.45 !important;
        letter-spacing: -0.01em !important;
      }
    </style>
    <script src="${WHOP_SCRIPT_URL}"></script>
  </head>
  <body>
    <div id="chat"></div>
    <script>
      var pendingTokens = {};
      var emptyState = ${safeEmpty};
      var appearanceMode = ${safeAppearance};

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
          var whopElements = new window.WhopElements({
            appearance: {
              theme: {
                appearance: appearanceMode,
                accentColor: "orange",
                grayColor: "auto",
              },
              variables: {
                "--font-family-default": "'Satoshi', ui-sans-serif, system-ui, sans-serif",
              },
            },
          });
          var session = whopElements.createChatSession({ token: fetchWhopToken });
          var el = session.createElement("chat-element", {
            channelId: ${safeChannel},
            style: "${chatStyle}",
            emptyState: emptyState,
            onReady: function () { post("ready"); },
            onEvent: function (event) {
              if (event && event.type === "error") {
                post("error", String(event.message || event.detail || "Chat error"));
              }
            },
          });
          el.mount("#chat");
          var satoshi = "'Satoshi', ui-sans-serif, system-ui, -apple-system, sans-serif";
          function applySatoshi(root) {
            if (!root) return;
            if (root.style) root.style.setProperty("font-family", satoshi, "important");
            var nodes = root.querySelectorAll ? root.querySelectorAll("*") : [];
            for (var i = 0; i < nodes.length; i++) {
              nodes[i].style.setProperty("font-family", satoshi, "important");
              if (nodes[i].shadowRoot) applySatoshi(nodes[i].shadowRoot);
            }
          }
          function polishEmptyState() {
            var root = document.getElementById("chat");
            if (!root) return;
            applySatoshi(root);
            if (root.shadowRoot) applySatoshi(root.shadowRoot);
            root.querySelectorAll("img, picture, svg").forEach(function (el) {
              var box = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 };
              if (box.height > 64 && box.width > 64) {
                el.style.display = "none";
              }
            });
            root.querySelectorAll("*").forEach(function (el) {
              if (!el.textContent) return;
              var text = el.textContent.trim().toLowerCase();
              if (text.indexOf("what's pop") >= 0 || text.indexOf("whats pop") >= 0) {
                el.textContent = emptyState.title;
              }
              if (text === "be the first to start the conversation") {
                el.textContent = emptyState.description;
              }
            });
          }
          setTimeout(polishEmptyState, 500);
          setTimeout(polishEmptyState, 1500);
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
