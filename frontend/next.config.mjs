let withAnalyzer = (config) => config;

if (process.env.ANALYZE === "true") {
  try {
    const { default: bundleAnalyzer } = await import("@next/bundle-analyzer");
    withAnalyzer = bundleAnalyzer({
      enabled: true,
      openAnalyzer: false,
    });
  } catch {
    console.warn("@next/bundle-analyzer not installed, continuing build without analyzer.");
  }
}

const extraRzpOrigins = [
  process.env.NEXT_PUBLIC_RAZORPAY_CHECKOUT_URL,
  process.env.RAZORPAY_API_BASE_URL,
]
  .map((raw) => {
    if (!raw || !raw.trim()) return "";
    try {
      const parsed = new URL(raw.trim());
      return parsed.protocol === "http:" || parsed.protocol === "https:"
        ? parsed.origin
        : "";
    } catch {
      return "";
    }
  })
  .filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx)
  .join(" ");

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Support reverse-proxy base path when hosted under cascade-erp.in/educore
  basePath: process.env.NEXT_PUBLIC_BASE_PATH || "",
  assetPrefix: process.env.NEXT_PUBLIC_BASE_PATH || undefined,

  // Standalone output for Docker
  ...(process.env.NEXT_OUTPUT_STANDALONE ? { output: "standalone" } : {}),
  // Optional isolated distDir (e.g., when a dev server holds .next)
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),

  // Enabled per Requirement 17.6 for production readiness
  reactStrictMode: true,

  // Deterministic build-time version & build ID for role-targeted update detection
  env: {
    NEXT_PUBLIC_APP_VERSION:
      process.env.NEXT_PUBLIC_APP_VERSION ||
      process.env.npm_package_version ||
      "11.68.0",
    NEXT_PUBLIC_BUILD_ID:
      process.env.NEXT_PUBLIC_BUILD_ID ||
      process.env.RENDER_GIT_COMMIT ||
      process.env.VERCEL_GIT_COMMIT_SHA ||
      process.env.GITHUB_SHA ||
      Date.now().toString(36),
  },

  // ESLint is checked in CI; ignore in Next.js cloud container builds to avoid devDependency drift
  eslint: {
    ignoreDuringBuilds: true,
  },

  // Trust internal package TypeScript
  transpilePackages: [
    "@schoolmitra/dpdp",
    "@schoolmitra/validators",
    "@schoolmitra/ui",
    "@schoolmitra/database",
    "@schoolmitra/backend",
  ],

  // Security & HTTP Cache Hygiene Headers (Phase P5)
  async headers() {
    return [
      {
        source: "/_next/static/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        source: "/sw.js",
        headers: [
          {
            key: "Cache-Control",
            value: "no-cache, no-store, must-revalidate",
          },
        ],
      },
      {
        source: "/api/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store, no-cache, must-revalidate",
          },
        ],
      },
      {
        source: "/(.*)",
        headers: [
          {
            key: "X-DNS-Prefetch-Control",
            value: "on",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          {
            key: "X-Frame-Options",
            value: "SAMEORIGIN",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(self)",
          },
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              process.env.NODE_ENV === "production"
                ? `script-src 'self' 'unsafe-inline' https://checkout.razorpay.com https://cdn.razorpay.com https://www.clarity.ms https://scripts.clarity.ms${extraRzpOrigins ? ` ${extraRzpOrigins}` : ""}`
                : `script-src 'self' 'unsafe-eval' 'unsafe-inline' https://checkout.razorpay.com https://cdn.razorpay.com https://www.clarity.ms https://scripts.clarity.ms${extraRzpOrigins ? ` ${extraRzpOrigins}` : ""}`,
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
              "font-src 'self' data: https://fonts.gstatic.com",
              "img-src 'self' data: blob: https:",
              `connect-src 'self' https://api.razorpay.com https://*.razorpay.com https://*.clarity.ms https://c.bing.com${extraRzpOrigins ? ` ${extraRzpOrigins}` : ""}`,
              `frame-src 'self' https://api.razorpay.com https://checkout.razorpay.com${extraRzpOrigins ? ` ${extraRzpOrigins}` : ""}`,
              "object-src 'none'",
              "base-uri 'self'",
            ].join("; "),
          },
        ],
      },
    ];
  },

  // Canonical redirects from legacy fees routes to unified finance suite
  async redirects() {
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH;
    const baseRedirects = basePath
      ? [
          {
            source: "/",
            destination: basePath,
            permanent: false,
            basePath: false,
          },
          {
            source: "/manifest.json",
            destination: `${basePath}/manifest.json`,
            permanent: false,
            basePath: false,
          },
          {
            source: "/login",
            destination: `${basePath}/login`,
            permanent: false,
            basePath: false,
          },
          {
            source: "/onboard",
            destination: `${basePath}/onboard`,
            permanent: false,
            basePath: false,
          },
          {
            source: "/dashboard",
            destination: `${basePath}/dashboard`,
            permanent: false,
            basePath: false,
          },
          {
            source: "/principal/:path*",
            destination: `${basePath}/principal/:path*`,
            permanent: false,
            basePath: false,
          },
          {
            source: "/admin/:path*",
            destination: `${basePath}/admin/:path*`,
            permanent: false,
            basePath: false,
          },
          {
            source: "/super-admin/:path*",
            destination: `${basePath}/super-admin/:path*`,
            permanent: false,
            basePath: false,
          },
          {
            source: "/teacher/:path*",
            destination: `${basePath}/teacher/:path*`,
            permanent: false,
            basePath: false,
          },
          {
            source: "/student/:path*",
            destination: `${basePath}/student/:path*`,
            permanent: false,
            basePath: false,
          },
          {
            source: "/parent/:path*",
            destination: `${basePath}/parent/:path*`,
            permanent: false,
            basePath: false,
          },
          {
            source: "/accountant/:path*",
            destination: `${basePath}/accountant/:path*`,
            permanent: false,
            basePath: false,
          },
          {
            source: "/school/:path*",
            destination: `${basePath}/school/:path*`,
            permanent: false,
            basePath: false,
          },
        ]
      : [];

    return [
      ...baseRedirects,
      {
        source: "/fees/collect",
        destination: "/school/collect-fees",
        permanent: true,
      },
      {
        source: "/fees/structures",
        destination: "/school/fee-structures",
        permanent: true,
      },
      {
        source: "/school/fees/structures",
        destination: "/school/fee-structures",
        permanent: true,
      },
      {
        source: "/fees/concessions",
        destination: "/school/fees-discount",
        permanent: true,
      },
      {
        source: "/fees",
        destination: "/school/fees-dashboard",
        permanent: true,
      },
      {
        source: "/accountant/dashboard",
        destination: "/school/fees-dashboard",
        permanent: true,
      },
      {
        source: "/finance/fees",
        destination: "/school/fee-structures",
        permanent: true,
      },
      {
        source: "/academics/timetable",
        destination: "/academics?tab=timetable",
        permanent: false,
      },
      {
        source: "/settings/calendar",
        destination: "/academics/setup/calendar",
        permanent: true,
      },
      {
        source: "/settings/classes",
        destination: "/academics",
        permanent: true,
      },
      {
        source: "/settings/subjects",
        destination: "/academics/subjects",
        permanent: true,
      },
      {
        source: "/settings/hr/salary-grades",
        destination: "/hr",
        permanent: true,
      },
    ];
  },

  // Image optimization — student photos served via signed S3 URLs
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**.amazonaws.com",
      },
      {
        protocol: "http",
        hostname: "localhost",
        port: "9000", // MinIO dev
      },
    ],
  },

  // Keep compiled pages in memory during dev (default is only 15s before purging!)
  onDemandEntries: {
    maxInactiveAge: 60 * 60 * 1000, // 1 hour
    pagesBufferLength: 50,
  },

  // Fast SWC direct icon imports — prevents scanning all 1400+ Lucide icons
  modularizeImports: {
    "lucide-react": {
      transform: "lucide-react/dist/esm/icons/{{kebabCase member}}",
    },
  },

  // Experimental features
  experimental: {
    serverActions: {
      allowedOrigins: [
        "rkyka6i996.execute-api.ap-south-1.amazonaws.com",
        "*.execute-api.ap-south-1.amazonaws.com",
        "educore-alb-1749225371.ap-south-1.elb.amazonaws.com",
        "*.elb.amazonaws.com",
        "localhost:3000",
        "localhost:3002",
        "127.0.0.1:3000",
        "127.0.0.1:3002",
      ],
    },
    externalDir: true,
    typedRoutes: false,
    outputFileTracingIncludes: {
      "/**": ["../backend/src/lib/pdf/fonts/*.ttf"],
    },
    serverComponentsExternalPackages: [
      "pg",
      "ioredis",
      "bcryptjs",
      "bullmq",
      "@react-pdf/renderer",
      "exceljs",
      "@aws-sdk/client-s3",
      "@aws-sdk/s3-request-presigner",
      "pino",
      "pino-pretty",
      "nodemailer",
      "razorpay",
      "qrcode",
      "otplib",
    ],
    optimizePackageImports: [
      "lucide-react",
      "date-fns",
      "recharts",
      "cmdk",
      "@radix-ui/react-accordion",
      "@radix-ui/react-alert-dialog",
      "@radix-ui/react-avatar",
      "@radix-ui/react-checkbox",
      "@radix-ui/react-dialog",
      "@radix-ui/react-dropdown-menu",
      "@radix-ui/react-label",
      "@radix-ui/react-navigation-menu",
      "@radix-ui/react-popover",
      "@radix-ui/react-progress",
      "@radix-ui/react-select",
      "@radix-ui/react-separator",
      "@radix-ui/react-slot",
      "@radix-ui/react-switch",
      "@radix-ui/react-tabs",
      "@radix-ui/react-toast",
      "@radix-ui/react-tooltip",
    ],
    // Router cache: keep RSC payloads for 300s (5min) on dynamic pages, 180s on static
    // Combined with revalidatePath on mutations, this gives instant Back/Forward and repeated navigation
    staleTimes: {
      dynamic: 300,
      static: 180,
    },
  },

  // Logging — disable in dev for speed
  logging: {
    fetches: {
      fullUrl: false,
    },
  },
};

export default withAnalyzer(nextConfig);
