import { Linking } from "react-native";
import type { ImageSourcePropType } from "react-native";

export interface FeaturedCreator {
  id: string;
  name: string;
  specialty: string;
  avatar: ImageSourcePropType;
  /** Preferred profile URLs — TikTok first, Instagram fallback. */
  profileUrls: readonly string[];
}

export const FEATURED_CREATORS: readonly FeaturedCreator[] = [
  {
    id: "nuno",
    name: "Nuno",
    specialty: "Athletic",
    avatar: require("../../assets/team/nuno.png"),
    profileUrls: [
      "https://www.tiktok.com/@nunoliftz",
      "https://www.instagram.com/nunoliftz",
    ],
  },
  {
    id: "jacob",
    name: "Jacob",
    specialty: "Hypertrophy",
    avatar: require("../../assets/team/jacob.jpg"),
    profileUrls: [
      "https://www.tiktok.com/@jacoboestreichercoaching",
      "https://www.instagram.com/jacoboestreichercoaching",
    ],
  },
] as const;

export async function openFeaturedCreatorProfile(
  creator: FeaturedCreator,
): Promise<void> {
  for (const url of creator.profileUrls) {
    try {
      await Linking.openURL(url);
      return;
    } catch {
      // Try the next profile URL.
    }
  }
}
