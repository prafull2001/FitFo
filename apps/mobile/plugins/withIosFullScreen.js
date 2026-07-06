const { withAppDelegate } = require("expo/config-plugins");

/**
 * FitFo uses a custom tab shell (App.tsx), not React Navigation. Hide the iOS
 * navigation bar so we don't get a black "‹ FitFo" strip above tab content.
 */
module.exports = function withIosFullScreen(config) {
  return withAppDelegate(config, (config) => {
    const anchor = "- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:";
    const snippet = `
  // FitFo: custom shell — no UIKit navigation bar above RN content.
  dispatch_async(dispatch_get_main_queue(), ^{
    UIWindow *window = self.window;
    if (!window) {
      window = [UIApplication sharedApplication].windows.firstObject;
    }
    UIViewController *root = window.rootViewController;
    if ([root isKindOfClass:[UINavigationController class]]) {
      [(UINavigationController *)root setNavigationBarHidden:YES animated:NO];
    } else if (root.navigationController) {
      [root.navigationController setNavigationBarHidden:YES animated:NO];
    }
  });
`;

    if (
      config.modResults.contents.includes(anchor) &&
      !config.modResults.contents.includes("FitFo: custom shell")
    ) {
      config.modResults.contents = config.modResults.contents.replace(
        anchor,
        `${snippet}\n${anchor}`,
      );
    }

    return config;
  });
};
