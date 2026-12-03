import type { Metadata } from "next";
import { Suspense } from "react";
import { SettingsView } from "@/components/SettingsView";

export const metadata: Metadata = {
  title: "Profil & Indstillinger · Flake",
  description:
    "Administrer din Flake-profil, præferencer, sikkerhed og MCP-integrationer.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function SettingsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#F7F8FA] text-[13px] text-[#667085]">
          Indlæser indstillinger...
        </div>
      }
    >
      <SettingsView />
    </Suspense>
  );
}
