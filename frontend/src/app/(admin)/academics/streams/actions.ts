import { trpcMutation } from "@/lib/apiClient";
import { upsertStreamSchema } from "@schoolmitra/validators";

export async function upsertStreamAction(input: {
  id?: string;
  code: string;
  name: string;
  description?: string | null;
  minAggregatePercent?: number;
  subjects: Array<{ subjectId: string; isCore: boolean }>;
}) {
  const parsed = upsertStreamSchema.parse({
    id: input.id,
    code: input.code,
    name: input.name,
    description: input.description ?? null,
    eligibilityRulesJson:
      input.minAggregatePercent !== undefined
        ? { minAggregatePercent: input.minAggregatePercent }
        : {},
    subjects: input.subjects,
  });

  return await trpcMutation<any>("academics.streams.upsert", parsed);
}
