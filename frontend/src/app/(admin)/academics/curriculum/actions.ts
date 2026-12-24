import { trpcMutation } from "@/lib/apiClient";
import {
  saveClassSubjectLanguageSchema,
  upsertCurriculumMappingSchema,
} from "@schoolmitra/validators";

export async function upsertCurriculumMappingAction(input: {
  id?: string;
  board: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
  gradeLevel: number;
  subjectId: string;
  externalCode: string;
  title: string;
  textbook?: string | null;
  edition?: string | null;
  learningOutcomes?: string[];
  competencyTags?: string[];
}) {
  const parsed = upsertCurriculumMappingSchema.parse(input);
  return await trpcMutation<any>("academics.curriculum.upsertMapping", parsed);
}

export async function saveClassSubjectLanguageAction(input: {
  classSubjectId: string;
  languageRole: "FIRST" | "SECOND" | "THIRD" | "ELECTIVE" | "NONE";
  medium?: string | null;
  electiveBlockGroup?: string | null;
}) {
  const parsed = saveClassSubjectLanguageSchema.parse(input);
  return await trpcMutation<any>(
    "academics.curriculum.saveSubjectLanguage",
    parsed,
  );
}
