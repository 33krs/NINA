import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/**
 * The patient whose record is open. Only the id lives here: the patient's
 * data is server state and lives in React Query.
 */
export interface PatientState {
  activePatientId: string | null;
  selectPatient: (id: string) => void;
  clearPatient: () => void;
}

/**
 * Kept in the tab's session storage, since going to another page of the app is
 * a full page load. Signing in or out clears it.
 */
export const usePatientStore = create<PatientState>()(
  persist(
    (set) => ({
      activePatientId: null,
      selectPatient: (id) => set({ activePatientId: id }),
      clearPatient: () => set({ activePatientId: null }),
    }),
    {
      name: 'nina-active-patient',
      storage: createJSONStorage(() => globalThis.sessionStorage),
      partialize: ({ activePatientId }) => ({ activePatientId }),
    },
  ),
);
