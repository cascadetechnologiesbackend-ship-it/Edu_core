import { normalizeIndianMobile } from "./sms";

export interface WhatsAppDeliveryResult {
  delivered: boolean;
  unconfigured?: boolean;
  messageId?: string;
  error?: string;
}

export interface SendWhatsAppParams {
  to: string;
  text: string;
  templateName?: string;
  templateVariables?: string[];
}

export function isWhatsAppConfigured(): boolean {
  return Boolean(process.env.WHATSAPP_API_URL);
}

/**
 * Sends a WhatsApp message via WA-Sim (local emulator) or Meta Cloud API.
 */
export async function sendWhatsAppMessage({
  to,
  text,
  templateName,
  templateVariables,
}: SendWhatsAppParams): Promise<WhatsAppDeliveryResult> {
  const apiUrl = process.env.WHATSAPP_API_URL;
  if (!apiUrl) {
    return { delivered: false, unconfigured: true, error: "WHATSAPP_API_URL not configured" };
  }

  const apiKey = process.env.WHATSAPP_API_KEY || "";
  const formattedTo = normalizeIndianMobile(to);

  const payload = templateName
    ? {
        messaging_product: "whatsapp",
        to: formattedTo,
        type: "template",
        template: {
          name: templateName,
          language: { code: "en" },
          components: templateVariables?.length
            ? [
                {
                  type: "body",
                  parameters: templateVariables.map((v) => ({ type: "text", text: v })),
                },
              ]
            : [],
        },
      }
    : {
        messaging_product: "whatsapp",
        to: formattedTo,
        type: "text",
        text: { body: text },
      };

  try {
    const res = await fetch(apiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { "X-API-Key": apiKey, Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify(payload),
    });

    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        delivered: false,
        error: data?.error?.message || data?.message || `HTTP ${res.status}`,
      };
    }

    const messageId = data?.messages?.[0]?.id || data?.id || undefined;
    console.log(`[WhatsApp Service] [SENT] to=${formattedTo} id=${messageId || "n/a"}`);
    return { delivered: true, messageId };
  } catch (err: any) {
    return { delivered: false, error: err?.message || "Network error" };
  }
}
