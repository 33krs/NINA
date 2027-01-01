import { NinaLogo } from './app/nina-mark';

export default function Home() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center p-6 text-center">
      <h1 className="flex flex-col items-center gap-3 text-5xl">
        <NinaLogo />
        <span className="text-xl font-semibold">
          Sistema de Información en Salud
        </span>
      </h1>
    </main>
  );
}
