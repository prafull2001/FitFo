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
        padding: 24px 28px 140px;
        pointer-events: none;
        position: absolute;
        text-align: center;
        z-index: 10;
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
      /* Never show Whop's default empty state — FitFo overlay owns empty copy. */
      #chat [data-empty-state="true"],
      #chat [class*="EmptyState"],
      #chat [class*="empty-state"],
      #chat [class*="emptyState"] {
        visibility: hidden !important;
        opacity: 0 !important;
        pointer-events: none !important;
        max-height: 0 !important;
        overflow: hidden !important;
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
          function postMessageState(hasMessages) {
            post("messageState", hasMessages ? "hasMessages" : "empty");
          }

          function injectShadowHideStyles(shadowRoot) {
            if (!shadowRoot || shadowRoot.querySelector("style[data-fitfo-empty-hide]")) return;
            var style = document.createElement("style");
            style.setAttribute("data-fitfo-empty-hide", "1");
            style.textContent =
              '[data-empty-state="true"],[class*="EmptyState"],[class*="empty-state"],[class*="emptyState"],[class*="Empty"]{display:none!important;visibility:hidden!important;opacity:0!important;height:0!important;max-height:0!important;overflow:hidden!important;pointer-events:none!important;}';
            try {
              shadowRoot.appendChild(style);
            } catch (e) {
              /* ignore closed roots */
            }
          }

          function walkAndStyleShadows(root) {
            if (!root) return;
            if (root instanceof Element && root.shadowRoot) {
              injectShadowHideStyles(root.shadowRoot);
              walkAndStyleShadows(root.shadowRoot);
            }
            var nodes = root.querySelectorAll ? root.querySelectorAll("*") : [];
            for (var i = 0; i < nodes.length; i++) {
              if (nodes[i].shadowRoot) {
                injectShadowHideStyles(nodes[i].shadowRoot);
                walkAndStyleShadows(nodes[i].shadowRoot);
              }
            }
          }

          var WHOP_EMPTY_SNIPPETS = ["what's pop", "whats pop", "be the first to start the conversation"];

          function looksLikeWhopEmpty(node) {
            if (!(node instanceof Element)) return false;
            if (
              node.getAttribute("data-empty-state") === "true" ||
              Array.from(node.classList || []).some(function (c) {
                return /empty/i.test(c);
              })
            ) {
              return true;
            }
            try {
              var text = (node.textContent || "").trim().toLowerCase();
              if (!text || text.length > 180) return false;
              return WHOP_EMPTY_SNIPPETS.some(function (snippet) {
                return text.indexOf(snippet) >= 0;
              });
            } catch (e) {
              return false;
            }
          }

          function hideWhopEmpty(root) {
            if (!root) return;
            if (root instanceof Element && looksLikeWhopEmpty(root)) {
              root.style.setProperty("visibility", "hidden", "important");
              root.style.setProperty("opacity", "0", "important");
              root.style.setProperty("pointer-events", "none", "important");
              root.style.setProperty("max-height", "0", "important");
              root.style.setProperty("overflow", "hidden", "important");
            }
            var nodes = root.querySelectorAll ? root.querySelectorAll("*") : [];
            for (var i = 0; i < nodes.length; i++) {
              hideWhopEmpty(nodes[i]);
              if (nodes[i].shadowRoot) hideWhopEmpty(nodes[i].shadowRoot);
            }
          }

          function chatHasMessages(scope) {
            if (!scope || !scope.querySelectorAll) return false;
            if (scope.querySelector("[data-message-id]")) return true;
            if (scope.querySelector("[data-testid*='message' i]")) return true;
            if (scope.querySelector("[class*='message-bubble' i]")) return true;
            if (scope.querySelector("[class*='MessageBubble' i]")) return true;
            return false;
          }

          function walkScopes(scope, visit) {
            if (!scope) return;
            visit(scope);
            var nodes = scope.querySelectorAll ? scope.querySelectorAll("*") : [];
            for (var i = 0; i < nodes.length; i++) {
              if (nodes[i].shadowRoot) walkScopes(nodes[i].shadowRoot, visit);
            }
          }

          function syncEmptyOverlay() {
            var host = document.getElementById("chat");
            var overlay = document.getElementById("fitfo-empty");
            if (!host || !overlay) return;
            walkAndStyleShadows(host);
            if (host.shadowRoot) walkAndStyleShadows(host.shadowRoot);
            walkScopes(host, hideWhopEmpty);
            if (host.shadowRoot) walkScopes(host.shadowRoot, hideWhopEmpty);
            var hasMessages = false;
            walkScopes(host, function (scope) {
              if (!hasMessages && chatHasMessages(scope)) hasMessages = true;
            });
            if (host.shadowRoot) {
              walkScopes(host.shadowRoot, function (scope) {
                if (!hasMessages && chatHasMessages(scope)) hasMessages = true;
              });
            }
            overlay.style.display = hasMessages ? "none" : "flex";
            postMessageState(hasMessages);
          }

          syncEmptyOverlay();
          setTimeout(syncEmptyOverlay, 250);
          setTimeout(syncEmptyOverlay, 800);
          setTimeout(syncEmptyOverlay, 1800);
          setInterval(syncEmptyOverlay, 1000);
          try {
            var chatHost = document.getElementById("chat");
            if (chatHost && window.MutationObserver) {
              var observer = new MutationObserver(function () {
                syncEmptyOverlay();
              });
              observer.observe(chatHost, { childList: true, subtree: true, attributes: true });
            }
          } catch (observeErr) {
            /* non-fatal */
          }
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
