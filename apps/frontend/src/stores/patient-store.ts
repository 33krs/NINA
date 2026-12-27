import { create } from 'zustand';
import {
  createJSONStorage,
  persist,
  type StateStorage,
} from 'zustand/middleware';

/**
 * The patient whose record is open. Only the id lives here: the patient's
 * data is server state and lives in React Query.
 */
export interface PatientState {
  activePatientId: string | null;
  selectPatient: (id: string) => void;
  clearPatient: () => void;
}

/** Null when the storage is missing, blocked or full. */
function attempt<T>(use: (storage: globalThis.Storage) => T): T | null {
  try {
    return use(globalThis.sessionStorage);
  } catch {
    return null;
  }
}

/** Without a usable storage the selection lasts until the next page load. */
const tabStorage: StateStorage = {
  getItem: (name) => attempt((storage) => storage.getItem(name)),
  setItem: (name, value) => attempt((storage) => storage.setItem(name, value)),
  removeItem: (name) => attempt((storage) => storage.removeItem(name)),
};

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
      storage: createJSONStorage(() => tabStorage),
      partialize: ({ activePatientId }) => ({ activePatientId }),
    },
  ),
);
