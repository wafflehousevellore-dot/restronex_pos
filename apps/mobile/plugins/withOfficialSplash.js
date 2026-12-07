/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require("fs");
const path = require("path");
const { withDangerousMod } = require("@expo/config-plugins");

const SPLASH_XML = `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
  <item android:drawable="@color/activityBackground" />
  <item>
    <bitmap
      android:gravity="center"
      android:src="@drawable/splashscreen_logo_icon" />
  </item>
</layer-list>
`;

/**
 * Replaces Expo's default grey splashscreen_logo.png with the official
 * RestroNex splash-icon.png centered over @color/activityBackground (#F8FAF9).
 */
module.exports = function withOfficialSplash(config) {
  return withDangerousMod(config, [
    "android",
    async (modConfig) => {
      const projectRoot = modConfig.modRequest.projectRoot;
      const resDir = path.join(projectRoot, "android", "app", "src", "main", "res");
      const splashSrc = path.join(projectRoot, "assets", "splash-icon.png");

      if (!fs.existsSync(splashSrc)) {
        return modConfig;
      }

      const densities = ["mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"];
      for (const density of densities) {
        const legacyPng = path.join(resDir, `drawable-${density}`, "splashscreen_logo.png");
        if (fs.existsSync(legacyPng)) {
          fs.unlinkSync(legacyPng);
        }
      }

      const xxxhdpiDir = path.join(resDir, "drawable-xxxhdpi");
      fs.mkdirSync(xxxhdpiDir, { recursive: true });
      fs.copyFileSync(splashSrc, path.join(xxxhdpiDir, "splashscreen_logo_icon.png"));

      const drawableDir = path.join(resDir, "drawable");
      fs.mkdirSync(drawableDir, { recursive: true });
      fs.writeFileSync(path.join(drawableDir, "splashscreen_logo.xml"), SPLASH_XML, "utf8");

      return modConfig;
    },
  ]);
};
