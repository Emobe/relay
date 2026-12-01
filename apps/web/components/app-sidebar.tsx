"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { appScreens, publicScreens, systemScreens, type Screen } from "./screens";
import { UserMenu } from "./user-menu";

function ScreenGroup({ label, screens }: { label: string; screens: Screen[] }) {
  const pathname = usePathname();
  return (
    <SidebarGroup>
      <SidebarGroupLabel>{label}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {screens.map((screen) => (
            <SidebarMenuItem key={screen.href}>
              <SidebarMenuButton
                asChild
                isActive={pathname.startsWith(screen.href)}
                tooltip={screen.title}
              >
                <Link href={screen.href}>
                  <screen.icon />
                  <span>{screen.title}</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

export function AppSidebar() {
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <span className="px-2 py-1 text-base font-semibold group-data-[collapsible=icon]:hidden">
          Relay
        </span>
      </SidebarHeader>
      <SidebarContent>
        <ScreenGroup label="Operations" screens={appScreens} />
        <ScreenGroup label="Public" screens={publicScreens} />
        <ScreenGroup label="System" screens={systemScreens} />
      </SidebarContent>
      <SidebarFooter>
        <UserMenu />
      </SidebarFooter>
    </Sidebar>
  );
}
