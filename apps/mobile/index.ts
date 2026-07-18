import "react-native-gesture-handler";
import "react-native-reanimated";

import React from "react";
import { registerRootComponent } from "expo";
import * as SplashScreen from "expo-splash-screen";

import App from "./App";
import { RootErrorBoundary } from "./src/components/RootErrorBoundary";

// Keep the native splash up until JS paints the loading UI — otherwise TestFlight
// can show a blank black UIWindow between storyboard dismiss and first React frame.
void SplashScreen.preventAutoHideAsync().catch(() => undefined);

// Hard failsafe: never leave TestFlight stuck on the black native splash if
// fonts/auth/render never reach SplashScreen.hideAsync().
const SPLASH_FAILSAFE_MS = 2500;
setTimeout(() => {
  void SplashScreen.hideAsync().catch(() => undefined);
}, SPLASH_FAILSAFE_MS);

function Root() {
  return React.createElement(
    RootErrorBoundary,
    null,
    React.createElement(App, null),
  );
}

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(Root);
