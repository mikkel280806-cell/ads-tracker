import React, { Suspense } from "react";
import { OAuthConsentForm } from "@/components/OAuthConsentForm";

export default function OAuthAuthorizePage() {
  return (
    <Suspense
      fallback={
        <div className="fixed inset-0 flex items-center justify-center bg-[#F7F8FB] text-[13px] text-[#64748B]">
          Indlæser Flake OAuth...
        </div>
      }
    >
      <OAuthConsentForm />
    </Suspense>
  );
}
