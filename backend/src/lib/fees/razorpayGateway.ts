import Razorpay from "razorpay";

export interface GatewayOrderResponse {
  id: string;
  entity?: string;
  amount: number;
  amount_paid?: number;
  amount_due?: number;
  currency: string;
  receipt?: string;
  status?: string;
  notes?: Record<string, string>;
}

export interface GatewayPaymentResponse {
  id: string;
  entity?: string;
  amount: number;
  currency: string;
  status: string;
  order_id: string;
  method?: string;
  captured?: boolean;
  email?: string;
  contact?: string;
  amount_refunded?: number;
  refund_status?: string | null;
  error_code?: string | null;
  error_description?: string | null;
  error_reason?: string | null;
  fee?: number;
  tax?: number;
  notes?: Record<string, string>;
}

export interface GatewayRefundResponse {
  id: string;
  entity?: string;
  amount: number;
  currency: string;
  payment_id: string;
  status: string;
}

export function getRazorpayApiBaseUrl(): string | null {
  const raw = process.env.RAZORPAY_API_BASE_URL?.trim();
  if (!raw) return null;
  if (
    process.env.NODE_ENV === "production" &&
    /localhost|127\.0\.0\.1/i.test(raw)
  ) {
    throw new Error(
      "FATAL: Local Razorpay emulator URL cannot be used when NODE_ENV=production.",
    );
  }
  return raw.replace(/\/+$/, "");
}

export function isRazorpayEmulatorConfigured(): boolean {
  return Boolean(getRazorpayApiBaseUrl());
}

function getCredentials(): { keyId: string; keySecret: string } {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || keyId === "change-me" || !keySecret || keySecret === "change-me") {
    throw new Error("Payment Gateway not configured");
  }
  return { keyId, keySecret };
}

function getSdkClient(): Razorpay {
  const { keyId, keySecret } = getCredentials();
  return new Razorpay({ key_id: keyId, key_secret: keySecret });
}

async function gatewayFetch<T>(
  baseUrl: string,
  method: "GET" | "POST",
  path: string,
  body?: Record<string, unknown>,
): Promise<T> {
  const { keyId, keySecret } = getCredentials();
  const authToken = Buffer.from(`${keyId}:${keySecret}`, "utf8").toString("base64");

  const init: RequestInit = {
    method,
    headers: {
      Authorization: `Basic ${authToken}`,
      "Cache-Control": "no-store",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  };

  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, init);
  } catch (err: any) {
    throw new Error(
      `Payment gateway (${baseUrl}) is unreachable: ${err?.message || "Connection refused"}`,
    );
  }

  const data = (await res.json().catch(() => null)) as any;
  if (!res.ok) {
    const desc =
      data?.error?.description ||
      data?.error?.reason ||
      data?.error ||
      `Gateway HTTP ${res.status}`;
    throw new Error(typeof desc === "string" ? desc : JSON.stringify(desc));
  }

  return data as T;
}

export async function createGatewayOrder(params: {
  amountPaise: number;
  currency?: string;
  receipt: string;
  notes?: Record<string, string>;
}): Promise<GatewayOrderResponse> {
  const baseUrl = getRazorpayApiBaseUrl();
  const payload = {
    amount: params.amountPaise,
    currency: params.currency || "INR",
    receipt: params.receipt,
    ...(params.notes ? { notes: params.notes } : {}),
  };

  if (baseUrl) {
    return gatewayFetch<GatewayOrderResponse>(baseUrl, "POST", "/v1/orders", payload);
  }

  const sdk = getSdkClient();
  const order = await sdk.orders.create(payload);
  return order as unknown as GatewayOrderResponse;
}

export async function fetchGatewayOrder(
  orderId: string,
): Promise<GatewayOrderResponse | null> {
  const baseUrl = getRazorpayApiBaseUrl();
  if (baseUrl) {
    return gatewayFetch<GatewayOrderResponse>(
      baseUrl,
      "GET",
      `/v1/orders/${encodeURIComponent(orderId)}`,
    );
  }
  const sdk = getSdkClient();
  const order = await sdk.orders.fetch(orderId);
  return order as unknown as GatewayOrderResponse;
}

export async function fetchGatewayOrderPayments(
  orderId: string,
): Promise<GatewayPaymentResponse[]> {
  const baseUrl = getRazorpayApiBaseUrl();
  if (baseUrl) {
    const collection = await gatewayFetch<{ items?: GatewayPaymentResponse[] }>(
      baseUrl,
      "GET",
      `/v1/orders/${encodeURIComponent(orderId)}/payments`,
    );
    return Array.isArray(collection?.items) ? collection.items : [];
  }
  const sdk = getSdkClient();
  const res = (await sdk.orders.fetchPayments(orderId)) as unknown as {
    items?: GatewayPaymentResponse[];
  };
  return Array.isArray(res?.items) ? res.items : [];
}

export async function fetchGatewayPayment(
  paymentId: string,
): Promise<GatewayPaymentResponse | null> {
  const baseUrl = getRazorpayApiBaseUrl();
  if (baseUrl) {
    return gatewayFetch<GatewayPaymentResponse>(
      baseUrl,
      "GET",
      `/v1/payments/${encodeURIComponent(paymentId)}`,
    );
  }
  const sdk = getSdkClient();
  const payment = await sdk.payments.fetch(paymentId);
  return payment as unknown as GatewayPaymentResponse;
}

export async function captureGatewayPayment(
  paymentId: string,
  amountPaise: number,
  currency = "INR",
): Promise<GatewayPaymentResponse> {
  const baseUrl = getRazorpayApiBaseUrl();
  if (baseUrl) {
    return gatewayFetch<GatewayPaymentResponse>(
      baseUrl,
      "POST",
      `/v1/payments/${encodeURIComponent(paymentId)}/capture`,
      { amount: amountPaise, currency },
    );
  }
  const sdk = getSdkClient();
  const payment = await sdk.payments.capture(paymentId, amountPaise, currency);
  return payment as unknown as GatewayPaymentResponse;
}

export async function refundGatewayPayment(
  paymentId: string,
  amountPaise?: number,
): Promise<GatewayRefundResponse> {
  const baseUrl = getRazorpayApiBaseUrl();
  const body = amountPaise !== undefined ? { amount: amountPaise } : {};
  if (baseUrl) {
    return gatewayFetch<GatewayRefundResponse>(
      baseUrl,
      "POST",
      `/v1/payments/${encodeURIComponent(paymentId)}/refund`,
      body,
    );
  }
  const sdk = getSdkClient();
  const refund = await sdk.payments.refund(paymentId, body as any);
  return refund as unknown as GatewayRefundResponse;
}
