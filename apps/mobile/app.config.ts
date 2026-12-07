import type { ConfigContext, ExpoConfig } from "expo/config";

export default ({ config }: ConfigContext): ExpoConfig => {
  const appEnv = process.env.EXPO_PUBLIC_APP_ENV;
  const appTrack = process.env.EXPO_PUBLIC_ANDROID_TRACK;
  const isStaging = appEnv === "staging";
  const isQa = appEnv === "qa";
  const isMobileTrack = appTrack === "mobile";

  if (!isStaging && !isQa) {
    return {
      ...config,
      name: config.name ?? "RestroNex POS",
      slug: config.slug ?? "restronex-pos",
      android: {
        ...config.android,
        package: isMobileTrack ? "com.restronex.mobile" : (config.android?.package ?? "com.restronex.pos"),
      },
      extra: {
        ...config.extra,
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
