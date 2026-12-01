"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { Map as MapLibreMap, NavigationControl } from "maplibre-gl";
import { useEffect, useRef } from "react";

// OpenFreeMap needs no key (ADR 0001). The default attribution control credits
// OpenFreeMap, OpenMapTiles and OpenStreetMap from the style's sources.
const STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";

// Leeds city centre, around City Square.
const LEEDS: [number, number] = [-1.5491, 53.7965];

// The one place the map library is used, so it can be swapped behind this component.
export function BaseMap() {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!container.current) return;
    const map = new MapLibreMap({
      container: container.current,
      style: STYLE_URL,
      center: LEEDS,
      zoom: 12,
    });
    map.addControl(new NavigationControl(), "top-right");
    return () => {
      map.remove();
    };
  }, []);

  return <div ref={container} className="h-full w-full" />;
}
