import type { ReactNode } from "react";
import { AppSidebar } from "@/components/app-sidebar";
import { AuthGate } from "@/components/auth-gate";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { OrganisationName } from "@/components/user-menu";
import { WakeGate } from "@/components/wake-gate";

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <WakeGate>
      <AuthGate>
        <SidebarProvider>
          <AppSidebar />
          <SidebarInset>
            <header className="flex h-12 items-center gap-2 border-b px-4">
              <SidebarTrigger />
              <OrganisationName />
            </header>
            <main className="flex flex-1 flex-col p-6">{children}</main>
          </SidebarInset>
        </SidebarProvider>
      </AuthGate>
    </WakeGate>
  );
}
