"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LogOut } from "lucide-react";
import type { Role } from "@relay/shared/auth";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { meQueryKey, signOut, useMe } from "@/lib/session";

const roleLabels: Record<Role, string> = { admin: "Admin", dispatcher: "Dispatcher" };

// The signed-in user's organisation, for the header.
export function OrganisationName() {
  const me = useMe();
  return <span className="text-sm text-muted-foreground">{me.data?.organisation.name}</span>;
}

// The sidebar footer: who is signed in, and sign out.
export function UserMenu() {
  const me = useMe();
  const queryClient = useQueryClient();
  const submit = useMutation({
    mutationFn: signOut,
    // me becomes null, so AuthGate unmounts the screens and sends the browser
    // to the sign-in page; everything else cached for this user is dropped.
    // Not clear(): that would also drop the me query AuthGate is watching.
    onSuccess: () => {
      queryClient.setQueryData(meQueryKey, null);
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== meQueryKey[0] });
    },
  });

  if (!me.data) return null;
  const { user, role } = me.data;
  return (
    <SidebarMenu>
      <SidebarMenuItem className="px-2 py-1 group-data-[collapsible=icon]:hidden">
        <p className="truncate text-sm font-medium">{user.name}</p>
        <p className="truncate text-xs text-muted-foreground">{user.email}</p>
        <p className="text-xs text-muted-foreground">{roleLabels[role]}</p>
      </SidebarMenuItem>
      <SidebarMenuItem>
        <SidebarMenuButton
          tooltip="Sign out"
          disabled={submit.isPending}
          onClick={() => {
            submit.mutate();
          }}
        >
          <LogOut />
          <span>{submit.isPending ? "Signing out…" : "Sign out"}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
      {submit.error && (
        <SidebarMenuItem className="px-2 text-xs text-destructive group-data-[collapsible=icon]:hidden">
          {submit.error.message}
        </SidebarMenuItem>
      )}
    </SidebarMenu>
  );
}
