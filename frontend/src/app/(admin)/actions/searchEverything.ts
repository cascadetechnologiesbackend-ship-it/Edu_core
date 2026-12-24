"use server";

import { serverTrpcQuery } from "@/lib/serverApiClient";

export interface SearchResultItem {
  id: string;
  title: string;
  subtitle?: string;
  category: "Jump to" | "Actions";
  href: string;
  badge?: string;
}

export async function searchEverything(query: string = ""): Promise<SearchResultItem[]> {
  try {
    return await serverTrpcQuery<SearchResultItem[]>("adminOps.searchEverything", { query });
  } catch (error) {
    console.error("searchEverything error:", error);
    return [];
  }
}
