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
  const titleColor = appearance === "dark" ? "#FFF8F5" : "#162867";
  const bodyColor = appearance === "dark" ? "#C4B8B2" : "#6E7EA8";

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
      html, body {
        margin: 0;
        padding: 0;
        height: 100%;
        background: ${bg};
        color-scheme: ${appearance};
        overflow: hidden;
        -webkit-font-smoothing: antialiased;
      }
      #fitfo-empty {
        align-items: center;
        box-sizing: border-box;
        display: flex;
        inset: 0;
        justify-content: center;
        padding: 24px 28px 120px;
        pointer-events: none;
        position: absolute;
        text-align: center;
        z-index: 1;
      }
      #fitfo-empty h2 {
        color: ${titleColor};
        font-family: "Satoshi", ui-sans-serif, system-ui, sans-serif;
        font-size: 22px;
        font-weight: 700;
        letter-spacing: -0.03em;
        line-height: 1.2;
        margin: 0;
      }
      #fitfo-empty p {
        color: ${bodyColor};
        font-family: "Satoshi", ui-sans-serif, system-ui, sans-serif;
        font-size: 15px;
        font-weight: 500;
        letter-spacing: -0.01em;
        line-height: 1.45;
        margin: 10px 0 0;
      }
      #chat {
        position: absolute;
        inset: 0;
        height: 100%;
        width: 100%;
        z-index: 2;
      }
    </style>
    <script src="${WHOP_SCRIPT_URL}"></script>
  </head>
  <body>
    <div id="fitfo-empty">
      <div>
        <h2 id="fitfo-empty-title"></h2>
        <p id="fitfo-empty-body"></p>
      </div>
    </div>
    <div id="chat"></div>
    <script>
      var pendingTokens = {};
      var emptyState = ${safeEmpty};
      var appearanceMode = ${safeAppearance};
      document.getElementById("fitfo-empty-title").textContent = emptyState.title;
      document.getElementById("fitfo-empty-body").textContent = emptyState.description;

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
            },
          });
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
          function hideWhopEmpty(root) {
            if (!root) return;
            if (root instanceof Element) {
              var el = root;
              if (
                el.getAttribute("data-empty-state") === "true" ||
                Array.from(el.classList || []).some(function (c) { return c.indexOf("EmptyState") >= 0; })
              ) {
                el.style.visibility = "hidden";
                el.style.pointerEvents = "none";
              }
            }
            var nodes = root.querySelectorAll ? root.querySelectorAll("*") : [];
            for (var i = 0; i < nodes.length; i++) {
              hideWhopEmpty(nodes[i]);
              if (nodes[i].shadowRoot) hideWhopEmpty(nodes[i].shadowRoot);
            }
            root.querySelectorAll?.("[data-empty-state='true']").forEach(function (node) {
              node.style.visibility = "hidden";
              node.style.pointerEvents = "none";
            });
          }
          function syncEmptyOverlay() {
            var host = document.getElementById("chat");
            var overlay = document.getElementById("fitfo-empty");
            if (!host || !overlay) return;
            hideWhopEmpty(host);
            if (host.shadowRoot) hideWhopEmpty(host.shadowRoot);
            var hasMessages = false;
            var walk = function (scope) {
              if (!scope || !scope.querySelectorAll) return;
              scope.querySelectorAll("[data-message-id], [class*='Message'], [class*='message-row']").forEach(function () {
                hasMessages = true;
              });
              scope.querySelectorAll("*").forEach(function (node) {
                if (node.shadowRoot) walk(node.shadowRoot);
              });
            };
            walk(host);
            if (host.shadowRoot) walk(host.shadowRoot);
            overlay.style.display = hasMessages ? "none" : "flex";
          }
          setTimeout(syncEmptyOverlay, 500);
          setTimeout(syncEmptyOverlay, 1500);
          setInterval(syncEmptyOverlay, 2000);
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
