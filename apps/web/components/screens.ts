import {
  Activity,
  BarChart3,
  KanbanSquare,
  LogIn,
  Map,
  MapPin,
  Package,
  Smartphone,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";

export interface Screen {
  title: string;
  href: string;
  icon: LucideIcon;
  // The roadmap item that builds the real screen.
  builtIn: string;
}

// The eight MVP screens from docs/PRODUCT.md, in the order the sidebar shows them.
export const appScreens: Screen[] = [
  { title: "Live map", href: "/map", icon: Map, builtIn: "6.2" },
  { title: "Dispatch board", href: "/dispatch", icon: KanbanSquare, builtIn: "5.7" },
  { title: "Jobs", href: "/jobs", icon: Package, builtIn: "5.10" },
  { title: "Exceptions", href: "/exceptions", icon: TriangleAlert, builtIn: "7.5" },
  { title: "Driver view", href: "/driver", icon: Smartphone, builtIn: "7.2" },
  { title: "Analytics", href: "/analytics", icon: BarChart3, builtIn: "8.5" },
];

export const publicScreens: Screen[] = [
  { title: "Sign in", href: "/sign-in", icon: LogIn, builtIn: "1.3" },
  { title: "Tracking", href: "/track", icon: MapPin, builtIn: "8.2" },
];

export const systemScreens: Screen[] = [
  { title: "Status", href: "/status", icon: Activity, builtIn: "0.8" },
];

export function getScreen(href: string): Screen {
  const screen = [...appScreens, ...publicScreens, ...systemScreens].find((s) => s.href === href);
  if (!screen) throw new Error(`No screen for ${href}`);
  return screen;
}
