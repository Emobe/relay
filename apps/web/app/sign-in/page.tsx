import Link from "next/link";
import { PlaceholderPage } from "@/components/placeholder-page";

// Public screen: no sidebar.
export default function Page() {
  return (
    <main className="mx-auto max-w-md space-y-4 p-6">
      <PlaceholderPage href="/sign-in" />
      <Link href="/status" className="text-sm underline">
        Back to the app
      </Link>
    </main>
  );
}
