/**
 * Official NEP 2020 / State Board / National Board Curriculum & Session Presets
 *
 * Pure TypeScript catalog with zero backend/database imports so it runs safely
 * inside Client Components, Server Components, and Vitest unit tests.
 *
 * Key Invariants:
 * 1. All languages (L1, L2, L3) are canonical `subjects` rows with `subjectType: "LANGUAGE"`.
 * 2. Pre-Primary (NURSERY_UKG) follows NCF-FS 2022 play-based developmental domains ONLY
 *    (no Physics, Chemistry, Social Science, or Third Language).
 * 3. Class 11–12 / PUC streams (PCMB, PCMC, CEBA, SEBA, HEPS) deduplicate shared subjects
 *    (`PHY`, `CHEM`, `MATH`, `ECON`, `ACC`, `BST`) by canonical subject code.
 */

export type ClassGroupKey =
  | "NURSERY_UKG"
  | "CLASS_1_5"
  | "CLASS_6_8"
  | "CLASS_9_10"
  | "CLASS_11_12";

export type OnboardingBoard = "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";

export type SubjectCategoryType =
  | "THEORY"
  | "PRACTICAL"
  | "CO_SCHOLASTIC"
  | "LANGUAGE"
  | "ACTIVITY";

export interface CurriculumSubjectPreset {
  name: string;
  code: string;
  type: SubjectCategoryType;
  applicableClassGroups: ClassGroupKey[];
  isLanguageSlot?: "L1" | "L2" | "L3" | undefined;
  isStreamElective?: boolean | undefined;
}

export interface LanguageOption {
  code: string;
  name: string;
  nativeLabel: string;
}

export interface StreamPreset {
  key: string;
  label: string;
  category: "SCIENCE" | "COMMERCE" | "ARTS";
  description: string;
  subjects: Array<{
    code: string;
    name: string;
    type: SubjectCategoryType;
  }>;
}

export interface AcademicSessionPreset {
  key: "APR_MAR" | "JUN_MAY" | "AUG_JUN" | "NEXT_APR_MAR";
  label: string;
  shortLabel: string;
  sessionLabel: string;
  startDate: string;
  endDate: string;
  description: string;
}

export interface StateCurriculumPack {
  code: string;
  name: string;
  boardLabel: string;
  regionalLanguageCode: string;
  defaultSessionKey: "APR_MAR" | "JUN_MAY";
  defaultLanguageSlots: {
    L1: string;
    L2: string;
    L3: string;
  };
  examNote: string;
  wingPeriodsPerWeek: Record<ClassGroupKey, number>;
  wingSubjects: Record<ClassGroupKey, CurriculumSubjectPreset[]>;
}

export const LANGUAGE_OPTIONS: LanguageOption[] = [
  { code: "KAN", name: "Kannada", nativeLabel: "ಕನ್ನಡ" },
  { code: "ENG", name: "English", nativeLabel: "English" },
  { code: "HIN", name: "Hindi", nativeLabel: "हिन्दी" },
  { code: "SAN", name: "Sanskrit", nativeLabel: "संस्कृतम्" },
  { code: "TAM", name: "Tamil", nativeLabel: "தமிழ்" },
  { code: "TEL", name: "Telugu", nativeLabel: "తెలుగు" },
  { code: "MAR", name: "Marathi", nativeLabel: "मराठी" },
  { code: "URD", name: "Urdu", nativeLabel: "اردو" },
  { code: "MAL", name: "Malayalam", nativeLabel: "മലയാളം" },
  { code: "GUJ", name: "Gujarati", nativeLabel: "ગુજરાતી" },
  { code: "BEN", name: "Bengali", nativeLabel: "বাংলা" },
  { code: "FRN", name: "French", nativeLabel: "Français" },
  { code: "GER", name: "German", nativeLabel: "Deutsch" },
];

export const LANGUAGE_BY_CODE: Record<string, LanguageOption> =
  Object.fromEntries(LANGUAGE_OPTIONS.map((l) => [l.code, l]));

export const WING_LABELS: Record<ClassGroupKey, { title: string; subtitle: string }> = {
  NURSERY_UKG: { title: "Pre-Primary Wing", subtitle: "Nursery – UKG (NCF-FS)" },
  CLASS_1_5: { title: "Primary Wing", subtitle: "Class 1 – 5" },
  CLASS_6_8: { title: "Middle / Upper Primary", subtitle: "Class 6 – 8" },
  CLASS_9_10: { title: "Secondary / High School", subtitle: "Class 9 – 10" },
  CLASS_11_12: { title: "Senior Secondary / PUC", subtitle: "Class 11 – 12" },
};

export const TIMETABLE_PERIOD_DEFAULTS: Record<ClassGroupKey, number> = {
  NURSERY_UKG: 25,
  CLASS_1_5: 35,
  CLASS_6_8: 40,
  CLASS_9_10: 44,
  CLASS_11_12: 42,
};

/**
 * Toggleable Class 11–12 / Karnataka DPUE PUC stream presets.
 * Shared subjects (PHY, CHEM, MATH, ECON, ACC, BST) deduplicate cleanly across streams.
 */
export const PUC_STREAM_PRESETS: StreamPreset[] = [
  {
    key: "PCMB",
    label: "PCMB (Science)",
    category: "SCIENCE",
    description: "Physics, Chemistry, Mathematics, Biology",
    subjects: [
      { code: "PHY", name: "Physics", type: "PRACTICAL" },
      { code: "CHEM", name: "Chemistry", type: "PRACTICAL" },
      { code: "MATH", name: "Mathematics", type: "THEORY" },
      { code: "BIO", name: "Biology", type: "PRACTICAL" },
    ],
  },
  {
    key: "PCMC",
    label: "PCMC (Science + CS)",
    category: "SCIENCE",
    description: "Physics, Chemistry, Mathematics, Computer Science",
    subjects: [
      { code: "PHY", name: "Physics", type: "PRACTICAL" },
      { code: "CHEM", name: "Chemistry", type: "PRACTICAL" },
      { code: "MATH", name: "Mathematics", type: "THEORY" },
      { code: "CS", name: "Computer Science", type: "PRACTICAL" },
    ],
  },
  {
    key: "CEBA",
    label: "CEBA (Commerce + CS)",
    category: "COMMERCE",
    description: "Computer Science, Economics, Business Studies, Accountancy",
    subjects: [
      { code: "CS", name: "Computer Science", type: "PRACTICAL" },
      { code: "ECON", name: "Economics", type: "THEORY" },
      { code: "BST", name: "Business Studies", type: "THEORY" },
      { code: "ACC", name: "Accountancy", type: "THEORY" },
    ],
  },
  {
    key: "SEBA",
    label: "SEBA (Commerce + Stats)",
    category: "COMMERCE",
    description: "Statistics, Economics, Business Studies, Accountancy",
    subjects: [
      { code: "STAT", name: "Statistics", type: "THEORY" },
      { code: "ECON", name: "Economics", type: "THEORY" },
      { code: "BST", name: "Business Studies", type: "THEORY" },
      { code: "ACC", name: "Accountancy", type: "THEORY" },
    ],
  },
  {
    key: "HEPS",
    label: "HEPS (Arts / Humanities)",
    category: "ARTS",
    description: "History, Economics, Political Science, Sociology",
    subjects: [
      { code: "HIST", name: "History", type: "THEORY" },
      { code: "ECON", name: "Economics", type: "THEORY" },
      { code: "POLS", name: "Political Science", type: "THEORY" },
      { code: "SOC", name: "Sociology", type: "THEORY" },
    ],
  },
];

export const DEFAULT_PUC_STREAMS: string[] = ["PCMB", "CEBA"];

/**
 * Deduplicate stream elective subjects across all enabled Class 11–12 streams.
 */
export function buildDeduplicatedStreamSubjects(
  streamKeys: string[],
): CurriculumSubjectPreset[] {
  const byCode = new Map<string, CurriculumSubjectPreset>();
  for (const key of streamKeys) {
    const preset = PUC_STREAM_PRESETS.find((s) => s.key === key);
    if (!preset) continue;
    for (const sub of preset.subjects) {
      if (!byCode.has(sub.code)) {
        byCode.set(sub.code, {
          code: sub.code,
          name: sub.name,
          type: sub.type,
          applicableClassGroups: ["CLASS_11_12"],
          isStreamElective: true,
        });
      }
    }
  }
  return Array.from(byCode.values());
}

/**
 * Pre-Primary NCF-FS 2022 foundational domains (strictly play-based, zero exam burden).
 */
const NCF_FS_PRE_PRIMARY_SUBJECTS: CurriculumSubjectPreset[] = [
  {
    name: "Foundational Literacy & Rhymes",
    code: "FLIT",
    type: "ACTIVITY",
    applicableClassGroups: ["NURSERY_UKG"],
  },
  {
    name: "Foundational Numeracy & Patterns",
    code: "FNUM",
    type: "ACTIVITY",
    applicableClassGroups: ["NURSERY_UKG"],
  },
  {
    name: "Environmental Awareness (EVS)",
    code: "EEVS",
    type: "ACTIVITY",
    applicableClassGroups: ["NURSERY_UKG"],
  },
  {
    name: "Art, Craft & Creative Expression",
    code: "ART",
    type: "CO_SCHOLASTIC",
    applicableClassGroups: ["NURSERY_UKG"],
  },
  {
    name: "Music, Rhythm & Movement",
    code: "MUS",
    type: "CO_SCHOLASTIC",
    applicableClassGroups: ["NURSERY_UKG"],
  },
  {
    name: "Physical & Motor Development",
    code: "PMOT",
    type: "ACTIVITY",
    applicableClassGroups: ["NURSERY_UKG"],
  },
];

function makeLangSubject(
  langCode: string,
  slot: "L1" | "L2" | "L3",
  groups: ClassGroupKey[],
): CurriculumSubjectPreset {
  const opt = LANGUAGE_BY_CODE[langCode] || {
    code: langCode,
    name: langCode,
    nativeLabel: langCode,
  };
  return {
    name: opt.name,
    code: opt.code,
    type: "LANGUAGE",
    applicableClassGroups: groups,
    isLanguageSlot: slot,
  };
}

function buildStateWingSubjects(
  l1: string,
  l2: string,
  l3: string,
): Record<ClassGroupKey, CurriculumSubjectPreset[]> {
  return {
    NURSERY_UKG: [...NCF_FS_PRE_PRIMARY_SUBJECTS],
    CLASS_1_5: [
      makeLangSubject(l1, "L1", ["CLASS_1_5"]),
      makeLangSubject(l2, "L2", ["CLASS_1_5"]),
      { name: "Mathematics", code: "MATH", type: "THEORY", applicableClassGroups: ["CLASS_1_5"] },
      { name: "Environmental Studies", code: "EVS", type: "THEORY", applicableClassGroups: ["CLASS_1_5"] },
      { name: "Art & Craft", code: "ART", type: "CO_SCHOLASTIC", applicableClassGroups: ["CLASS_1_5"] },
      { name: "Physical & Health Education", code: "PHE", type: "ACTIVITY", applicableClassGroups: ["CLASS_1_5"] },
    ],
    CLASS_6_8: [
      makeLangSubject(l1, "L1", ["CLASS_6_8"]),
      makeLangSubject(l2, "L2", ["CLASS_6_8"]),
      makeLangSubject(l3, "L3", ["CLASS_6_8"]),
      { name: "Mathematics", code: "MATH", type: "THEORY", applicableClassGroups: ["CLASS_6_8"] },
      { name: "Science", code: "SCI", type: "THEORY", applicableClassGroups: ["CLASS_6_8"] },
      { name: "Social Science", code: "SST", type: "THEORY", applicableClassGroups: ["CLASS_6_8"] },
      { name: "Computer Applications", code: "COMP", type: "PRACTICAL", applicableClassGroups: ["CLASS_6_8"] },
      { name: "Physical & Health Education", code: "PHE", type: "ACTIVITY", applicableClassGroups: ["CLASS_6_8"] },
    ],
    CLASS_9_10: [
      makeLangSubject(l1, "L1", ["CLASS_9_10"]),
      makeLangSubject(l2, "L2", ["CLASS_9_10"]),
      makeLangSubject(l3, "L3", ["CLASS_9_10"]),
      { name: "Mathematics", code: "MATH", type: "THEORY", applicableClassGroups: ["CLASS_9_10"] },
      { name: "Science", code: "SCI", type: "THEORY", applicableClassGroups: ["CLASS_9_10"] },
      { name: "Social Science", code: "SST", type: "THEORY", applicableClassGroups: ["CLASS_9_10"] },
      { name: "Physical & Health Education", code: "PHE", type: "ACTIVITY", applicableClassGroups: ["CLASS_9_10"] },
    ],
    CLASS_11_12: [
      makeLangSubject("ENG", "L2", ["CLASS_11_12"]),
      makeLangSubject(l1 === "ENG" ? l2 : l1, "L1", ["CLASS_11_12"]),
      ...buildDeduplicatedStreamSubjects(DEFAULT_PUC_STREAMS),
    ],
  };
}

export const STATE_CURRICULUM_PRESETS: Record<string, StateCurriculumPack> = {
  KA: {
    code: "KA",
    name: "Karnataka",
    boardLabel: "DSERT / KSEAB SSLC & DPUE PUC",
    regionalLanguageCode: "KAN",
    defaultSessionKey: "JUN_MAY",
    defaultLanguageSlots: { L1: "KAN", L2: "ENG", L3: "HIN" },
    examNote: "SSLC 625 marks (L1 125, L2 100, L3 100, Core 300) • PUC 70T+30P",
    wingPeriodsPerWeek: { ...TIMETABLE_PERIOD_DEFAULTS },
    wingSubjects: buildStateWingSubjects("KAN", "ENG", "HIN"),
  },
  MH: {
    code: "MH",
    name: "Maharashtra",
    boardLabel: "MSBSHSE SSC & HSC",
    regionalLanguageCode: "MAR",
    defaultSessionKey: "JUN_MAY",
    defaultLanguageSlots: { L1: "MAR", L2: "ENG", L3: "HIN" },
    examNote: "SSC 3-language + Core • HSC streams (70T+30P)",
    wingPeriodsPerWeek: { ...TIMETABLE_PERIOD_DEFAULTS },
    wingSubjects: buildStateWingSubjects("MAR", "ENG", "HIN"),
  },
  TN: {
    code: "TN",
    name: "Tamil Nadu",
    boardLabel: "TN State Board / Samacheer Kalvi",
    regionalLanguageCode: "TAM",
    defaultSessionKey: "JUN_MAY",
    defaultLanguageSlots: { L1: "TAM", L2: "ENG", L3: "HIN" },
    examNote: "Samacheer Kalvi bilingual curriculum • SSLC & HSC",
    wingPeriodsPerWeek: { ...TIMETABLE_PERIOD_DEFAULTS },
    wingSubjects: buildStateWingSubjects("TAM", "ENG", "HIN"),
  },
  UP: {
    code: "UP",
    name: "Uttar Pradesh",
    boardLabel: "UPMSP Board",
    regionalLanguageCode: "HIN",
    defaultSessionKey: "APR_MAR",
    defaultLanguageSlots: { L1: "HIN", L2: "ENG", L3: "SAN" },
    examNote: "UPMSP Apr–Mar session • High School & Intermediate",
    wingPeriodsPerWeek: { ...TIMETABLE_PERIOD_DEFAULTS },
    wingSubjects: buildStateWingSubjects("HIN", "ENG", "SAN"),
  },
  GJ: {
    code: "GJ",
    name: "Gujarat",
    boardLabel: "GSEB Board",
    regionalLanguageCode: "GUJ",
    defaultSessionKey: "JUN_MAY",
    defaultLanguageSlots: { L1: "GUJ", L2: "ENG", L3: "HIN" },
    examNote: "GSEB SSC & HSC • Jun–May academic calendar",
    wingPeriodsPerWeek: { ...TIMETABLE_PERIOD_DEFAULTS },
    wingSubjects: buildStateWingSubjects("GUJ", "ENG", "HIN"),
  },
  WB: {
    code: "WB",
    name: "West Bengal",
    boardLabel: "WBBSE / WBCHSE",
    regionalLanguageCode: "BEN",
    defaultSessionKey: "APR_MAR",
    defaultLanguageSlots: { L1: "BEN", L2: "ENG", L3: "HIN" },
    examNote: "Madhyamik & Uchcha Madhyamik curriculum",
    wingPeriodsPerWeek: { ...TIMETABLE_PERIOD_DEFAULTS },
    wingSubjects: buildStateWingSubjects("BEN", "ENG", "HIN"),
  },
};

export const STATE_PACK_LIST: StateCurriculumPack[] = [
  STATE_CURRICULUM_PRESETS.KA!,
  STATE_CURRICULUM_PRESETS.MH!,
  STATE_CURRICULUM_PRESETS.TN!,
  STATE_CURRICULUM_PRESETS.UP!,
  STATE_CURRICULUM_PRESETS.GJ!,
  STATE_CURRICULUM_PRESETS.WB!,
];

/**
 * Compute official academic session presets relative to the current date.
 */
export function buildAcademicSessionPresets(now: Date = new Date()): AcademicSessionPreset[] {
  const year = now.getFullYear();
  const month = now.getMonth() + 1; // 1-12
  // If Jan–Mar, the active Indian Apr–Mar session started previous calendar year.
  const aprStartYear = month < 4 ? year - 1 : year;
  const aprEndShort = String(aprStartYear + 1).slice(-2);

  // If Jan–May, active Jun–May session started previous calendar year.
  const junStartYear = month < 6 ? year - 1 : year;
  const junEndShort = String(junStartYear + 1).slice(-2);

  // If Jan–Jul, active Aug–Jun international session started previous calendar year.
  const augStartYear = month < 8 ? year - 1 : year;
  const augEndShort = String(augStartYear + 1).slice(-2);

  const nextStartYear = aprStartYear + 1;
  const nextEndShort = String(nextStartYear + 1).slice(-2);

  return [
    {
      key: "APR_MAR",
      label: "Apr – Mar (CBSE / ICSE / North States)",
      shortLabel: `Apr–Mar (${aprStartYear}-${aprEndShort})`,
      sessionLabel: `${aprStartYear}-${aprEndShort}`,
      startDate: `${aprStartYear}-04-01`,
      endDate: `${aprStartYear + 1}-03-31`,
      description: "Official NCERT / CBSE / ICSE / North Indian state calendar",
    },
    {
      key: "JUN_MAY",
      label: "Jun – May (Karnataka / TN / South & West)",
      shortLabel: `Jun–May (${junStartYear}-${junEndShort})`,
      sessionLabel: `${junStartYear}-${junEndShort}`,
      startDate: `${junStartYear}-06-01`,
      endDate: `${junStartYear + 1}-05-31`,
      description: "Official DSERT Karnataka / TN / MH / GJ state calendar",
    },
    {
      key: "AUG_JUN",
      label: "Aug – Jun (IB / IGCSE International)",
      shortLabel: `Aug–Jun (${augStartYear}-${augEndShort})`,
      sessionLabel: `${augStartYear}-${augEndShort}`,
      startDate: `${augStartYear}-08-01`,
      endDate: `${augStartYear + 1}-06-30`,
      description: "International Baccalaureate & Cambridge academic window",
    },
    {
      key: "NEXT_APR_MAR",
      label: `Next Session (${nextStartYear}-${nextEndShort})`,
      shortLabel: `Next (${nextStartYear}-${nextEndShort})`,
      sessionLabel: `${nextStartYear}-${nextEndShort}`,
      startDate: `${nextStartYear}-04-01`,
      endDate: `${nextStartYear + 1}-03-31`,
      description: "Pre-provision next upcoming academic year",
    },
  ];
}

export function getDefaultSessionForBoardAndState(
  board: OnboardingBoard,
  stateCode?: string,
  now: Date = new Date(),
): AcademicSessionPreset {
  const presets = buildAcademicSessionPresets(now);
  if (board === "IB" || board === "IGCSE") {
    return presets.find((p) => p.key === "AUG_JUN")!;
  }
  if (board === "STATE_BOARD") {
    const pack = stateCode ? STATE_CURRICULUM_PRESETS[stateCode] : STATE_CURRICULUM_PRESETS.KA;
    const key = pack?.defaultSessionKey || "JUN_MAY";
    return presets.find((p) => p.key === key) || presets[0]!;
  }
  return presets.find((p) => p.key === "APR_MAR")!;
}

/**
 * Returns the canonical wing-strict subject catalog for any board + state pack.
 */
export function buildWingSubjectCatalogForBoard(
  board: OnboardingBoard,
  stateCode: string = "KA",
  languageSlots?: { L1: string; L2: string; L3: string },
  selectedStreams: string[] = DEFAULT_PUC_STREAMS,
): CurriculumSubjectPreset[] {
  const pack = STATE_CURRICULUM_PRESETS[stateCode] || STATE_CURRICULUM_PRESETS.KA!;
  const slots = languageSlots || pack.defaultLanguageSlots;

  const langL1 = (g: ClassGroupKey[]) => makeLangSubject(slots.L1, "L1", g);
  const langL2 = (g: ClassGroupKey[]) => makeLangSubject(slots.L2, "L2", g);
  const langL3 = (g: ClassGroupKey[]) => makeLangSubject(slots.L3, "L3", g);

  const byCode = new Map<string, CurriculumSubjectPreset>();

  const addSubject = (sub: CurriculumSubjectPreset) => {
    const existing = byCode.get(sub.code);
    if (!existing) {
      byCode.set(sub.code, {
        ...sub,
        applicableClassGroups: [...sub.applicableClassGroups],
      });
      return;
    }
    const mergedGroups = new Set([
      ...existing.applicableClassGroups,
      ...sub.applicableClassGroups,
    ]);
    byCode.set(sub.code, {
      ...existing,
      applicableClassGroups: Array.from(mergedGroups),
      isLanguageSlot: existing.isLanguageSlot || sub.isLanguageSlot,
      isStreamElective: existing.isStreamElective || sub.isStreamElective,
    });
  };

  // Pre-primary is always NCF-FS play-based domains across all Indian & international boards
  for (const s of NCF_FS_PRE_PRIMARY_SUBJECTS) addSubject(s);

  if (board === "STATE_BOARD") {
    addSubject(langL1(["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"]));
    addSubject(langL2(["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"]));
    addSubject(langL3(["CLASS_6_8", "CLASS_9_10"]));
    addSubject({ name: "Mathematics", code: "MATH", type: "THEORY", applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10"] });
    addSubject({ name: "Environmental Studies", code: "EVS", type: "THEORY", applicableClassGroups: ["CLASS_1_5"] });
    addSubject({ name: "Science", code: "SCI", type: "THEORY", applicableClassGroups: ["CLASS_6_8", "CLASS_9_10"] });
    addSubject({ name: "Social Science", code: "SST", type: "THEORY", applicableClassGroups: ["CLASS_6_8", "CLASS_9_10"] });
    addSubject({ name: "Computer Applications", code: "COMP", type: "PRACTICAL", applicableClassGroups: ["CLASS_6_8"] });
    addSubject({ name: "Art & Craft", code: "ART", type: "CO_SCHOLASTIC", applicableClassGroups: ["CLASS_1_5"] });
    addSubject({ name: "Physical & Health Education", code: "PHE", type: "ACTIVITY", applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10"] });
    for (const stSub of buildDeduplicatedStreamSubjects(selectedStreams)) {
      addSubject(stSub);
    }
    return Array.from(byCode.values());
  }

  if (board === "ICSE") {
    addSubject(langL2(["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"]));
    addSubject(langL1(["CLASS_1_5", "CLASS_6_8", "CLASS_9_10"]));
    addSubject({ name: "Mathematics", code: "MATH", type: "THEORY", applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10"] });
    addSubject({ name: "Environmental Studies", code: "EVS", type: "THEORY", applicableClassGroups: ["CLASS_1_5"] });
    addSubject({ name: "Physics", code: "PHY", type: "PRACTICAL", applicableClassGroups: ["CLASS_6_8", "CLASS_9_10"] });
    addSubject({ name: "Chemistry", code: "CHEM", type: "PRACTICAL", applicableClassGroups: ["CLASS_6_8", "CLASS_9_10"] });
    addSubject({ name: "Biology", code: "BIO", type: "PRACTICAL", applicableClassGroups: ["CLASS_6_8", "CLASS_9_10"] });
    addSubject({ name: "History & Civics", code: "HIST", type: "THEORY", applicableClassGroups: ["CLASS_6_8", "CLASS_9_10"] });
    addSubject({ name: "Geography", code: "GEO", type: "THEORY", applicableClassGroups: ["CLASS_6_8", "CLASS_9_10"] });
    addSubject({ name: "Computer Applications", code: "CA", type: "PRACTICAL", applicableClassGroups: ["CLASS_6_8", "CLASS_9_10"] });
    for (const stSub of buildDeduplicatedStreamSubjects(selectedStreams)) {
      addSubject(stSub);
    }
    return Array.from(byCode.values());
  }

  if (board === "IGCSE") {
    addSubject({ name: "First Language English", code: "ENG", type: "LANGUAGE", applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"], isLanguageSlot: "L2" });
    addSubject({ name: "Mathematics", code: "MATH", type: "THEORY", applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"] });
    addSubject({ name: "Science", code: "SCI", type: "THEORY", applicableClassGroups: ["CLASS_1_5", "CLASS_6_8"] });
    addSubject({ name: "Global Perspectives", code: "GP", type: "THEORY", applicableClassGroups: ["CLASS_6_8", "CLASS_9_10", "CLASS_11_12"] });
    addSubject({ name: "Physics", code: "PHY", type: "PRACTICAL", applicableClassGroups: ["CLASS_9_10", "CLASS_11_12"] });
    addSubject({ name: "Chemistry", code: "CHEM", type: "PRACTICAL", applicableClassGroups: ["CLASS_9_10", "CLASS_11_12"] });
    addSubject({ name: "Biology", code: "BIO", type: "PRACTICAL", applicableClassGroups: ["CLASS_9_10", "CLASS_11_12"] });
    addSubject({ name: "ICT", code: "ICT", type: "PRACTICAL", applicableClassGroups: ["CLASS_6_8", "CLASS_9_10"] });
    return Array.from(byCode.values());
  }

  if (board === "IB") {
    addSubject({ name: "Language & Literature", code: "ENG", type: "LANGUAGE", applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"], isLanguageSlot: "L2" });
    addSubject({ name: "Language Acquisition", code: "LANG2", type: "LANGUAGE", applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"] });
    addSubject({ name: "Individuals & Societies", code: "INS", type: "THEORY", applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"] });
    addSubject({ name: "Sciences", code: "SCI", type: "PRACTICAL", applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"] });
    addSubject({ name: "Mathematics", code: "MATH", type: "THEORY", applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"] });
    addSubject({ name: "Arts & Design", code: "ART", type: "CO_SCHOLASTIC", applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10"] });
    addSubject({ name: "Theory of Knowledge (TOK)", code: "TOK", type: "CO_SCHOLASTIC", applicableClassGroups: ["CLASS_11_12"] });
    return Array.from(byCode.values());
  }

  // CBSE (Default)
  addSubject(langL2(["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"]));
  addSubject(langL1(["CLASS_1_5", "CLASS_6_8", "CLASS_9_10"]));
  addSubject(langL3(["CLASS_6_8"]));
  addSubject({ name: "Mathematics", code: "MATH", type: "THEORY", applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10"] });
  addSubject({ name: "Environmental Studies", code: "EVS", type: "THEORY", applicableClassGroups: ["CLASS_1_5"] });
  addSubject({ name: "Science", code: "SCI", type: "THEORY", applicableClassGroups: ["CLASS_6_8", "CLASS_9_10"] });
  addSubject({ name: "Social Science", code: "SST", type: "THEORY", applicableClassGroups: ["CLASS_6_8", "CLASS_9_10"] });
  addSubject({ name: "Information Technology", code: "IT", type: "PRACTICAL", applicableClassGroups: ["CLASS_6_8", "CLASS_9_10"] });
  addSubject({ name: "Art Education", code: "ART", type: "CO_SCHOLASTIC", applicableClassGroups: ["CLASS_1_5"] });
  addSubject({ name: "Physical Education", code: "PED", type: "ACTIVITY", applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10"] });
  for (const stSub of buildDeduplicatedStreamSubjects(selectedStreams)) {
    addSubject(stSub);
  }
  return Array.from(byCode.values());
}

/**
 * Helper to apply an L1/L2/L3 language slot change with auto-swap collision prevention
 * so duplicate language codes never collide across slots.
 */
export function resolveLanguageSlotChange(
  current: { L1: string; L2: string; L3: string },
  slot: "L1" | "L2" | "L3",
  newCode: string,
): { L1: string; L2: string; L3: string } {
  const prevCode = current[slot];
  if (prevCode === newCode) return current;
  const next = { ...current };
  const otherSlots = (["L1", "L2", "L3"] as const).filter((s) => s !== slot);
  for (const other of otherSlots) {
    if (next[other] === newCode) {
      next[other] = prevCode;
    }
  }
  next[slot] = newCode;
  return next;
}

/**
 * Returns a random arithmetic captcha challenge between 1 and 9.
 */
export function generateRandomCaptcha(): { num1: number; num2: number } {
  const num1 = Math.floor(Math.random() * 9) + 1;
  const num2 = Math.floor(Math.random() * 9) + 1;
  return { num1, num2 };
}
