/**
 * Pure Data Board Examination Blueprint Registry (Sprint S9)
 * 
 * Strict Architecture Boundary:
 * - PURE data and pure functions ONLY.
 * - Zero database imports, zero server-only dependencies.
 * - Safely importable by client-side Next.js components (e.g., Onboarding Wizard),
 *   background seeding engines, and test runners alike.
 */

export type SchoolBoard = "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";

export type GradingScale = "CBSE_9_POINT" | "PERCENTAGE" | "GPA";

export type ClassCategory =
  | "PRE_PRIMARY"
  | "PRIMARY"
  | "MIDDLE"
  | "SECONDARY"
  | "SENIOR_SECONDARY";

export type ClassGroup =
  | "NURSERY_UKG"
  | "CLASS_1_5"
  | "CLASS_6_8"
  | "CLASS_9_10"
  | "CLASS_11_12";

export type ExamTypeEnumValue =
  | "UNIT_TEST"
  | "HALF_YEARLY"
  | "ANNUAL"
  | "PRACTICAL"
  | "INTERNAL_ASSESSMENT"
  | "PRE_BOARD"
  | "ACTIVITY"
  | "QUARTERLY"
  | "FORMATIVE"
  | "SUMMATIVE";

export interface BlueprintExamType {
  name: string;
  code: string;
  examType: ExamTypeEnumValue;
  applicableClassGroups: ClassGroup[];
  weightPercent?: number;
  description: string;
}

export interface BlueprintGradeRule {
  minPercent: number;
  maxPercent: number;
  grade: string;
  gradePoint: number;
  description: string;
}

export interface BlueprintTermComponent {
  name: string;
  weightPercent: number;
  examTypeCode?: string | undefined;
  isPractical?: boolean;
}

export interface BlueprintTermItem {
  name: string;
  examTypeCode: string;
  applicableGroups: ClassGroup[];
  defaultProportion: number; // 0.0 to 1.0 within the academic year window
  components: BlueprintTermComponent[];
}

export interface BlueprintTermPlan {
  terms: BlueprintTermItem[];
}

export interface ExamBoardBlueprint {
  board: SchoolBoard;
  displayName: string;
  defaultGradingScale: GradingScale;
  examTypes: BlueprintExamType[];
  gradeScales: Record<ClassCategory, BlueprintGradeRule[]>;
  gradeScalesByOverride?: Partial<
    Record<GradingScale, Partial<Record<ClassCategory, BlueprintGradeRule[]>>>
  >;
  cocurricularAreas: Array<{ name: string; description: string }>;
  termPlan: BlueprintTermPlan;
}

// ─── Class Category & Group Mappings ──────────────────────────────────────────

export const CATEGORY_TO_GROUP: Record<ClassCategory, ClassGroup> = {
  PRE_PRIMARY: "NURSERY_UKG",
  PRIMARY: "CLASS_1_5",
  MIDDLE: "CLASS_6_8",
  SECONDARY: "CLASS_9_10",
  SENIOR_SECONDARY: "CLASS_11_12",
};

export const GROUP_TO_CATEGORY: Record<ClassGroup, ClassCategory> = {
  NURSERY_UKG: "PRE_PRIMARY",
  CLASS_1_5: "PRIMARY",
  CLASS_6_8: "MIDDLE",
  CLASS_9_10: "SECONDARY",
  CLASS_11_12: "SENIOR_SECONDARY",
};

export const ALL_CLASS_GROUPS: readonly ClassGroup[] = [
  "NURSERY_UKG",
  "CLASS_1_5",
  "CLASS_6_8",
  "CLASS_9_10",
  "CLASS_11_12",
] as const;

/**
 * Maps a canonical gradeLevel string (e.g. "NURSERY", "CLASS_1", "CLASS_10")
 * to its corresponding ClassGroup enum.
 */
export function mapGradeLevelToClassGroup(gradeLevel: string): ClassGroup {
  const norm = (gradeLevel || "").toUpperCase().trim().replace(/[-\s]+/g, "_");

  if (norm === "NURSERY" || norm === "LKG" || norm === "UKG" || norm.includes("NURS") || norm.includes("PRE_PRI")) {
    return "NURSERY_UKG";
  }

  const match = norm.match(/\d+/);
  if (match) {
    const classNum = parseInt(match[0], 10);
    if (classNum >= 1 && classNum <= 5) return "CLASS_1_5";
    if (classNum >= 6 && classNum <= 8) return "CLASS_6_8";
    if (classNum === 9 || classNum === 10) return "CLASS_9_10";
    if (classNum === 11 || classNum === 12) return "CLASS_11_12";
  }

  // Fallback defaults
  if (norm.includes("SEC") || norm.includes("HIGH")) return "CLASS_9_10";
  if (norm.includes("MID")) return "CLASS_6_8";
  if (norm.includes("PRI")) return "CLASS_1_5";

  return "CLASS_1_5";
}

/**
 * Derives the unique set of active ClassGroups from a list of provisioned classes.
 */
export function deriveClassGroupsFromClasses(
  classesList: Array<{ gradeLevel?: string | null; displayName?: string | null }>,
): ClassGroup[] {
  if (!classesList || classesList.length === 0) {
    return [...ALL_CLASS_GROUPS];
  }

  const set = new Set<ClassGroup>();
  for (const c of classesList) {
    const raw = c.gradeLevel || c.displayName || "";
    set.add(mapGradeLevelToClassGroup(raw));
  }

  // Preserve canonical hierarchy sort
  return ALL_CLASS_GROUPS.filter((g) => set.has(g));
}

// ─── Shared Qualitative Scales ───────────────────────────────────────────────

const QUALITATIVE_5_POINT: BlueprintGradeRule[] = [
  { minPercent: 90.0, maxPercent: 100.0, grade: "A*", gradePoint: 5.0, description: "Outstanding performance. Board default (editable)" },
  { minPercent: 75.0, maxPercent: 89.99, grade: "A", gradePoint: 4.0, description: "Very Good performance. Board default (editable)" },
  { minPercent: 56.0, maxPercent: 74.99, grade: "B", gradePoint: 3.0, description: "Good performance. Board default (editable)" },
  { minPercent: 35.0, maxPercent: 55.99, grade: "C", gradePoint: 2.0, description: "Developing performance. Board default (editable)" },
  { minPercent: 0.0, maxPercent: 34.99, grade: "D", gradePoint: 1.0, description: "Needs Support. Board default (editable)" },
];

const STANDARD_PERCENTAGE_DIVISIONS: BlueprintGradeRule[] = [
  { minPercent: 75.0, maxPercent: 100.0, grade: "Distinction", gradePoint: 0.0, description: "First Class with Distinction (75%+). Board default (editable)" },
  { minPercent: 60.0, maxPercent: 74.99, grade: "First Division", gradePoint: 0.0, description: "First Division (60-74%). Board default (editable)" },
  { minPercent: 45.0, maxPercent: 59.99, grade: "Second Division", gradePoint: 0.0, description: "Second Division (45-59%). Board default (editable)" },
  { minPercent: 33.0, maxPercent: 44.99, grade: "Pass Division", gradePoint: 0.0, description: "Third / Pass Division (33-44%). Board default (editable)" },
  { minPercent: 0.0, maxPercent: 32.99, grade: "Essential Repeat", gradePoint: 0.0, description: "Essential Repeat (<33%). Board default (editable)" },
];

const STANDARD_10_POINT_GPA: BlueprintGradeRule[] = [
  { minPercent: 91.0, maxPercent: 100.0, grade: "A+", gradePoint: 10.0, description: "Outstanding (Grade Point 10.0). Board default (editable)" },
  { minPercent: 81.0, maxPercent: 90.99, grade: "A", gradePoint: 9.0, description: "Excellent (Grade Point 9.0). Board default (editable)" },
  { minPercent: 71.0, maxPercent: 80.99, grade: "B", gradePoint: 8.0, description: "Very Good (Grade Point 8.0). Board default (editable)" },
  { minPercent: 61.0, maxPercent: 70.99, grade: "C", gradePoint: 7.0, description: "Good (Grade Point 7.0). Board default (editable)" },
  { minPercent: 51.0, maxPercent: 60.99, grade: "D", gradePoint: 6.0, description: "Above Average (Grade Point 6.0). Board default (editable)" },
  { minPercent: 41.0, maxPercent: 50.99, grade: "E", gradePoint: 5.0, description: "Average (Grade Point 5.0). Board default (editable)" },
  { minPercent: 33.0, maxPercent: 40.99, grade: "P", gradePoint: 4.0, description: "Pass (Grade Point 4.0). Board default (editable)" },
  { minPercent: 0.0, maxPercent: 32.99, grade: "F", gradePoint: 0.0, description: "Fail (Grade Point 0.0). Board default (editable)" },
];

// ─── 1. CBSE Blueprint ────────────────────────────────────────────────────────

const CBSE_BLUEPRINT: ExamBoardBlueprint = {
  board: "CBSE",
  displayName: "Central Board of Secondary Education (CBSE)",
  defaultGradingScale: "CBSE_9_POINT",
  examTypes: [
    {
      name: "Periodic Test",
      code: "PT",
      examType: "UNIT_TEST",
      applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
      weightPercent: 10,
      description: "Periodic assessment and unit test. Board default (editable)",
    },
    {
      name: "Half-Yearly Examination",
      code: "HY",
      examType: "HALF_YEARLY",
      applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
      weightPercent: 30,
      description: "Mid-term cumulative summative assessment. Board default (editable)",
    },
    {
      name: "Annual Examination",
      code: "ANN",
      examType: "ANNUAL",
      applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
      weightPercent: 50,
      description: "End of year cumulative examination. Board default (editable)",
    },
    {
      name: "Practical & Lab Assessment",
      code: "PRAC",
      examType: "PRACTICAL",
      applicableClassGroups: ["CLASS_9_10", "CLASS_11_12"],
      weightPercent: 20,
      description: "Laboratory practical and viva examination. Board default (editable)",
    },
    {
      name: "Internal Assessment",
      code: "IA",
      examType: "INTERNAL_ASSESSMENT",
      applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
      weightPercent: 20,
      description: "Subject enrichment, portfolio, and multiple assessment. Board default (editable)",
    },
    {
      name: "Pre-Board Examination",
      code: "PB",
      examType: "PRE_BOARD",
      applicableClassGroups: ["CLASS_9_10", "CLASS_11_12"],
      weightPercent: 100,
      description: "Comprehensive board pattern rehearsal examination. Board default (editable)",
    },
    {
      name: "Activity & Observation",
      code: "ACT_OBS",
      examType: "ACTIVITY",
      applicableClassGroups: ["NURSERY_UKG", "CLASS_1_5"],
      weightPercent: 100,
      description: "Foundational stage continuous observational assessment. Board default (editable)",
    },
  ],
  gradeScales: {
    PRE_PRIMARY: QUALITATIVE_5_POINT,
    PRIMARY: QUALITATIVE_5_POINT,
    MIDDLE: [
      { minPercent: 91.0, maxPercent: 100.0, grade: "A1", gradePoint: 10.0, description: "Top 1/8th of passed candidates. Board default (editable)" },
      { minPercent: 81.0, maxPercent: 90.99, grade: "A2", gradePoint: 9.0, description: "Next 1/8th of passed candidates. Board default (editable)" },
      { minPercent: 71.0, maxPercent: 80.99, grade: "B1", gradePoint: 8.0, description: "Next 1/8th of passed candidates. Board default (editable)" },
      { minPercent: 61.0, maxPercent: 70.99, grade: "B2", gradePoint: 7.0, description: "Next 1/8th of passed candidates. Board default (editable)" },
      { minPercent: 51.0, maxPercent: 60.99, grade: "C1", gradePoint: 6.0, description: "Next 1/8th of passed candidates. Board default (editable)" },
      { minPercent: 41.0, maxPercent: 50.99, grade: "C2", gradePoint: 5.0, description: "Next 1/8th of passed candidates. Board default (editable)" },
      { minPercent: 33.0, maxPercent: 40.99, grade: "D", gradePoint: 4.0, description: "Minimum passing grade. Board default (editable)" },
      { minPercent: 21.0, maxPercent: 32.99, grade: "E1", gradePoint: 0.0, description: "Needs improvement. Board default (editable)" },
      { minPercent: 0.0, maxPercent: 20.99, grade: "E2", gradePoint: 0.0, description: "Needs substantial improvement. Board default (editable)" },
    ],
    SECONDARY: [
      { minPercent: 91.0, maxPercent: 100.0, grade: "A1", gradePoint: 10.0, description: "Top 1/8th of passed candidates. Board default (editable)" },
      { minPercent: 81.0, maxPercent: 90.99, grade: "A2", gradePoint: 9.0, description: "Next 1/8th of passed candidates. Board default (editable)" },
      { minPercent: 71.0, maxPercent: 80.99, grade: "B1", gradePoint: 8.0, description: "Next 1/8th of passed candidates. Board default (editable)" },
      { minPercent: 61.0, maxPercent: 70.99, grade: "B2", gradePoint: 7.0, description: "Next 1/8th of passed candidates. Board default (editable)" },
      { minPercent: 51.0, maxPercent: 60.99, grade: "C1", gradePoint: 6.0, description: "Next 1/8th of passed candidates. Board default (editable)" },
      { minPercent: 41.0, maxPercent: 50.99, grade: "C2", gradePoint: 5.0, description: "Next 1/8th of passed candidates. Board default (editable)" },
      { minPercent: 33.0, maxPercent: 40.99, grade: "D", gradePoint: 4.0, description: "Minimum passing grade. Board default (editable)" },
      { minPercent: 21.0, maxPercent: 32.99, grade: "E1", gradePoint: 0.0, description: "Needs improvement. Board default (editable)" },
      { minPercent: 0.0, maxPercent: 20.99, grade: "E2", gradePoint: 0.0, description: "Needs substantial improvement. Board default (editable)" },
    ],
    SENIOR_SECONDARY: STANDARD_PERCENTAGE_DIVISIONS,
  },
  gradeScalesByOverride: {
    PERCENTAGE: {
      MIDDLE: STANDARD_PERCENTAGE_DIVISIONS,
      SECONDARY: STANDARD_PERCENTAGE_DIVISIONS,
      SENIOR_SECONDARY: STANDARD_PERCENTAGE_DIVISIONS,
    },
    GPA: {
      MIDDLE: STANDARD_10_POINT_GPA,
      SECONDARY: STANDARD_10_POINT_GPA,
      SENIOR_SECONDARY: STANDARD_10_POINT_GPA,
    },
  },
  cocurricularAreas: [
    { name: "Work Education", description: "Work experience, health, and pre-vocational education. Board default (editable)" },
    { name: "Art Education", description: "Visual and performing arts expression. Board default (editable)" },
    { name: "Health and Physical Education", description: "Sports, games, yoga, and physical fitness. Board default (editable)" },
    { name: "Discipline", description: "Attendance, sincerity, behavior, and values. Board default (editable)" },
  ],
  termPlan: {
    terms: [
      {
        name: "Periodic Test 1",
        examTypeCode: "PT",
        applicableGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
        defaultProportion: 0.25,
        components: [{ name: "Written Assessment", weightPercent: 100, examTypeCode: "PT" }],
      },
      {
        name: "Half-Yearly Examination",
        examTypeCode: "HY",
        applicableGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
        defaultProportion: 0.5,
        components: [
          { name: "Theory Paper", weightPercent: 80, examTypeCode: "HY" },
          { name: "Internal Assessment", weightPercent: 20, examTypeCode: "IA" },
        ],
      },
      {
        name: "Annual Examination",
        examTypeCode: "ANN",
        applicableGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
        defaultProportion: 0.92,
        components: [
          { name: "Theory Paper", weightPercent: 80, examTypeCode: "ANN" },
          { name: "Internal Assessment", weightPercent: 20, examTypeCode: "IA" },
        ],
      },
    ],
  },
};

// ─── 2. ICSE Blueprint ────────────────────────────────────────────────────────

const ICSE_PERCENTAGE_DIVISIONS: BlueprintGradeRule[] = [
  { minPercent: 75.0, maxPercent: 100.0, grade: "Distinction", gradePoint: 0.0, description: "Pass with Distinction (pass mark 35). Board default (editable)" },
  { minPercent: 60.0, maxPercent: 74.99, grade: "First Division", gradePoint: 0.0, description: "First Division (pass mark 35). Board default (editable)" },
  { minPercent: 45.0, maxPercent: 59.99, grade: "Second Division", gradePoint: 0.0, description: "Second Division (pass mark 35). Board default (editable)" },
  { minPercent: 35.0, maxPercent: 44.99, grade: "Pass", gradePoint: 0.0, description: "Pass Division (subject pass mark 35). Board default (editable)" },
  { minPercent: 0.0, maxPercent: 34.99, grade: "Needs Improvement", gradePoint: 0.0, description: "Below minimum pass standard (pass mark 35). Board default (editable)" },
];

const ICSE_BLUEPRINT: ExamBoardBlueprint = {
  board: "ICSE",
  displayName: "Council for the Indian School Certificate Examinations (ICSE / ISC)",
  defaultGradingScale: "PERCENTAGE",
  examTypes: [
    {
      name: "Unit Test",
      code: "UT",
      examType: "UNIT_TEST",
      applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
      weightPercent: 10,
      description: "Continuous formative unit evaluation. Board default (editable)",
    },
    {
      name: "Half-Yearly Examination",
      code: "HY",
      examType: "HALF_YEARLY",
      applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
      weightPercent: 40,
      description: "Terminal mid-year examination. Board default (editable)",
    },
    {
      name: "Annual Examination",
      code: "ANN",
      examType: "ANNUAL",
      applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
      weightPercent: 50,
      description: "Comprehensive end-of-year examination. Board default (editable)",
    },
    {
      name: "Project Work",
      code: "PROJ",
      examType: "INTERNAL_ASSESSMENT",
      applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
      weightPercent: 20,
      description: "Subject project work and internal coursework. Board default (editable)",
    },
    {
      name: "Practical Examination",
      code: "PRAC",
      examType: "PRACTICAL",
      applicableClassGroups: ["CLASS_9_10", "CLASS_11_12"],
      weightPercent: 20,
      description: "Laboratory science practicals and viva. Board default (editable)",
    },
  ],
  gradeScales: {
    PRE_PRIMARY: QUALITATIVE_5_POINT,
    PRIMARY: QUALITATIVE_5_POINT,
    MIDDLE: ICSE_PERCENTAGE_DIVISIONS,
    SECONDARY: ICSE_PERCENTAGE_DIVISIONS,
    SENIOR_SECONDARY: ICSE_PERCENTAGE_DIVISIONS,
  },
  gradeScalesByOverride: {
    GPA: {
      MIDDLE: STANDARD_10_POINT_GPA,
      SECONDARY: STANDARD_10_POINT_GPA,
      SENIOR_SECONDARY: STANDARD_10_POINT_GPA,
    },
  },
  cocurricularAreas: [
    { name: "Art and Craft", description: "Creative drawing, painting, and craft. Board default (editable)" },
    { name: "Physical Education", description: "Physical training, sports, and team games. Board default (editable)" },
    { name: "Community Service", description: "Socially Useful Productive Work (SUPW) & service. Board default (editable)" },
    { name: "Discipline", description: "Attendance, conduct, and ethics. Board default (editable)" },
  ],
  termPlan: {
    terms: [
      {
        name: "Half-Yearly Examination",
        examTypeCode: "HY",
        applicableGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
        defaultProportion: 0.5,
        components: [
          { name: "Written Paper", weightPercent: 80, examTypeCode: "HY" },
          { name: "Project / SUPW", weightPercent: 20, examTypeCode: "PROJ" },
        ],
      },
      {
        name: "Annual Examination",
        examTypeCode: "ANN",
        applicableGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
        defaultProportion: 0.92,
        components: [
          { name: "Written Paper", weightPercent: 80, examTypeCode: "ANN" },
          { name: "Project / Practical", weightPercent: 20, examTypeCode: "PROJ" },
        ],
      },
    ],
  },
};

// ─── 3. STATE_BOARD Blueprint ─────────────────────────────────────────────────

const STATE_BOARD_DIVISIONS: BlueprintGradeRule[] = [
  { minPercent: 75.0, maxPercent: 100.0, grade: "Distinction", gradePoint: 0.0, description: "First Class with Distinction (75%+). Board default (editable)" },
  { minPercent: 60.0, maxPercent: 74.99, grade: "First Division", gradePoint: 0.0, description: "First Division (60-74%). Board default (editable)" },
  { minPercent: 45.0, maxPercent: 59.99, grade: "Second Division", gradePoint: 0.0, description: "Second Division (45-59%). Board default (editable)" },
  { minPercent: 35.0, maxPercent: 44.99, grade: "Pass", gradePoint: 0.0, description: "Pass Division (35-44%). Board default (editable)" },
  { minPercent: 0.0, maxPercent: 34.99, grade: "Fail", gradePoint: 0.0, description: "Below minimum passing marks (<35%). Board default (editable)" },
];

const STATE_BOARD_BLUEPRINT: ExamBoardBlueprint = {
  board: "STATE_BOARD",
  displayName: "State Secondary Education Board (State Board / SSC)",
  defaultGradingScale: "PERCENTAGE",
  examTypes: [
    {
      name: "Unit Test",
      code: "UT",
      examType: "UNIT_TEST",
      applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
      weightPercent: 10,
      description: "Monthly / unit progress test. Board default (editable)",
    },
    {
      name: "Quarterly Examination",
      code: "QT",
      examType: "QUARTERLY",
      applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
      weightPercent: 20,
      description: "First term quarterly summative examination. Board default (editable)",
    },
    {
      name: "Half-Yearly Examination",
      code: "HY",
      examType: "HALF_YEARLY",
      applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
      weightPercent: 30,
      description: "Mid-term examination. Board default (editable)",
    },
    {
      name: "Annual Examination",
      code: "ANN",
      examType: "ANNUAL",
      applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
      weightPercent: 40,
      description: "Final annual examination. Board default (editable)",
    },
    {
      name: "Formative Assessment",
      code: "FA",
      examType: "FORMATIVE",
      applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10"],
      weightPercent: 20,
      description: "CCE formative continuous assessment. Board default (editable)",
    },
    {
      name: "Summative Assessment",
      code: "SA",
      examType: "SUMMATIVE",
      applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10"],
      weightPercent: 80,
      description: "CCE summative term examination. Board default (editable)",
    },
    {
      name: "Practical Examination",
      code: "PRAC",
      examType: "PRACTICAL",
      applicableClassGroups: ["CLASS_9_10", "CLASS_11_12"],
      weightPercent: 20,
      description: "Science & lab practical examination. Board default (editable)",
    },
  ],
  gradeScales: {
    PRE_PRIMARY: QUALITATIVE_5_POINT,
    PRIMARY: QUALITATIVE_5_POINT,
    MIDDLE: STATE_BOARD_DIVISIONS,
    SECONDARY: STATE_BOARD_DIVISIONS,
    SENIOR_SECONDARY: STATE_BOARD_DIVISIONS,
  },
  gradeScalesByOverride: {
    GPA: {
      MIDDLE: STANDARD_10_POINT_GPA,
      SECONDARY: STANDARD_10_POINT_GPA,
      SENIOR_SECONDARY: STANDARD_10_POINT_GPA,
    },
  },
  cocurricularAreas: [
    { name: "Physical Education", description: "Drill, games, sports, and PT. Board default (editable)" },
    { name: "Art & Drawing", description: "Drawing, visual arts, and crafts. Board default (editable)" },
    { name: "Value Education", description: "Moral science and civic values. Board default (editable)" },
    { name: "Discipline", description: "Conduct, punctuality, and attendance. Board default (editable)" },
  ],
  termPlan: {
    terms: [
      {
        name: "Quarterly Examination",
        examTypeCode: "QT",
        applicableGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
        defaultProportion: 0.33,
        components: [{ name: "Theory Paper", weightPercent: 100, examTypeCode: "QT" }],
      },
      {
        name: "Half-Yearly Examination",
        examTypeCode: "HY",
        applicableGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
        defaultProportion: 0.58,
        components: [
          { name: "Theory Paper", weightPercent: 80, examTypeCode: "HY" },
          { name: "Practical / Internal", weightPercent: 20, examTypeCode: "PRAC" },
        ],
      },
      {
        name: "Annual Examination",
        examTypeCode: "ANN",
        applicableGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
        defaultProportion: 0.92,
        components: [
          { name: "Theory Paper", weightPercent: 80, examTypeCode: "ANN" },
          { name: "Practical / Internal", weightPercent: 20, examTypeCode: "PRAC" },
        ],
      },
    ],
  },
};

// ─── 4. IGCSE Blueprint ───────────────────────────────────────────────────────

const IGCSE_MIDDLE_SECONDARY: BlueprintGradeRule[] = [
  { minPercent: 90.0, maxPercent: 100.0, grade: "A*", gradePoint: 8.0, description: "Outstanding performance (Grade A*). Board default (editable)" },
  { minPercent: 80.0, maxPercent: 89.99, grade: "A", gradePoint: 7.0, description: "Excellent performance (Grade A). Board default (editable)" },
  { minPercent: 70.0, maxPercent: 79.99, grade: "B", gradePoint: 6.0, description: "Very Good performance (Grade B). Board default (editable)" },
  { minPercent: 60.0, maxPercent: 69.99, grade: "C", gradePoint: 5.0, description: "Good performance / Standard credit (Grade C). Board default (editable)" },
  { minPercent: 50.0, maxPercent: 59.99, grade: "D", gradePoint: 4.0, description: "Satisfactory performance (Grade D). Board default (editable)" },
  { minPercent: 40.0, maxPercent: 49.99, grade: "E", gradePoint: 3.0, description: "Sufficient performance (Grade E). Board default (editable)" },
  { minPercent: 30.0, maxPercent: 39.99, grade: "F", gradePoint: 2.0, description: "Basic performance (Grade F). Board default (editable)" },
  { minPercent: 20.0, maxPercent: 29.99, grade: "G", gradePoint: 1.0, description: "Minimum performance (Grade G). Board default (editable)" },
  { minPercent: 0.0, maxPercent: 19.99, grade: "U", gradePoint: 0.0, description: "Ungraded performance (<20%). Board default (editable)" },
];

const IGCSE_SENIOR_SECONDARY: BlueprintGradeRule[] = [
  { minPercent: 90.0, maxPercent: 100.0, grade: "A*", gradePoint: 6.0, description: "Cambridge International A-Level Grade A*. Board default (editable)" },
  { minPercent: 80.0, maxPercent: 89.99, grade: "A", gradePoint: 5.0, description: "Cambridge International A-Level Grade A. Board default (editable)" },
  { minPercent: 70.0, maxPercent: 79.99, grade: "B", gradePoint: 4.0, description: "Cambridge International A-Level Grade B. Board default (editable)" },
  { minPercent: 60.0, maxPercent: 69.99, grade: "C", gradePoint: 3.0, description: "Cambridge International A-Level Grade C. Board default (editable)" },
  { minPercent: 50.0, maxPercent: 59.99, grade: "D", gradePoint: 2.0, description: "Cambridge International A-Level Grade D. Board default (editable)" },
  { minPercent: 40.0, maxPercent: 49.99, grade: "E", gradePoint: 1.0, description: "Cambridge International A-Level Grade E. Board default (editable)" },
  { minPercent: 0.0, maxPercent: 39.99, grade: "U", gradePoint: 0.0, description: "Ungraded performance (<40%). Board default (editable)" },
];

const IGCSE_BLUEPRINT: ExamBoardBlueprint = {
  board: "IGCSE",
  displayName: "Cambridge Assessment International Education (IGCSE / A-Levels)",
  defaultGradingScale: "PERCENTAGE",
  examTypes: [
    {
      name: "Progression Test",
      code: "PROG",
      examType: "UNIT_TEST",
      applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10"],
      weightPercent: 15,
      description: "Cambridge checkpoint progression assessment. Board default (editable)",
    },
    {
      name: "Mid-Year Checkpoint",
      code: "MYC",
      examType: "HALF_YEARLY",
      applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
      weightPercent: 35,
      description: "Mid-year checkpoint assessment. Board default (editable)",
    },
    {
      name: "End-of-Year Checkpoint",
      code: "EYC",
      examType: "ANNUAL",
      applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
      weightPercent: 50,
      description: "Cumulative end-of-year assessment. Board default (editable)",
    },
    {
      name: "Coursework & Practical",
      code: "CW_PRAC",
      examType: "PRACTICAL",
      applicableClassGroups: ["CLASS_9_10", "CLASS_11_12"],
      weightPercent: 30,
      description: "Experimental skills and portfolio coursework. Board default (editable)",
    },
  ],
  gradeScales: {
    PRE_PRIMARY: QUALITATIVE_5_POINT,
    PRIMARY: QUALITATIVE_5_POINT,
    MIDDLE: IGCSE_MIDDLE_SECONDARY,
    SECONDARY: IGCSE_MIDDLE_SECONDARY,
    SENIOR_SECONDARY: IGCSE_SENIOR_SECONDARY,
  },
  cocurricularAreas: [
    { name: "Physical Education", description: "Sports, physical well-being, and teamwork. Board default (editable)" },
    { name: "Art and Design", description: "Visual expression and design technology. Board default (editable)" },
    { name: "Global Perspectives", description: "Critical thinking, research, and global inquiry. Board default (editable)" },
    { name: "Personal Development", description: "Communication, resilience, and leadership. Board default (editable)" },
  ],
  termPlan: {
    terms: [
      {
        name: "Mid-Year Checkpoint",
        examTypeCode: "MYC",
        applicableGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
        defaultProportion: 0.5,
        components: [
          { name: "Written Paper", weightPercent: 70, examTypeCode: "MYC" },
          { name: "Coursework", weightPercent: 30, examTypeCode: "CP" },
        ],
      },
      {
        name: "End-of-Year Checkpoint",
        examTypeCode: "EYC",
        applicableGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
        defaultProportion: 0.92,
        components: [
          { name: "Written Paper", weightPercent: 70, examTypeCode: "EYC" },
          { name: "Coursework & Practical", weightPercent: 30, examTypeCode: "CP" },
        ],
      },
    ],
  },
};

// ─── 5. IB Blueprint ──────────────────────────────────────────────────────────

const IB_PYP_QUALITATIVE: BlueprintGradeRule[] = [
  { minPercent: 85.0, maxPercent: 100.0, grade: "Exceeding", gradePoint: 4.0, description: "Consistently exceeds grade-level conceptual outcomes. Board default (editable)" },
  { minPercent: 70.0, maxPercent: 84.99, grade: "Meeting", gradePoint: 3.0, description: "Meets grade-level conceptual outcomes. Board default (editable)" },
  { minPercent: 50.0, maxPercent: 69.99, grade: "Approaching", gradePoint: 2.0, description: "Approaching grade-level conceptual outcomes. Board default (editable)" },
  { minPercent: 0.0, maxPercent: 49.99, grade: "Beginning", gradePoint: 1.0, description: "Beginning development of conceptual outcomes. Board default (editable)" },
];

const IB_MYP_1_8: BlueprintGradeRule[] = [
  { minPercent: 90.0, maxPercent: 100.0, grade: "8", gradePoint: 8.0, description: "Exceptional (MYP Criterion 8). Board default (editable)" },
  { minPercent: 80.0, maxPercent: 89.99, grade: "7", gradePoint: 7.0, description: "Excellent (MYP Criterion 7). Board default (editable)" },
  { minPercent: 70.0, maxPercent: 79.99, grade: "6", gradePoint: 6.0, description: "Substantial (MYP Criterion 6). Board default (editable)" },
  { minPercent: 60.0, maxPercent: 69.99, grade: "5", gradePoint: 5.0, description: "Competent (MYP Criterion 5). Board default (editable)" },
  { minPercent: 50.0, maxPercent: 59.99, grade: "4", gradePoint: 4.0, description: "Basic (MYP Criterion 4). Board default (editable)" },
  { minPercent: 40.0, maxPercent: 49.99, grade: "3", gradePoint: 3.0, description: "Limited (MYP Criterion 3). Board default (editable)" },
  { minPercent: 30.0, maxPercent: 39.99, grade: "2", gradePoint: 2.0, description: "Very Limited (MYP Criterion 2). Board default (editable)" },
  { minPercent: 0.0, maxPercent: 29.99, grade: "1", gradePoint: 1.0, description: "Beginning (MYP Criterion 1). Board default (editable)" },
];

const IB_DP_1_7: BlueprintGradeRule[] = [
  { minPercent: 80.0, maxPercent: 100.0, grade: "7", gradePoint: 7.0, description: "Excellent performance (DP Grade 7). Board default (editable)" },
  { minPercent: 70.0, maxPercent: 79.99, grade: "6", gradePoint: 6.0, description: "Very Good performance (DP Grade 6). Board default (editable)" },
  { minPercent: 60.0, maxPercent: 69.99, grade: "5", gradePoint: 5.0, description: "Good performance (DP Grade 5). Board default (editable)" },
  { minPercent: 50.0, maxPercent: 59.99, grade: "4", gradePoint: 4.0, description: "Satisfactory performance (DP Grade 4). Board default (editable)" },
  { minPercent: 40.0, maxPercent: 49.99, grade: "3", gradePoint: 3.0, description: "Mediocre performance (DP Grade 3). Board default (editable)" },
  { minPercent: 30.0, maxPercent: 39.99, grade: "2", gradePoint: 2.0, description: "Poor performance (DP Grade 2). Board default (editable)" },
  { minPercent: 0.0, maxPercent: 29.99, grade: "1", gradePoint: 1.0, description: "Very Poor performance (DP Grade 1). Board default (editable)" },
];

const IB_BLUEPRINT: ExamBoardBlueprint = {
  board: "IB",
  displayName: "International Baccalaureate (IB — PYP / MYP / DP)",
  defaultGradingScale: "PERCENTAGE",
  examTypes: [
    {
      name: "Unit of Inquiry Review",
      code: "UOI",
      examType: "UNIT_TEST",
      applicableClassGroups: ["NURSERY_UKG", "CLASS_1_5", "CLASS_6_8"],
      weightPercent: 20,
      description: "Interdisciplinary unit of inquiry review. Board default (editable)",
    },
    {
      name: "Term Review",
      code: "TR",
      examType: "HALF_YEARLY",
      applicableClassGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
      weightPercent: 40,
      description: "Mid-year summative criteria assessment. Board default (editable)",
    },
    {
      name: "Internal Assessment",
      code: "IA",
      examType: "INTERNAL_ASSESSMENT",
      applicableClassGroups: ["CLASS_9_10", "CLASS_11_12"],
      weightPercent: 25,
      description: "DP internal assessment investigation. Board default (editable)",
    },
    {
      name: "Practical & Portfolio Review",
      code: "PORT",
      examType: "PRACTICAL",
      applicableClassGroups: ["NURSERY_UKG", "CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
      weightPercent: 25,
      description: "Experimental sciences practical and creative portfolio. Board default (editable)",
    },
  ],
  gradeScales: {
    PRE_PRIMARY: IB_PYP_QUALITATIVE,
    PRIMARY: IB_PYP_QUALITATIVE,
    MIDDLE: IB_MYP_1_8,
    SECONDARY: IB_MYP_1_8,
    SENIOR_SECONDARY: IB_DP_1_7,
  },
  cocurricularAreas: [
    { name: "Approaches to Learning", description: "Communication, social, self-management, research, and thinking skills. Board default (editable)" },
    { name: "Creativity, Activity, Service (CAS)", description: "Arts, physical exertion, and unpaid voluntary exchange. Board default (editable)" },
    { name: "Physical and Health Education", description: "Movement, engagement, and healthy living. Board default (editable)" },
    { name: "Arts Expression", description: "Visual and performing arts synthesis. Board default (editable)" },
  ],
  termPlan: {
    terms: [
      {
        name: "Term 1 Review",
        examTypeCode: "TR",
        applicableGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
        defaultProportion: 0.5,
        components: [
          { name: "Criterion Assessment", weightPercent: 75, examTypeCode: "TR" },
          { name: "Portfolio & Inquiry", weightPercent: 25, examTypeCode: "PORT" },
        ],
      },
      {
        name: "Final Portfolio & Term Review",
        examTypeCode: "PORT",
        applicableGroups: ["CLASS_1_5", "CLASS_6_8", "CLASS_9_10", "CLASS_11_12"],
        defaultProportion: 0.92,
        components: [
          { name: "Criterion Assessment", weightPercent: 75, examTypeCode: "TR" },
          { name: "Culminating Project / IA", weightPercent: 25, examTypeCode: "IA" },
        ],
      },
    ],
  },
};

// ─── Blueprint Registry Index ─────────────────────────────────────────────────

export const BOARD_BLUEPRINTS: Record<SchoolBoard, ExamBoardBlueprint> = {
  CBSE: CBSE_BLUEPRINT,
  ICSE: ICSE_BLUEPRINT,
  STATE_BOARD: STATE_BOARD_BLUEPRINT,
  IGCSE: IGCSE_BLUEPRINT,
  IB: IB_BLUEPRINT,
};

/**
 * Returns the immutable blueprint for a specified school affiliation board.
 */
export function getBlueprint(board: SchoolBoard): ExamBoardBlueprint {
  return BOARD_BLUEPRINTS[board] || BOARD_BLUEPRINTS.CBSE;
}

/**
 * Resolves the effective grade rules for a class category, factoring in
 * user-chosen gradingScale override precedence over board default.
 */
export function resolveGradeRulesForCategory(
  blueprint: ExamBoardBlueprint,
  category: ClassCategory,
  overrideScale?: GradingScale,
): BlueprintGradeRule[] {
  if (overrideScale && blueprint.gradeScalesByOverride?.[overrideScale]?.[category]) {
    return blueprint.gradeScalesByOverride[overrideScale]![category]!;
  }
  return blueprint.gradeScales[category] || [];
}

/**
 * Generates an informational summary of the blueprint provisioning footprint.
 * Used by the Onboarding Wizard live preview (Step 5), review screen (Step 7),
 * and test assertions.
 */
export function blueprintSummary(
  board: SchoolBoard,
  gradingScale?: GradingScale,
  activeClassGroups?: ClassGroup[],
): {
  board: SchoolBoard;
  displayName: string;
  activeGradingScale: GradingScale;
  examTypeCount: number;
  examTypes: Array<{ name: string; code: string; examType: string }>;
  gradeRuleCountsByGroup: Record<ClassGroup, number>;
  cocurricularCount: number;
  cocurricularNames: string[];
  termPlanNames: string[];
} {
  const bp = getBlueprint(board);
  const effectiveScale = gradingScale || bp.defaultGradingScale;
  const groupsToConsider = activeClassGroups && activeClassGroups.length > 0
    ? activeClassGroups
    : ALL_CLASS_GROUPS;

  const gradeRuleCountsByGroup = {} as Record<ClassGroup, number>;
  for (const group of ALL_CLASS_GROUPS) {
    if (groupsToConsider.includes(group)) {
      const category = GROUP_TO_CATEGORY[group];
      const rules = resolveGradeRulesForCategory(bp, category, gradingScale);
      gradeRuleCountsByGroup[group] = rules.length;
    } else {
      gradeRuleCountsByGroup[group] = 0;
    }
  }

  return {
    board: bp.board,
    displayName: bp.displayName,
    activeGradingScale: effectiveScale,
    examTypeCount: bp.examTypes.length,
    examTypes: bp.examTypes.map((et) => ({
      name: et.name,
      code: et.code,
      examType: et.examType,
    })),
    gradeRuleCountsByGroup,
    cocurricularCount: bp.cocurricularAreas.length,
    cocurricularNames: bp.cocurricularAreas.map((c) => c.name),
    termPlanNames: bp.termPlan.terms.map((t) => t.name),
  };
}

/**
 * Computes deterministic, proportionally distributed start and end placeholder dates
 * for an examination term shell within the active academic year window (Amendment 6).
 */
export function computeProportionalDates(
  yearStart: Date | string,
  yearEnd: Date | string,
  proportion: number,
  durationDays: number = 7,
): { startDate: Date; endDate: Date } {
  const start = new Date(yearStart);
  const end = new Date(yearEnd);
  const startMs = start.getTime();
  const endMs = end.getTime();
  const spanMs = Math.max(endMs - startMs, 86400000 * 30); // minimum 30 days
  const clampedProp = Math.min(Math.max(proportion, 0.05), 0.95);
  const targetMs = startMs + Math.round(spanMs * clampedProp);

  const halfDurationMs = Math.round((durationDays * 86400000) / 2);
  const examStartMs = Math.max(startMs, targetMs - halfDurationMs);
  const examEndMs = Math.min(endMs, examStartMs + durationDays * 86400000);

  return {
    startDate: new Date(examStartMs),
    endDate: new Date(examEndMs),
  };
}

export interface TermPlanPreviewItem {
  name: string;
  examTypeCode: string;
  startDate: string; // ISO
  endDate: string; // ISO
  scopedClassCount: number;
  scopedClassNames: string[];
  components: Array<{ name: string; weightPercent: number; examTypeCode?: string | undefined }>;
}

/**
 * Pure helper providing preview details for the Board Term Plan Confirmation Drawer (UX-P09).
 * Computes term names, proportional dates, and intersected class scopes from active classes (Amendment 4).
 */
export function previewBoardTermPlan(
  board: SchoolBoard,
  yearStartDate: Date | string,
  yearEndDate: Date | string,
  schoolClasses: Array<{ id: string; displayName: string; gradeLevel?: string | null }>,
): TermPlanPreviewItem[] {
  const bp = getBlueprint(board);
  return bp.termPlan.terms.map((term) => {
    const dates = computeProportionalDates(yearStartDate, yearEndDate, term.defaultProportion);
    const matchingClasses = schoolClasses.filter((c) => {
      const group = mapGradeLevelToClassGroup(c.gradeLevel || c.displayName);
      return term.applicableGroups.includes(group);
    });

    return {
      name: term.name,
      examTypeCode: term.examTypeCode,
      startDate: dates.startDate.toISOString(),
      endDate: dates.endDate.toISOString(),
      scopedClassCount: matchingClasses.length,
      scopedClassNames: matchingClasses.map((c) => c.displayName),
      components: term.components.map((cmp) => ({
        name: cmp.name,
        weightPercent: cmp.weightPercent,
        examTypeCode: cmp.examTypeCode,
      })),
    };
  });
}


export const BLUEPRINT_VERSION = "2026.1";

export const BLUEPRINT_CHANGELOG: ReadonlyArray<{
  version: string;
  date: string;
  summary: string;
}> = [
  {
    version: "2026.1",
    date: "2026-04-01",
    summary:
      "WP12a governed blueprint registry with CBSE/ICSE/STATE_BOARD/IGCSE/IB exam types, grade scales, term plans, and cocurricular areas.",
  },
];

// ─── Class-Wise & Board-Aware Bell Schedule Presets (Pure Data) ──────────────

export type BellDayPattern = "WEEKDAY" | "SATURDAY";

export type BellScheduleProfile =
  | "STANDARD_DAY"
  | "EXTENDED_DAY"
  | "MORNING_SHIFT"
  | "AFTERNOON_SHIFT";

export type BellPeriodType =
  | "REGULAR"
  | "ASSEMBLY"
  | "BREAK"
  | "LUNCH"
  | "LAB"
  | "PT"
  | "LIBRARY"
  | "FREE"
  | "ZERO_PERIOD"
  | "SNACK_BREAK"
  | "REMEDIAL"
  | "PREP"
  | "ACTIVITY"
  | "EVENING_GAMES";

export interface BellSchedulePresetSlot {
  periodNumber: number;
  name: string;
  startTime: string;
  endTime: string;
  periodType: BellPeriodType;
}

/** Formats "HH:MM" (or "HH:MM:SS") into 12-hour "h:mm AM/PM" for Indian school UIs. */
export function formatTime12h(hhmm: string | null | undefined): string {
  if (!hhmm) return "—";
  const parts = String(hhmm).slice(0, 5).split(":");
  const h = Number(parts[0]);
  const m = Number(parts[1] ?? 0);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return String(hhmm);
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

function addMinsToHHMM(hhmm: string, mins: number): string {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  const total = h * 60 + m + mins;
  const nh = Math.floor(total / 60) % 24;
  const nm = total % 60;
  return `${String(nh).padStart(2, "0")}:${String(nm).padStart(2, "0")}`;
}

function makeStepper(start: string) {
  let t = start;
  return (mins: number) => {
    const s = t;
    t = addMinsToHHMM(t, mins);
    return { startTime: s, endTime: t };
  };
}

export const NON_INSTRUCTIONAL_BELL_TYPES = new Set<BellPeriodType>([
  "ASSEMBLY",
  "BREAK",
  "LUNCH",
  "SNACK_BREAK",
]);

export function hhmmToMinutes(hhmm: string): number {
  const [h = 0, m = 0] = String(hhmm).slice(0, 5).split(":").map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

export function minutesToHHMM(mins: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(mins)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function computeBellCascadeSlots<
  T extends BellSchedulePresetSlot & { id?: string },
>(params: {
  periods: T[];
  editingId?: string | null;
  updated: BellSchedulePresetSlot;
  autoShiftSubsequent: boolean;
}):
  | {
      ok: true;
      slots: Array<BellSchedulePresetSlot & { id?: string }>;
      shiftedCount: number;
      deltaMinutes: number;
      newDispersal: string;
    }
  | { ok: false; error: string } {
  const sorted = [...params.periods].sort((a, b) => a.periodNumber - b.periodNumber);
  const startM = hhmmToMinutes(params.updated.startTime);
  const endM = hhmmToMinutes(params.updated.endTime);

  if (endM <= startM) {
    return { ok: false, error: "End time must be after start time." };
  }
  if (endM > 23 * 60 + 59) {
    return { ok: false, error: "Period end time cannot exceed 11:59 PM." };
  }

  const targetIdx = params.editingId
    ? sorted.findIndex((p) => p.id === params.editingId)
    : sorted.findIndex((p) => p.periodNumber === params.updated.periodNumber);
  const target = targetIdx >= 0 ? sorted[targetIdx] : undefined;

  const earlierPeriods =
    targetIdx >= 0
      ? sorted.slice(0, targetIdx)
      : sorted.filter((p) => p.periodNumber < params.updated.periodNumber);
  const laterPeriods =
    targetIdx >= 0
      ? sorted.slice(targetIdx + 1)
      : sorted.filter((p) => p.periodNumber > params.updated.periodNumber);

  for (const p of earlierPeriods) {
    const pS = hhmmToMinutes(p.startTime);
    const pE = hhmmToMinutes(p.endTime);
    if (startM < pE && pS < endM) {
      return {
        ok: false,
        error: `Overlaps with earlier period "${p.name}" (${formatTime12h(p.startTime)}–${formatTime12h(p.endTime)}).`,
      };
    }
  }

  const deltaMinutes = target ? endM - hhmmToMinutes(target.endTime) : 0;
  const resultSlots: Array<BellSchedulePresetSlot & { id?: string }> = [];

  for (const p of earlierPeriods) {
    resultSlots.push({ ...p });
  }
  resultSlots.push({
    ...(target?.id ? { id: target.id } : {}),
    ...params.updated,
  });

  let shiftedCount = 0;
  for (const p of laterPeriods) {
    const pS = hhmmToMinutes(p.startTime);
    const pE = hhmmToMinutes(p.endTime);

    if (params.autoShiftSubsequent && deltaMinutes !== 0) {
      const ns = pS + deltaMinutes;
      const ne = pE + deltaMinutes;
      if (ne > 23 * 60 + 59) {
        return {
          ok: false,
          error: `Shifting by +${deltaMinutes}m pushes "${p.name}" past 11:59 PM.`,
        };
      }
      if (ns < 0) {
        return {
          ok: false,
          error: `Shifting "${p.name}" pushes it before 12:00 AM.`,
        };
      }
      if (ns < endM) {
        return {
          ok: false,
          error: `Overlaps with "${p.name}" (${formatTime12h(minutesToHHMM(ns))}–${formatTime12h(minutesToHHMM(ne))}).`,
        };
      }
      shiftedCount += 1;
      resultSlots.push({
        ...p,
        startTime: minutesToHHMM(ns),
        endTime: minutesToHHMM(ne),
      });
    } else {
      if (startM < pE && pS < endM) {
        return {
          ok: false,
          error: `Overlaps with "${p.name}" (${formatTime12h(p.startTime)}–${formatTime12h(p.endTime)}).`,
        };
      }
      resultSlots.push({ ...p });
    }
  }

  const last = resultSlots[resultSlots.length - 1];
  return {
    ok: true,
    slots: resultSlots,
    shiftedCount,
    deltaMinutes,
    newDispersal: last ? last.endTime : params.updated.endTime,
  };
}

export function computeRetimeByPeriodType<
  T extends BellSchedulePresetSlot & { id?: string },
>(
  periods: T[],
  targetPeriodType: BellPeriodType | "ALL_INSTRUCTIONAL",
  targetMinutes: number,
):
  | {
      ok: true;
      slots: Array<BellSchedulePresetSlot & { id?: string }>;
      updatedCount: number;
      instructionalCount: number;
      newDispersal: string;
    }
  | { ok: false; error: string } {
  if (!Number.isFinite(targetMinutes) || targetMinutes < 5 || targetMinutes > 180) {
    return { ok: false, error: "Period length must be between 5 and 180 minutes." };
  }
  const sorted = [...periods].sort((a, b) => a.periodNumber - b.periodNumber);
  if (sorted.length === 0) {
    return { ok: false, error: "No periods to re-time." };
  }

  let cursor = hhmmToMinutes(sorted[0]!.startTime);
  let updatedCount = 0;
  let instructionalCount = 0;
  const slots: Array<BellSchedulePresetSlot & { id?: string }> = [];

  for (const p of sorted) {
    const isBreak = NON_INSTRUCTIONAL_BELL_TYPES.has(p.periodType);
    const shouldResize =
      targetPeriodType === "ALL_INSTRUCTIONAL"
        ? !isBreak
        : p.periodType === targetPeriodType;

    const dur = shouldResize
      ? Math.round(targetMinutes)
      : Math.max(5, hhmmToMinutes(p.endTime) - hhmmToMinutes(p.startTime));

    if (cursor + dur > 23 * 60 + 59) {
      return {
        ok: false,
        error: `Re-timing to ${targetMinutes}m pushes "${p.name}" past 11:59 PM.`,
      };
    }

    if (shouldResize) updatedCount += 1;
    if (!isBreak) instructionalCount += 1;
    slots.push({
      ...p,
      startTime: minutesToHHMM(cursor),
      endTime: minutesToHHMM(cursor + dur),
    });
    cursor += dur;
  }

  const last = slots[slots.length - 1];
  return {
    ok: true,
    slots,
    updatedCount,
    instructionalCount,
    newDispersal: last ? last.endTime : "—",
  };
}

export function computeRetimeSlots<
  T extends BellSchedulePresetSlot & { id?: string },
>(
  periods: T[],
  targetInstructionalMinutes: number,
) {
  return computeRetimeByPeriodType(periods, "ALL_INSTRUCTIONAL", targetInstructionalMinutes);
}

export function isFiveDayBoard(board: SchoolBoard | string): boolean {
  return board === "IGCSE" || board === "IB";
}

/**
 * Pure preset generator for Indian & international school bell schedules
 * across Board (CBSE/ICSE/STATE_BOARD/IGCSE/IB), ClassGroup, DayPattern,
 * and Operating Profile (STANDARD_DAY, EXTENDED_DAY up to 6 PM, MORNING_SHIFT, AFTERNOON_SHIFT).
 */
export function getDefaultBellScheduleSlots(
  board: SchoolBoard | string,
  classGroup: ClassGroup,
  dayPattern: BellDayPattern = "WEEKDAY",
  profile: BellScheduleProfile = "STANDARD_DAY",
): BellSchedulePresetSlot[] {
  const isState = board === "STATE_BOARD";
  const isIcse = board === "ICSE";
  const isIntl = isFiveDayBoard(board);

  // 1. SATURDAY Half-Day Presets
  if (dayPattern === "SATURDAY") {
    const satStart =
      profile === "AFTERNOON_SHIFT"
        ? "12:30"
        : profile === "MORNING_SHIFT"
          ? "07:00"
          : isState || classGroup === "NURSERY_UKG"
            ? "09:00"
            : classGroup === "CLASS_9_10" || classGroup === "CLASS_11_12"
              ? "07:50"
              : "08:00";
    const step = makeStepper(satStart);

    if (classGroup === "NURSERY_UKG") {
      return [
        { periodNumber: 1, name: "Circle Time", ...step(20), periodType: "ASSEMBLY" },
        { periodNumber: 2, name: "Art & Craft", ...step(35), periodType: "ACTIVITY" },
        { periodNumber: 3, name: "Snack Break", ...step(20), periodType: "BREAK" },
        { periodNumber: 4, name: "Outdoor Play", ...step(40), periodType: "PT" },
        { periodNumber: 5, name: "Story & Music", ...step(35), periodType: "LIBRARY" },
      ];
    }
    if (classGroup === "CLASS_1_5") {
      return [
        { periodNumber: 1, name: "Morning Assembly", ...step(15), periodType: "ASSEMBLY" },
        { periodNumber: 2, name: "Period 1", ...step(35), periodType: "REGULAR" },
        { periodNumber: 3, name: "Period 2", ...step(35), periodType: "REGULAR" },
        { periodNumber: 4, name: "Short Break", ...step(20), periodType: "BREAK" },
        { periodNumber: 5, name: "Period 3", ...step(35), periodType: "REGULAR" },
        { periodNumber: 6, name: "Library / Reading", ...step(35), periodType: "LIBRARY" },
        { periodNumber: 7, name: "PT & Clubs", ...step(45), periodType: "ACTIVITY" },
      ];
    }
    if (classGroup === "CLASS_6_8") {
      return [
        { periodNumber: 1, name: "Morning Assembly", ...step(15), periodType: "ASSEMBLY" },
        { periodNumber: 2, name: "Period 1", ...step(35), periodType: "REGULAR" },
        { periodNumber: 3, name: "Period 2", ...step(35), periodType: "REGULAR" },
        { periodNumber: 4, name: "Period 3", ...step(35), periodType: "REGULAR" },
        { periodNumber: 5, name: "Short Break", ...step(20), periodType: "BREAK" },
        { periodNumber: 6, name: "Period 4", ...step(35), periodType: "REGULAR" },
        { periodNumber: 7, name: "Lab / ATL", ...step(40), periodType: "LAB" },
        { periodNumber: 8, name: "Clubs / House Activity", ...step(45), periodType: "ACTIVITY" },
      ];
    }
    if (classGroup === "CLASS_9_10") {
      return [
        { periodNumber: 1, name: "Morning Assembly", ...step(15), periodType: "ASSEMBLY" },
        { periodNumber: 2, name: "Period 1", ...step(35), periodType: "REGULAR" },
        { periodNumber: 3, name: "Period 2", ...step(35), periodType: "REGULAR" },
        { periodNumber: 4, name: "Period 3", ...step(35), periodType: "REGULAR" },
        { periodNumber: 5, name: "Short Break", ...step(20), periodType: "BREAK" },
        { periodNumber: 6, name: "Period 4", ...step(35), periodType: "REGULAR" },
        { periodNumber: 7, name: "Practical Lab", ...step(50), periodType: "LAB" },
        { periodNumber: 8, name: isIcse ? "SUPW / Remedial" : "Remedial & Test", ...step(50), periodType: "REMEDIAL" },
      ];
    }
    // CLASS_11_12 Saturday Half-Day
    return [
      { periodNumber: 1, name: "Morning Roll Call", ...step(15), periodType: "ZERO_PERIOD" },
      { periodNumber: 2, name: "Period 1", ...step(40), periodType: "REGULAR" },
      { periodNumber: 3, name: "Period 2", ...step(40), periodType: "REGULAR" },
      { periodNumber: 4, name: "Short Break", ...step(20), periodType: "BREAK" },
      { periodNumber: 5, name: "Practical Lab", ...step(60), periodType: "LAB" },
      { periodNumber: 6, name: "Weekly Test / Prep", ...step(60), periodType: "PREP" },
      { periodNumber: 7, name: "Doubt Clearing", ...step(45), periodType: "REMEDIAL" },
    ];
  }

  // 2. MORNING_SHIFT (07:00 AM – ~12:30/12:55 PM) & AFTERNOON_SHIFT (12:30 PM – ~05:45/06:00 PM)
  if (profile === "MORNING_SHIFT" || profile === "AFTERNOON_SHIFT") {
    const isAfternoon = profile === "AFTERNOON_SHIFT";
    const start = isAfternoon ? "12:30" : classGroup === "NURSERY_UKG" ? "07:30" : "07:00";
    const step = makeStepper(start);

    if (classGroup === "NURSERY_UKG") {
      return [
        { periodNumber: 1, name: "Circle & Prayer", ...step(15), periodType: "ASSEMBLY" },
        { periodNumber: 2, name: "Period 1", ...step(30), periodType: "REGULAR" },
        { periodNumber: 3, name: "Period 2", ...step(30), periodType: "REGULAR" },
        { periodNumber: 4, name: "Snack Break", ...step(20), periodType: "BREAK" },
        { periodNumber: 5, name: "Period 3", ...step(30), periodType: "REGULAR" },
        { periodNumber: 6, name: "Activity & Play", ...step(35), periodType: "ACTIVITY" },
        { periodNumber: 7, name: "Story & Rhymes", ...step(30), periodType: "LIBRARY" },
        { periodNumber: 8, name: "Pack-Up & Dispersal", ...step(15), periodType: "FREE" },
      ];
    }
    if (classGroup === "CLASS_1_5") {
      return [
        { periodNumber: 1, name: "Assembly", ...step(15), periodType: "ASSEMBLY" },
        { periodNumber: 2, name: "Period 1", ...step(35), periodType: "REGULAR" },
        { periodNumber: 3, name: "Period 2", ...step(35), periodType: "REGULAR" },
        { periodNumber: 4, name: "Period 3", ...step(35), periodType: "REGULAR" },
        { periodNumber: 5, name: isAfternoon ? "Evening Snack Break" : "Short Break", ...step(20), periodType: isAfternoon ? "SNACK_BREAK" : "BREAK" },
        { periodNumber: 6, name: "Period 4", ...step(35), periodType: "REGULAR" },
        { periodNumber: 7, name: "Period 5", ...step(35), periodType: "REGULAR" },
        { periodNumber: 8, name: "Period 6", ...step(35), periodType: "REGULAR" },
        { periodNumber: 9, name: "Games / Library", ...step(45), periodType: "PT" },
      ];
    }
    if (classGroup === "CLASS_6_8") {
      return [
        { periodNumber: 1, name: "Assembly", ...step(15), periodType: "ASSEMBLY" },
        { periodNumber: 2, name: "Period 1", ...step(40), periodType: "REGULAR" },
        { periodNumber: 3, name: "Period 2", ...step(40), periodType: "REGULAR" },
        { periodNumber: 4, name: "Period 3", ...step(40), periodType: "REGULAR" },
        { periodNumber: 5, name: isAfternoon ? "Afternoon Snack Break" : "Short Break", ...step(20), periodType: isAfternoon ? "SNACK_BREAK" : "BREAK" },
        { periodNumber: 6, name: "Period 4", ...step(40), periodType: "REGULAR" },
        { periodNumber: 7, name: "Period 5", ...step(40), periodType: "REGULAR" },
        { periodNumber: 8, name: "Period 6 (Lab)", ...step(40), periodType: "LAB" },
        { periodNumber: 9, name: "Period 7 (PT)", ...step(40), periodType: "PT" },
      ];
    }
    // CLASS_9_10 & CLASS_11_12 Shift
    return [
      { periodNumber: 1, name: "Zero Period / Roll Call", ...step(15), periodType: "ZERO_PERIOD" },
      { periodNumber: 2, name: "Period 1", ...step(40), periodType: "REGULAR" },
      { periodNumber: 3, name: "Period 2", ...step(40), periodType: "REGULAR" },
      { periodNumber: 4, name: "Period 3", ...step(40), periodType: "REGULAR" },
      { periodNumber: 5, name: isAfternoon ? "Evening Tea Break" : "Short Break", ...step(20), periodType: isAfternoon ? "SNACK_BREAK" : "BREAK" },
      { periodNumber: 6, name: "Period 4", ...step(40), periodType: "REGULAR" },
      { periodNumber: 7, name: "Period 5", ...step(40), periodType: "REGULAR" },
      { periodNumber: 8, name: "Practical Lab", ...step(50), periodType: "LAB" },
      { periodNumber: 9, name: classGroup === "CLASS_11_12" ? "Remedial / Prep" : "Period 6", ...step(45), periodType: classGroup === "CLASS_11_12" ? "REMEDIAL" : "REGULAR" },
    ];
  }

  // 3. EXTENDED_DAY (Morning to 5:00–6:00 PM: Day-Boarding / Integrated Coaching / Residential)
  if (profile === "EXTENDED_DAY") {
    if (classGroup === "NURSERY_UKG") {
      // 08:30 AM – 03:30 PM (Day-care / Extended Early Years)
      const step = makeStepper("08:30");
      return [
        { periodNumber: 1, name: "Morning Circle & Prayer", ...step(20), periodType: "ASSEMBLY" },
        { periodNumber: 2, name: "Period 1 (Literacy)", ...step(35), periodType: "REGULAR" },
        { periodNumber: 3, name: "Period 2 (Numeracy)", ...step(35), periodType: "REGULAR" },
        { periodNumber: 4, name: "Fruit & Play Break", ...step(20), periodType: "BREAK" },
        { periodNumber: 5, name: "Period 3 (EVS / Art)", ...step(40), periodType: "ACTIVITY" },
        { periodNumber: 6, name: "Story & Rhymes", ...step(35), periodType: "LIBRARY" },
        { periodNumber: 7, name: "Lunch Break", ...step(45), periodType: "LUNCH" },
        { periodNumber: 8, name: "Quiet Rest / Nap", ...step(90), periodType: "FREE" },
        { periodNumber: 9, name: "Afternoon Snack", ...step(25), periodType: "SNACK_BREAK" },
        { periodNumber: 10, name: "Creative Play & Dispersal", ...step(75), periodType: "PT" },
      ];
    }
    if (classGroup === "CLASS_1_5") {
      // 08:00 AM – 04:45 PM (Day-Boarding Primary)
      const step = makeStepper("08:00");
      return [
        { periodNumber: 1, name: "Morning Assembly", ...step(15), periodType: "ASSEMBLY" },
        { periodNumber: 2, name: "Period 1", ...step(40), periodType: "REGULAR" },
        { periodNumber: 3, name: "Period 2", ...step(40), periodType: "REGULAR" },
        { periodNumber: 4, name: "Period 3", ...step(40), periodType: "REGULAR" },
        { periodNumber: 5, name: "Short Break", ...step(15), periodType: "BREAK" },
        { periodNumber: 6, name: "Period 4", ...step(40), periodType: "REGULAR" },
        { periodNumber: 7, name: "Period 5", ...step(40), periodType: "REGULAR" },
        { periodNumber: 8, name: "Lunch Break", ...step(45), periodType: "LUNCH" },
        { periodNumber: 9, name: "Period 6", ...step(40), periodType: "REGULAR" },
        { periodNumber: 10, name: "Clubs / Art / Music", ...step(45), periodType: "ACTIVITY" },
        { periodNumber: 11, name: "Afternoon Snack Break", ...step(20), periodType: "SNACK_BREAK" },
        { periodNumber: 12, name: "Supervised Homework Prep", ...step(60), periodType: "PREP" },
        { periodNumber: 13, name: "Evening Games", ...step(45), periodType: "EVENING_GAMES" },
      ];
    }
    if (classGroup === "CLASS_6_8") {
      // 08:00 AM – 05:30 PM (Day-Boarding Middle Wing)
      const step = makeStepper("08:00");
      return [
        { periodNumber: 1, name: "Morning Assembly", ...step(15), periodType: "ASSEMBLY" },
        { periodNumber: 2, name: "Period 1", ...step(40), periodType: "REGULAR" },
        { periodNumber: 3, name: "Period 2", ...step(40), periodType: "REGULAR" },
        { periodNumber: 4, name: "Period 3", ...step(40), periodType: "REGULAR" },
        { periodNumber: 5, name: "Short Break", ...step(15), periodType: "BREAK" },
        { periodNumber: 6, name: "Period 4", ...step(40), periodType: "REGULAR" },
        { periodNumber: 7, name: "Period 5", ...step(40), periodType: "REGULAR" },
        { periodNumber: 8, name: "Period 6", ...step(40), periodType: "REGULAR" },
        { periodNumber: 9, name: "Lunch Break", ...step(45), periodType: "LUNCH" },
        { periodNumber: 10, name: "Practical Lab / ATL", ...step(45), periodType: "LAB" },
        { periodNumber: 11, name: "Remedial / Doubt Clearing", ...step(45), periodType: "REMEDIAL" },
        { periodNumber: 12, name: "Afternoon Snack Break", ...step(20), periodType: "SNACK_BREAK" },
        { periodNumber: 13, name: "Supervised Study Prep", ...step(60), periodType: "PREP" },
        { periodNumber: 14, name: "Evening Sports / NCC", ...step(45), periodType: "EVENING_GAMES" },
      ];
    }
    if (classGroup === "CLASS_9_10") {
      // 07:50 AM – 05:45 PM (Extended / Integrated Secondary)
      const step = makeStepper("07:50");
      return [
        { periodNumber: 1, name: "Zero Period (Homeroom)", ...step(15), periodType: "ZERO_PERIOD" },
        { periodNumber: 2, name: "Morning Assembly", ...step(15), periodType: "ASSEMBLY" },
        { periodNumber: 3, name: "Period 1", ...step(40), periodType: "REGULAR" },
        { periodNumber: 4, name: "Period 2", ...step(40), periodType: "REGULAR" },
        { periodNumber: 5, name: "Period 3", ...step(40), periodType: "REGULAR" },
        { periodNumber: 6, name: "Short Break", ...step(15), periodType: "BREAK" },
        { periodNumber: 7, name: "Period 4", ...step(40), periodType: "REGULAR" },
        { periodNumber: 8, name: "Period 5", ...step(40), periodType: "REGULAR" },
        { periodNumber: 9, name: "Period 6", ...step(40), periodType: "REGULAR" },
        { periodNumber: 10, name: "Lunch Break", ...step(45), periodType: "LUNCH" },
        { periodNumber: 11, name: "Practical Lab", ...step(50), periodType: "LAB" },
        { periodNumber: 12, name: isIcse ? "SUPW / Clubs" : "Board Foundation / Remedial", ...step(50), periodType: "REMEDIAL" },
        { periodNumber: 13, name: "Evening Tea / Snack Break", ...step(20), periodType: "SNACK_BREAK" },
        { periodNumber: 14, name: "Supervised Study Prep", ...step(60), periodType: "PREP" },
        { periodNumber: 15, name: "Evening Games", ...step(55), periodType: "EVENING_GAMES" },
      ];
    }
    // CLASS_11_12 EXTENDED_DAY (07:45 AM – 06:00 PM: Integrated JEE/NEET/ISC/IBDP)
    const step = makeStepper("07:45");
    return [
      { periodNumber: 1, name: "Zero Period (Mentoring)", ...step(20), periodType: "ZERO_PERIOD" },
      { periodNumber: 2, name: "Morning Assembly", ...step(15), periodType: "ASSEMBLY" },
      { periodNumber: 3, name: "Period 1", ...step(45), periodType: "REGULAR" },
      { periodNumber: 4, name: "Period 2", ...step(45), periodType: "REGULAR" },
      { periodNumber: 5, name: "Short Break", ...step(15), periodType: "BREAK" },
      { periodNumber: 6, name: "Period 3", ...step(45), periodType: "REGULAR" },
      { periodNumber: 7, name: "Period 4", ...step(45), periodType: "REGULAR" },
      { periodNumber: 8, name: "Double Practical Lab", ...step(75), periodType: "LAB" },
      { periodNumber: 9, name: "Lunch Break", ...step(45), periodType: "LUNCH" },
      { periodNumber: 10, name: "Period 5 (Elective)", ...step(45), periodType: "REGULAR" },
      { periodNumber: 11, name: isIntl ? "TOK / CAS / EE Block" : "Competitive / Remedial Block", ...step(60), periodType: isIntl ? "ACTIVITY" : "REMEDIAL" },
      { periodNumber: 12, name: "Evening Snack Break", ...step(20), periodType: "SNACK_BREAK" },
      { periodNumber: 13, name: "Supervised Prep / Problem Solving", ...step(75), periodType: "PREP" },
      { periodNumber: 14, name: "Evening Sports / Fitness", ...step(45), periodType: "EVENING_GAMES" },
    ];
  }

  // 4. STANDARD_DAY (Default, Board- & Wing-Differentiated)
  const breakMins = isIcse || isIntl ? 20 : 15;
  const lunchMins = isState || board === "IB" ? 40 : isIntl ? 35 : 30;
  const start = isState
    ? classGroup === "CLASS_11_12"
      ? "08:30"
      : "09:00"
    : classGroup === "NURSERY_UKG"
      ? "08:30"
      : classGroup === "CLASS_11_12"
        ? "07:45"
        : classGroup === "CLASS_9_10"
          ? "07:50"
          : "08:00";
  const step = makeStepper(start);

  if (classGroup === "NURSERY_UKG") {
    return [
      { periodNumber: 1, name: "Morning Circle & Prayer", ...step(20), periodType: "ASSEMBLY" },
      { periodNumber: 2, name: "Period 1", ...step(30), periodType: "REGULAR" },
      { periodNumber: 3, name: "Period 2", ...step(30), periodType: "REGULAR" },
      { periodNumber: 4, name: "Fruit & Play Break", ...step(25), periodType: "BREAK" },
      { periodNumber: 5, name: "Period 3", ...step(30), periodType: "REGULAR" },
      { periodNumber: 6, name: "Activity & Play", ...step(30), periodType: "ACTIVITY" },
      { periodNumber: 7, name: "Tiffin / Lunch Break", ...step(30), periodType: "LUNCH" },
      { periodNumber: 8, name: "Story & Rhymes", ...step(30), periodType: "LIBRARY" },
      { periodNumber: 9, name: "Pack-Up & Dispersal", ...step(15), periodType: "FREE" },
    ];
  }

  if (classGroup === "CLASS_1_5") {
    const pLen = isIntl ? 45 : 35;
    return [
      { periodNumber: 1, name: "Morning Assembly", ...step(15), periodType: "ASSEMBLY" },
      { periodNumber: 2, name: "Period 1", ...step(pLen), periodType: "REGULAR" },
      { periodNumber: 3, name: "Period 2", ...step(pLen), periodType: "REGULAR" },
      { periodNumber: 4, name: "Period 3", ...step(pLen), periodType: "REGULAR" },
      { periodNumber: 5, name: "Short Break", ...step(breakMins), periodType: "BREAK" },
      { periodNumber: 6, name: "Period 4", ...step(pLen), periodType: "REGULAR" },
      { periodNumber: 7, name: "Period 5", ...step(pLen), periodType: "REGULAR" },
      { periodNumber: 8, name: "Lunch Break", ...step(lunchMins), periodType: "LUNCH" },
      { periodNumber: 9, name: "Period 6", ...step(pLen), periodType: "REGULAR" },
      { periodNumber: 10, name: "Period 7 (Games)", ...step(30), periodType: "PT" },
      { periodNumber: 11, name: "Period 8 (Library)", ...step(30), periodType: "LIBRARY" },
    ];
  }

  if (classGroup === "CLASS_6_8") {
    const pLen = isIntl ? 45 : 40;
    return [
      { periodNumber: 1, name: "Morning Assembly", ...step(15), periodType: "ASSEMBLY" },
      { periodNumber: 2, name: "Period 1", ...step(pLen), periodType: "REGULAR" },
      { periodNumber: 3, name: "Period 2", ...step(pLen), periodType: "REGULAR" },
      { periodNumber: 4, name: "Period 3", ...step(pLen), periodType: "REGULAR" },
      { periodNumber: 5, name: "Short Break", ...step(breakMins), periodType: "BREAK" },
      { periodNumber: 6, name: "Period 4", ...step(pLen), periodType: "REGULAR" },
      { periodNumber: 7, name: "Period 5", ...step(pLen), periodType: "REGULAR" },
      { periodNumber: 8, name: "Lunch Break", ...step(lunchMins), periodType: "LUNCH" },
      { periodNumber: 9, name: "Period 6", ...step(pLen), periodType: "REGULAR" },
      { periodNumber: 10, name: "Period 7 (Lab)", ...step(40), periodType: "LAB" },
      { periodNumber: 11, name: isIcse ? "Period 8 (SUPW / PT)" : "Period 8 (PT)", ...step(40), periodType: isIcse ? "ACTIVITY" : "PT" },
    ];
  }

  if (classGroup === "CLASS_9_10") {
    const pLen = isIntl ? 50 : 40;
    return [
      { periodNumber: 1, name: isIntl ? "Homeroom / Form Time" : "Morning Assembly", ...step(15), periodType: isIntl ? "ZERO_PERIOD" : "ASSEMBLY" },
      { periodNumber: 2, name: "Period 1", ...step(pLen), periodType: "REGULAR" },
      { periodNumber: 3, name: "Period 2", ...step(pLen), periodType: "REGULAR" },
      { periodNumber: 4, name: "Period 3", ...step(pLen), periodType: "REGULAR" },
      { periodNumber: 5, name: "Short Break", ...step(breakMins), periodType: "BREAK" },
      { periodNumber: 6, name: "Period 4", ...step(pLen), periodType: "REGULAR" },
      { periodNumber: 7, name: "Period 5", ...step(pLen), periodType: "REGULAR" },
      { periodNumber: 8, name: "Lunch Break", ...step(lunchMins), periodType: "LUNCH" },
      { periodNumber: 9, name: "Period 6", ...step(pLen), periodType: "REGULAR" },
      { periodNumber: 10, name: "Period 7 (Practical Lab)", ...step(45), periodType: "LAB" },
      {
        periodNumber: 11,
        name: isIcse ? "SUPW / Clubs" : isIntl ? "Clubs / Co-Curricular" : "Period 8 (Library / PT)",
        ...step(45),
        periodType: isIcse || isIntl ? "ACTIVITY" : "LIBRARY",
      },
    ];
  }

  // CLASS_11_12 STANDARD_DAY (Distinct Senior Secondary: Zero Period, Double Practical Lab, Elective/TOK/Remedial)
  const pLen = isIntl ? 50 : 45;
  return [
    { periodNumber: 1, name: isIntl ? "Advisory / Homeroom" : "Zero Period / Assembly", ...step(15), periodType: "ZERO_PERIOD" },
    { periodNumber: 2, name: "Period 1", ...step(pLen), periodType: "REGULAR" },
    { periodNumber: 3, name: "Period 2", ...step(pLen), periodType: "REGULAR" },
    { periodNumber: 4, name: "Short Break", ...step(breakMins), periodType: "BREAK" },
    { periodNumber: 5, name: "Period 3", ...step(pLen), periodType: "REGULAR" },
    { periodNumber: 6, name: "Period 4", ...step(pLen), periodType: "REGULAR" },
    { periodNumber: 7, name: "Double Practical Lab", ...step(70), periodType: "LAB" },
    { periodNumber: 8, name: "Lunch Break", ...step(lunchMins), periodType: "LUNCH" },
    { periodNumber: 9, name: "Period 5 (Elective)", ...step(pLen), periodType: "REGULAR" },
    {
      periodNumber: 10,
      name: board === "IB" ? "TOK / Extended Essay" : "Remedial / Board Prep",
      ...step(45),
      periodType: board === "IB" ? "PREP" : "REMEDIAL",
    },
    {
      periodNumber: 11,
      name: board === "IB" ? "CAS / Independent Study" : "Library / Self-Study",
      ...step(40),
      periodType: board === "IB" ? "ACTIVITY" : "LIBRARY",
    },
  ];
}

export interface BellScheduleSeedRow {
  schoolId: string;
  classId: string | null;
  dayPattern: BellDayPattern;
  periodNumber: number;
  name: string;
  startTime: string;
  endTime: string;
  periodType: BellPeriodType;
  isActive: boolean;
}

/**
 * Builds complete, idempotent bell_schedule insert rows for:
 * 1) School-wide fallback (classId: null) for WEEKDAY + SATURDAY (for 6-day boards)
 * 2) Every created class in the school, tailored to its ClassGroup (NURSERY_UKG .. CLASS_11_12)
 */
export function buildDefaultBellScheduleRows(
  schoolId: string,
  board: SchoolBoard | string,
  schoolType: string | null | undefined,
  createdClasses: Array<{ id: string; gradeLevel: string; displayName?: string }>,
): BellScheduleSeedRow[] {
  const rows: BellScheduleSeedRow[] = [];
  const includeSaturday = !isFiveDayBoard(board);

  const fallbackGroup: ClassGroup =
    schoolType === "PRIMARY"
      ? "CLASS_1_5"
      : schoolType === "SENIOR_SECONDARY"
        ? "CLASS_11_12"
        : "CLASS_6_8";

  // 1. School-wide fallback (classId: null)
  for (const slot of getDefaultBellScheduleSlots(board, fallbackGroup, "WEEKDAY")) {
    rows.push({ schoolId, classId: null, dayPattern: "WEEKDAY", ...slot, isActive: true });
  }
  if (includeSaturday) {
    for (const slot of getDefaultBellScheduleSlots(board, fallbackGroup, "SATURDAY")) {
      rows.push({ schoolId, classId: null, dayPattern: "SATURDAY", ...slot, isActive: true });
    }
  }

  // 2. Every class's tailored Weekday & Saturday schedule
  for (const cls of createdClasses) {
    const group = mapGradeLevelToClassGroup(cls.gradeLevel || cls.displayName || "CLASS_1");
    for (const slot of getDefaultBellScheduleSlots(board, group, "WEEKDAY")) {
      rows.push({ schoolId, classId: cls.id, dayPattern: "WEEKDAY", ...slot, isActive: true });
    }
    if (includeSaturday) {
      for (const slot of getDefaultBellScheduleSlots(board, group, "SATURDAY")) {
        rows.push({ schoolId, classId: cls.id, dayPattern: "SATURDAY", ...slot, isActive: true });
      }
    }
  }

  return rows;
}
