"use client";

import { useEffect, useState } from "react";
import {
  User,
  Plus,
  Bus,
  Phone,
  FileText,
  Mail,
  ShieldCheck,
  CheckCircle,
  XCircle,
  Loader2,
  Trash2,
  KeyRound,
  AlertCircle,
} from "lucide-react";
import {
  createDriver,
  toggleDriverStatus,
  deleteDriver,
} from "./actions";
import { EmployeeCodeField } from "@/components/ui/FormField";
import { previewEmployeeCodeAction } from "../hr/actions";

interface DriverItem {
  id: string;
  employeeCode?: string | null;
  name: string;
  mobile: string;
  licenceNumber: string;
  vehicleId: string | null;
  vehicleBusNumber: string | null;
  vehicleRegNumber: string | null;
  loginEmail: string;
  isActive: boolean;
  mustChangePassword: boolean;
  createdAt: Date | string;
}

interface DriversTabProps {
  driversList: DriverItem[];
  vehiclesList: any[];
  isAdmin: boolean;
}

export default function DriversTab({
  driversList: initialDrivers,
  vehiclesList,
  isAdmin,
}: DriversTabProps) {
  const [drivers, setDrivers] = useState<DriverItem[]>(initialDrivers);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdInfo, setCreatedInfo] = useState<{
    email: string;
    password: string;
    name: string;
  } | null>(null);

  // Form State
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [licenceNumber, setLicenceNumber] = useState("");
  const [vehicleId, setVehicleId] = useState("");
  const [email, setEmail] = useState("");
  const [employeeCode, setEmployeeCode] = useState("");
  const [codePreview, setCodePreview] = useState("DRV-2026-0001");
  const [allowOverride, setAllowOverride] = useState(true);

  useEffect(() => {
    if (!isModalOpen) return;
    let active = true;
    previewEmployeeCodeAction("DRIVER").then((res) => {
      if (active && res.success && res.previewCode) {
        setCodePreview(res.previewCode);
        setAllowOverride(res.allowManualOverride ?? true);
      }
    });
    return () => {
      active = false;
    };
  }, [isModalOpen]);

  const resetForm = () => {
    setName("");
    setMobile("");
    setLicenceNumber("");
    setVehicleId("");
    setEmail("");
    setEmployeeCode("");
    setError(null);
  };

  const handleCreateDriver = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !mobile.trim() || !licenceNumber.trim()) {
      setError("Name, mobile number, and licence number are required.");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await createDriver({
        name,
        mobile,
        licenceNumber,
        vehicleId: vehicleId || undefined,
        email: email || undefined,
        employeeCode: employeeCode || undefined,
      });

      if (!res.success) {
        setError(res.message || "Failed to create driver");
        setLoading(false);
        return;
      }

      setCreatedInfo({
        name,
        email: res.loginEmail || "",
        password: res.defaultPassword || "",
      });

      // Update local state
      const newDriver: DriverItem = {
        id: res.driverId || String(Date.now()),
        employeeCode: res.employeeCode || null,
        name,
        mobile,
        licenceNumber,
        vehicleId: vehicleId || null,
        vehicleBusNumber:
          vehiclesList.find((v) => v.id === vehicleId)?.busNumber || null,
        vehicleRegNumber:
          vehiclesList.find((v) => v.id === vehicleId)?.registrationNumber ||
          null,
        loginEmail: res.loginEmail || "",
        isActive: true,
        mustChangePassword: true,
        createdAt: new Date(),
      };

      setDrivers([newDriver, ...drivers]);
      resetForm();
    } catch (err: any) {
      setError(err?.message || "Failed to create driver.");
    } finally {
      setLoading(false);
    }
  };

  const handleToggleStatus = async (id: string, current: boolean) => {
    try {
      await toggleDriverStatus(id, !current);
      setDrivers(
        drivers.map((d) => (d.id === id ? { ...d, isActive: !current } : d))
      );
    } catch (err) {
      console.error(err);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Are you sure you want to deactivate and remove this driver?"))
      return;
    try {
      await deleteDriver(id);
      setDrivers(drivers.filter((d) => d.id !== id));
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Banner & Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-2xl bg-card border border-amber-500/25 shadow-xs text-foreground">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2">
            <User className="w-5 h-5 text-[#D97706] dark:text-[#FF9F0A]" />
            School Bus Drivers & Login Accounts
          </h2>
          <p className="text-xs text-muted-foreground mt-1 max-w-xl">
            Register bus drivers with authorized DRIVER role accounts. Drivers receive their login credentials via SMS with a link to the mobile PWA driver app.
          </p>
        </div>

        {isAdmin && (
          <button
            onClick={() => {
              resetForm();
              setCreatedInfo(null);
              setIsModalOpen(true);
            }}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#D97706] dark:bg-[#FF9F0A] text-white dark:text-black font-semibold text-sm transition hover:opacity-90 min-h-[44px] whitespace-nowrap self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            Add New Driver
          </button>
        )}
      </div>

      {/* Drivers Table / Cards */}
      <div className="bg-white dark:bg-card rounded-2xl border border-gray-200 dark:border-border/40 overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-50 dark:bg-muted/40 text-xs font-semibold text-gray-500 dark:text-muted-foreground uppercase tracking-wider border-b border-gray-200 dark:border-border/40">
              <tr>
                <th className="py-3.5 px-4">Driver Name</th>
                <th className="py-3.5 px-4">Contact & Licence</th>
                <th className="py-3.5 px-4">Assigned Vehicle</th>
                <th className="py-3.5 px-4">PWA Login Username</th>
                <th className="py-3.5 px-4">Account Status</th>
                {isAdmin && <th className="py-3.5 px-4 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-border/40 text-gray-800 dark:text-foreground font-medium">
              {drivers.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="py-12 text-center text-gray-400 dark:text-muted-foreground text-sm"
                  >
                    No drivers registered yet. Click &quot;Add New Driver&quot; to create a driver account.
                  </td>
                </tr>
              ) : (
                drivers.map((driver) => (
                  <tr
                    key={driver.id}
                    className="hover:bg-gray-50/50 dark:hover:bg-muted/20 transition"
                  >
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-600 dark:text-amber-400 font-bold">
                          {driver.name.charAt(0).toUpperCase()}
                        </div>
                        <div>
                          <div className="font-semibold text-gray-900 dark:text-white flex items-center gap-2">
                            <span>{driver.name}</span>
                            {driver.employeeCode && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-amber-300 font-mono text-[10px] font-semibold">
                                {driver.employeeCode}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-gray-400 dark:text-muted-foreground">
                            Registered on{" "}
                            {new Date(driver.createdAt).toLocaleDateString()}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="py-3.5 px-4">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-1.5 text-xs text-gray-700 dark:text-muted-foreground">
                          <Phone className="w-3.5 h-3.5 text-gray-400" />
                          <a href={`tel:${driver.mobile.replace(/[^+\d]/g, "")}`} className="hover:text-primary hover:underline">
                            {driver.mobile}
                          </a>
                        </div>
                        <div className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-muted-foreground">
                          <FileText className="w-3.5 h-3.5 text-gray-400" />
                          <span>Licence: {driver.licenceNumber}</span>
                        </div>
                      </div>
                    </td>

                    <td className="py-3.5 px-4">
                      {driver.vehicleBusNumber ? (
                        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/20 text-xs font-semibold text-amber-700 dark:text-amber-300">
                          <Bus className="w-3.5 h-3.5" />
                          {driver.vehicleBusNumber}
                          {driver.vehicleRegNumber && (
                            <span className="text-gray-400 dark:text-muted-foreground font-normal">
                              ({driver.vehicleRegNumber})
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-gray-400 dark:text-muted-foreground italic">
                          Unassigned
                        </span>
                      )}
                    </td>

                    <td className="py-3.5 px-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 text-xs font-mono text-gray-600 dark:text-muted-foreground">
                          <Mail className="w-3.5 h-3.5 text-gray-400" />
                          <a href={`mailto:${driver.loginEmail}`} className="hover:text-primary hover:underline">
                            {driver.loginEmail}
                          </a>
                        </div>
                        {driver.mustChangePassword ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                            <KeyRound className="w-2.5 h-2.5" /> First Login Pending
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                            <ShieldCheck className="w-2.5 h-2.5" /> Password Set
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="py-3.5 px-4">
                      {driver.isActive ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/40">
                          <CheckCircle className="w-3.5 h-3.5" /> Active
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800/40">
                          <XCircle className="w-3.5 h-3.5" /> Inactive
                        </span>
                      )}
                    </td>

                    {isAdmin && (
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() =>
                              handleToggleStatus(driver.id, driver.isActive)
                            }
                            className="text-xs px-2.5 py-1 rounded-lg border border-gray-200 dark:border-border/40 hover:bg-gray-100 dark:hover:bg-muted/60 text-gray-700 dark:text-muted-foreground transition"
                          >
                            {driver.isActive ? "Deactivate" : "Activate"}
                          </button>
                          <button
                            onClick={() => handleDelete(driver.id)}
                            className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition"
                            title="Delete Driver"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Driver Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-card border border-gray-200 dark:border-border/40 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-5 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-gray-100 dark:border-border/40 pb-4">
              <div>
                <h3 className="text-lg font-bold text-gray-900 dark:text-white">
                  Add New Bus Driver
                </h3>
                <p className="text-xs text-gray-500 dark:text-muted-foreground mt-0.5">
                  Creates an authorized driver account with mobile PWA access.
                </p>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-foreground p-1"
              >
                ✕
              </button>
            </div>

            {createdInfo ? (
              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 space-y-2">
                  <div className="flex items-center gap-2 font-bold text-emerald-400">
                    <CheckCircle className="w-5 h-5" /> Driver Account Created!
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Credentials have been sent to the driver via SMS. Please share these details with the driver:
                  </p>
                  <div className="bg-card p-3 rounded-lg font-mono text-xs text-foreground space-y-1 border border-border/40">
                    <div>
                      <span className="text-muted-foreground">Driver:</span> {createdInfo.name}
                    </div>
                    <div>
                      <span className="text-muted-foreground">Login Username:</span>{" "}
                      <span className="text-indigo-400">{createdInfo.email}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Default Password:</span>{" "}
                      <span className="text-emerald-400">{createdInfo.password}</span>
                    </div>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    The driver will be prompted to change their password when they first log in.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setIsModalOpen(false);
                    setCreatedInfo(null);
                  }}
                  className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm transition"
                >
                  Done
                </button>
              </div>
            ) : (
              <form onSubmit={handleCreateDriver} className="space-y-4">
                {error && (
                  <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-rose-300 text-xs flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 flex-shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-muted-foreground mb-1">
                    Driver Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Ramesh Kumar"
                    className="w-full px-3.5 py-2 rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-muted/60 text-gray-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-muted-foreground mb-1">
                      10-Digit Mobile *
                    </label>
                    <input
                      type="tel"
                      required
                      value={mobile}
                      onChange={(e) => setMobile(e.target.value)}
                      placeholder="e.g. 9876543210"
                      className="w-full px-3.5 py-2 rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-muted/60 text-gray-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <span className="text-[10px] text-gray-400 dark:text-muted-foreground">
                      Used for default password `Driver@last4`
                    </span>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-muted-foreground mb-1">
                      Driving Licence No. *
                    </label>
                    <input
                      type="text"
                      required
                      value={licenceNumber}
                      onChange={(e) => setLicenceNumber(e.target.value)}
                      placeholder="e.g. MH122020000456"
                      className="w-full px-3.5 py-2 rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-muted/60 text-gray-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-muted-foreground mb-1">
                    Assigned Vehicle
                  </label>
                  <select
                    value={vehicleId}
                    onChange={(e) => setVehicleId(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-muted/60 text-gray-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="">-- No vehicle assigned initially --</option>
                    {vehiclesList.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.busNumber} ({v.registrationNumber}) - Capacity: {v.capacity}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <EmployeeCodeField
                    id="driver-employee-code"
                    label="Employee Code"
                    value={employeeCode}
                    onChange={setEmployeeCode}
                    previewCode={codePreview}
                    allowManualOverride={allowOverride}
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-muted-foreground mb-1">
                    Custom Login Email (Optional)
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Auto-generated if left blank"
                    className="w-full px-3.5 py-2 rounded-xl border border-gray-300 dark:border-border/40 bg-white dark:bg-muted/60 text-gray-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                <div className="pt-2 flex items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="px-4 py-2 rounded-xl border border-gray-300 dark:border-border/40 text-gray-700 dark:text-muted-foreground hover:bg-gray-100 dark:hover:bg-muted/60 font-medium text-sm transition"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="flex items-center gap-2 px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm transition shadow-md shadow-indigo-600/20 disabled:opacity-50"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Creating...
                      </>
                    ) : (
                      "Create Driver & Send SMS"
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
