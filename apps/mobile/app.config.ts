import type { ConfigContext, ExpoConfig } from "expo/config";

export default ({ config }: ConfigContext): ExpoConfig => {
  const appEnv = process.env.EXPO_PUBLIC_APP_ENV;
  const isStaging = appEnv === "staging";
  const isQa = appEnv === "qa";

  if (!isStaging && !isQa) {
    return {
      ...config,
      name: config.name ?? "RestroNex POS",
      slug: config.slug ?? "restronex-pos",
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
