import React, { useEffect, useState } from "react";
import { Animated, Easing, Image, Text, View } from "react-native";
import { useThemeColors } from "@/theme/ThemeProvider";

/**
 * Animated hand-off from the native splash (same splash-icon.png on the same background),
 * shown while Clerk and the workspace context load. Uses only React Native Animated
 * with the native driver, so it stays smooth while JS is busy.
 */
export function BrandSplash({ message = "Preparing your counter…" }: { message?: string }) {
  const c = useThemeColors();
  // Created once per mount (lazy state initialisers), not read from refs during render.
  const [scale] = useState(() => new Animated.Value(0.86));
  const [fade] = useState(() => new Animated.Value(0));
  const [sweep] = useState(() => new Animated.Value(0));

  useEffect(() => {
    Animated.parallel([
      Animated.spring(scale, { toValue: 1, friction: 6, tension: 60, useNativeDriver: true }),
      Animated.timing(fade, { toValue: 1, duration: 450, delay: 150, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
    ]).start();
    const loop = Animated.loop(
      Animated.timing(sweep, { toValue: 1, duration: 1100, easing: Easing.inOut(Easing.quad), useNativeDriver: true })
    );
    loop.start();
    return () => loop.stop();
  }, [fade, scale, sweep]);

  const barX = sweep.interpolate({ inputRange: [0, 1], outputRange: [-90, 90] });

  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel="Loading RestroNex"
      style={{ flex: 1, backgroundColor: "#F8FAF9", alignItems: "center", justifyContent: "center", gap: 20 }}
    >
      <Animated.View style={{ transform: [{ scale }] }}>
        <Image
          // eslint-disable-next-line @typescript-eslint/no-require-imports -- same pattern as BrandLogo
          source={require("../../assets/splash-icon.png")}
          alt="RestroNex logo"
          style={{ width: 132, height: 132 }}
          resizeMode="contain"
        />
      </Animated.View>
      <Animated.View style={{ opacity: fade, alignItems: "center", gap: 6 }}>
        <Text style={{ color: "#172B25", fontSize: 22, fontWeight: "900", letterSpacing: 0.3 }}>RestroNex POS</Text>
        <Text style={{ color: "#718078", fontSize: 13 }}>{message}</Text>
      </Animated.View>
      <View style={{ width: 120, height: 3, borderRadius: 2, backgroundColor: "#E5EBE7", overflow: "hidden" }}>
        <Animated.View style={{ width: 40, height: 3, borderRadius: 2, backgroundColor: c.primary, transform: [{ translateX: barX }] }} />
      </View>
    </View>
  );
}
