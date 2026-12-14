import React from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AlertCircle, Minus, Plus, WifiOff, X } from "lucide-react-native";
import { MIN_TOUCH_TARGET, radii, spacing } from "@/theme/tokens";
import { useThemeColors } from "@/theme/ThemeProvider";

export function Screen({
  children,
  scroll = true,
  style,
}: {
  children: React.ReactNode;
  scroll?: boolean;
  style?: ViewStyle;
}) {
  const c = useThemeColors();
  return (
    <SafeAreaView style={[{ flex: 1, backgroundColor: c.background }, style]} edges={["top", "left", "right"]}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        {scroll ? (
          <ScrollView
            contentContainerStyle={{
              padding: spacing.lg,
              gap: spacing.md,
              paddingBottom: 36,
            }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {children}
          </ScrollView>
        ) : (
          <View style={{ flex: 1 }}>{children}</View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function Header({
  title,
  subtitle,
  right,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
}) {
  const c = useThemeColors();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingBottom: spacing.sm,
        gap: spacing.md,
      }}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          style={{ color: c.textPrimary, fontSize: 22, fontWeight: "800" }}
          numberOfLines={1}
          accessibilityRole="header"
        >
          {title}
        </Text>
        {subtitle ? (
          <Text style={{ color: c.textSecondary, fontSize: 13, marginTop: 2 }} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ? <View>{right}</View> : null}
    </View>
  );
}

export function Card({
  children,
  style,
  elevated = false,
}: {
  children: React.ReactNode;
  style?: ViewStyle;
  elevated?: boolean;
}) {
  const c = useThemeColors();
  return (
    <View
      style={[
        {
          backgroundColor: elevated ? c.elevatedSurface : c.primarySurface,
          borderRadius: radii.lg,
          borderWidth: 1,
          borderColor: c.border,
          padding: spacing.lg,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function Button({
  title,
  onPress,
  variant = "primary",
  disabled = false,
  loading = false,
  icon,
  style,
}: {
  title: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "danger" | "ghost";
  disabled?: boolean;
  loading?: boolean;
  icon?: React.ReactNode;
  style?: ViewStyle;
}) {
  const c = useThemeColors();
  const bg =
    disabled
      ? c.disabledBg
      : variant === "primary"
      ? c.primary
      : variant === "danger"
      ? c.danger
      : variant === "secondary"
      ? c.cardSurface
      : "transparent";
  const borderColor = variant === "secondary" ? c.border : "transparent";
  const textColor = disabled
    ? c.disabledForeground
    : variant === "primary"
    ? c.primaryForeground
    : variant === "danger"
    ? c.white
    : c.textPrimary;

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel={title}
      style={({ pressed }) => [
        {
          minHeight: MIN_TOUCH_TARGET,
          borderRadius: radii.md,
          borderWidth: 1,
          alignItems: "center",
          justifyContent: "center",
          paddingHorizontal: spacing.lg,
          backgroundColor: bg,
          borderColor,
          opacity: pressed ? 0.85 : 1,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={textColor} size="small" />
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {icon}
          <Text style={{ color: textColor, fontSize: 15, fontWeight: "700" }} numberOfLines={1}>
            {title}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

export function Input({
  label,
  error,
  style,
  ...props
}: TextInputProps & { label?: string; error?: string }) {
  const c = useThemeColors();
  return (
    <View style={{ gap: 6 }}>
      {label ? (
        <Text style={{ color: c.textSecondary, fontSize: 12, fontWeight: "600" }}>{label}</Text>
      ) : null}
      <TextInput
        placeholderTextColor={c.textMuted}
        style={[
          {
            minHeight: MIN_TOUCH_TARGET,
            backgroundColor: c.cardSurface,
            borderRadius: radii.md,
            borderWidth: 1,
            borderColor: error ? c.danger : c.border,
            color: c.textPrimary,
            paddingHorizontal: spacing.md,
            fontSize: 15,
          },
          style,
        ]}
        {...props}
      />
      {error ? <Text style={{ color: c.danger, fontSize: 12 }}>{error}</Text> : null}
    </View>
  );
}

export function Badge({
  label,
  tone = "neutral",
}: {
  label: string;
  tone?: "primary" | "success" | "warning" | "danger" | "neutral";
}) {
  const c = useThemeColors();
  const map = {
    primary: { bg: c.primarySoft, text: c.primary },
    success: { bg: c.successSoft, text: c.successText },
    warning: { bg: c.warningSoft, text: c.warningText },
    danger: { bg: c.dangerSoft, text: c.destructiveText },
    neutral: { bg: c.elevatedSurface, text: c.textSecondary },
  }[tone];

  return (
    <View
      style={{
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: radii.full,
        alignSelf: "flex-start",
        backgroundColor: map.bg,
      }}
    >
      <Text style={{ fontSize: 11, fontWeight: "700", color: map.text }}>{label}</Text>
    </View>
  );
}

export function QuantitySelector({
  value,
  onChange,
  min = 0,
}: {
  value: number;
  onChange: (next: number) => void;
  min?: number;
}) {
  const c = useThemeColors();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: c.cardSurface,
        borderRadius: radii.md,
        borderWidth: 1,
        borderColor: c.border,
      }}
    >
      <Pressable
        onPress={() => onChange(Math.max(min, value - 1))}
        style={{ width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET, alignItems: "center", justifyContent: "center" }}
        accessibilityRole="button"
        accessibilityLabel="Decrease quantity"
      >
        <Minus size={16} color={c.textPrimary} />
      </Pressable>
      <Text
        style={{
          color: c.textPrimary,
          fontWeight: "700",
          fontSize: 15,
          minWidth: 28,
          textAlign: "center",
        }}
      >
        {value}
      </Text>
      <Pressable
        onPress={() => onChange(value + 1)}
        style={{ width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET, alignItems: "center", justifyContent: "center" }}
        accessibilityRole="button"
        accessibilityLabel="Increase quantity"
      >
        <Plus size={16} color={c.textPrimary} />
      </Pressable>
    </View>
  );
}

export function BottomSheet({
  visible,
  title,
  onClose,
  children,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const c = useThemeColors();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.72)", justifyContent: "flex-end" }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <View
          style={{
            backgroundColor: c.primarySurface,
            borderTopLeftRadius: radii.xl,
            borderTopRightRadius: radii.xl,
            borderTopWidth: 1,
            borderColor: c.border,
            padding: spacing.lg,
            maxHeight: "88%",
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: spacing.md,
            }}
          >
            <Text style={{ color: c.textPrimary, fontSize: 18, fontWeight: "800", flex: 1 }} numberOfLines={1}>
              {title}
            </Text>
            <Pressable
              onPress={onClose}
              style={{ width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET, alignItems: "center", justifyContent: "center" }}
              accessibilityRole="button"
              accessibilityLabel="Close"
            >
              <X size={20} color={c.textSecondary} />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function EmptyState({ title, description }: { title: string; description?: string }) {
  const c = useThemeColors();
  return (
    <Card style={{ alignItems: "center", paddingVertical: 28, gap: 6 }}>
      <Text style={{ color: c.textPrimary, fontWeight: "700", fontSize: 15, textAlign: "center" }}>
        {title}
      </Text>
      {description ? (
        <Text style={{ color: c.textSecondary, fontSize: 13, textAlign: "center" }}>
          {description}
        </Text>
      ) : null}
    </Card>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const c = useThemeColors();
  return (
    <Card style={{ borderColor: c.danger, gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <AlertCircle size={18} color={c.danger} />
        <Text style={{ color: c.textPrimary, fontWeight: "700", flex: 1 }}>{message}</Text>
      </View>
      {onRetry ? <Button title="Retry" variant="secondary" onPress={onRetry} /> : null}
    </Card>
  );
}

export function Skeleton({ height = 64 }: { height?: number }) {
  const c = useThemeColors();
  return (
    <View
      style={{
        height,
        borderRadius: radii.md,
        backgroundColor: c.cardSurface,
        borderWidth: 1,
        borderColor: c.border,
        opacity: 0.7,
      }}
    />
  );
}

export function NetworkBanner({ isOnline, pendingCount }: { isOnline: boolean; pendingCount: number }) {
  const c = useThemeColors();
  if (isOnline && pendingCount === 0) return null;
  return (
    <View
      style={{
        backgroundColor: isOnline ? c.warningSoft : c.dangerSoft,
        borderBottomWidth: 1,
        borderBottomColor: c.border,
        paddingHorizontal: spacing.lg,
        paddingVertical: spacing.sm,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
      }}
    >
      <WifiOff size={15} color={isOnline ? c.warning : c.danger} />
      <Text style={{ color: c.textPrimary, fontSize: 12, fontWeight: "600", flex: 1 }}>
        {!isOnline
          ? "Offline mode — drafts saved locally; payments require internet"
          : `${pendingCount} offline item(s) queued for sync`}
      </Text>
    </View>
  );
}

export function ToastBanner({
  message,
  tone = "success",
  onDismiss,
}: {
  message: string | null;
  tone?: "success" | "error";
  onDismiss: () => void;
}) {
  const c = useThemeColors();
  if (!message) return null;
  return (
    <Pressable
      onPress={onDismiss}
      accessibilityRole="alert"
      style={{
        position: "absolute",
        bottom: 84,
        left: 16,
        right: 16,
        backgroundColor: tone === "error" ? c.danger : c.primarySurface,
        borderColor: tone === "error" ? c.danger : c.primary,
        borderWidth: 1,
        borderRadius: radii.md,
        padding: 14,
        zIndex: 100,
      }}
    >
      <Text
        style={{
          color: tone === "error" ? c.white : c.textPrimary,
          fontWeight: "600",
          fontSize: 13,
        }}
      >
        {message}
      </Text>
    </Pressable>
  );
}
