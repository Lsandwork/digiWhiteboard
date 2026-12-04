import { redirect } from "next/navigation";
import { TlAlertsRemindersBoard } from "@/components/boards/TlAlertsRemindersBoard";
import { getAdminSession } from "@/lib/admin/session";
import { canViewTlCare } from "@/lib/tl-digi-board/access";

export const dynamic = "force-dynamic";

export default async function TlAlertsRemindersPage() {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");
  if (!canViewTlCare(session)) {
    return <main><h1>Team Lead Alerts</h1><p>Team Lead care access required.</p></main>;
  }
  return <TlAlertsRemindersBoard />;
}
