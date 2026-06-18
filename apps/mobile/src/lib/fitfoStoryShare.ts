/** Label shown on the Instagram story link sticker (Strava-style). */
export const FITFO_STORY_VIEW_LABEL = "View on Fitfo";

const DEFAULT_UNIVERSAL_LINK_HOST = "www.fitfo.app";

export function resolveFitfoStoryLinkUrl(
  universalLinkHost = process.env.APP_UNIVERSAL_LINK_HOST?.trim() ||
    DEFAULT_UNIVERSAL_LINK_HOST,
): string {
  const host = universalLinkHost.replace(/^https?:\/\//, "");
  return `https://${host}/app`;
}

export function resolveFacebookAppId(
  facebookAppId = process.env.EXPO_PUBLIC_FACEBOOK_APP_ID?.trim() ?? "",
): string | null {
  return facebookAppId.length > 0 ? facebookAppId : null;
}

export type InstagramStorySharePayload = {
  appId: string;
  backgroundImage: string;
  stickerImage: string;
  attributionURL: string;
  linkUrl: string;
  linkText: string;
};

export function buildInstagramStorySharePayload({
  backgroundImageUri,
  stickerImageUri,
  linkUrl,
  linkText = FITFO_STORY_VIEW_LABEL,
  facebookAppId,
  universalLinkHost,
}: {
  backgroundImageUri: string;
  stickerImageUri: string;
  linkUrl?: string;
  linkText?: string;
  facebookAppId?: string;
  universalLinkHost?: string;
}): InstagramStorySharePayload | null {
  const appId = resolveFacebookAppId(facebookAppId);
  if (!appId) {
    return null;
  }

  const resolvedLinkUrl = linkUrl ?? resolveFitfoStoryLinkUrl(universalLinkHost);

  return {
    appId,
    backgroundImage: backgroundImageUri,
    stickerImage: stickerImageUri,
    attributionURL: resolvedLinkUrl,
    linkUrl: resolvedLinkUrl,
    linkText,
  };
}
