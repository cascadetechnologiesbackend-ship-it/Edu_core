"use client";

import React, { useState, useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createClassSetup } from "../actions/class-setup.actions";
import { saveSubject } from "../actions";
import {
  Plus,
  Trash2,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  Loader2,
  BookOpen,
  AlertCircle,
} from "lucide-react";
import { AppModal } from "@/components/ui/AppModal";
import { Stepper } from "@/components/ui/Stepper";
import { mapGradeLevelToClassGroup, type ClassGroup } from "@/lib/academicsClientHelpers";
import { getCanonicalSortOrder } from "@/components/academics/AcademicBlockTabs";
import { toast } from "sonner";

type Teacher = {
  id: string;
  email: string;
};

type Subject = {
  id: string;
  name: string;
  code: string;
  subjectType: string;
};

type ExistingClassroom = {
  id: string;
  gradeLevel: string;
  displayName: string;
};

type RoomOption = {
  id: string;
  code: string;
  name: string;
  roomType: string;
  capacity: number;
  isExamUsable?: boolean | undefined;
};

const GRADE_LEVELS = [
  { value: "NURSERY", label: "Nursery" },
  { value: "LKG", label: "LKG" },
  { value: "UKG", label: "UKG" },
  { value: "CLASS_1", label: "Class 1" },
  { value: "CLASS_2", label: "Class 2" },
  { value: "CLASS_3", label: "Class 3" },
  { value: "CLASS_4", label: "Class 4" },
  { value: "CLASS_5", label: "Class 5" },
  { value: "CLASS_6", label: "Class 6" },
  { value: "CLASS_7", label: "Class 7" },
  { value: "CLASS_8", label: "Class 8" },
  { value: "CLASS_9", label: "Class 9" },
  { value: "CLASS_10", label: "Class 10" },
  { value: "CLASS_11", label: "Class 11" },
  { value: "CLASS_12", label: "Class 12" },
];

const WIZARD_STEPS = [
  { label: "Class Info", description: "Grade & display name" },
  { label: "Sections", description: "Capacities & teachers" },
  { label: "Subjects", description: "Curriculum mapping" },
];

const SUBJECT_TYPE_LABELS: Record<string, string> = {
  THEORY: "Theory",
  LANGUAGE: "Languages",
  PRACTICAL: "Practicals & Lab",
  ACTIVITY: "Activities & Sports",
  CO_SCHOLASTIC: "Co-Scholastic & Arts",
};

// Default subject code patterns per class group for blueprint prechecking
const BLUEPRINT_KEYWORDS_BY_GROUP: Record<ClassGroup, string[]> = {
  NURSERY_UKG: ["eng", "math", "evs", "rhym", "art", "draw", "story", "lang"],
  CLASS_1_5: ["eng", "hin", "math", "evs", "sci", "sst", "comp", "ped", "pe", "art"],
  CLASS_6_8: ["eng", "hin", "skt", "math", "sci", "sst", "comp", "cs", "ped", "pe"],
  CLASS_9_10: ["eng", "hin", "math", "sci", "sst", "comp", "cs", "it", "ped", "pe"],
  CLASS_11_12: ["eng", "phy", "chem", "math", "bio", "cs", "acc", "bst", "eco", "hist", "pol", "pe"],
};

function matchesBlueprintForGroup(subject: Subject, group: ClassGroup): boolean {
  const keywords = BLUEPRINT_KEYWORDS_BY_GROUP[group] || [];
  const code = (subject.code || "").toLowerCase();
  const name = (subject.name || "").toLowerCase();
  return keywords.some((kw) => code.includes(kw) || name.includes(kw));
}

export default function ClassCreationWizard({
  isOpen,
  onClose,
  existingSubjects = [],
  teachers = [],
  existingClassrooms = [],
  rooms = [],
  onCreated,
}: {
  isOpen: boolean;
  onClose: () => void;
  existingSubjects: Subject[];
  teachers: Teacher[];
  existingClassrooms?: ExistingClassroom[];
  rooms?: RoomOption[] | undefined;
  onCreated?: (info: { classId: string; displayName: string }) => void;
}) {
  const router = useRouter();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Step 1: Class details
  const [gradeLevel, setGradeLevel] = useState("CLASS_6");
  const [displayName, setDisplayName] = useState("Class 6");
  const [sortOrder, setSortOrder] = useState(() => getCanonicalSortOrder("CLASS_6", "Class 6"));

  // Step 2: Sections
  const [sectionsList, setSectionsList] = useState<
    Array<{
      name: string;
      capacity: number;
      classTeacherId: string;
      roomId: string;
      roomNumber: string;
    }>
  >([
    { name: "A", capacity: 40, classTeacherId: "", roomId: "", roomNumber: "" },
    { name: "B", capacity: 40, classTeacherId: "", roomId: "", roomNumber: "" },
  ]);

  // Step 3: Subjects
  const [availableSubjects, setAvailableSubjects] = useState<Subject[]>(existingSubjects);
  const [selectedSubjectIds, setSelectedSubjectIds] = useState<string[]>([]);
  const [hasManuallyModifiedSubjects, setHasManuallyModifiedSubjects] = useState(false);

  // Inline subject modal/inline creator
  const [showInlineSubject, setShowInlineSubject] = useState(false);
  const [newSubjectName, setNewSubjectName] = useState("");
  const [newSubjectCode, setNewSubjectCode] = useState("");
  const [newSubjectType, setNewSubjectType] = useState<
    "THEORY" | "PRACTICAL" | "CO_SCHOLASTIC" | "LANGUAGE" | "ACTIVITY"
  >("THEORY");
  const [isSavingSubject, setIsSavingSubject] = useState(false);

  // Sync available subjects if parent list updates
  useEffect(() => {
    setAvailableSubjects(existingSubjects);
  }, [existingSubjects]);

  // Pre-select subjects based on board blueprint when gradeLevel or subjects change
  useEffect(() => {
    if (!hasManuallyModifiedSubjects && availableSubjects.length > 0) {
      const group = mapGradeLevelToClassGroup(gradeLevel);
      const preselected = availableSubjects
        .filter((sub) => matchesBlueprintForGroup(sub, group))
        .map((s) => s.id);
      
      // Fallback: if blueprint matching yields empty, default to all available subjects
      setSelectedSubjectIds(preselected.length > 0 ? preselected : availableSubjects.map((s) => s.id));
    }
  }, [gradeLevel, availableSubjects, hasManuallyModifiedSubjects]);

  // Check for duplicate grade level
  const duplicateClass = existingClassrooms.find(
    (c) => c.gradeLevel.toUpperCase() === gradeLevel.toUpperCase()
  );

  const handleGradeLevelChange = (val: string) => {
    setGradeLevel(val);
    const found = GRADE_LEVELS.find((g) => g.value === val);
    const newName = found ? found.label : val;
    setDisplayName(newName);
    setSortOrder(getCanonicalSortOrder(val, newName));
    setHasManuallyModifiedSubjects(false); // Re-trigger blueprint precheck for new grade
  };

  const addSection = () => {
    const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    const nextLetter = letters[sectionsList.length] || `S${sectionsList.length + 1}`;
    setSectionsList([
      ...sectionsList,
      { name: nextLetter, capacity: 40, classTeacherId: "", roomId: "", roomNumber: "" },
    ]);
  };

  const removeSection = (idx: number) => {
    if (sectionsList.length <= 1) return;
    setSectionsList(sectionsList.filter((_, i) => i !== idx));
  };

  const updateSection = (
    idx: number,
    field: "name" | "capacity" | "classTeacherId" | "roomId" | "roomNumber",
    value: any,
  ) => {
    const updated = [...sectionsList];
    const current = updated[idx];
    if (!current) return;
    updated[idx] = { ...current, [field]: value };
    setSectionsList(updated);
  };

  const updateSectionRoom = (idx: number, roomId: string) => {
    const updated = [...sectionsList];
    const current = updated[idx];
    if (!current) return;
    const matched = rooms.find((r) => r.id === roomId);
    updated[idx] = {
      ...current,
      roomId,
      roomNumber: matched ? matched.code : "",
    };
    setSectionsList(updated);
  };

  const toggleSubject = (id: string) => {
    setHasManuallyModifiedSubjects(true);
    if (selectedSubjectIds.includes(id)) {
      setSelectedSubjectIds(selectedSubjectIds.filter((s) => s !== id));
    } else {
      setSelectedSubjectIds([...selectedSubjectIds, id]);
    }
  };

  const selectAllSubjects = () => {
    setHasManuallyModifiedSubjects(true);
    setSelectedSubjectIds(availableSubjects.map((s) => s.id));
  };

  const deselectAllSubjects = () => {
    setHasManuallyModifiedSubjects(true);
    setSelectedSubjectIds([]);
  };

  const handleCreateInlineSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubjectName.trim() || !newSubjectCode.trim()) return;

    setIsSavingSubject(true);
    setError(null);
    try {
      await saveSubject({
        name: newSubjectName.trim(),
        code: newSubjectCode.trim().toUpperCase(),
        type: newSubjectType,
      });

      const createdId = `temp-${Date.now()}`;
      const createdSubject: Subject = {
        id: createdId,
        name: newSubjectName.trim(),
        code: newSubjectCode.trim().toUpperCase(),
        subjectType: newSubjectType,
      };

      setAvailableSubjects((prev) => [...prev, createdSubject]);
      setSelectedSubjectIds((prev) => [...prev, createdId]);
      setHasManuallyModifiedSubjects(true);
      setNewSubjectName("");
      setNewSubjectCode("");
      setShowInlineSubject(false);
      toast.success(`Subject "${newSubjectName.trim()}" created and attached.`);
    } catch (err: any) {
      setError(err?.message || "Failed to create subject");
    } finally {
      setIsSavingSubject(false);
    }
  };

  // Step 1 Validation
  const canContinueStep1 = Boolean(
    displayName.trim() &&
    !duplicateClass
  );

  // Step 2 Validation: non-empty section names and unique within class
  const sectionNames = sectionsList.map((s) => s.name.trim().toUpperCase());
  const hasEmptySectionName = sectionNames.some((n) => !n);
  const hasDuplicateSectionNames = new Set(sectionNames).size !== sectionNames.length;
  const canContinueStep2 = !hasEmptySectionName && !hasDuplicateSectionNames;

  const handleFinalSubmit = () => {
    setError(null);
    startTransition(async () => {
      try {
        const payload = {
          gradeLevel,
          displayName: displayName.trim(),
          sortOrder,
          sections: sectionsList.map((s) => ({
            name: s.name.trim(),
            capacity: s.capacity,
            classTeacherId: s.classTeacherId || null,
            roomId: s.roomId || null,
            roomNumber: s.roomNumber?.trim() || null,
          })),
          subjectIds: selectedSubjectIds.filter((id) => !id.startsWith("temp-")),
        };

        const result = await createClassSetup(payload);
        if (result.success && result.classId) {
          toast.success(`Class "${displayName.trim()}" created successfully!`);
          if (onCreated) {
            onCreated({ classId: result.classId, displayName: displayName.trim() });
          }
          onClose();
          router.push(`/academics/classes/${result.classId}?tab=subjects`);
          router.refresh();
        } else if (!result.success) {
          setError(result.error || "Failed to create class setup");
        }
      } catch (err: any) {
        setError(err?.message || "Failed to create class setup");
      }
    });
  };

  // Group available subjects by type for clean visual scanning in Step 3
  const subjectsByType: Record<string, Subject[]> = {};
  availableSubjects.forEach((sub) => {
    const t = sub.subjectType || "THEORY";
    if (!subjectsByType[t]) subjectsByType[t] = [];
    subjectsByType[t]!.push(sub);
  });

  const currentClassGroup = mapGradeLevelToClassGroup(gradeLevel);

  const renderFooter = () => (
    <div className="w-full flex items-center justify-between">
      <div>
        {step > 1 ? (
          <button
            type="button"
            onClick={() => setStep((s) => (s - 1) as any)}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-muted-foreground hover:bg-muted/40 transition flex items-center gap-1 min-h-[44px] cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back
          </button>
        ) : (
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-muted-foreground hover:bg-muted/40 transition min-h-[44px] cursor-pointer"
          >
            Cancel
          </button>
        )}
      </div>

      <div className="flex items-center gap-2">
        {step === 3 && (
          <span className="text-xs text-muted-foreground font-medium mr-2">
            <strong className="text-foreground font-bold font-mono tabular-nums">{selectedSubjectIds.length}</strong> subjects selected
          </span>
        )}

        {step === 1 ? (
          <button
            type="button"
            disabled={!canContinueStep1}
            onClick={() => setStep(2)}
            className="bg-[#00A3C4] dark:bg-[#64D2FF] hover:opacity-90 text-white dark:text-black px-5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs min-h-[44px] disabled:opacity-50 cursor-pointer"
          >
            Continue <ArrowRight className="w-3.5 h-3.5" />
          </button>
        ) : step === 2 ? (
          <button
            type="button"
            disabled={!canContinueStep2}
            onClick={() => setStep(3)}
            className="bg-[#00A3C4] dark:bg-[#64D2FF] hover:opacity-90 text-white dark:text-black px-5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs min-h-[44px] disabled:opacity-50 cursor-pointer"
          >
            Continue <ArrowRight className="w-3.5 h-3.5" />
          </button>
        ) : (
          <button
            type="button"
            disabled={isPending}
            onClick={handleFinalSubmit}
            className="bg-[#00A3C4] dark:bg-[#64D2FF] hover:opacity-90 text-white dark:text-black px-6 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs disabled:opacity-50 min-h-[44px] cursor-pointer"
          >
            {isPending ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Creating Class & Hub...
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4" /> Create Class & Open Hub
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );

  return (
    <AppModal
      open={isOpen}
      onClose={onClose}
      size="xl"
      title="Create New Class"
      description={`Step ${step} of 3: ${
        step === 1
          ? "Class Information"
          : step === 2
          ? "Sections & Class Teachers"
          : "Curriculum & Subjects"
      }`}
      footer={renderFooter()}
    >
      <div className="space-y-4">
        {/* Horizontal Step Progress Bar */}
        <div className="border-b border-border/40 pb-3">
          <Stepper
            steps={WIZARD_STEPS}
            currentStep={step}
            onStepClick={(s) => {
              if (s === 1) setStep(1);
              if (s === 2 && canContinueStep1) setStep(2);
              if (s === 3 && canContinueStep1 && canContinueStep2) setStep(3);
            }}
          />
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* STEP 1: CLASS INFO */}
        {step === 1 && (
          <div className="space-y-4 py-2">
            {duplicateClass && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-700 dark:text-amber-400 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>
                  A class for <strong>{duplicateClass.displayName}</strong> ({gradeLevel}) already exists in this school. Please pick another standard.
                </span>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold uppercase text-muted-foreground mb-1.5">
                Standard / Grade Level
              </label>
              <select
                value={gradeLevel}
                onChange={(e) => handleGradeLevelChange(e.target.value)}
                className="w-full rounded-xl border border-border/40 bg-card text-foreground px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#00A3C4]/30 font-medium min-h-[44px]"
              >
                {GRADE_LEVELS.map((g) => (
                  <option key={g.value} value={g.value}>
                    {g.label}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-muted-foreground mt-1">
                Class group: <span className="font-semibold text-foreground">{currentClassGroup}</span> (used to auto-suggest board blueprint subjects)
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-muted-foreground mb-1.5">
                Display Name
              </label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Class 6 or Grade 6"
                className="w-full rounded-xl border border-border/40 bg-card text-foreground px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#00A3C4]/30 min-h-[44px]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-muted-foreground mb-1.5">
                Sort Order
              </label>
              <input
                type="number"
                required
                value={sortOrder}
                onChange={(e) => setSortOrder(parseInt(e.target.value) || 1)}
                className="w-full rounded-xl border border-border/40 bg-card text-foreground px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#00A3C4]/30 min-h-[44px] font-mono"
              />
              <p className="text-[11px] text-muted-foreground mt-1">
                Determines display sequence across reports and navigation (pre-computed by canonical grade ordering).
              </p>
            </div>
          </div>
        )}

        {/* STEP 2: SECTIONS */}
        {step === 2 && (
          <div className="space-y-4 py-2">
            <div className="flex items-center justify-between">
              <p className="text-xs text-muted-foreground">
                Configure initial sections for {displayName}. You can add more anytime.
              </p>
              <button
                type="button"
                onClick={addSection}
                className="text-xs font-semibold text-[#00A3C4] dark:text-[#64D2FF] hover:underline flex items-center gap-1 min-h-[32px] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Add Section
              </button>
            </div>

            {hasDuplicateSectionNames && (
              <div className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-xs">
                Section names must be unique within {displayName}.
              </div>
            )}

            <div className="space-y-3 max-h-[320px] overflow-y-auto pr-1">
              {sectionsList.map((sec, idx) => (
                <div
                  key={idx}
                  className="p-3.5 rounded-xl border border-border/40 bg-muted/20 grid grid-cols-12 gap-2.5 items-center"
                >
                  <div className="col-span-3">
                    <label className="block text-[10px] uppercase font-bold text-muted-foreground mb-1">
                      Section
                    </label>
                    <input
                      type="text"
                      required
                      value={sec.name}
                      onChange={(e) => updateSection(idx, "name", e.target.value)}
                      placeholder="e.g. A"
                      className="w-full rounded-lg border border-border/40 bg-card text-foreground px-2.5 py-1.5 text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-[#00A3C4]/40 min-h-[36px]"
                    />
                  </div>

                  <div className="col-span-2">
                    <label className="block text-[10px] uppercase font-bold text-muted-foreground mb-1">
                      Cap.
                    </label>
                    <input
                      type="number"
                      value={sec.capacity}
                      onChange={(e) =>
                        updateSection(idx, "capacity", parseInt(e.target.value) || 40)
                      }
                      className="w-full rounded-lg border border-border/40 bg-card text-foreground px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-[#00A3C4]/40 min-h-[36px] font-mono"
                    />
                  </div>

                  <div className="col-span-4">
                    <label className="block text-[10px] uppercase font-bold text-muted-foreground mb-1">
                      Class Teacher
                    </label>
                    <select
                      value={sec.classTeacherId}
                      onChange={(e) =>
                        updateSection(idx, "classTeacherId", e.target.value)
                      }
                      className="w-full rounded-lg border border-border/40 bg-card text-foreground px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-[#00A3C4]/40 min-h-[36px]"
                    >
                      <option value="">None / Unassigned</option>
                      {teachers.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.email}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="col-span-2">
                    <label className="block text-[10px] uppercase font-bold text-muted-foreground mb-1">
                      Room
                    </label>
                    <select
                      aria-label={`Room for section ${sec.name || idx + 1}`}
                      value={sec.roomId}
                      onChange={(e) => updateSectionRoom(idx, e.target.value)}
                      className="w-full rounded-lg border border-border/40 bg-card text-foreground px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-[#00A3C4]/40 min-h-[36px]"
                    >
                      <option value="">Unassigned</option>
                      {rooms.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.code} — {r.name} (Cap: {r.capacity})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="col-span-1 flex justify-center pt-4">
                    {sectionsList.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeSection(idx)}
                        className="text-muted-foreground hover:text-red-500 transition p-1 min-h-[36px] min-w-[36px] flex items-center justify-center cursor-pointer"
                        title="Remove section"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* STEP 3: SUBJECTS (Grouped by subjectType, prechecked from blueprint) */}
        {step === 3 && (
          <div className="space-y-4 py-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <p className="text-xs text-muted-foreground">
                  Subjects pre-checked from standard curriculum for <strong>{displayName}</strong>. Uncheck any exceptions:
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={selectAllSubjects}
                  className="text-[11px] font-semibold text-[#00A3C4] dark:text-[#64D2FF] hover:underline cursor-pointer"
                >
                  Select All
                </button>
                <span className="text-border">|</span>
                <button
                  type="button"
                  onClick={deselectAllSubjects}
                  className="text-[11px] font-medium text-muted-foreground hover:underline cursor-pointer"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => setShowInlineSubject(true)}
                  className="ml-2 inline-flex items-center gap-1 text-xs font-semibold bg-muted/60 hover:bg-muted text-foreground border border-border/40 px-2.5 py-1 rounded-lg transition cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-[#00A3C4] dark:text-[#64D2FF]" /> Create New
                </button>
              </div>
            </div>

            {/* Inline Create Subject Form */}
            {showInlineSubject && (
              <div className="p-3.5 rounded-xl border border-[#00A3C4]/30 bg-[#00A3C4]/5 dark:bg-[#64D2FF]/10 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-[#00A3C4] dark:text-[#64D2FF]" /> Quick Add Subject
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowInlineSubject(false)}
                    className="text-muted-foreground hover:text-foreground p-0.5 cursor-pointer"
                  >
                    ×
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  <input
                    type="text"
                    placeholder="Subject Name (e.g. Sanskrit)"
                    value={newSubjectName}
                    onChange={(e) => setNewSubjectName(e.target.value)}
                    className="rounded-lg border border-border/40 bg-card text-foreground px-2.5 py-1.5 text-xs focus:ring-1 focus:ring-[#00A3C4]/40 min-h-[36px]"
                  />
                  <input
                    type="text"
                    placeholder="Code (e.g. SKT01)"
                    value={newSubjectCode}
                    onChange={(e) => setNewSubjectCode(e.target.value)}
                    className="rounded-lg border border-border/40 bg-card text-foreground px-2.5 py-1.5 text-xs uppercase focus:ring-1 focus:ring-[#00A3C4]/40 min-h-[36px]"
                  />
                  <select
                    value={newSubjectType}
                    onChange={(e) => setNewSubjectType(e.target.value as any)}
                    className="rounded-lg border border-border/40 bg-card text-foreground px-2.5 py-1.5 text-xs focus:ring-1 focus:ring-[#00A3C4]/40 min-h-[36px]"
                  >
                    <option value="THEORY">Theory</option>
                    <option value="PRACTICAL">Practical</option>
                    <option value="CO_SCHOLASTIC">Co-Scholastic</option>
                    <option value="LANGUAGE">Language</option>
                    <option value="ACTIVITY">Activity</option>
                  </select>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={
                      isSavingSubject ||
                      !newSubjectName.trim() ||
                      !newSubjectCode.trim()
                    }
                    onClick={handleCreateInlineSubject}
                    className="bg-[#00A3C4] dark:bg-[#64D2FF] hover:opacity-90 text-white dark:text-black px-3 py-1 rounded-lg text-xs font-semibold disabled:opacity-50 flex items-center gap-1 cursor-pointer min-h-[32px]"
                  >
                    {isSavingSubject && (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    )}
                    Save & Attach
                  </button>
                </div>
              </div>
            )}

            {/* Subject Grid Grouped By Subject Type */}
            <div className="space-y-4 max-h-[300px] overflow-y-auto pr-1">
              {Object.keys(subjectsByType).length > 0 ? (
                Object.entries(subjectsByType).map(([typeKey, list]) => (
                  <div key={typeKey} className="space-y-1.5">
                    <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider">
                      {SUBJECT_TYPE_LABELS[typeKey] || typeKey} ({list.length})
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {list.map((sub) => {
                        const isSelected = selectedSubjectIds.includes(sub.id);
                        return (
                          <div
                            key={sub.id}
                            onClick={() => toggleSubject(sub.id)}
                            className={`p-3 rounded-xl border text-left cursor-pointer transition flex items-center justify-between ${
                              isSelected
                                ? "border-[#00A3C4] dark:border-[#64D2FF] bg-[#00A3C4]/10 dark:bg-[#64D2FF]/15 text-foreground shadow-xs"
                                : "border-border/40 bg-card text-muted-foreground hover:border-border hover:text-foreground"
                            }`}
                          >
                            <div className="min-w-0 pr-2">
                              <div className="font-semibold text-xs truncate">
                                {sub.name}
                              </div>
                              <div className="text-[10px] text-muted-foreground font-mono">
                                {sub.code}
                              </div>
                            </div>
                            <div
                              className={`w-4 h-4 rounded-md border flex items-center justify-center transition shrink-0 ${
                                isSelected
                                  ? "bg-[#00A3C4] dark:bg-[#64D2FF] border-[#00A3C4] dark:border-[#64D2FF] text-white dark:text-black"
                                  : "border-border/60"
                              }`}
                            >
                              {isSelected && <CheckCircle2 className="w-3.5 h-3.5" />}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))
              ) : (
                <div className="text-center py-6 text-muted-foreground text-xs">
                  No subjects in master catalog yet. Use "+ Create New" above to add your first subject.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </AppModal>
  );
}
