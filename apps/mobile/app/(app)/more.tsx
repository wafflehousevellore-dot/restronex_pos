import React from "react";
import { useThemeColors } from "@/theme/ThemeProvider";
import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import {
  BarChart3,
  Building2,
  ChefHat,
  CreditCard,
  Crown,
  Link2,
  Printer,
  Settings,
  Store,
  Ticket,
  Truck,
  Users,
  Utensils,
  UtensilsCrossed,
} from "lucide-react-native";
import { useAppSession } from "@/context/AppSessionContext";
import { Card, Header, Screen } from "@/components/ui";
import { spacing } from "@/theme/tokens";
import { hasMobilePermission, type StaffPermission } from "@/lib/permissions";

interface HubItem {
  key: string;
  label: string;
  subtitle: string;
  href: string;
  perm?: StaffPermission;
  Icon: React.ComponentType<{ size?: number; color?: string }>;
}

const HUB_SECTIONS: { title: string; items: HubItem[] }[] = [
  {
    title: "Sales & Floor",
    items: [
      {
        key: "tables",
        label: "Tables & Reservations",
        subtitle: "Floor plan, move/merge & bookings",
        href: "/(app)/tables",
        perm: "tables.view",
        Icon: Utensils,
      },
      {
        key: "tokens",
        label: "QSR Token Queue",
        subtitle: "Issue & bump pickup tokens",
        href: "/(app)/tokens",
        perm: "tables.view",
        Icon: Ticket,
      },
      {
        key: "wholesale",
        label: "Wholesale / Bulk Sales",
        subtitle: "B2B invoices & partial payments",
        href: "/(app)/wholesale",
        perm: "inventory.view",
        Icon: Store,
      },
      {
        key: "payments",
        label: "Payments & Refunds",
        subtitle: "Ledger, refunds & UPI/Razorpay setup",
        href: "/(app)/payments",
        perm: "pos.view",
        Icon: CreditCard,
      },
    ],
  },
  {
    title: "Kitchen & Menu",
    items: [
      {
        key: "kitchen",
        label: "Kitchen Display (KDS)",
        subtitle: "Live KOT queue & prep status",
        href: "/(app)/kitchen",
        perm: "kitchen.view",
        Icon: ChefHat,
      },
      {
        key: "menu",
        label: "Menu & Pricing",
        subtitle: "Categories, items, variants & addons",
        href: "/(app)/menu",
        perm: "orders.view",
        Icon: UtensilsCrossed,
      },
    ],
  },
  {
    title: "Supply Chain & CRM",
    items: [
      {
        key: "suppliers",
        label: "Suppliers & Purchases",
        subtitle: "Vendors, prices & inward POs",
        href: "/(app)/suppliers",
        perm: "inventory.view",
        Icon: Truck,
      },
      {
        key: "customers",
        label: "Customers & Loyalty",
        subtitle: "Directory, rewards, offers & feedback",
        href: "/(app)/customers",
        perm: "pos.view",
        Icon: Users,
      },
    ],
  },
  {
    title: "Team, Finance & Settings",
    items: [
      {
        key: "staff",
        label: "Staff, Shifts & Attendance",
        subtitle: "Team, invites, shifts & roles",
        href: "/(app)/staff",
        perm: "staff.view",
        Icon: Users,
      },
      {
        key: "reports",
        label: "Reports, GST & Expenses",
        subtitle: "Sales, GST, day-end & audit logs",
        href: "/(app)/reports",
        perm: "reports.view",
        Icon: BarChart3,
      },
      {
        key: "printers",
        label: "Printers & Hardware",
        subtitle: "Thermal printers & print job queue",
        href: "/(app)/printers",
        perm: "settings.view",
        Icon: Printer,
      },
      {
        key: "integrations",
        label: "Integrations & WhatsApp",
        subtitle: "Swiggy/Zomato, WhatsApp, SMS & addons",
        href: "/(app)/integrations",
        perm: "settings.view",
        Icon: Link2,
      },
      {
        key: "outlets",
        label: "Outlets & Tax Settings",
        subtitle: "Branches, GST config & setup",
        href: "/(app)/outlets",
        perm: "settings.view",
        Icon: Building2,
      },
      {
        key: "subscription",
        label: "Subscription & Billing",
        subtitle: "Plan status, upgrades & renewals",
        href: "/(app)/subscription",
        perm: "subscription.view",
        Icon: Crown,
      },
      {
        key: "settings",
        label: "Workspace & Account",
        subtitle: "Switch tenant/outlet, sync & sign out",
        href: "/(app)/settings",
        Icon: Settings,
      },
    ],
  },
];

export default function MoreHubScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { context, activeOutlet } = useAppSession();
  const role = context?.activeRole;

  return (
    <Screen>
      <Header
        title="All Operations"
        subtitle={`${activeOutlet?.name || "All Outlets"} · ${role || "Staff"}`}
      />

      {HUB_SECTIONS.map((section) => {
        const visibleItems = section.items.filter(
          (item) => !item.perm || hasMobilePermission(role, item.perm)
        );
        if (visibleItems.length === 0) return null;

        return (
          <View key={section.title} style={{ gap: spacing.xs }}>
            <Text
              style={{
                color: colors.textMuted,
                fontSize: 12,
                fontWeight: "700",
                textTransform: "uppercase",
                marginTop: 4,
              }}
            >
              {section.title}
            </Text>
            <View style={{ gap: 8 }}>
              {visibleItems.map((item) => {
                const Icon = item.Icon;
                return (
                  <Pressable
                    key={item.key}
                    onPress={() => router.push(item.href as never)}
                  >
                    <Card
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 12,
                        paddingVertical: 14,
                      }}
                    >
                      <View
                        style={{
                          width: 40,
                          height: 40,
                          borderRadius: 10,
                          backgroundColor: colors.primarySoft,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Icon size={20} color={colors.primary} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text
                          style={{
                            color: colors.textPrimary,
                            fontSize: 15,
                            fontWeight: "700",
                          }}
                        >
                          {item.label}
                        </Text>
                        <Text
                          style={{
                            color: colors.textSecondary,
                            fontSize: 12,
                          }}
                        >
                          {item.subtitle}
                        </Text>
                      </View>
                    </Card>
                  </Pressable>
                );
              })}
            </View>
          </View>
        );
      })}
    </Screen>
  );
}
