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
      html, body {
        margin: 0;
        padding: 0;
        height: 100%;
        background: ${bg};
        color-scheme: ${appearance};
        overflow: hidden;
        -webkit-font-smoothing: antialiased;
        padding-bottom: env(safe-area-inset-bottom, 0px);
      }
      #fitfo-empty {
        display: none !important;
      }
      #chat {
        position: absolute;
        top: 0;
        left: 0;
        right: 0;
        bottom: env(safe-area-inset-bottom, 0px);
        height: auto;
        width: 100%;
        z-index: 2;
        box-sizing: border-box;
      }
      /* Never show Whop's default empty state — FitFo overlay owns empty copy. */
      #chat [data-empty-state="true"],
      #chat [class*="EmptyState"],
      #chat [class*="empty-state"],
      #chat [class*="emptyState"] {
        display: none !important;
        visibility: hidden !important;
        opacity: 0 !important;
        pointer-events: none !important;
        height: 0 !important;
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
              '[data-empty-state="true"],[class*="EmptyState"],[class*="empty-state"],[class*="emptyState"]{display:none!important;visibility:hidden!important;opacity:0!important;pointer-events:none!important;height:0!important;max-height:0!important;overflow:hidden!important;}';
            try {
              shadowRoot.appendChild(style);
            } catch (e) {
              /* ignore closed roots */
            }
          }

          function parentElementOrHost(node) {
            if (!node) return null;
            if (node.parentElement) return node.parentElement;
            var root = node.getRootNode ? node.getRootNode() : null;
            if (root && root.host) return root.host;
            return null;
          }

          var WHOP_EMPTY_SNIPPETS = [
            "what's pop",
            "whats pop",
            "pop'n",
            "be the first to start",
          ];

          function matchesEmptySnippet(text) {
            if (!text) return false;
            var lower = text.trim().toLowerCase();
            if (!lower) return false;
            return WHOP_EMPTY_SNIPPETS.some(function (snippet) {
              return lower.indexOf(snippet) >= 0;
            });
          }

          function looksLikeWhopEmpty(node) {
            if (!(node instanceof Element)) return false;
            if (node.getAttribute("data-empty-state") === "true") return true;
            if (
              Array.from(node.classList || []).some(function (c) {
                return c.indexOf("EmptyState") >= 0 || c.indexOf("empty-state") >= 0 || c.indexOf("emptyState") >= 0;
              })
            ) {
              return true;
            }
            try {
              var ownText = "";
              for (var i = 0; i < node.childNodes.length; i++) {
                if (node.childNodes[i].nodeType === 3) ownText += node.childNodes[i].textContent || "";
              }
              if (matchesEmptySnippet(ownText)) return true;
              var compact = (node.textContent || "").replace(/\\s+/g, " ").trim();
              if (compact.length <= 160 && matchesEmptySnippet(compact)) return true;
            } catch (e) {
              return false;
            }
            return false;
          }

          function findEmptyRoot(node) {
            var cur = node;
            for (var depth = 0; depth < 10 && cur; depth++) {
              if (cur instanceof Element) {
                if (cur.getAttribute("data-empty-state") === "true") return cur;
                var cls = typeof cur.className === "string" ? cur.className : "";
                if (cls.indexOf("EmptyState") >= 0 || cls.indexOf("empty-state") >= 0) return cur;
              }
              var parent = parentElementOrHost(cur);
              if (!parent || (parent.id === "chat" && depth > 0)) break;
              cur = parent;
            }
            return node instanceof Element ? node : null;
          }

          function hideElement(node) {
            if (!(node instanceof Element)) return;
            node.style.setProperty("display", "none", "important");
            node.style.setProperty("visibility", "hidden", "important");
            node.style.setProperty("opacity", "0", "important");
            node.style.setProperty("pointer-events", "none", "important");
            node.style.setProperty("height", "0", "important");
            node.style.setProperty("max-height", "0", "important");
            node.style.setProperty("overflow", "hidden", "important");
          }

          function hideWhopEmpty(root) {
            if (!root) return;
            if (root instanceof Element && looksLikeWhopEmpty(root)) {
              hideElement(findEmptyRoot(root) || root);
            }
            var nodes = root.querySelectorAll ? root.querySelectorAll("*") : [];
            for (var i = 0; i < nodes.length; i++) {
              if (looksLikeWhopEmpty(nodes[i])) {
                hideElement(findEmptyRoot(nodes[i]) || nodes[i]);
              }
              if (nodes[i].shadowRoot) hideWhopEmpty(nodes[i].shadowRoot);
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
            overlay.style.display = "none";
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
