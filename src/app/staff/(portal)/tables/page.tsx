export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { requireStaffContext } from "@/lib/server-auth";
import TablesFloorPlanPage from "@/app/app/tables/page";
import { AlertCircle } from "lucide-react";

export const metadata = {
  title: "Dining Tables & Floor — RestroNex Staff",
};

export default async function StaffTablesPage() {
  try {
    await requireStaffContext({
      permission: "tables.view",
    });
  } catch (err: any) {
    if (err.status === 403) {
      return (
        <div className="max-w-md mx-auto py-12 text-center bg-surface rounded-2xl p-8 border border-destructive/30">
          <AlertCircle className="w-10 h-10 text-destructive mx-auto mb-3" />
          <h2 className="text-lg font-bold text-foreground">Access Restricted</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            You do not have permission to view or manage tables. Please contact your manager.
          </p>
        </div>
      );
    }
    redirect("/staff/login");
  }

  return <TablesFloorPlanPage />;
}

