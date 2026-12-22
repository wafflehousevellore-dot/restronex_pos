import IntegrationsClient from "@/app/app/integrations/IntegrationsClient";

export const metadata = {
  title: "Integration Settings | RestroNex",
};

export default function DashboardIntegrationsSettingsPage() {
  return (
    <div className="w-full min-w-0">
      <IntegrationsClient />
    </div>
  );
}
