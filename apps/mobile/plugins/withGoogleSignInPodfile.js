/**
 * Ensures Google Sign-In pods install under Expo's static-library layout.
 * Without modular headers, `pod install` fails on AppCheckCore / GoogleUtilities
 * and RNGoogleSignin never links — which crashes the app at launch when JS imports
 * the google-signin package.
 */
const { withPodfile } = require("@expo/config-plugins");

const PODFILE_SNIPPET = `
  # Google Sign-In (AppCheckCore) needs module maps when linked as static libraries.
  pod 'GoogleUtilities', :modular_headers => true
  pod 'RecaptchaInterop', :modular_headers => true
`;

function patchPodfile(contents) {
  if (contents.includes("pod 'GoogleUtilities', :modular_headers => true")) {
    return contents;
  }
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
