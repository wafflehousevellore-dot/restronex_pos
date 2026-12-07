import React from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AlertCircle, Minus, Plus, WifiOff, X } from "lucide-react-native";
import { colors, MIN_TOUCH_TARGET, radii, shadows, spacing } from "@/theme/tokens";

export function Screen({
  children,
  scroll = true,
  style,
}: {
  children: React.ReactNode;
  scroll?: boolean;
  style?: ViewStyle;
}) {
  return (
    <SafeAreaView style={[styles.screen, style]} edges={["top", "left", "right"]}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        {scroll ? (
          <ScrollView
            contentContainerStyle={styles.scrollContent}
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
  return (
    <View style={styles.header}>
      <View style={{ flex: 1 }}>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.headerSubtitle} numberOfLines={1}>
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
  return (
    <View
      style={[
        styles.card,
        elevated && { backgroundColor: colors.elevatedSurface },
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
  const bg =
    variant === "primary"
      ? colors.primary
      : variant === "danger"
      ? colors.danger
      : variant === "secondary"
      ? colors.surface
      : "transparent";
  const borderColor =
    variant === "secondary" ? colors.border : "transparent";
  const textColor =
    variant === "primary"
      ? colors.primaryForeground
      : variant === "danger"
      ? colors.destructiveForeground
      : variant === "secondary"
      ? colors.foreground
      : colors.primary;

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg, borderColor, opacity: disabled ? 0.5 : pressed ? 0.85 : 1 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={textColor} size="small" />
      ) : (
        <View style={styles.buttonInner}>
          {icon}
          <Text style={[styles.buttonText, { color: textColor }]}>{title}</Text>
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
  return (
    <View style={{ gap: 6 }}>
      {label ? <Text style={styles.inputLabel}>{label}</Text> : null}
      <TextInput
        placeholderTextColor={colors.textMuted}
        style={[
          styles.input,
          error ? { borderColor: colors.danger } : null,
          style,
        ]}
        {...props}
      />
      {error ? <Text style={styles.inputError}>{error}</Text> : null}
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
  const map = {
    primary: { bg: colors.primarySoft, text: colors.primary },
    success: { bg: colors.successSoft, text: colors.success },
    warning: { bg: colors.warningSoft, text: colors.warningForeground },
    danger: { bg: colors.dangerSoft, text: colors.danger },
    neutral: { bg: colors.muted, text: colors.mutedForeground },
  }[tone];

  return (
    <View style={[styles.badge, { backgroundColor: map.bg }]}>
      <Text style={[styles.badgeText, { color: map.text }]}>{label}</Text>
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
  return (
    <View style={styles.qtyWrap}>
      <Pressable
        onPress={() => onChange(Math.max(min, value - 1))}
        style={styles.qtyBtn}
        accessibilityLabel="Decrease quantity"
      >
        <Minus size={16} color={colors.textPrimary} />
      </Pressable>
      <Text style={styles.qtyValue}>{value}</Text>
      <Pressable
        onPress={() => onChange(value + 1)}
        style={styles.qtyBtn}
        accessibilityLabel="Increase quantity"
      >
        <Plus size={16} color={colors.textPrimary} />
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
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.sheetBackdrop}>
        <View style={styles.sheetContainer}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>{title}</Text>
            <Pressable onPress={onClose} style={styles.iconBtn} accessibilityLabel="Close">
              <X size={20} color={colors.textSecondary} />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

export function EmptyState({ title, description }: { title: string; description?: string }) {
  return (
    <Card style={{ alignItems: "center", paddingVertical: 28, gap: 6 }}>
      <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 15 }}>{title}</Text>
      {description ? (
        <Text style={{ color: colors.textSecondary, fontSize: 13, textAlign: "center" }}>
          {description}
        </Text>
      ) : null}
    </Card>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Card style={{ borderColor: colors.danger, gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <AlertCircle size={18} color={colors.danger} />
        <Text style={{ color: colors.textPrimary, fontWeight: "700", flex: 1 }}>{message}</Text>
      </View>
      {onRetry ? <Button title="Retry" variant="secondary" onPress={onRetry} /> : null}
    </Card>
  );
}

export function Skeleton({ height = 64 }: { height?: number }) {
  return (
    <View
      style={{
        height,
        borderRadius: radii.md,
        backgroundColor: colors.cardSurface,
        borderWidth: 1,
        borderColor: colors.border,
        opacity: 0.7,
      }}
    />
  );
}

export function NetworkBanner({ isOnline, pendingCount }: { isOnline: boolean; pendingCount: number }) {
  if (isOnline && pendingCount === 0) return null;
  return (
    <View
      style={{
        backgroundColor: isOnline ? colors.warningSoft : colors.dangerSoft,
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
        paddingHorizontal: spacing.lg,
        paddingVertical: spacing.sm,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
      }}
    >
      <WifiOff size={15} color={isOnline ? colors.warningForeground : colors.danger} />
      <Text style={{ color: colors.textPrimary, fontSize: 12, fontWeight: "600", flex: 1 }}>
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
  if (!message) return null;
  return (
    <Pressable
      onPress={onDismiss}
      style={{
        position: "absolute",
        bottom: 84,
        left: 16,
        right: 16,
        backgroundColor: tone === "error" ? colors.danger : colors.surface,
        borderColor: tone === "error" ? colors.danger : colors.primary,
        borderWidth: 1,
        borderRadius: radii.md,
        padding: 14,
        zIndex: 100,
        ...shadows.elevated,
      }}
    >
      <Text
        style={{
          color: tone === "error" ? colors.destructiveForeground : colors.foreground,
          fontWeight: "600",
          fontSize: 13,
        }}
      >
        {message}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: 32,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: spacing.sm,
    gap: spacing.md,
  },
  headerTitle: {
    color: colors.textPrimary,
    fontSize: 22,
    fontWeight: "800",
  },
  headerSubtitle: {
    color: colors.textSecondary,
    fontSize: 13,
    marginTop: 2,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    ...shadows.card,
  },
  button: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: radii.md,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
  },
  buttonInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  buttonText: {
    color: colors.white,
    fontSize: 15,
    fontWeight: "700",
  },
  inputLabel: {
    color: colors.textSecondary,
    fontSize: 12,
    fontWeight: "600",
  },
  input: {
    minHeight: MIN_TOUCH_TARGET,
    backgroundColor: colors.cardSurface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.textPrimary,
    paddingHorizontal: spacing.md,
    fontSize: 15,
  },
  inputError: {
    color: colors.danger,
    fontSize: 12,
  },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.full,
    alignSelf: "flex-start",
  },
  badgeText: {
    fontSize: 11,
    fontWeight: "700",
  },
  qtyWrap: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.cardSurface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  qtyBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  qtyValue: {
    color: colors.textPrimary,
    fontWeight: "700",
    fontSize: 15,
    minWidth: 28,
    textAlign: "center",
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: colors.backdrop,
    justifyContent: "flex-end",
  },
  sheetContainer: {
    backgroundColor: colors.primarySurface,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    borderTopWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    maxHeight: "88%",
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: spacing.md,
  },
  sheetTitle: {
    color: colors.textPrimary,
    fontSize: 18,
    fontWeight: "800",
  },
  iconBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
});
