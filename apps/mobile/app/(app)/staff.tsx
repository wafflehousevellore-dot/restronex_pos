import React, { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import { useAppSession } from "@/context/AppSessionContext";
import {
  Badge,
  BottomSheet,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Header,
  Input,
  Screen,
  Skeleton,
} from "@/components/ui";
import { colors, formatDateTime, spacing } from "@/theme/tokens";
import { hasMobilePermission } from "@/lib/permissions";

interface StaffMember {
  id: string;
  role: string;
  status: string;
  user?: { name?: string; email: string };
}

interface ShiftItem {
  id: string;
  status: string;
  openedAt?: string;
  user?: { name?: string; email?: string };
}

const INVITE_ROLES = ["MANAGER", "CASHIER", "KITCHEN_STAFF", "WAITER", "INVENTORY_MANAGER"] as const;

export default function StaffAndShiftsScreen() {
  const qc = useQueryClient();
  const { api, context, activeOutletId, showToast } = useAppSession();
  const [tab, setTab] = useState<"TEAM" | "ATTENDANCE" | "SHIFTS" | "ROLES" | "ACTIVITY">("TEAM");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<string>("CASHIER");
  const [roleOpen, setRoleOpen] = useState(false);
  const [roleName, setRoleName] = useState("");
  const [roleLabel, setRoleLabel] = useState("");

  const canInvite = hasMobilePermission(context?.activeRole, "staff.invite");
  const canAttendanceManage = hasMobilePermission(context?.activeRole, "attendance.manage");
  const canEditRoles = ["OWNER", "MANAGER", "HEAD_OFFICE"].includes(
    (context?.activeRole || "").toUpperCase()
  );

  const staffQuery = useQuery({
    queryKey: ["staff", context?.activeTenantId],
    queryFn: () =>
      api.get<{ staff?: StaffMember[]; members?: StaffMember[] } | StaffMember[]>(API_ENDPOINTS.staff),
    enabled: Boolean(context?.activeTenantId),
  });

  const shiftsQuery = useQuery({
    queryKey: ["shifts", activeOutletId],
    queryFn: () =>
      api.get<{ shifts?: ShiftItem[] } | ShiftItem[]>(
        `${API_ENDPOINTS.staffShifts}?outletId=${activeOutletId || ""}`
      ),
    enabled: Boolean(context?.activeTenantId) && tab === "SHIFTS",
  });

  const attendanceQuery = useQuery({
    queryKey: ["attendance", activeOutletId],
    queryFn: () =>
      api.get<{ records?: any[] }>(
        `${API_ENDPOINTS.staffAttendance}?outletId=${activeOutletId || ""}`
      ),
    enabled: Boolean(context?.activeTenantId) && tab === "ATTENDANCE",
  });

  const canAudit = hasMobilePermission(context?.activeRole, "audit.view");

  const rolesQuery = useQuery({
    queryKey: ["staff-roles", context?.activeTenantId],
    queryFn: () => api.get<any>(API_ENDPOINTS.staffRoles),
    enabled: Boolean(context?.activeTenantId) && tab === "ROLES",
  });

  const activityQuery = useQuery({
    queryKey: ["staff-activity", context?.activeTenantId],
    queryFn: () => api.get<{ logs?: any[] }>(`${API_ENDPOINTS.staffActivity}?limit=50`),
    enabled: Boolean(context?.activeTenantId) && tab === "ACTIVITY" && canAudit,
  });

  const inviteMutation = useMutation({
    mutationFn: () =>
      api.post(API_ENDPOINTS.staffInvitations, {
        email: inviteEmail.trim(),
        role: inviteRole,
        outletIds: activeOutletId ? [activeOutletId] : [],
      }),
    onSuccess: () => {
      showToast("Staff invitation sent");
      setInviteOpen(false);
      setInviteEmail("");
      void qc.invalidateQueries({ queryKey: ["staff"] });
    },
    onError: (err: any) => showToast(err?.message || "Failed to send invite", "error"),
  });

  const checkInMutation = useMutation({
    mutationFn: (m: StaffMember) =>
      api.post(API_ENDPOINTS.staffAttendance, {
        outletId: activeOutletId,
        membershipId: m.id,
        employeeName: m.user?.name || m.user?.email,
        role: m.role,
        checkInMethod: "SELF_POS",
        shiftName: "Morning",
      }),
    onSuccess: () => {
      showToast("Clocked in");
      void qc.invalidateQueries({ queryKey: ["attendance"] });
    },
    onError: (err: any) => showToast(err?.message || "Check-in failed", "error"),
  });

  const checkOutMutation = useMutation({
    mutationFn: (recordId: string) =>
      api.patch(API_ENDPOINTS.staffAttendance, { recordId }),
    onSuccess: () => {
      showToast("Clocked out");
      void qc.invalidateQueries({ queryKey: ["attendance"] });
    },
    onError: (err: any) => showToast(err?.message || "Check-out failed", "error"),
  });

  const createRoleMutation = useMutation({
    mutationFn: () =>
      api.post(API_ENDPOINTS.staffRoles, {
        name: roleName.trim(),
        label: roleLabel.trim(),
        permissions: ["pos.view", "orders.view"],
      }),
    onSuccess: () => {
      showToast("Custom role saved");
      setRoleOpen(false);
      setRoleName("");
      setRoleLabel("");
      void qc.invalidateQueries({ queryKey: ["staff-roles"] });
    },
    onError: (err: any) => showToast(err?.message || "Role creation failed", "error"),
  });

  const staffList: StaffMember[] = Array.isArray(staffQuery.data)
    ? staffQuery.data
    : staffQuery.data?.staff ?? staffQuery.data?.members ?? [];
  const shifts: ShiftItem[] = Array.isArray(shiftsQuery.data)
    ? shiftsQuery.data
    : shiftsQuery.data?.shifts ?? [];
  const attendanceRecords = attendanceQuery.data?.records ?? [];

  return (
    <Screen>
      <Header
        title="Staff, Attendance & Roles"
        subtitle={`${staffList.length} team member(s)`}
        right={
          tab === "ROLES" && canEditRoles ? (
            <Button title="+ Role" onPress={() => setRoleOpen(true)} />
          ) : canInvite ? (
            <Button title="+ Invite" onPress={() => setInviteOpen(true)} />
          ) : undefined
        }
      />

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {(["TEAM", "ATTENDANCE", "SHIFTS", "ROLES", "ACTIVITY"] as const).map((t) => (
          <Pressable
            key={t}
            onPress={() => setTab(t)}
            style={{
              paddingHorizontal: 10,
              paddingVertical: 9,
              borderRadius: 10,
              alignItems: "center",
              backgroundColor: tab === t ? colors.primary : colors.cardSurface,
              borderWidth: 1,
              borderColor: tab === t ? colors.primary : colors.border,
            }}
          >
            <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 11 }}>
              {t}
            </Text>
          </Pressable>
        ))}
      </View>

      {tab === "TEAM" ? (
        staffQuery.isLoading ? (
          <Skeleton height={90} />
        ) : staffQuery.isError ? (
          <ErrorState
            message={(staffQuery.error as any)?.message || "Failed to load staff"}
            onRetry={() => void staffQuery.refetch()}
          />
        ) : staffList.length === 0 ? (
          <EmptyState title="No staff members" description="Invite team members to collaborate." />
        ) : (
          <View style={{ gap: spacing.sm }}>
            {staffList.map((m) => (
              <Card key={m.id} style={{ gap: 8 }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 15 }}>
                      {m.user?.name || m.user?.email || m.id}
                    </Text>
                    <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                      {m.user?.email} · {m.role}
                    </Text>
                  </View>
                  <Badge label={m.status || "ACTIVE"} tone={m.status === "ACTIVE" ? "success" : "warning"} />
                </View>
                {canAttendanceManage ? (
                  <Button
                    title="Clock In Today"
                    variant="secondary"
                    onPress={() => checkInMutation.mutate(m)}
                  />
                ) : null}
              </Card>
            ))}
          </View>
        )
      ) : tab === "ATTENDANCE" ? (
        attendanceQuery.isLoading ? (
          <Skeleton height={90} />
        ) : attendanceRecords.length === 0 ? (
          <EmptyState title="No attendance logs" description="Clock in a team member from Team tab." />
        ) : (
          <View style={{ gap: spacing.sm }}>
            {attendanceRecords.map((rec: any) => (
              <Card key={rec.id} style={{ gap: 6 }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <View>
                    <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>
                      {rec.employeeName} ({rec.role})
                    </Text>
                    <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                      In: {formatDateTime(rec.checkInTime)}
                      {rec.hoursWorked != null ? ` · ${rec.hoursWorked}h` : ""}
                    </Text>
                  </View>
                  <Badge label={rec.status} tone={rec.status === "PRESENT" ? "success" : "warning"} />
                </View>
                {canAttendanceManage && !rec.checkOutTime ? (
                  <Button
                    title="Clock Out"
                    variant="secondary"
                    onPress={() => checkOutMutation.mutate(rec.id)}
                  />
                ) : null}
              </Card>
            ))}
          </View>
        )
      ) : tab === "ROLES" ? (
        rolesQuery.isLoading ? (
          <Skeleton height={90} />
        ) : (
          <View style={{ gap: spacing.sm }}>
            {[...(rolesQuery.data?.systemRoles || []), ...(rolesQuery.data?.customRoles || [])].map((r: any) => (
              <Card key={r.id || r.name} style={{ gap: 4 }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                  <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>
                    {r.label || r.name}
                  </Text>
                  <Badge label={r.isSystemRole ? "SYSTEM" : "CUSTOM"} tone="primary" />
                </View>
                <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                  {(r.permissions || []).length} permission(s)
                </Text>
              </Card>
            ))}
          </View>
        )
      ) : tab === "ACTIVITY" ? (
        !canAudit ? (
          <Card>
            <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
              Staff activity history requires audit.view permission.
            </Text>
          </Card>
        ) : activityQuery.isLoading ? (
          <Skeleton height={90} />
        ) : activityQuery.isError ? (
          <ErrorState
            message={(activityQuery.error as any)?.message || "Failed to load activity"}
            onRetry={() => void activityQuery.refetch()}
          />
        ) : (activityQuery.data?.logs ?? []).length === 0 ? (
          <EmptyState title="No staff activity yet" description="Audit actions appear here." />
        ) : (
          <View style={{ gap: spacing.sm }}>
            {(activityQuery.data?.logs ?? []).map((log: any) => (
              <Card key={log.id} style={{ gap: 4 }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 13 }}>
                    {log.action}
                  </Text>
                  <Badge label={log.entity || "STAFF"} tone="neutral" />
                </View>
                <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
                  {log.user?.name || log.user?.email || "System"} · {formatDateTime(log.createdAt)}
                </Text>
              </Card>
            ))}
          </View>
        )
      ) : shiftsQuery.isLoading ? (
        <Skeleton height={90} />
      ) : shifts.length === 0 ? (
        <EmptyState title="No active shifts" description="Shift schedules and cash drawer logs appear here." />
      ) : (
        <View style={{ gap: spacing.sm }}>
          {shifts.map((sh) => (
            <Card key={sh.id} style={{ gap: 4 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>
                  {sh.user?.name || sh.user?.email || "Staff Shift"}
                </Text>
                <Badge label={sh.status} tone={sh.status === "OPEN" ? "success" : "neutral"} />
              </View>
              {sh.openedAt ? (
                <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                  Opened {formatDateTime(sh.openedAt)}
                </Text>
              ) : null}
            </Card>
          ))}
        </View>
      )}

      <BottomSheet visible={inviteOpen} title="Invite Staff Member" onClose={() => setInviteOpen(false)}>
        <View style={{ gap: spacing.md, paddingBottom: 24 }}>
          <Input
            label="Email Address"
            value={inviteEmail}
            onChangeText={setInviteEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            placeholder="cashier@restaurant.com"
          />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {INVITE_ROLES.map((r) => (
              <Button
                key={r}
                title={r}
                variant={inviteRole === r ? "primary" : "secondary"}
                onPress={() => setInviteRole(r)}
              />
            ))}
          </View>
          <Button
            title="Send Invitation"
            onPress={() => inviteMutation.mutate()}
            loading={inviteMutation.isPending}
          />
        </View>
      </BottomSheet>

      <BottomSheet visible={roleOpen} title="Create Custom Role" onClose={() => setRoleOpen(false)}>
        <View style={{ gap: spacing.md, paddingBottom: 24 }}>
          <Input label="Role Code" value={roleName} onChangeText={setRoleName} placeholder="FLOOR_LEAD" />
          <Input label="Display Label" value={roleLabel} onChangeText={setRoleLabel} placeholder="Floor Lead" />
          <Button
            title="Save Role"
            onPress={() => createRoleMutation.mutate()}
            loading={createRoleMutation.isPending}
          />
        </View>
      </BottomSheet>
    </Screen>
  );
}
