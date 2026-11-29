"use client";

let loadingPromise: Promise<any> | null = null;
let loadedUrl: string | null = null;

export function getRazorpayCheckoutScriptUrl(): string {
  const raw =
    process.env.NEXT_PUBLIC_RAZORPAY_CHECKOUT_URL?.trim() ||
    "https://checkout.razorpay.com";
  return `${raw.replace(/\/+$/, "")}/v1/checkout.js`;
}

export async function loadRazorpaySdk(): Promise<any> {
  if (typeof window === "undefined") {
    throw new Error("Razorpay Checkout can only run in the browser.");
  }

  const scriptUrl = getRazorpayCheckoutScriptUrl();
  if ((window as any).Razorpay && loadedUrl === scriptUrl) {
    return (window as any).Razorpay;
  }

  if (loadingPromise && loadedUrl === scriptUrl) {
    return loadingPromise;
  }

  loadedUrl = scriptUrl;
  loadingPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[data-razorpay-sdk="true"]`,
    );
    if (existing && existing.src === scriptUrl && (window as any).Razorpay) {
      resolve((window as any).Razorpay);
      return;
    }

    if (existing && existing.src !== scriptUrl) {
      existing.remove();
    }

    const script = document.createElement("script");
    script.src = scriptUrl;
    script.async = true;
    script.dataset.razorpaySdk = "true";

    const timeout = window.setTimeout(() => {
      loadingPromise = null;
      reject(
        new Error(
          `Timed out loading Razorpay SDK (${scriptUrl}). Verify gateway is running.`,
        ),
      );
    }, 10000);

    script.onload = () => {
      window.clearTimeout(timeout);
      if ((window as any).Razorpay) {
        resolve((window as any).Razorpay);
      } else {
        loadingPromise = null;
        reject(new Error("Razorpay SDK loaded without initializing window.Razorpay."));
      }
    };

    script.onerror = () => {
      window.clearTimeout(timeout);
      loadingPromise = null;
      reject(
        new Error(
          `Failed to load Razorpay Checkout SDK from ${scriptUrl}. Ensure the gateway service is running.`,
        ),
      );
    };

    document.head.appendChild(script);
  });

  return loadingPromise;
}
