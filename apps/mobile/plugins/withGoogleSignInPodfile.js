/**
 * Patches the iOS Podfile so Google Sign-In installs under Expo's static CocoaPods
 * layout. AppCheckCore 11.3+ pulls RecaptchaInterop, which needs modular headers.
 *
 * @see https://github.com/react-native-google-signin/google-signin/issues/1517
 */
const { withPodfile } = require("@expo/config-plugins");

const PODFILE_SNIPPET = `
  # Google Sign-In: AppCheckCore 11.3+ needs modular headers on these deps (Expo static pods).
  pod 'AppCheckCore', '11.2.0', :modular_headers => true
  pod 'GoogleUtilities/Environment', :modular_headers => true
  pod 'GoogleUtilities/UserDefaults', :modular_headers => true
  pod 'RecaptchaInterop', :modular_headers => true
`;

function patchPodfile(contents) {
  if (contents.includes("pod 'AppCheckCore', '11.2.0'")) {
    return contents;
  }
  // Remove legacy snippet that breaks pod resolution.
  contents = contents.replace(
    /\n  pod 'GoogleUtilities', :modular_headers => true\n  pod 'RecaptchaInterop', :modular_headers => true\n/g,
    "\n",
  );
  const anchor = /use_expo_modules!\n/;
  if (!anchor.test(contents)) {
    return contents;
  }
  return contents.replace(anchor, (match) => `${match}${PODFILE_SNIPPET}\n`);
}

module.exports = function withGoogleSignInPodfile(config) {
  return withPodfile(config, (cfg) => {
    cfg.modResults.contents = patchPodfile(cfg.modResults.contents);
    return cfg;
  });
};
