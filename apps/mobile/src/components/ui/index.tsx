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
import { MIN_TOUCH_TARGET, radii, shadows, spacing } from "@/theme/tokens";
import { useTheme } from "@/context/ThemeContext";

export function Screen({
  children,
  scroll = true,
  style,
}: {
  children: React.ReactNode;
  scroll?: boolean;
  style?: ViewStyle;
}) {
  const { palette, isCompact } = useTheme();
  return (
    <SafeAreaView
      style={[styles.screen, { backgroundColor: palette.background }, style]}
      edges={["top", "left", "right"]}
    >
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        {scroll ? (
          <ScrollView
            contentContainerStyle={[
              styles.scrollContent,
              isCompact && { padding: spacing.md, gap: spacing.sm },
            ]}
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
  const { palette, textMultiplier } = useTheme();
  return (
    <View style={styles.header}>
      <View style={{ flex: 1 }}>
        <Text
          style={[
            styles.headerTitle,
            { color: palette.textPrimary, fontSize: Math.round(22 * textMultiplier) },
          ]}
          numberOfLines={1}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text
            style={[
              styles.headerSubtitle,
              { color: palette.textSecondary, fontSize: Math.round(13 * textMultiplier) },
            ]}
            numberOfLines={1}
          >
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
  const { palette, isCompact } = useTheme();
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: elevated ? palette.elevatedSurface : palette.surface,
          borderColor: palette.border,
          padding: isCompact ? spacing.md : spacing.lg,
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
  const { palette, textMultiplier } = useTheme();
  const bg =
    variant === "primary"
      ? palette.primary
      : variant === "danger"
      ? palette.danger
      : variant === "secondary"
      ? palette.surface
      : "transparent";
  const borderColor =
    variant === "secondary" ? palette.border : "transparent";
  const textColor =
    variant === "primary"
      ? palette.primaryForeground
      : variant === "danger"
      ? palette.destructiveForeground
      : variant === "secondary"
      ? palette.foreground
      : palette.primary;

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
          <Text
            style={[
              styles.buttonText,
              { color: textColor, fontSize: Math.round(15 * textMultiplier) },
            ]}
          >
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
  const { palette, textMultiplier } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      {label ? (
        <Text style={[styles.inputLabel, { color: palette.textSecondary }]}>{label}</Text>
      ) : null}
      <TextInput
        placeholderTextColor={palette.textMuted}
        style={[
          styles.input,
          {
            backgroundColor: palette.cardSurface,
            borderColor: error ? palette.danger : palette.border,
            color: palette.textPrimary,
            fontSize: Math.round(15 * textMultiplier),
          },
          style,
        ]}
        {...props}
      />
      {error ? <Text style={[styles.inputError, { color: palette.danger }]}>{error}</Text> : null}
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
  const { palette } = useTheme();
  const map = {
    primary: { bg: palette.primarySoft, text: palette.primary },
    success: { bg: palette.successSoft, text: palette.success },
    warning: { bg: palette.warningSoft, text: palette.warningForeground },
    danger: { bg: palette.dangerSoft, text: palette.danger },
    neutral: { bg: palette.muted, text: palette.mutedForeground },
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
  const { palette } = useTheme();
  return (
    <View
      style={[
        styles.qtyWrap,
        { backgroundColor: palette.cardSurface, borderColor: palette.border },
      ]}
    >
      <Pressable
        onPress={() => onChange(Math.max(min, value - 1))}
        style={styles.qtyBtn}
        accessibilityLabel="Decrease quantity"
      >
        <Minus size={16} color={palette.textPrimary} />
      </Pressable>
      <Text style={[styles.qtyValue, { color: palette.textPrimary }]}>{value}</Text>
      <Pressable
        onPress={() => onChange(value + 1)}
        style={styles.qtyBtn}
        accessibilityLabel="Increase quantity"
      >
        <Plus size={16} color={palette.textPrimary} />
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
  const { palette } = useTheme();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={[styles.sheetBackdrop, { backgroundColor: palette.backdrop }]}>
        <View
          style={[
            styles.sheetContainer,
            { backgroundColor: palette.primarySurface, borderColor: palette.border },
          ]}
        >
          <View style={styles.sheetHeader}>
            <Text style={[styles.sheetTitle, { color: palette.textPrimary }]}>{title}</Text>
            <Pressable onPress={onClose} style={styles.iconBtn} accessibilityLabel="Close">
              <X size={20} color={palette.textSecondary} />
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
  const { palette } = useTheme();
  return (
    <Card style={{ alignItems: "center", paddingVertical: 28, gap: 6 }}>
      <Text style={{ color: palette.textPrimary, fontWeight: "700", fontSize: 15 }}>{title}</Text>
      {description ? (
        <Text style={{ color: palette.textSecondary, fontSize: 13, textAlign: "center" }}>
          {description}
        </Text>
      ) : null}
    </Card>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { palette } = useTheme();
  return (
    <Card style={{ borderColor: palette.danger, gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <AlertCircle size={18} color={palette.danger} />
        <Text style={{ color: palette.textPrimary, fontWeight: "700", flex: 1 }}>{message}</Text>
      </View>
      {onRetry ? <Button title="Retry" variant="secondary" onPress={onRetry} /> : null}
    </Card>
  );
}

export function Skeleton({ height = 64 }: { height?: number }) {
  const { palette } = useTheme();
  return (
    <View
      style={{
        height,
        borderRadius: radii.md,
        backgroundColor: palette.cardSurface,
        borderWidth: 1,
        borderColor: palette.border,
        opacity: 0.7,
      }}
    />
  );
}

export function NetworkBanner({ isOnline, pendingCount }: { isOnline: boolean; pendingCount: number }) {
  const { palette } = useTheme();
  if (isOnline && pendingCount === 0) return null;
  return (
    <View
      style={{
        backgroundColor: isOnline ? palette.warningSoft : palette.dangerSoft,
        borderBottomWidth: 1,
        borderBottomColor: palette.border,
        paddingHorizontal: spacing.lg,
        paddingVertical: spacing.sm,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
      }}
    >
      <WifiOff size={15} color={isOnline ? palette.warningForeground : palette.danger} />
      <Text style={{ color: palette.textPrimary, fontSize: 12, fontWeight: "600", flex: 1 }}>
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
  const { palette } = useTheme();
  if (!message) return null;
  return (
    <Pressable
      onPress={onDismiss}
      style={{
        position: "absolute",
        bottom: 84,
        left: 16,
        right: 16,
        backgroundColor: tone === "error" ? palette.danger : palette.surface,
        borderColor: tone === "error" ? palette.danger : palette.primary,
        borderWidth: 1,
        borderRadius: radii.md,
        padding: 14,
        zIndex: 100,
        ...shadows.elevated,
      }}
    >
      <Text
        style={{
          color: tone === "error" ? palette.destructiveForeground : palette.foreground,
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
    fontSize: 22,
    fontWeight: "800",
  },
  headerSubtitle: {
    fontSize: 13,
    marginTop: 2,
  },
  card: {
    borderRadius: radii.lg,
    borderWidth: 1,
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
    fontSize: 15,
    fontWeight: "700",
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: "600",
  },
  input: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: radii.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    fontSize: 15,
  },
  inputError: {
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
    borderRadius: radii.md,
    borderWidth: 1,
  },
  qtyBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  qtyValue: {
    fontWeight: "700",
    fontSize: 15,
    minWidth: 28,
    textAlign: "center",
  },
  sheetBackdrop: {
    flex: 1,
    justifyContent: "flex-end",
  },
  sheetContainer: {
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    borderTopWidth: 1,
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
