import React from "react";
import { Image, Text, View } from "react-native";
import { colors } from "@/theme/tokens";

export function BrandLogo({
  size = "default",
  showText = true,
  centered = false,
}: {
  size?: "small" | "default" | "large";
  showText?: boolean;
  centered?: boolean;
}) {
  const iconDim = size === "large" ? 56 : size === "small" ? 32 : 38;
  const radius = size === "large" ? 14 : 10;

  return (
    <View
      style={{
        flexDirection: centered ? "column" : "row",
        alignItems: "center",
        gap: centered ? 10 : 10,
      }}
    >
      <View
        style={{
          width: iconDim,
          height: iconDim,
          borderRadius: radius,
          backgroundColor: colors.accent,
          overflow: "hidden",
          alignItems: "center",
          justifyContent: "center",
          borderWidth: 1,
          borderColor: colors.border,
        }}
      >
        <Image
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          source={require("../../assets/brand-icon.png")}
          style={{ width: iconDim, height: iconDim }}
          resizeMode="contain"
          accessibilityLabel="RestroNex Logo"
        />
      </View>

      {showText ? (
        <View style={centered ? { alignItems: "center" } : undefined}>
          <View style={{ flexDirection: "row", alignItems: "baseline" }}>
            <Text
              style={{
                color: colors.textPrimary,
                fontSize: size === "large" ? 24 : 18,
                fontWeight: "900",
                letterSpacing: -0.4,
              }}
            >
              Restro
            </Text>
            <Text
              style={{
                color: colors.primary,
                fontSize: size === "large" ? 24 : 18,
                fontWeight: "900",
                letterSpacing: -0.4,
              }}
            >
              Nex
            </Text>
          </View>
          <Text
            style={{
              color: colors.textSecondary,
              fontSize: 10,
              fontWeight: "700",
              letterSpacing: 1.8,
              textTransform: "uppercase",
              marginTop: 2,
            }}
          >
            RESTAURANT OS
          </Text>
        </View>
      ) : null}
    </View>
  );
}
