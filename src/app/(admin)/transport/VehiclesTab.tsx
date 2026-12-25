"use client";

import { toast } from "sonner";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveVehicle } from "./actions";
import { Plus, Bus, ShieldAlert, RefreshCw, Users } from "lucide-react";

type Vehicle = {
  id: string;
  busNumber: string;
  registrationNumber: string;
  capacity: number;
  make: string | null;
  model: string | null;
  yearOfManufacture: number | null;
  driverName: string;
  driverLicence: string;
  driverMobile: string;
  conductorName: string | null;
  conductorMobile: string | null;
};

export default function VehiclesTab({
  vehicles,
  isAdmin,
}: {
  vehicles: Vehicle[];
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [showForm, setShowForm] = useState(false);
  const [formData, setFormData] = useState({
    busNumber: "",
    registrationNumber: "",
    capacity: 40,
    make: "",
    model: "",
    yearOfManufacture: new Date().getFullYear(),
    conductorName: "",
    conductorMobile: "",
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    startTransition(async () => {
      try {
        await saveVehicle(formData);
        toast.success("Vehicle saved successfully.");
        setShowForm(false);
        // Reset form
        setFormData({
          busNumber: "",
          registrationNumber: "",
          capacity: 40,
          make: "",
          model: "",
          yearOfManufacture: new Date().getFullYear(),
          conductorName: "",
          conductorMobile: "",
        });
        router.refresh();
      } catch (err: any) {
        toast.error(err?.message || "Failed to save vehicle.");
      }
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h2 className="text-xl font-bold text-gray-800 dark:text-white">
          Vehicles & Drivers Directory
        </h2>
        {isAdmin && (
          <button
            data-tour-id="cta-add-vehicle"
            onClick={() => setShowForm(true)}
            className="flex items-center gap-1.5 bg-[#D97706] dark:bg-[#FF9F0A] hover:opacity-90 text-white dark:text-black px-4 py-2 rounded-xl text-sm font-bold min-h-[44px] transition shadow-xs"
          >
            <Plus className="w-4 h-4" /> Add Vehicle
          </button>
        )}
      </div>

      <div className="bg-white dark:bg-card shadow border border-gray-200 dark:border-border/40 rounded-xl overflow-hidden">
        {vehicles.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-12 text-gray-500">
            <Bus className="w-12 h-12 mb-3 text-gray-300 animate-pulse" />
            <p className="font-semibold text-sm">No vehicles registered yet.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200 dark:divide-border/40 text-left text-sm">
              <thead className="bg-gray-50 dark:bg-muted/60 text-xs font-semibold text-gray-500 uppercase tracking-wider">
                <tr>
                  <th className="px-6 py-3">Bus Number</th>
                  <th className="px-6 py-3">Registration</th>
                  <th className="px-6 py-3">Capacity</th>
                  <th className="px-6 py-3">Driver Details (PII Encrypted)</th>
                  <th className="px-6 py-3">Conductor</th>
                  <th className="px-6 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-border/40">
                {vehicles.map((v) => (
                  <tr
                    key={v.id}
                    className="hover:bg-gray-50 dark:hover:bg-muted/30"
                  >
                    <td className="px-6 py-4 font-semibold text-gray-900 dark:text-white">
                      {v.busNumber}
                    </td>
                    <td className="px-6 py-4">
                      <div>{v.registrationNumber}</div>
                      <div className="text-xs text-gray-400">
                        {v.make} {v.model} ({v.yearOfManufacture})
                      </div>
                    </td>
                    <td className="px-6 py-4">{v.capacity} Seats</td>
                    <td className="px-6 py-4">
                      {v.driverName ? (
                        <>
                          <div className="font-medium text-gray-900 dark:text-white">
                            {v.driverName}
                          </div>
                          {v.driverLicence && (
                            <div className="text-xs text-gray-400">
                              Licence: {v.driverLicence}
                            </div>
                          )}
                          {v.driverMobile && (
                            <div className="text-xs text-gray-400">
                              Mobile: {v.driverMobile}
                            </div>
                          )}
                        </>
                      ) : (
                        <div>
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/10 text-amber-500 border border-amber-500/20">
                            Unassigned
                          </span>
                          <div className="text-[10px] text-gray-400 mt-1">
                            Assign in Drivers tab
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      {v.conductorName ? (
                        <>
                          <div className="text-gray-900 dark:text-white">
                            {v.conductorName}
                          </div>
                          <div className="text-xs text-gray-400">
                            {v.conductorMobile}
                          </div>
                        </>
                      ) : (
                        <span className="text-gray-400 italic">None</span>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      <span className="px-2 py-1 text-xs font-semibold rounded-full bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400">
                        Active
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showForm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleSubmit}
            className="bg-white dark:bg-card rounded-xl p-6 max-w-lg w-full border border-gray-200 dark:border-border/40 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto"
          >
            <h3 className="text-lg font-bold text-gray-900 dark:text-white">
              Register New Vehicle
            </h3>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">
                  Bus Number *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. BUS-03"
                  value={formData.busNumber}
                  onChange={(e) =>
                    setFormData({ ...formData, busNumber: e.target.value })
                  }
                  className="w-full rounded-md border border-gray-300 dark:border-border/40 bg-transparent px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">
                  Registration Number *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. MH-12-AB-1234"
                  value={formData.registrationNumber}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      registrationNumber: e.target.value,
                    })
                  }
                  className="w-full rounded-md border border-gray-300 dark:border-border/40 bg-transparent px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">
                  Capacity *
                </label>
                <input
                  type="number"
                  required
                  value={formData.capacity}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      capacity: parseInt(e.target.value),
                    })
                  }
                  className="w-full rounded-md border border-gray-300 dark:border-border/40 bg-transparent px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">
                  Make
                </label>
                <input
                  type="text"
                  placeholder="Tata / Ashok Leyland"
                  value={formData.make}
                  onChange={(e) =>
                    setFormData({ ...formData, make: e.target.value })
                  }
                  className="w-full rounded-md border border-gray-300 dark:border-border/40 bg-transparent px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">
                  Model
                </label>
                <input
                  type="text"
                  placeholder="Starbus"
                  value={formData.model}
                  onChange={(e) =>
                    setFormData({ ...formData, model: e.target.value })
                  }
                  className="w-full rounded-md border border-gray-300 dark:border-border/40 bg-transparent px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                />
              </div>
            </div>

            <div className="rounded-xl border border-indigo-500/20 bg-indigo-500/10 p-3.5 flex items-start gap-2.5 text-xs text-indigo-300">
              <Users className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold text-white">Driver Management:</span>
                <p className="text-[11px] text-indigo-200/80 mt-0.5 leading-relaxed">
                  Bus drivers with PWA login credentials are created and assigned to vehicles under the <strong>Drivers &amp; Accounts</strong> tab.
                </p>
              </div>
            </div>

            <div className="border-t border-gray-100 dark:border-border/40 pt-4 space-y-4">
              <h4 className="font-semibold text-sm text-primary">
                Conductor Details (Optional)
              </h4>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">
                    Conductor Name
                  </label>
                  <input
                    type="text"
                    value={formData.conductorName}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        conductorName: e.target.value,
                      })
                    }
                    className="w-full rounded-md border border-gray-300 dark:border-border/40 bg-transparent px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">
                    Conductor Mobile
                  </label>
                  <input
                    type="text"
                    value={formData.conductorMobile}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        conductorMobile: e.target.value,
                      })
                    }
                    className="w-full rounded-md border border-gray-300 dark:border-border/40 bg-transparent px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100 dark:border-border/40">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="bg-gray-100 hover:bg-gray-200 dark:bg-muted/60 text-gray-700 dark:text-gray-300 px-4 py-2 rounded-lg text-sm font-semibold transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="bg-[#D97706] dark:bg-[#FF9F0A] hover:opacity-90 text-white dark:text-black px-4 py-2 rounded-xl text-sm font-bold min-h-[44px] transition disabled:opacity-60 flex items-center gap-1 shadow-xs"
              >
                {isPending && (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                )}
                Save Vehicle
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
