import { trpcQuery, trpcMutation } from "@/lib/apiClient";
import type { UserRole } from "@/lib/roleConfig";

export interface AppointStewardInput {
  seatRole: "PRINCIPAL" | "HR_MANAGER";
  mode: "PROMOTE" | "CREATE";
  staffId?: string | undefined;
  keepTeacherRole?: boolean | undefined;
  firstName?: string | undefined;
  lastName?: string | undefined;
  email?: string | undefined;
  mobile?: string | undefined;
  employeeCode?: string | undefined;
  joiningDate?: string | undefined;
  handoverMode?: "TRANSFER" | "ACTING" | undefined;
  actingExpiresAt?: string | undefined;
  reason: string;
}

export async function getRolesAndUserAccess(): Promise<any> {
  try {
    return await trpcQuery("settings.roles.getAccess");
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to load roles and user access.",
    };
  }
}

export async function createRole(input: {
  name: UserRole;
  displayName: string;
  description?: string;
}): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("settings.roles.createRole", input);
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to create role.",
    };
  }
}

export async function updateRole(input: {
  roleId: string;
  displayName: string;
  description?: string;
}): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("settings.roles.updateRole", input);
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to update role.",
    };
  }
}

export async function assignUserRole(input: {
  userId: string;
  roleId: string;
  reason?: string;
}): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("settings.roles.assignUserRole", input);
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to assign role.",
    };
  }
}

export async function removeUserRole(input: {
  userId: string;
  roleId: string;
  reason?: string;
}): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("settings.roles.removeUserRole", input);
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to remove role.",
    };
  }
}

export async function toggleUserAccess(input: {
  userId: string;
  isActive: boolean;
  reason: string;
}): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("settings.roles.toggleUserAccess", input);
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to toggle user access.",
    };
  }
}

export async function resetStaffCredentialAction(input: {
  userId: string;
  reason: string;
}): Promise<any> {
  try {
    return await trpcMutation("settings.roles.resetStaffCredential", input);
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to reset credentials.",
    };
  }
}

export async function appointStewardAction(
  input: AppointStewardInput,
): Promise<any> {
  try {
    return await trpcMutation("settings.roles.appointSteward", input);
  } catch (err: any) {
    return {
      success: false as const,
      message: err?.message || "Failed to appoint steward.",
    };
  }
}

export async function revokeStewardSeatAction(input: {
  userId: string;
  seatRole: "PRINCIPAL" | "HR_MANAGER";
  reason: string;
}): Promise<{ success: boolean; message?: string }> {
  try {
    return await trpcMutation("settings.roles.revokeStewardSeat", input);
  } catch (err: any) {
    return {
      success: false as const,
      message: err?.message || "Failed to revoke seat.",
    };
  }
}
