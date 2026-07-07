/**
 * FitFo uses Agora for livestreaming but not Android screen capture. The Agora
 * SDK pulls in full-screen-sharing, which adds FOREGROUND_SERVICE_MEDIA_PROJECTION
 * and Play Console declaration requirements we don't need.
 */
const { withProjectBuildGradle } = require("@expo/config-plugins");

const MARKER = "fitfo-exclude-agora-screen-sharing";
const SNIPPET = `
// ${MARKER}: Android livestreaming doesn't use Agora screen capture.
subprojects { subproject ->
    subproject.configurations.configureEach {
        exclude group: "io.agora.rtc", module: "full-screen-sharing"
    }
}
`;

module.exports = function withAndroidExcludeAgoraScreenSharing(config) {
  return withProjectBuildGradle(config, (cfg) => {
    if (cfg.modResults.language === "groovy" && !cfg.modResults.contents.includes(MARKER)) {
      cfg.modResults.contents += `\n${SNIPPET}\n`;
    }
    return cfg;
  });
};
