import React, { Suspense } from "react";
import type { Metadata } from "next";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = {
  title: "Log ind — Flake",
  description:
    "Log ind på Flake med Google for at få adgang til shops, live Meta-annoncer og AI-analyser.",
};

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="fixed inset-0 flex items-center justify-center bg-[#F7F8FB] text-[13px] font-medium text-[#64748B]">
          Indlæser Flake...
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
