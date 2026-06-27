/** Public asset used when a creator avatar URL fails to load. */
export const CREATOR_AVATAR_FALLBACK = "/Fitfo-VectorTrace-1024.svg";

/** Assign fallback once — avoids infinite onError loops if the fallback 404s. */
export function applyCreatorAvatarFallback(img: HTMLImageElement): void {
  if (img.dataset.fallbackApplied === "1") {
    img.style.visibility = "hidden";
    return;
  }
  img.dataset.fallbackApplied = "1";
  img.src = CREATOR_AVATAR_FALLBACK;
}
