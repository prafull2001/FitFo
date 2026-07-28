import { useEffect, useRef, useState } from "react";
import {
  Animated,
  Easing,
  Image,
  StyleSheet,
  View,
  type ImageSourcePropType,
} from "react-native";

type WelcomeCreator = {
  id: string;
  source: ImageSourcePropType;
};

const WELCOME_CREATORS: WelcomeCreator[] = [
  { id: "jacob", source: require("../../assets/team/jacob.jpg") },
  { id: "nuno", source: require("../../assets/team/nuno.png") },
  { id: "nirv", source: require("../../assets/team/nirv.png") },
  { id: "gabe", source: require("../../assets/team/gabe.jpg") },
  {
    id: "jesse",
    source: { uri: "https://www.fitfo.app/assets/team/jesse.jpg" },
  },
];

const AVATAR_SIZE = 56;
const OVERLAP = 16;
const FOCUS_MS = 2400;

interface WelcomeCreatorFacepileProps {
  compact?: boolean;
  isDark?: boolean;
}

/**
 * Animated creator facepile for the welcome slide — staggered entrance,
 * soft float, and a slow focus pass across the roster.
 */
export function WelcomeCreatorFacepile({
  compact = false,
  isDark = true,
}: WelcomeCreatorFacepileProps) {
  const size = compact ? 48 : AVATAR_SIZE;
  const overlap = compact ? 14 : OVERLAP;
  const creators = WELCOME_CREATORS;

  const entrance = useRef(creators.map(() => new Animated.Value(0))).current;
  const float = useRef(creators.map(() => new Animated.Value(0))).current;
  const [focusIndex, setFocusIndex] = useState(0);

  useEffect(() => {
    Animated.stagger(
      70,
      entrance.map((value) =>
        Animated.spring(value, {
          toValue: 1,
          friction: 7,
          tension: 60,
          useNativeDriver: true,
        }),
      ),
    ).start();

    const loops = float.map((value, index) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(index * 180),
          Animated.timing(value, {
            toValue: 1,
            duration: 2200 + index * 160,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: true,
          }),
          Animated.timing(value, {
            toValue: 0,
            duration: 2200 + index * 160,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: true,
          }),
        ]),
      ),
    );
    loops.forEach((loop) => loop.start());

    const focusTimer = setInterval(() => {
      setFocusIndex((prev) => (prev + 1) % creators.length);
    }, FOCUS_MS);

    return () => {
      loops.forEach((loop) => loop.stop());
      clearInterval(focusTimer);
    };
  }, [creators.length, entrance, float]);

  const rowWidth = size + (creators.length - 1) * (size - overlap);
  const baseBorder = isDark ? "#111111" : "#FFFFFF";

  return (
    <View style={[styles.wrap, !isDark && styles.wrapLight]}>
      <View style={[styles.row, { width: rowWidth, height: size + 12 }]}>
        {creators.map((creator, index) => {
          const focused = index === focusIndex;
          const translateY = float[index].interpolate({
            inputRange: [0, 1],
            outputRange: [0, focused ? -7 : -4],
          });
          const scale = entrance[index].interpolate({
            inputRange: [0, 1],
            outputRange: [0.72, focused ? 1.06 : 1],
          });
          return (
            <Animated.View
              key={creator.id}
              style={[
                styles.avatarShell,
                {
                  width: size,
                  height: size,
                  borderRadius: size / 2,
                  borderColor: focused ? "#FF6F22" : baseBorder,
                  borderWidth: focused ? 2.5 : 2,
                  marginLeft: index > 0 ? -overlap : 0,
                  zIndex: focused ? creators.length + 1 : creators.length - index,
                  opacity: entrance[index],
                  transform: [{ translateY }, { scale }],
                },
              ]}
            >
              <Image
                accessibilityIgnoresInvertColors
                source={creator.source}
                style={styles.avatarImage}
                resizeMode="cover"
              />
            </Animated.View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.04)",
    borderColor: "rgba(255,255,255,0.10)",
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: "center",
    paddingHorizontal: 16,
    paddingVertical: 16,
    width: "100%",
  },
  wrapLight: {
    backgroundColor: "rgba(22,40,103,0.04)",
    borderColor: "rgba(22,40,103,0.12)",
  },
  row: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "center",
  },
  avatarShell: {
    backgroundColor: "#1A1A1A",
    overflow: "hidden",
  },
  avatarImage: {
    height: "100%",
    width: "100%",
  },
});
