import React from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Redirect, Tabs, usePathname, useRouter } from "expo-router";
import { useAuth } from "@clerk/clerk-expo";
import { BrandSplash } from "@/components/BrandSplash";
import {
  BarChart3,
  Building2,
  ChefHat,
  ClipboardList,
  CreditCard,
  Crown,
  LayoutDashboard,
  LayoutGrid,
  Link2,
  Package,
  Printer,
  Settings,
  ShoppingBag,
  Store,
  Ticket,
  Truck,
  Users,
  Utensils,
  UtensilsCrossed,
} from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useThemeColors } from "@/theme/ThemeProvider";
import { useResponsive } from "@/hooks/useResponsive";
import { BrandLogo } from "@/components/BrandLogo";
import { useAppSession } from "@/context/AppSessionContext";
import { hasMobilePermission, type StaffPermission } from "@/lib/permissions";

interface NavItem {
  name: string;
  href: string;
  label: string;
  perm?: StaffPermission;
  Icon: React.ComponentType<{ size?: number; color?: string }>;
}

const SIDEBAR_ITEMS: NavItem[] = [
  { name: "dashboard", href: "/(app)/dashboard", label: "Dashboard", Icon: LayoutDashboard },
  { name: "pos", href: "/(app)/pos", label: "POS Billing", perm: "pos.view", Icon: ShoppingBag },
  { name: "orders", href: "/(app)/orders", label: "Orders", perm: "orders.view", Icon: ClipboardList },
  { name: "kitchen", href: "/(app)/kitchen", label: "Kitchen (KDS)", perm: "kitchen.view", Icon: ChefHat },
  { name: "tables", href: "/(app)/tables", label: "Tables & Floor", perm: "tables.view", Icon: Utensils },
  { name: "tokens", href: "/(app)/tokens", label: "QSR Tokens", perm: "tables.view", Icon: Ticket },
  { name: "menu", href: "/(app)/menu", label: "Menu & Pricing", perm: "orders.view", Icon: UtensilsCrossed },
  { name: "inventory", href: "/(app)/inventory", label: "Inventory", perm: "inventory.view", Icon: Package },
  { name: "wholesale", href: "/(app)/wholesale", label: "Wholesale", perm: "inventory.view", Icon: Store },
  { name: "suppliers", href: "/(app)/suppliers", label: "Suppliers & PO", perm: "inventory.view", Icon: Truck },
  { name: "customers", href: "/(app)/customers", label: "Customers & CRM", perm: "pos.view", Icon: Users },
  { name: "staff", href: "/(app)/staff", label: "Staff & Shifts", perm: "staff.view", Icon: Users },
  { name: "reports", href: "/(app)/reports", label: "Reports & GST", perm: "reports.view", Icon: BarChart3 },
  { name: "payments", href: "/(app)/payments", label: "Payments", perm: "pos.view", Icon: CreditCard },
  { name: "printers", href: "/(app)/printers", label: "Printers", perm: "settings.view", Icon: Printer },
  { name: "integrations", href: "/(app)/integrations", label: "Integrations", perm: "settings.view", Icon: Link2 },
  { name: "outlets", href: "/(app)/outlets", label: "Outlets & Tax", perm: "settings.view", Icon: Building2 },
  { name: "subscription", href: "/(app)/subscription", label: "Subscription", perm: "subscription.view", Icon: Crown },
  { name: "settings", href: "/(app)/settings", label: "Settings", Icon: Settings },
];

const HIDDEN_TAB_SCREENS = [
  "wholesale",
  "settings",
  "kitchen",
  "tables",
  "tokens",
  "menu",
  "suppliers",
  "customers",
  "staff",
  "reports",
  "payments",
  "printers",
  "integrations",
  "outlets",
  "subscription",
] as const;

export default function AppLayout() {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const { isTablet } = useResponsive();
  const pathname = usePathname();
  const router = useRouter();
  const { context } = useAppSession();
  const { isLoaded, isSignedIn } = useAuth();
  const role = context?.activeRole;

  const canPos = hasMobilePermission(role, "pos.view");
  const canOrders =
    hasMobilePermission(role, "orders.view") || hasMobilePermission(role, "kitchen.view");
  const canInventory = hasMobilePermission(role, "inventory.view");

  // Every in-app screen requires a Clerk session, including when opened by a deep link
  // (restronexmobile://...) that skips the start gate in app/index.tsx.
  if (!isLoaded) return <BrandSplash />;
  if (!isSignedIn) return <Redirect href="/(auth)/login" />;

  if (isTablet) {
    const visibleSidebar = SIDEBAR_ITEMS.filter(
      (item) => !item.perm || hasMobilePermission(role, item.perm)
    );
    return (
      <View style={{ flex: 1, flexDirection: "row", backgroundColor: colors.background }}>
        <View
          style={{
            width: 224,
            backgroundColor: colors.sidebar,
            borderRightWidth: 1,
            borderRightColor: "rgba(255,255,255,0.08)",
            paddingTop: Math.max(24, insets.top + 12),
          }}
        >
          <View style={{ paddingHorizontal: 18, marginBottom: 10 }}>
            <BrandLogo size="small" variant="dark" />
          </View>
          <ScrollView contentContainerStyle={{ paddingHorizontal: 10, paddingBottom: 24, gap: 4 }}>
            {visibleSidebar.map(({ name, href, label, Icon }) => {
              const active = pathname.includes(`/${name}`);
              return (
                <Pressable
                  key={name}
                  onPress={() => router.replace(href as never)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  style={{
                    minHeight: 48,
                    borderRadius: 10,
                    paddingHorizontal: 12,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    backgroundColor: active ? colors.primarySoft : "transparent",
                  }}
                >
                  <Icon size={17} color={active ? colors.primary : colors.sidebarForeground} />
                  <Text
                    style={{
                      color: active ? "#FFFFFF" : colors.sidebarForeground,
                      fontWeight: active ? "700" : "600",
                      fontSize: 13,
                    }}
                    numberOfLines={1}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
        <View style={{ flex: 1 }}>
          <Tabs screenOptions={{ headerShown: false, tabBarStyle: { display: "none" } }} />
        </View>
      </View>
    );
  }

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        // Hidden tabs stop re-rendering (react-native-screens freeze) so the visible screen
        // gets all the JS thread; they keep their state and resume instantly when shown.
        freezeOnBlur: true,
        tabBarHideOnKeyboard: true,
        tabBarStyle: {
          backgroundColor: colors.primarySurface,
          borderTopColor: colors.border,
          height: 58 + Math.max(8, insets.bottom),
          paddingBottom: Math.max(8, insets.bottom),
          paddingTop: 6,
        },
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textSecondary,
        tabBarLabelStyle: { fontSize: 11, fontWeight: "700" },
      }}
    >
      <Tabs.Screen
        name="dashboard"
        options={{
          title: "Dashboard",
          tabBarIcon: ({ color, size }) => <LayoutDashboard color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="pos"
        options={{
          title: "POS",
          // Mount POS right after Dashboard instead of on first tap, so its (heavy) first
          // render happens off the user's critical path and the tab switch is instant.
          lazy: false,
          tabBarAccessibilityLabel: "POS billing tab",
          tabBarItemStyle: canPos ? undefined : { display: "none" },
          tabBarIcon: ({ color, size }) => <ShoppingBag color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="orders"
        options={{
          title: "Orders",
          tabBarItemStyle: canOrders ? undefined : { display: "none" },
          tabBarIcon: ({ color, size }) => <ClipboardList color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="inventory"
        options={{
          title: "Inventory",
          tabBarItemStyle: canInventory ? undefined : { display: "none" },
          tabBarIcon: ({ color, size }) => <Package color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="more"
        options={{
          title: "More",
          tabBarIcon: ({ color, size }) => <LayoutGrid color={color} size={size} />,
        }}
      />
      {HIDDEN_TAB_SCREENS.map((screenName) => (
        <Tabs.Screen
          key={screenName}
          name={screenName}
          options={{
            title: screenName,
            tabBarItemStyle: { display: "none" },
          }}
        />
      ))}
    </Tabs>
  );
}
