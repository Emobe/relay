"use client";

import dynamic from "next/dynamic";
import { getScreen } from "@/components/screens";

// MapLibre needs the browser (window, WebGL), so it is never prerendered.
const BaseMap = dynamic(() => import("@/components/map/base-map").then((m) => m.BaseMap), {
  ssr: false,
});

export default function MapPage() {
  const screen = getScreen("/map");
  return (
    <div className="flex flex-1 flex-col gap-4">
      <h1 className="text-2xl font-semibold">{screen.title}</h1>
      <div className="min-h-[480px] flex-1 overflow-hidden rounded-md border">
        <BaseMap />
      </div>
    </div>
  );
}
