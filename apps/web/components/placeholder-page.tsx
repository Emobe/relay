import { getScreen } from "./screens";

export function PlaceholderPage({ href }: { href: string }) {
  const screen = getScreen(href);
  return (
    <div className="space-y-2">
      <h1 className="text-2xl font-semibold">{screen.title}</h1>
      <p className="text-muted-foreground">Not built yet. Roadmap item {screen.builtIn}.</p>
    </div>
  );
}
