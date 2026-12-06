import type { ConfigContext, ExpoConfig } from "expo/config";

export default ({ config }: ConfigContext): ExpoConfig => {
  const isStaging = process.env.EXPO_PUBLIC_APP_ENV === "staging";

  if (!isStaging) {
    return {
      ...config,
      name: config.name ?? "RestroNex POS",
      slug: config.slug ?? "restronex-pos",
    };
  }

  return {
    ...config,
    name: "RestroNex POS Staging",
    slug: config.slug ?? "restronex-pos",
    scheme: "restronex",
    android: {
      ...config.android,
      package: "com.restronex.pos.staging",
    },
    extra: {
      ...config.extra,
      appEnv: "staging",
    },
  };
};
