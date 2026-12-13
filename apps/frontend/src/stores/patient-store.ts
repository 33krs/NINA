import { create } from 'zustand';

/**
 * The patient whose record is open. Only the id lives here: the patient's
 * data is server state and lives in React Query.
 */
export interface PatientState {
  activePatientId: string | null;
  selectPatient: (id: string) => void;
  clearPatient: () => void;
}

export const usePatientStore = create<PatientState>()((set) => ({
  activePatientId: null,
  selectPatient: (id) => set({ activePatientId: id }),
  clearPatient: () => set({ activePatientId: null }),
}));
