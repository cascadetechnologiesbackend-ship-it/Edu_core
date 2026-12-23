// TODO(phase-2.4): remove after Academics migration
/**
 * Temporary Strangler Shim (Checkpoint 4 will migrate `academics/**` to Fastify).
 * Re-exports canonical teaching staff helpers & diagnostics for unmigrated
 * `(admin)/academics/**` and `api/academics/eligible-teachers`.
 */
export {
  type CanonicalTeacher,
  invalidateTeachingStaffCache,
  getActiveApprovedLeaveStaffMap,
  getCanonicalTeachingStaff,
  getTeachingStaffAvailability,
} from "@schoolmitra/backend/lib/hr/teachingStaffService";

export {
  getTeachingStaffDiagnostics,
  type TeachingStaffDiagnostics,
} from "@schoolmitra/backend/lib/hr/hrService";
