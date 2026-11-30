"use client";

import { useSyncExternalStore } from "react";
import { Button, Card } from "@/components/ui";
import {
  getInstallSnapshot,
  installPlatform,
  isStandalone,
  promptInstall,
  subscribeInstall,
  type InstallPlatform,
} from "@/lib/install";

// "Instalar la app" en Ajustes (dueño y profesional): qué se muestra en cada
// navegador está en lib/install.ts. Nunca una ventana que aparece sola: solo
// esta tarjeta, que no se muestra si ya está instalada o no hay cómo instalarla

type Device = { platform: InstallPlatform; standalone: boolean };

// Lo que dice el navegador no cambia mientras la página está abierta. En el
// servidor no se sabe: no se muestra nada
let device: Device | null = null;
const noSubscribe = () => () => {};
function useDevice() {
  return useSyncExternalStore(
    noSubscribe,
    () =>
      (device ??= {
        platform: installPlatform(navigator.userAgent, navigator.maxTouchPoints),
        standalone: isStandalone(),
      }),
    () => null,
  );
}

const INTRO =
  "Abre tu agenda desde su propio ícono, a pantalla completa, sin buscar la página en el navegador.";

function Steps({ children }: { children: React.ReactNode }) {
  return (
    <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-gray-700">
      {children}
    </ol>
  );
}

export function InstallAppCard() {
  const device = useDevice();
  const { prompt, installed } = useSyncExternalStore(
    subscribeInstall,
    getInstallSnapshot,
    getInstallSnapshot,
  );

  if (!device || device.standalone) return null;

  let body: React.ReactNode;
  if (installed) {
    body = (
      <p role="status" className="text-sm text-gray-700">
        Listo: la encuentras con el nombre <strong>Reservahoy</strong>.
      </p>
    );
  } else if (prompt) {
    body = (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-60 text-sm text-gray-600">{INTRO}</p>
        <Button onClick={promptInstall} className="h-10 sm:h-auto">
          Instalar
        </Button>
      </div>
    );
  } else if (device.platform === "ios") {
    // iOS 26 deja Compartir dentro del botón de los tres puntos en Safari; en
    // Chrome está en la barra de direcciones. El nombre de la opción cambia
    // según la versión. Los puntos van en palabras: el símbolo en negrita se
    // veía como una raya
    body = (
      <>
        <p className="text-sm text-gray-600">{INTRO}</p>
        <Steps>
          <li>
            Toca <strong>Compartir</strong> (el cuadrado con una flecha hacia
            arriba; en Safari puede estar dentro del botón de los tres
            puntos).
          </li>
          <li>
            Elige <strong>Agregar a inicio</strong> o{" "}
            <strong>Agregar a pantalla de inicio</strong> (puede que tengas que
            bajar en la lista).
          </li>
          <li>
            Si aparece <strong>Abrir como app web</strong>, déjalo activado y
            toca <strong>Agregar</strong>.
          </li>
        </Steps>
        <p className="mt-3 text-sm text-gray-600">
          La app no comparte la sesión con el navegador: la primera vez que la
          abras, vuelve a iniciar sesión.
        </p>
      </>
    );
  } else if (device.platform === "android") {
    body = (
      <>
        <p className="text-sm text-gray-600">{INTRO}</p>
        <Steps>
          <li>
            Abre el menú del navegador (en Chrome, los tres puntos de arriba
            a la derecha).
          </li>
          <li>
            Elige <strong>Instalar app</strong> o{" "}
            <strong>Agregar a la pantalla principal</strong>.
          </li>
        </Steps>
      </>
    );
  } else {
    return null;
  }

  return (
    <section aria-labelledby="install-app">
      <h2
        id="install-app"
        className="mb-2 mt-6 text-sm font-medium text-gray-900"
      >
        Instalar la app
      </h2>
      <Card>{body}</Card>
    </section>
  );
}
