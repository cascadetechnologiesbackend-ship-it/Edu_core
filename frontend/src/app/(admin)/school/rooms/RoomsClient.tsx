"use client";

import React, { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Building2,
  Plus,
  Edit2,
  Trash2,
  Search,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { AppModal } from "@/components/ui/AppModal";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyStateCTA } from "@/components/ui/EmptyStateCTA";
import { NextBestAction } from "@/components/ui/NextBestAction";
import {
  upsertRoomAction,
  softDeleteRoomAction,
  backfillRoomsAction,
} from "./actions";
import type { RoomWithUsage, RoomReferencingEntity } from "@/lib/roomsService";

export type RoomTypeValue = "CLASSROOM" | "LAB" | "HALL" | "LIBRARY" | "OTHER";
export type LabCategoryValue =
  | "NONE"
  | "PHYSICS"
  | "CHEMISTRY"
  | "BIOLOGY"
  | "COMPUTER"
  | "COMPOSITE"
  | "VOCATIONAL"
  | "LANGUAGE";

const ROOM_TYPE_LABELS: Record<RoomTypeValue, { en: string; hi: string }> = {
  CLASSROOM: { en: "Classroom", hi: "कक्षा कक्ष" },
  LAB: { en: "Laboratory", hi: "प्रयोगशाला" },
  HALL: { en: "Exam / Assembly Hall", hi: "हॉल" },
  LIBRARY: { en: "Library", hi: "पुस्तकालय" },
  OTHER: { en: "Other Facility", hi: "अन्य" },
};

const LAB_CATEGORY_LABELS: Record<LabCategoryValue, { en: string; hi: string }> = {
  NONE: { en: "None / Standard", hi: "कोई नहीं" },
  PHYSICS: { en: "Physics Lab", hi: "भौतिकी प्रयोगशाला" },
  CHEMISTRY: { en: "Chemistry Lab", hi: "रसायन प्रयोगशाला" },
  BIOLOGY: { en: "Biology Lab", hi: "जीव विज्ञान प्रयोगशाला" },
  COMPUTER: { en: "Computer Lab", hi: "कंप्यूटर प्रयोगशाला" },
  COMPOSITE: { en: "Composite Science", hi: "संयुक्त विज्ञान" },
  VOCATIONAL: { en: "Vocational Skill Lab", hi: "व्यावसायिक कौशल" },
  LANGUAGE: { en: "Language Lab", hi: "भाषा प्रयोगशाला" },
};

export interface RoomsClientProps {
  initialRooms: RoomWithUsage[];
  isWritable: boolean;
}

export function RoomsClient({ initialRooms, isWritable }: RoomsClientProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [rooms, setRooms] = useState<RoomWithUsage[]>(initialRooms);

  useEffect(() => {
    setRooms(initialRooms);
  }, [initialRooms]);
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<"ALL" | RoomTypeValue>("ALL");
  const [cwsnOnly, setCwsnOnly] = useState(false);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState<RoomWithUsage | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [formData, setFormData] = useState({
    code: "",
    name: "",
    building: "",
    floor: "",
    capacity: "30",
    roomType: "CLASSROOM" as RoomTypeValue,
    labCategory: "NONE" as LabCategoryValue,
    isWheelchairAccessible: false,
    isExamUsable: true,
    isActive: true,
  });

  // Delete state
  const [roomToDelete, setRoomToDelete] = useState<RoomWithUsage | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [blockingRefs, setBlockingRefs] = useState<RoomReferencingEntity[]>([]);

  // Finished state banner
  const [finishedBanner, setFinishedBanner] = useState<{
    outcome: string;
    detail?: string;
  } | null>(null);

  const filteredRooms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rooms.filter((r) => {
      if (typeFilter !== "ALL" && r.roomType !== typeFilter) return false;
      if (cwsnOnly && !(r.isExamUsable && (r.floor === 0 || r.isWheelchairAccessible))) {
        return false;
      }
      if (!q) return true;
      return (
        r.code.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q) ||
        (r.building || "").toLowerCase().includes(q) ||
        (r.labCategory || "").toLowerCase().includes(q)
      );
    });
  }, [rooms, searchQuery, typeFilter, cwsnOnly]);

  const openCreateModal = () => {
    setEditingRoom(null);
    setFormError(null);
    setFormData({
      code: "",
      name: "",
      building: "",
      floor: "",
      capacity: "30",
      roomType: "CLASSROOM",
      labCategory: "NONE",
      isWheelchairAccessible: false,
      isExamUsable: true,
      isActive: true,
    });
    setModalOpen(true);
  };

  const openEditModal = (room: RoomWithUsage) => {
    setEditingRoom(room);
    setFormError(null);
    setFormData({
      code: room.code,
      name: room.name,
      building: room.building || "",
      floor: room.floor !== null && room.floor !== undefined ? String(room.floor) : "",
      capacity: String(room.capacity),
      roomType: room.roomType,
      labCategory: room.labCategory || "NONE",
      isWheelchairAccessible: room.isWheelchairAccessible ?? false,
      isExamUsable: room.isExamUsable,
      isActive: room.isActive,
    });
    setModalOpen(true);
  };

  const handleSaveRoom = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const parsedCap = Number(formData.capacity);
    if (!Number.isInteger(parsedCap) || parsedCap < 1 || parsedCap > 999) {
      setFormError("Capacity must be a whole number between 1 and 999 (क्षमता 1 से 999 के बीच होनी चाहिए).");
      return;
    }

    const parsedFloor =
      formData.floor.trim() === "" ? null : Number(formData.floor.trim());
    if (parsedFloor !== null && !Number.isInteger(parsedFloor)) {
      setFormError("Floor must be a whole number (मंज़िल पूर्ण संख्या में दर्ज करें).");
      return;
    }

    startTransition(async () => {
      const res = await upsertRoomAction({
        ...(editingRoom ? { id: editingRoom.id } : {}),
        code: formData.code,
        name: formData.name,
        building: formData.building.trim() || null,
        floor: parsedFloor,
        capacity: parsedCap,
        roomType: formData.roomType,
        labCategory: formData.roomType === "LAB" ? formData.labCategory : "NONE",
        isWheelchairAccessible: formData.isWheelchairAccessible,
        isExamUsable: formData.isExamUsable,
        isActive: formData.isActive,
      });

      if (!res.success || !res.room) {
        setFormError(res.error || "Unable to save room.");
        return;
      }

      const saved = res.room;
      setRooms((prev) => {
        const exists = prev.some((r) => r.id === saved.id);
        if (exists) {
          return prev.map((r) =>
            r.id === saved.id
              ? {
                  ...saved,
                  linkedSectionsCount: r.linkedSectionsCount,
                  linkedPeriodsCount: r.linkedPeriodsCount,
                  linkedExamSchedulesCount: r.linkedExamSchedulesCount,
                }
              : r,
          );
        }
        return [
          ...prev,
          {
            ...saved,
            linkedSectionsCount: 0,
            linkedPeriodsCount: 0,
            linkedExamSchedulesCount: 0,
          },
        ];
      });

      setModalOpen(false);
      setEditingRoom(null);
      setFinishedBanner({
        outcome: `Room saved: ${saved.code} — ${saved.name} (Capacity ${saved.capacity}) · कक्ष सहेजा गया`,
      });
      toast.success(`Saved room ${saved.code}`);
      router.refresh();
    });
  };

  const handleConfirmDelete = () => {
    if (!roomToDelete) return;
    setDeleteError(null);
    setBlockingRefs([]);

    startTransition(async () => {
      const res = await softDeleteRoomAction(roomToDelete.id);
      if (!res.success) {
        setDeleteError(res.error || "Room cannot be deleted.");
        setBlockingRefs(res.referencingEntities || []);
        return;
      }

      setRooms((prev) => prev.filter((r) => r.id !== roomToDelete.id));
      setFinishedBanner({
        outcome: `Room archived: ${roomToDelete.code} — ${roomToDelete.name} · कक्ष हटाया गया`,
      });
      toast.success(`Room ${roomToDelete.code} archived`);
      setRoomToDelete(null);
      router.refresh();
    });
  };

  const handleBackfill = () => {
    startTransition(async () => {
      const res = await backfillRoomsAction();
      if (!res.success) {
        toast.error("error" in res ? res.error : "Backfill failed");
        return;
      }
      setFinishedBanner({
        outcome: `Imported ${res.createdCount} room(s) and linked ${res.linkedCount} section(s) · अनुभागों से कक्ष समन्वय पूर्ण`,
      });
      toast.success(
        `Backfill complete: ${res.createdCount} created, ${res.linkedCount} linked`,
      );
      router.refresh();
    });
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 sm:px-6 py-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border/40 pb-5">
        <div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-primary/10 text-primary border border-primary/20 mb-2">
            <Building2 className="w-3.5 h-3.5" />
            <span>Campus Infrastructure · कक्ष मास्टर</span>
          </span>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
            Manage school rooms
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-1">
            विद्यालय कक्ष प्रबंधन — Single source of truth for classrooms, laboratories, exam halls, and capacities.
          </p>
        </div>

        {isWritable && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isPending}
              onClick={handleBackfill}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-border/60 bg-card hover:bg-muted/50 text-foreground transition-opacity min-h-[44px] touch-manipulation cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-500" />
              <span>Import from Sections</span>
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-primary text-primary-foreground hover:opacity-90 transition-opacity shadow-sm min-h-[44px] touch-manipulation cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Room / कक्ष जोड़ें</span>
            </button>
          </div>
        )}
      </div>

      {/* Finished State Banner (Law L2: done + next action) */}
      {finishedBanner && (
        <NextBestAction
          outcome={finishedBanner.outcome}
          suggestion={{
            label: "Link Rooms in Class Hub / कक्षाओं से जोड़ें",
            href: "/academics",
            primary: true,
          }}
          onDismiss={() => setFinishedBanner(null)}
        />
      )}

      {/* Search & Filter Bar */}
      {rooms.length > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search code, name, or building..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-border/60 bg-card text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 min-h-[44px]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(["ALL", "CLASSROOM", "LAB", "HALL", "LIBRARY", "OTHER"] as const).map(
              (typeKey) => (
                <button
                  key={typeKey}
                  type="button"
                  onClick={() => setTypeFilter(typeKey)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold min-h-[36px] touch-manipulation transition-opacity cursor-pointer ${
                    typeFilter === typeKey
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted/50 text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {typeKey === "ALL" ? "All" : ROOM_TYPE_LABELS[typeKey].en}
                </button>
              ),
            )}
            <button
              type="button"
              onClick={() => setCwsnOnly((prev) => !prev)}
              aria-pressed={cwsnOnly}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold min-h-[36px] touch-manipulation transition-opacity cursor-pointer ${
                cwsnOnly
                  ? "bg-emerald-600 text-white"
                  : "bg-muted/50 text-muted-foreground hover:text-foreground"
              }`}
            >
              CWSN Exam Accessible
            </button>
          </div>
        </div>
      )}

      {/* Rooms Table or Zero-Clutter Empty State */}
      {filteredRooms.length === 0 ? (
        <EmptyStateCTA
          icon={Building2}
          title={
            rooms.length === 0
              ? "No rooms configured yet · अभी कोई कक्ष दर्ज नहीं है"
              : "No matching rooms"
          }
          hint={
            rooms.length === 0
              ? "Add campus rooms or import existing room names from your active sections."
              : "Try clearing the search query or type filter."
          }
          ctaLabel={rooms.length === 0 && isWritable ? "Add First Room" : undefined}
          onCta={rooms.length === 0 && isWritable ? openCreateModal : undefined}
        />
      ) : (
        <div className="bg-card border border-border/60 rounded-2xl shadow-xs overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-muted/40 border-b border-border/60 text-[11px] font-bold uppercase text-muted-foreground">
                <th className="p-3.5">Code / कोड</th>
                <th className="p-3.5">Room Name / नाम</th>
                <th className="p-3.5">Building / Floor</th>
                <th className="p-3.5">Type / Lab</th>
                <th className="p-3.5 text-center">CWSN Access</th>
                <th className="p-3.5 text-right">Capacity / क्षमता</th>
                <th className="p-3.5 text-center">Exam Usable</th>
                <th className="p-3.5 text-right">Linked Sections</th>
                {isWritable && <th className="p-3.5 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {filteredRooms.map((room) => {
                const isCwsnCompliant = room.floor === 0 || room.isWheelchairAccessible;
                return (
                <tr
                  key={room.id}
                  className="hover:bg-muted/20 transition-opacity"
                >
                  <td className="p-3.5 font-mono font-bold text-foreground">
                    <span>{room.code}</span>
                    {!room.isActive && (
                      <span className="ml-2 px-1.5 py-0.5 rounded text-[10px] bg-muted text-muted-foreground">
                        Inactive
                      </span>
                    )}
                  </td>
                  <td className="p-3.5 font-semibold text-foreground">
                    {room.name}
                  </td>
                  <td className="p-3.5 text-muted-foreground">
                    {room.building || "—"}
                    {room.floor !== null && room.floor !== undefined
                      ? ` · Floor ${room.floor}`
                      : ""}
                  </td>
                  <td className="p-3.5">
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="px-2 py-0.5 rounded-md bg-muted/60 text-foreground font-medium text-[11px]">
                        {ROOM_TYPE_LABELS[room.roomType]?.en || room.roomType}
                      </span>
                      {room.roomType === "LAB" && room.labCategory && room.labCategory !== "NONE" && (
                        <span className="px-2 py-0.5 rounded-md bg-blue-500/10 text-blue-700 dark:text-blue-300 font-semibold text-[10px]">
                          {LAB_CATEGORY_LABELS[room.labCategory]?.en || room.labCategory}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="p-3.5 text-center">
                    {isCwsnCompliant ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-500/10 text-blue-700 dark:text-blue-300">
                        {room.isWheelchairAccessible ? "Wheelchair" : "Ground Floor"}
                      </span>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">Upper</span>
                    )}
                  </td>
                  <td className="p-3.5 text-right font-mono tabular-nums font-bold text-foreground">
                    {room.capacity}
                  </td>
                  <td className="p-3.5 text-center">
                    {room.isExamUsable ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
                        <ShieldCheck className="w-3 h-3" /> Yes
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-muted text-muted-foreground">
                        No
                      </span>
                    )}
                  </td>
                  <td className="p-3.5 text-right font-mono tabular-nums font-semibold text-foreground">
                    {room.linkedSectionsCount}
                  </td>
                  {isWritable && (
                    <td className="p-3.5 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(room)}
                          className="p-2 rounded-lg border border-border/50 hover:bg-muted/60 text-foreground min-h-[36px] min-w-[36px] inline-flex items-center justify-center touch-manipulation cursor-pointer"
                          title={`Edit ${room.code}`}
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteError(null);
                            setBlockingRefs([]);
                            setRoomToDelete(room);
                          }}
                          className="p-2 rounded-lg border border-border/50 hover:bg-rose-500/10 hover:text-rose-600 text-muted-foreground min-h-[36px] min-w-[36px] inline-flex items-center justify-center touch-manipulation cursor-pointer"
                          title={`Delete ${room.code}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Footer link back to Academics Hub */}
      <div className="flex justify-end">
        <Link
          href="/academics"
          prefetch={false}
          className="text-xs font-semibold text-primary hover:underline"
        >
          Open Academics &amp; Class Hub &rarr;
        </Link>
      </div>

      {/* Create / Edit Room Modal */}
      <AppModal
        open={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setEditingRoom(null);
        }}
        title={
          editingRoom
            ? `Edit Room ${editingRoom.code} · कक्ष संपादित करें`
            : "Add School Room · नया कक्ष जोड़ें"
        }
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                setModalOpen(false);
                setEditingRoom(null);
              }}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-muted/60 text-foreground hover:bg-muted min-h-[44px] touch-manipulation"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="room-master-form"
              disabled={isPending}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-bold bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-50 min-h-[44px] touch-manipulation"
            >
              {isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{editingRoom ? "Save Changes" : "Create Room"}</span>
            </button>
          </>
        }
      >
        <form id="room-master-form" onSubmit={handleSaveRoom} className="space-y-4">
          {formError && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="room-master-code"
                className="block text-xs font-semibold text-muted-foreground uppercase mb-1"
              >
                Room Code / कक्ष कोड *
              </label>
              <input
                id="room-master-code"
                type="text"
                required
                value={formData.code}
                onChange={(e) => setFormData({ ...formData, code: e.target.value })}
                placeholder="e.g. R-101, LAB-PHY"
                className="w-full rounded-xl border border-border/60 bg-card px-3 py-2 text-xs font-mono uppercase focus:outline-none focus:ring-2 focus:ring-primary/30 min-h-[40px]"
              />
            </div>

            <div>
              <label
                htmlFor="room-master-name"
                className="block text-xs font-semibold text-muted-foreground uppercase mb-1"
              >
                Room Name / कक्ष नाम *
              </label>
              <input
                id="room-master-name"
                type="text"
                required
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder="e.g. Room 101, Physics Lab"
                className="w-full rounded-xl border border-border/60 bg-card px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary/30 min-h-[40px]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label
                htmlFor="room-master-building"
                className="block text-xs font-semibold text-muted-foreground uppercase mb-1"
              >
                Building / भवन
              </label>
              <input
                id="room-master-building"
                type="text"
                value={formData.building}
                onChange={(e) =>
                  setFormData({ ...formData, building: e.target.value })
                }
                placeholder="Main Block"
                className="w-full rounded-xl border border-border/60 bg-card px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary/30 min-h-[40px]"
              />
            </div>

            <div>
              <label
                htmlFor="room-master-floor"
                className="block text-xs font-semibold text-muted-foreground uppercase mb-1"
              >
                Floor / मंज़िल
              </label>
              <input
                id="room-master-floor"
                type="number"
                value={formData.floor}
                onChange={(e) => setFormData({ ...formData, floor: e.target.value })}
                placeholder="0, 1, 2"
                className="w-full rounded-xl border border-border/60 bg-card px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary/30 min-h-[40px]"
              />
            </div>

            <div>
              <label
                htmlFor="room-master-capacity"
                className="block text-xs font-semibold text-muted-foreground uppercase mb-1"
              >
                Capacity / क्षमता (1-999) *
              </label>
              <input
                id="room-master-capacity"
                type="number"
                required
                min={1}
                max={999}
                value={formData.capacity}
                onChange={(e) =>
                  setFormData({ ...formData, capacity: e.target.value })
                }
                className="w-full rounded-xl border border-border/60 bg-card px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-primary/30 min-h-[40px]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="room-master-type"
                className="block text-xs font-semibold text-muted-foreground uppercase mb-1"
              >
                Room Type / कक्ष प्रकार
              </label>
              <select
                id="room-master-type"
                value={formData.roomType}
                onChange={(e) => {
                  const nextType = e.target.value as RoomTypeValue;
                  setFormData({
                    ...formData,
                    roomType: nextType,
                    labCategory: nextType === "LAB" ? formData.labCategory : "NONE",
                  });
                }}
                className="w-full rounded-xl border border-border/60 bg-card px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary/30 min-h-[40px]"
              >
                {(Object.keys(ROOM_TYPE_LABELS) as RoomTypeValue[]).map((key) => (
                  <option key={key} value={key}>
                    {ROOM_TYPE_LABELS[key].en} ({ROOM_TYPE_LABELS[key].hi})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="room-master-lab-category"
                className="block text-xs font-semibold text-muted-foreground uppercase mb-1"
              >
                Lab Category / प्रयोगशाला श्रेणी
              </label>
              <select
                id="room-master-lab-category"
                disabled={formData.roomType !== "LAB"}
                value={formData.roomType === "LAB" ? formData.labCategory : "NONE"}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    labCategory: e.target.value as LabCategoryValue,
                  })
                }
                className="w-full rounded-xl border border-border/60 bg-card px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary/30 min-h-[40px] disabled:opacity-50"
              >
                {(Object.keys(LAB_CATEGORY_LABELS) as LabCategoryValue[]).map((key) => (
                  <option key={key} value={key}>
                    {LAB_CATEGORY_LABELS[key].en} ({LAB_CATEGORY_LABELS[key].hi})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap gap-6 pt-1">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={formData.isWheelchairAccessible}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    isWheelchairAccessible: e.target.checked,
                  })
                }
                className="rounded border-border"
              />
              <span>Wheelchair accessible (व्हीलचेयर सुलभ / CWSN)</span>
            </label>

            <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={formData.isExamUsable}
                onChange={(e) =>
                  setFormData({ ...formData, isExamUsable: e.target.checked })
                }
                className="rounded border-border"
              />
              <span>Exam usable (परीक्षा के लिए उपयुक्त)</span>
            </label>

            <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={formData.isActive}
                onChange={(e) =>
                  setFormData({ ...formData, isActive: e.target.checked })
                }
                className="rounded border-border"
              />
              <span>Active (सक्रिय)</span>
            </label>
          </div>
        </form>
      </AppModal>

      {/* Soft Delete Confirmation Dialog with ROOM_IN_USE Referencing Entities */}
      <ConfirmDialog
        open={Boolean(roomToDelete)}
        onClose={() => {
          setRoomToDelete(null);
          setDeleteError(null);
          setBlockingRefs([]);
        }}
        onConfirm={handleConfirmDelete}
        title={`Archive room ${roomToDelete?.code || ""}?`}
        description={
          blockingRefs.length > 0 ? (
            <div className="space-y-2 mt-1">
              <p className="text-xs text-rose-600 dark:text-rose-400 font-semibold">
                Referencing entities blocking archive:
              </p>
              <ul className="list-disc list-inside text-[11px] space-y-0.5 text-foreground">
                {blockingRefs.map((ref) => (
                  <li key={`${ref.type}-${ref.id}`}>
                    <span className="font-mono text-[10px] uppercase text-muted-foreground mr-1">
                      [{ref.type}]
                    </span>
                    {ref.label}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Soft-deletes room <strong>{roomToDelete?.name}</strong>. Rooms linked to active sections, timetable periods, or exam schedules cannot be archived.
            </p>
          )
        }
        error={deleteError}
        confirmText="Archive Room"
        isLoading={isPending}
      />
    </div>
  );
}
