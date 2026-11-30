"use client";

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { Button } from "@/components/ui";
import { brandStyle } from "@/lib/brand";
import { encodeCanvas } from "@/lib/image";

// Encuadre del logo antes de subirlo, con la forma del estilo de la página
// pública: el clásico lo muestra en un círculo (como la foto de perfil de
// Instagram) y la Vitrina, cuadrado de borde a borde arriba, así que aquí se
// ve ese círculo o el cuadrado entero. Se arrastra la imagen para moverla y se
// cambia su tamaño con la barra (o pellizcando en el celular). Al guardar se
// recorta en el navegador: lo que se sube es justo lo que se vio. En el
// clásico, un cuadrado de OUTPUT px. En la Vitrina, la parte del cuadrado que
// ocupa la imagen, con OUTPUT px en su lado largo: un logo apaisado que entra
// entero se sube con su proporción y en la página queda pegado arriba, sin
// franjas vacías (por eso ahí el encuadre parte con la imagen entera). Panel
// propio (<dialog>, desde abajo en el celular), como el ColorPicker

const OUTPUT = 512; // px del lado (el largo, en la Vitrina): el logo se muestra a 64 px, hasta 3x en pantallas densas (la Vitrina lo agranda a todo el ancho)

// "circle": estilo clásico; "square": la Vitrina
export type LogoShape = "circle" | "square";
const MAX_ZOOM = 4;
const KEY_STEP = 0.02; // fracción del círculo que mueve cada flecha

// Tamaño 1 = la imagen cubre el cuadrado (su lado corto mide lo que el
// círculo); menos que 1 la achica hasta que entra entera. x e y: cuánto se
// corrió su centro, en fracciones del lado del cuadrado
type Frame = { zoom: number; x: number; y: number };
type Loaded = { bitmap: ImageBitmap; url: string; wf: number; hf: number };

const clampTo = (n: number, min: number, max: number) =>
  Math.min(max, Math.max(min, n));

// Mínimo: la imagen entra entera en el cuadrado
const minZoom = ({ wf, hf }: Loaded) => 1 / Math.max(wf, hf);

// Nunca queda un borde vacío si la imagen cubre, ni se sale si es más chica
function clampFrame(f: Frame, img: Loaded): Frame {
  const zoom = clampTo(f.zoom, minZoom(img), MAX_ZOOM);
  const lx = Math.abs(img.wf * zoom - 1) / 2;
  const ly = Math.abs(img.hf * zoom - 1) / 2;
  return { zoom, x: clampTo(f.x, -lx, lx), y: clampTo(f.y, -ly, ly) };
}

// Posición en porcentajes del cuadrado: sirve igual para el editor grande y
// para la vista previa de 64 px
function placement({ zoom, x, y }: Frame, { wf, hf }: Loaded) {
  const w = wf * zoom;
  const h = hf * zoom;
  return { left: 0.5 + x - w / 2, top: 0.5 + y - h / 2, w, h };
}

// Rectángulo, en fracciones del cuadrado, que se sube: el cuadrado entero, o
// en la Vitrina solo la parte que ocupa la imagen (sin el espacio vacío que
// queda arriba y abajo, o a los lados, si la imagen no lo cubre)
type Box = { x: number; y: number; w: number; h: number };
const WHOLE: Box = { x: 0, y: 0, w: 1, h: 1 };

function keptBox(f: Frame, img: Loaded, square: boolean): Box {
  if (!square) return WHOLE;
  const p = placement(f, img);
  const x = Math.max(0, p.left);
  const y = Math.max(0, p.top);
  return {
    x,
    y,
    w: Math.min(1, p.left + p.w) - x,
    h: Math.min(1, p.top + p.h) - y,
  };
}

// Posición de la imagen en porcentajes de `box` (el cuadrado, o lo que se
// sube, para la vista previa de la Vitrina)
function placeStyle(f: Frame, img: Loaded, box: Box = WHOLE): CSSProperties {
  const p = placement(f, img);
  return {
    left: `${((p.left - box.x) / box.w) * 100}%`,
    top: `${((p.top - box.y) / box.h) * 100}%`,
    width: `${(p.w / box.w) * 100}%`,
    height: `${(p.h / box.h) * 100}%`,
  };
}

const boxStyle = (b: Box): CSSProperties => ({
  left: `${b.x * 100}%`,
  top: `${b.y * 100}%`,
  width: `${b.w * 100}%`,
  height: `${b.h * 100}%`,
});

function Framed({
  img,
  frame,
  box,
}: {
  img: Loaded;
  frame: Frame;
  box?: Box;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- imagen local (blob:) mientras se encuadra
    <img
      src={img.url}
      alt=""
      draggable={false}
      style={placeStyle(frame, img, box)}
      className="pointer-events-none absolute max-w-none select-none"
    />
  );
}

export function LogoCropper({
  file,
  businessName,
  brandColor,
  shape = "circle",
  onCancel,
  onSave,
  onError,
}: {
  file: File;
  businessName: string;
  brandColor: string | null; // el de la página pública (null: el de Reservahoy)
  shape?: LogoShape;
  onCancel: () => void;
  onSave: (logo: Blob) => void;
  onError: (message: string) => void;
}) {
  const square = shape === "square";
  const startWhole = useRef(square);
  const dialog = useRef<HTMLDialogElement | null>(null);
  const area = useRef<HTMLDivElement | null>(null);
  const [img, setImg] = useState<Loaded | null>(null);
  const [frame, setFrame] = useState<Frame>({ zoom: 1, x: 0, y: 0 });
  const [saving, setSaving] = useState(false);
  // Dedos (o el mouse) sobre la imagen: uno la mueve, dos la agrandan
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  // Sin depender de que quien lo usa pase siempre la misma función: si no,
  // cada render volvería a leer la imagen
  const reportError = useRef(onError);
  useEffect(() => {
    reportError.current = onError;
  }, [onError]);

  useEffect(() => {
    let cancelled = false;
    let loaded: ImageBitmap | null = null;
    const url = URL.createObjectURL(file);
    createImageBitmap(file).then(
      (bitmap) => {
        loaded = bitmap;
        if (cancelled) return bitmap.close();
        const side = Math.min(bitmap.width, bitmap.height);
        const loadedImg = { bitmap, url, wf: bitmap.width / side, hf: bitmap.height / side };
        setImg(loadedImg);
        // En la Vitrina parte entera: un logo apaisado se ve completo y sin
        // franjas vacías; en el clásico, cubriendo el círculo
        if (startWhole.current)
          setFrame({ zoom: minZoom(loadedImg), x: 0, y: 0 });
      },
      () => {
        if (!cancelled)
          reportError.current(
            "No se pudo leer la imagen. Prueba con una foto JPG o PNG",
          );
      },
    );
    return () => {
      cancelled = true;
      URL.revokeObjectURL(url);
      loaded?.close();
    };
  }, [file]);

  const update = (next: (f: Frame) => Frame) =>
    img && setFrame((f) => clampFrame(next(f), img));

  function close() {
    dialog.current?.close();
    onCancel();
  }

  async function save() {
    if (!img) return;
    setSaving(true);
    try {
      const box = keptBox(frame, img, square);
      // px por unidad del cuadrado: el lado largo de lo que se sube mide OUTPUT
      const scale = OUTPUT / Math.max(box.w, box.h);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(box.w * scale));
      canvas.height = Math.max(1, Math.round(box.h * scale));
      const p = placement(frame, img);
      canvas
        .getContext("2d")!
        .drawImage(
          img.bitmap,
          (p.left - box.x) * scale,
          (p.top - box.y) * scale,
          p.w * scale,
          p.h * scale,
        );
      // PNG si no hay WebP: el logo puede tener fondo transparente
      onSave(await encodeCanvas(canvas, "image/png"));
    } catch (e) {
      setSaving(false);
      onError(e instanceof Error ? e.message : "No se pudo procesar la imagen");
    }
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const map = pointers.current;
    const prev = map.get(e.pointerId);
    if (!prev || !area.current) return;
    const side = area.current.getBoundingClientRect().width;
    const before = [...map.values()];
    map.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (before.length === 1) {
      const [dx, dy] = [(e.clientX - prev.x) / side, (e.clientY - prev.y) / side];
      update((f) => ({ ...f, x: f.x + dx, y: f.y + dy }));
    } else if (before.length === 2) {
      const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
        Math.hypot(a.x - b.x, a.y - b.y);
      const [a, b] = [...map.values()];
      const ratio = dist(a, b) / Math.max(1, dist(before[0], before[1]));
      update((f) => ({ ...f, zoom: f.zoom * ratio }));
    }
  }

  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    pointers.current.delete(e.pointerId);
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-KEY_STEP, 0],
      ArrowRight: [KEY_STEP, 0],
      ArrowUp: [0, -KEY_STEP],
      ArrowDown: [0, KEY_STEP],
    };
    const move = moves[e.key];
    if (!move) return;
    e.preventDefault();
    update((f) => ({ ...f, x: f.x + move[0], y: f.y + move[1] }));
  }

  // Lo que se sube (en la Vitrina, sin el espacio que la imagen no cubre)
  const kept = img ? keptBox(frame, img, square) : WHOLE;

  return (
    <dialog
      ref={(el) => {
        dialog.current = el;
        if (el && !el.open) el.showModal();
      }}
      // Esc. Tocar fuera no lo cierra: al arrastrar la imagen se suelta a
      // veces fuera del panel y se perdería el encuadre
      onClose={onCancel}
      aria-label="Ajustar logo"
      className="m-0 mt-auto w-full max-w-none rounded-t-sheet bg-white p-0 shadow-float text-gray-900 backdrop:bg-black/40 sm:m-auto sm:max-w-2xl sm:rounded-sheet"
    >
      <div className="flex flex-col gap-4 px-4 pt-4 pb-[max(1rem,var(--safe-bottom-max))]">
        <div>
          {/* Al abrir, el foco va al título y no al encuadre, que si no se
              ve marcado antes de tocarlo */}
          <h2
            tabIndex={-1}
            autoFocus
            className="text-sm font-medium text-gray-900 outline-none"
          >
            Ajustar logo
          </h2>
          <p className="mt-0.5 text-xs text-gray-500">
            {square
              ? "Tus clientes lo verán de borde a borde arriba de tu página. Si sobra espacio arriba y abajo, o a los lados, no se incluye."
              : "Tus clientes lo verán dentro del círculo."}{" "}
            Arrastra la imagen para moverla y cambia su tamaño con la barra.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-[min(16rem,calc(100dvh-13rem))_minmax(0,1fr)] sm:items-center">
          {/* El cuadrado se achica con pantallas bajas (celular de lado) */}
          <div
            ref={area}
            role="group"
            tabIndex={0}
            aria-label="Encuadre del logo. Arrastra o usa las flechas para moverlo"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onKeyDown={onKeyDown}
            className={`relative mx-auto aspect-square w-[min(16rem,100%,calc(100dvh-13rem))] sm:w-full cursor-grab touch-none overflow-hidden bg-white outline-offset-2 select-none active:cursor-grabbing ${square ? "" : "rounded-control"}`}
          >
            {img && <Framed img={img} frame={frame} />}
            {/* Lo que se oscurece no se verá: fuera del círculo en el
                clásico; en la Vitrina, el espacio del cuadrado que la imagen
                no cubre (lo marcado es lo que se sube) */}
            <div
              aria-hidden
              data-crop-shape={shape}
              style={square ? boxStyle(kept) : undefined}
              className={`pointer-events-none absolute shadow-[0_0_0_100vmax_rgb(12_11_27/0.55)] ring-2 ring-white ${
                square ? "" : "inset-0 rounded-full"
              }`}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-4 sm:gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-gray-700">Tamaño</span>
              <input
                type="range"
                min={img ? minZoom(img) : 1}
                max={MAX_ZOOM}
                step="any"
                value={frame.zoom}
                disabled={!img}
                onChange={(e) => {
                  const zoom = Number(e.target.value);
                  update((f) => ({ ...f, zoom }));
                }}
                className="h-10 w-full cursor-pointer accent-accent"
              />
            </label>
            <div>
              <span className="text-xs font-medium text-gray-700">
                Así se verá en tu página
              </span>
              {square ? (
                // La Vitrina en chico: el logo a todo el ancho y el nombre
                // centrado debajo, sobre el fondo teñido con el color
                <div
                  style={brandStyle(brandColor)}
                  data-public-style="showcase"
                  className="mt-1 w-40 max-w-full overflow-hidden rounded-[14px] border border-line"
                >
                  {/* Con la proporción de lo que se sube */}
                  <div
                    className="relative aspect-square overflow-hidden bg-white"
                    style={{ aspectRatio: `${kept.w} / ${kept.h}` }}
                  >
                    {img && <Framed img={img} frame={frame} box={kept} />}
                  </div>
                  <p className="truncate px-2 py-2 text-center text-lg leading-tight font-bold tracking-[-0.02em] [font-stretch:75%]">
                    {businessName}
                  </p>
                </div>
              ) : (
                <div
                  style={brandStyle(brandColor)}
                  className="mt-1 flex min-w-0 items-center gap-3 rounded-card bg-brand p-3 text-brand-fg sm:py-2"
                >
                  <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-full bg-white ring-1 ring-black/10">
                    {img && <Framed img={img} frame={frame} />}
                  </div>
                  <span className="min-w-0 truncate text-lg font-semibold tracking-tight">
                    {businessName}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={close}
            className="h-10"
          >
            Cancelar
          </Button>
          <Button
            type="button"
            onClick={save}
            disabled={!img || saving}
            className="h-10"
          >
            {saving ? "Guardando..." : "Guardar logo"}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
