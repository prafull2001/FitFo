/** Hide Whop's stock empty-state UI so our Satoshi overlay shows instead. */
export function hideWhopChatEmptyState(root: ParentNode | null | undefined): void {
  if (!root) return;

  const hide = (node: Element) => {
    const el = node as HTMLElement;
    el.style.visibility = "hidden";
    el.style.pointerEvents = "none";
  };

  const walk = (scope: ParentNode) => {
    if (scope instanceof Element) {
      const el = scope as HTMLElement;
      if (
        el.getAttribute("data-empty-state") === "true" ||
        Array.from(el.classList).some((c) => c.includes("EmptyState"))
      ) {
        hide(el);
      }
    }

    scope.querySelectorAll?.("[data-empty-state='true']").forEach(hide);
    scope.querySelectorAll?.("*").forEach((el) => {
      if (Array.from(el.classList).some((c) => c.includes("EmptyState"))) hide(el);
      const host = el as HTMLElement;
      if (host.shadowRoot) walk(host.shadowRoot);
    });
  };

  walk(root);
}

export function whopChatHasMessages(root: ParentNode | null | undefined): boolean {
  if (!root) return false;
  let found = false;

  const walk = (scope: ParentNode) => {
    if (found) return;
    scope.querySelectorAll?.("[data-message-id], [class*='Message'], [class*='message-row']").forEach(() => {
      found = true;
    });
    scope.querySelectorAll?.("*").forEach((el) => {
      const host = el as HTMLElement;
      if (host.shadowRoot) walk(host.shadowRoot);
    });
  };

  walk(root);
  return found;
}
