/* global HTMLFormElement, HTMLInputElement, FormData */
'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  isValidAdministrationDate,
  isValidVaccineCode,
  parseSimulatedImmunizations,
  parseSimulatedPatients,
  type SimulatedImmunization,
  type SimulatedPatient,
} from '../../lib/simulation-data';
import {
  LoginRateLimitedError,
  LoginRejectedError,
  SESSION_PATH,
  SessionRequiredError,
  SimulationSessionClient,
} from '../../lib/simulation-session';
import styles from './practice.module.css';

type Phase =
  | 'loading'
  | 'signed-out'
  | 'login'
  | 'ready'
  | 'unavailable'
  | 'logout-unconfirmed';

export function PracticeApp() {
  const client = useRef<SimulationSessionClient | null>(null);
  const generation = useRef(0);
  const recordGeneration = useRef(0);
  const [phase, setPhase] = useState<Phase>('loading');
  const [patients, setPatients] = useState<SimulatedPatient[]>([]);
  const [patientId, setPatientId] = useState('');
  const [records, setRecords] = useState<SimulatedImmunization[]>([]);
  const [message, setMessage] = useState('');
  const [recordMessage, setRecordMessage] = useState('');
  const [busy, setBusy] = useState(false);

  function clearData() {
    recordGeneration.current++;
    setPatients([]);
    setPatientId('');
    setRecords([]);
    setRecordMessage('');
  }

  async function loadPatients(
    instance: SimulationSessionClient,
    current: number,
  ) {
    try {
      const response = await instance.request(SESSION_PATH.PATIENTS, {});
      if (!response.ok) throw new Error();
      const data = parseSimulatedPatients(await response.json());
      if (generation.current !== current) return;
      setPatients(data);
      setMessage('');
      setPhase('ready');
    } catch (error) {
      if (generation.current !== current) return;
      clearData();
      if (error instanceof SessionRequiredError) {
        setPhase('signed-out');
        setMessage('');
      } else {
        setPhase('unavailable');
        setMessage(
          'No se pudo comprobar la sesión o cargar los pacientes simulados. Revisa la conexión y vuelve a intentarlo.',
        );
      }
    }
  }

  useEffect(() => {
    const current = ++generation.current;
    const instance = new SimulationSessionClient(
      globalThis.fetch.bind(globalThis),
      globalThis.navigator.locks ?? null,
    );
    client.current = instance;
    void loadPatients(instance, current);
    return () => {
      generation.current++;
      recordGeneration.current++;
    };
  }, []);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const username = String(data.get('username') ?? '');
    const password = String(data.get('password') ?? '');
    const passwordInput = form.elements.namedItem('password');
    if (passwordInput instanceof HTMLInputElement) passwordInput.value = '';
    if (!client.current || !username || !password) return;
    const current = ++generation.current;
    setBusy(true);
    setMessage('');
    try {
      await client.current.login(username, password);
      if (generation.current === current)
        await loadPatients(client.current, current);
    } catch (error) {
      if (generation.current !== current) return;
      setMessage(
        error instanceof LoginRejectedError
          ? 'Usuario o contraseña incorrectos.'
          : error instanceof LoginRateLimitedError
            ? 'Demasiados intentos. Espera antes de volver a intentarlo.'
            : 'No se pudo iniciar sesión. Revisa la conexión.',
      );
    } finally {
      if (generation.current === current) setBusy(false);
    }
  }

  async function loadRecords(id: string, current: number) {
    const request = ++recordGeneration.current;
    setRecords([]);
    setRecordMessage('Cargando registros…');
    try {
      if (!client.current) throw new Error();
      const response = await client.current.request(SESSION_PATH.RECORDS, {
        patientId: id,
      });
      if (!response.ok) throw new Error();
      const data = parseSimulatedImmunizations(await response.json(), id);
      if (
        generation.current !== current ||
        recordGeneration.current !== request
      )
        return;
      setRecords(data);
      setRecordMessage(
        data.length ? '' : 'No hay registros simulados para este paciente.',
      );
    } catch (error) {
      if (
        generation.current !== current ||
        recordGeneration.current !== request
      )
        return;
      if (error instanceof SessionRequiredError) {
        clearData();
        setPhase('signed-out');
      } else {
        setRecordMessage(
          'No se pudieron cargar los registros o contienen datos inválidos. Pide ayuda al instructor; la consulta no modificó los registros.',
        );
      }
    }
  }

  function selectPatient(id: string) {
    setPatientId(id);
    setMessage('');
    setRecords([]);
    recordGeneration.current++;
    if (id) void loadRecords(id, generation.current);
    else setRecordMessage('');
  }

  async function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const vaccineCode = String(data.get('vaccineCode') ?? '');
    const dateAdministered = String(data.get('dateAdministered') ?? '');
    if (
      !client.current ||
      !patientId ||
      !isValidVaccineCode(vaccineCode) ||
      !isValidAdministrationDate(dateAdministered)
    ) {
      setMessage('Introduce un código de vacuna y una fecha válidos.');
      return;
    }
    const current = generation.current;
    const id = patientId;
    setBusy(true);
    setMessage('');
    try {
      const response = await client.current.request(SESSION_PATH.REGISTER, {
        patientId: id,
        vaccineCode,
        dateAdministered,
      });
      if (response.status !== 204) throw new Error();
      if (generation.current !== current) return;
      form.reset();
      setMessage('Registro guardado.');
      await loadRecords(id, current);
    } catch (error) {
      if (generation.current !== current) return;
      if (error instanceof SessionRequiredError) {
        clearData();
        setPhase('signed-out');
      } else {
        setMessage(
          'No se pudo confirmar el registro. Revisa los registros antes de volver a intentarlo.',
        );
        await loadRecords(id, current);
      }
    } finally {
      if (generation.current === current) setBusy(false);
    }
  }

  async function logout() {
    const instance = client.current;
    const current = ++generation.current;
    clearData();
    setBusy(true);
    setPhase('loading');
    setMessage('');
    try {
      if (!instance) throw new Error();
      await instance.logout();
      if (generation.current === current) setPhase('signed-out');
    } catch {
      if (generation.current === current) {
        setPhase('logout-unconfirmed');
        setMessage(
          'No se pudo confirmar el cierre de sesión. No se muestran datos de pacientes.',
        );
      }
    } finally {
      if (generation.current === current) setBusy(false);
    }
  }

  return (
    <main className={styles.main}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>NINA · ENTORNO DE PRÁCTICA</p>
          <h1>Vacunación simulada</h1>
        </div>
        {phase === 'ready' && (
          <button type="button" onClick={() => void logout()} disabled={busy}>
            Cerrar sesión
          </button>
        )}
      </header>
      <p className={styles.banner}>
        <strong>Simulación.</strong> No es un registro oficial.
      </p>
      {message && (
        <p role="status" className={styles.notice}>
          {message}
        </p>
      )}
      {phase === 'loading' && <p role="status">Comprobando la sesión…</p>}
      {phase === 'signed-out' && (
        <section className={styles.card}>
          <p>Inicia sesión para acceder a la práctica.</p>
          <button type="button" onClick={() => setPhase('login')}>
            Iniciar sesión
          </button>
        </section>
      )}
      {phase === 'unavailable' && (
        <section className={styles.card}>
          <button
            type="button"
            onClick={() => {
              if (client.current) {
                const current = ++generation.current;
                setPhase('loading');
                void loadPatients(client.current, current);
              }
            }}
          >
            Reintentar
          </button>
        </section>
      )}
      {phase === 'logout-unconfirmed' && (
        <section className={styles.card}>
          <button type="button" disabled={busy} onClick={() => void logout()}>
            Reintentar cierre de sesión
          </button>
        </section>
      )}
      {phase === 'login' && (
        <form className={styles.card} onSubmit={(event) => void login(event)}>
          <h2>Iniciar sesión</h2>
          <label>
            Usuario
            <input name="username" autoComplete="username" required />
          </label>
          <label>
            Contraseña
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              required
            />
          </label>
          <button type="submit" disabled={busy}>
            Ingresar
          </button>
        </form>
      )}
      {phase === 'ready' && (
        <>
          <section className={styles.card}>
            <h2>Paciente simulado</h2>
            {patients.length === 0 ? (
              <p>
                No hay pacientes simulados disponibles. Pide ayuda al
                instructor.
              </p>
            ) : (
              <label>
                Selecciona un paciente
                <select
                  name="patientId"
                  value={patientId}
                  onChange={(event) => selectPatient(event.target.value)}
                  disabled={busy}
                >
                  <option value="">Seleccionar…</option>
                  {patients.map((patient) => (
                    <option key={patient.id} value={patient.id}>
                      {patient.firstName} {patient.lastName}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </section>
          {patientId && (
            <div className={styles.grid}>
              <form
                className={styles.card}
                onSubmit={(event) => void register(event)}
              >
                <h2>Registrar vacuna simulada</h2>
                <label>
                  Código de vacuna
                  <input name="vaccineCode" maxLength={120} required />
                </label>
                <label>
                  Fecha de administración
                  <input name="dateAdministered" type="date" required />
                </label>
                <button type="submit" disabled={busy}>
                  Guardar registro
                </button>
              </form>
              <section className={styles.card}>
                <h2>Registros simulados</h2>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void loadRecords(patientId, generation.current)
                  }
                >
                  Actualizar registros
                </button>
                <p role="status">{recordMessage}</p>
                <ul>
                  {records.map((record, index) => (
                    <li
                      key={`${record.vaccineCode}-${record.dateAdministered}-${index}`}
                    >
                      <strong>{record.vaccineCode}</strong> ·{' '}
                      {record.dateAdministered}
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          )}
        </>
      )}
    </main>
  );
}
