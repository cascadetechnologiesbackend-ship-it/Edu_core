"use client";

import Script from "next/script";
import { useEffect } from "react";
import { usePathname } from "next/navigation";

const PUBLIC_CLARITY_PREFIXES = ["/", "/login", "/onboard", "/forgot-password", "/apply/", "/verify-tc/", "/s/"];

export function isPublicAnalyticsRoute(pathname: string | null): boolean {
  if (!pathname) return false;
  if (pathname === "/") return true;
  return PUBLIC_CLARITY_PREFIXES.some((prefix) => prefix !== "/" && pathname.startsWith(prefix));
}

export function ClarityScript() {
  const pathname = usePathname();
  const clarityProjectId = process.env["NEXT_PUBLIC_CLARITY_PROJECT_ID"];
  const isPublicRoute = isPublicAnalyticsRoute(pathname);
  const isEnabled = Boolean(
    isPublicRoute && clarityProjectId && clarityProjectId !== "sm_clarity_baseline"
  );

  useEffect(() => {
    // Only tag public routes — third-party analytics is strictly disabled on authenticated school portals
    if (isEnabled && typeof window !== "undefined" && (window as any).clarity && pathname) {
      try {
        (window as any).clarity("set", "page", pathname);
      } catch {
        // Safe fail-silent for analytics
      }
    }
  }, [pathname, isEnabled]);

  if (!isEnabled) return null;

  return (
    <Script
      id="microsoft-clarity"
      strategy="afterInteractive"
      dangerouslySetInnerHTML={{
        __html: `
          (function(c,l,a,r,i,t,y){
              c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};
              t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;
              y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);
          })(window, document, "clarity", "script", "${clarityProjectId}");
        `,
      }}
    />
  );
}
