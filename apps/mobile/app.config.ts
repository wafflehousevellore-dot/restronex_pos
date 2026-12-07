import type { ConfigContext, ExpoConfig } from "expo/config";

export default ({ config }: ConfigContext): ExpoConfig => {
  const appEnv = process.env.EXPO_PUBLIC_APP_ENV;
  const appTrack = process.env.EXPO_PUBLIC_ANDROID_TRACK;
  const isStaging = appEnv === "staging";
  const isQa = appEnv === "qa";
  const isMobileTrack = appTrack === "mobile";

  if (!isStaging && !isQa) {
    const scheme = isMobileTrack ? "restronexmobile" : "restronex";
    return {
      ...config,
      name: isMobileTrack ? "RestroNex Mobile" : (config.name ?? "RestroNex POS"),
      slug: config.slug ?? "restronex-pos",
      version: isMobileTrack ? "1.1.0" : (config.version ?? "1.0.0"),
      scheme,
      android: {
        ...config.android,
        package: isMobileTrack ? "com.restronex.mobile" : (config.android?.package ?? "com.restronex.pos"),
        versionCode: isMobileTrack ? 2 : (config.android?.versionCode ?? 1),
        intentFilters: [
          {
            action: "VIEW",
            autoVerify: true,
            data: [{ scheme }],
            category: ["BROWSABLE", "DEFAULT"],
          },
        ],
      },
      extra: {
        ...config.extra,
        eas: {
          ...config.extra?.eas,
          projectId: "34f558d4-5e31-4fcf-96ed-810040467e9b",
        },
        appEnv: appEnv ?? "production",
        androidTrack: isMobileTrack ? "mobile" : "legacy",
      },
    };
  }

  return {
    ...config,
    name: isQa ? "RestroNex POS QA" : "RestroNex POS Staging",
    slug: config.slug ?? "restronex-pos",
    scheme: "restronex",
    android: {
      ...config.android,
      package: isQa ? "com.restronex.pos.qa" : "com.restronex.pos.staging",
    },
    extra: {
      ...config.extra,
      appEnv,
    },
  };
};
