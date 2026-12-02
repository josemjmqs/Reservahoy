"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { Button, Card, Field, Input, Textarea } from "@/components/ui";
import { formatTotalRange } from "@/lib/format";
import { removeServiceImage, uploadServiceImage } from "@/lib/image";
import { PhotoPicker } from "@/components/PhotoPicker";
import { PriceInput } from "@/components/PriceInput";
import { CategoryInput } from "@/components/CategoryInput";
import { DurationInput } from "@/components/DurationInput";
import { ServiceThumb } from "@/components/ServiceThumb";
import { categoryPath, categoryTree, flattenTree } from "@/lib/services";
import { scrollFieldUp } from "@/lib/scroll-field";
import type { Service } from "@/lib/types";

const NO_CATEGORY = "Sin categoría";
// Iguales que en el backend (create-service.dto.ts)
const DESCRIPTION_MAX = 300;
const NAME_MAX = 80;
const CATEGORY_MAX = 40; // también cada subcategoría
const SUBCATEGORIES_MAX = 4;
const TOTAL_MAX = 43200; // 30 días, en minutos

const empty = {
  name: "",
  category: "",
  subcategories: [] as string[], // puede terminar en vacías: se cortan al guardar
  description: "",
  durationMin: "30", // texto, para que el campo pueda quedar vacío mientras se escribe
  totalMin: "",
  totalRange: false, // la duración total es un rango ("2 a 3 días")
  totalMaxMin: "",
  price: "",
};

type ServiceForm = typeof empty;

// Categoría y subcategorías hasta la primera vacía (lo que viene después de
// una vacía no se ve en el formulario)
function formPath(f: ServiceForm): string[] {
  const path: string[] = [];
  for (const name of [f.category, ...f.subcategories]) {
    if (!name.trim()) break;
    path.push(name.trim());
  }
  return path;
}

const fetchServices = () => api<Service[]>("/services");

// Máximo de la duración total en minutos, o null si no es un rango
function totalMax(f: ServiceForm): number | null {
  return f.totalRange && f.totalMin !== "" && f.totalMaxMin !== ""
    ? Number(f.totalMaxMin)
    : null;
}

// Campos de un servicio, iguales al crear y al editar
function ServiceFields({
  value,
  onChange,
  paths,
  editing = false,
}: {
  value: ServiceForm;
  onChange: (value: ServiceForm) => void;
  paths: string[][]; // categoría y subcategorías de los servicios existentes
  editing?: boolean;
}) {
  const set = (patch: Partial<ServiceForm>) => onChange({ ...value, ...patch });
  const range = value.totalRange && value.totalMin !== "";
  // Sugerencias de un nivel: las que ya existen dentro de `parent`
  const optionsIn = (parent: string[]) => [
    ...new Set(
      paths
        .filter(
          (p) => p.length > parent.length && parent.every((n, i) => p[i] === n),
        )
        .map((p) => p[parent.length]),
    ),
  ];
  // Cada subcategoría aparece cuando se escribió la anterior
  const path = [value.category, ...value.subcategories].map((n) => n.trim());
  const levels: number[] = [];
  for (let i = 0; i < SUBCATEGORIES_MAX && path[i]; i++) levels.push(i);
  const setSub = (i: number, name: string) => {
    const subcategories = [...value.subcategories];
    subcategories[i] = name;
    set({ subcategories });
  };
  return (
    // en el celular, el campo que se toca sube para no quedar bajo el teclado
    <div
      className="grid grid-cols-1 gap-3 sm:grid-cols-3"
      onFocus={scrollFieldUp}
    >
      <Field label="Nombre" className="sm:col-span-2">
        <Input
          value={value.name}
          onChange={(e) => {
            e.currentTarget.setCustomValidity("");
            set({ name: e.target.value });
          }}
          placeholder="Ej. Corte clásico"
          required
          maxLength={NAME_MAX}
          // al menos 2 caracteres sin contar espacios, como valida el backend
          pattern=".*\S.*\S.*"
          onInvalid={(e) =>
            e.currentTarget.setCustomValidity(
              e.currentTarget.validity.patternMismatch
                ? "El nombre debe tener al menos 2 caracteres"
                : "",
            )
          }
        />
      </Field>
      <Field
        label="Categoría"
        hint={`Utilízalo para agrupar servicios${editing ? ". Vacío = sin categoría" : ""}`}
      >
        <CategoryInput
          value={value.category}
          onChange={(category) => set({ category })}
          options={optionsIn([])}
          placeholder="Ej. Cortes de pelo"
          maxLength={CATEGORY_MAX}
        />
      </Field>
      {levels.length > 0 && (
        // en su propia fila: la de la categoría ya está llena
        <div className="grid grid-cols-1 gap-3 sm:col-span-3 sm:grid-cols-3">
          {levels.map((i) => (
            <Field
              key={i}
              label="Subcategoría"
              hint={`Opcional, dentro de ${path.slice(0, i + 1).join(" › ")}`}
            >
              <CategoryInput
                value={value.subcategories[i] ?? ""}
                onChange={(name) => setSub(i, name)}
                options={optionsIn(path.slice(0, i + 1))}
                placeholder={i === 0 ? "Ej. Hombre" : undefined}
                maxLength={CATEGORY_MAX}
              />
            </Field>
          ))}
        </div>
      )}
      <Field label="Tiempo de atención (min)" hint="Bloquea la agenda">
        <Input
          type="number"
          min={5}
          max={480}
          value={value.durationMin}
          onChange={(e) => set({ durationMin: e.target.value })}
          required
        />
      </Field>
      {/* el rango va fuera del <label> de la duración: cada campo con el suyo */}
      <div className="flex min-w-0 flex-col gap-2">
        <Field
          label={
            range ? "Duración total, desde" : "Duración total del servicio"
          }
          hint="Opcional, solo necesario si el servicio tiene una duración mayor al tiempo de atención"
        >
          <DurationInput
            value={value.totalMin}
            onChange={(totalMin) => set({ totalMin })}
            // no menor que el tiempo de atención (lo revisa también el backend)
            minMinutes={Math.max(5, Number(value.durationMin) || 5)}
            maxMinutes={TOTAL_MAX}
          />
        </Field>
        {value.totalMin !== "" && (
          <label className="flex w-fit cursor-pointer items-center gap-2 text-sm font-medium text-gray-700">
            <input
              type="checkbox"
              checked={value.totalRange}
              onChange={(e) => set({ totalRange: e.target.checked })}
              className="h-4 w-4 rounded border-gray-300 accent-indigo-600"
            />
            Es un rango (ej. 2 a 3 días)
          </label>
        )}
        {range && (
          <Field label="Hasta">
            <DurationInput
              value={value.totalMaxMin}
              onChange={(totalMaxMin) => set({ totalMaxMin })}
              // mayor que el mínimo (lo revisa también el backend)
              minMinutes={Number(value.totalMin) + 1}
              maxMinutes={TOTAL_MAX}
              unitLabel="Unidad del máximo"
              required
            />
          </Field>
        )}
      </div>
      <Field label="Precio (CLP)" hint="Opcional">
        <PriceInput value={value.price} onChange={(price) => set({ price })} />
      </Field>
      <Field
        label="Información adicional"
        hint={`Opcional. Indica en qué consiste el servicio · ${value.description.length}/${DESCRIPTION_MAX}`}
        className="sm:col-span-3"
      >
        <Textarea
          value={value.description}
          onChange={(e) => set({ description: e.target.value })}
          maxLength={DESCRIPTION_MAX}
          rows={2}
          // crece con el texto para que se vea completo (sin field-sizing,
          // como en Firefox, queda de 2 líneas con desplazamiento)
          className="min-h-[3.75rem] field-sizing-content"
        />
      </Field>
    </div>
  );
}

export default function ServicesPage() {
  const [services, setServices] = useState<Service[]>([]);
  const [form, setForm] = useState(empty);
  // El formulario de servicio nuevo abre con un botón: cerrado, la lista queda
  // arriba (en el celular el formulario ocupa más de una pantalla)
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [edit, setEdit] = useState<ServiceForm>(empty);
  const [error, setError] = useState("");
  // foto elegida para el servicio nuevo; se sube después de crearlo
  const [newPhoto, setNewPhoto] = useState<{
    file: File;
    preview: string;
  } | null>(null);
  const [photoBusyId, setPhotoBusyId] = useState<string | null>(null);
  // categoría que se está renombrando: su camino y los nombres nuevos de cada nivel
  const [renaming, setRenaming] = useState<{
    path: string[];
    names: string[];
  } | null>(null);

  const load = useCallback(async () => {
    setServices(await fetchServices());
  }, []);

  useEffect(() => {
    fetchServices()
      .then(setServices)
      .catch((e) => setError(e.message));
  }, []);

  const paths = useMemo(() => services.map(categoryPath), [services]);

  function pickNewPhoto(file: File) {
    if (newPhoto) URL.revokeObjectURL(newPhoto.preview);
    setNewPhoto({ file, preview: URL.createObjectURL(file) });
  }

  function clearNewPhoto() {
    if (newPhoto) URL.revokeObjectURL(newPhoto.preview);
    setNewPhoto(null);
  }

  function closeNew() {
    setAdding(false);
    setForm(empty);
    clearNewPhoto();
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    let created: Service;
    const [category, ...subcategories] = formPath(form);
    try {
      created = await api<Service>("/services", {
        method: "POST",
        body: JSON.stringify({
          name: form.name,
          durationMin: Number(form.durationMin),
          ...(category && { category }),
          ...(subcategories.length > 0 && { subcategories }),
          ...(form.description.trim() !== "" && {
            description: form.description,
          }),
          ...(form.totalMin !== "" && { totalMin: Number(form.totalMin) }),
          ...(totalMax(form) !== null && { totalMaxMin: totalMax(form) }),
          ...(form.price !== "" && { price: Number(form.price) }),
        }),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error inesperado");
      return;
    }
    setForm(empty);
    setAdding(false);
    if (newPhoto) {
      try {
        await uploadServiceImage(created.id, newPhoto.file);
      } catch (err) {
        const reason = err instanceof Error ? err.message : "Error inesperado";
        setError(
          `El servicio se creó, pero la foto no se pudo subir: ${reason}`,
        );
      }
      clearNewPhoto();
    }
    await load();
  }

  async function changePhoto(id: string, file: File | null) {
    setError("");
    setPhotoBusyId(id);
    try {
      if (file) await uploadServiceImage(id, file);
      else await removeServiceImage(id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error inesperado");
    } finally {
      setPhotoBusyId(null);
    }
  }

  function startEdit(s: Service) {
    setError("");
    setRenaming(null);
    setEditingId(s.id);
    setEdit({
      name: s.name,
      category: s.category ?? "",
      subcategories: s.subcategories ?? [],
      description: s.description ?? "",
      durationMin: String(s.durationMin),
      totalMin: s.totalMin === null ? "" : String(s.totalMin),
      totalRange: Boolean(s.totalMaxMin),
      totalMaxMin: s.totalMaxMin ? String(s.totalMaxMin) : "",
      price: s.price === null ? "" : String(s.price),
    });
  }

  async function saveEdit(id: string) {
    setError("");
    const [category, ...subcategories] = formPath(edit);
    // sin subcategorías antes ni ahora no se mandan (así un backend anterior
    // a las subcategorías no rechaza la edición)
    const current = services.find((s) => s.id === id);
    const hadSubcategories = Boolean(current?.subcategories?.length);
    // igual con el máximo de la duración total (un backend anterior no lo conoce)
    const maxMin = totalMax(edit);
    const sendMax = maxMin !== null || Boolean(current?.totalMaxMin);
    try {
      await api(`/services/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: edit.name,
          durationMin: Number(edit.durationMin),
          category: category ?? null,
          ...((subcategories.length > 0 || hadSubcategories) && {
            subcategories,
          }),
          description: edit.description,
          totalMin: edit.totalMin === "" ? null : Number(edit.totalMin),
          ...(sendMax && { totalMaxMin: maxMin }),
          price: edit.price === "" ? null : Number(edit.price),
        }),
      });
      setEditingId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error inesperado");
    }
  }

  // Abrir el renombre cierra la edición de un servicio: si no, guardarla
  // volvería a poner el nombre anterior
  function startRename(path: string[]) {
    setError("");
    setEditingId(null);
    setRenaming({ path, names: [...path] });
  }

  async function saveRename(e: React.FormEvent) {
    e.preventDefault();
    if (!renaming) return;
    setError("");
    try {
      await api("/services/categories", {
        method: "PATCH",
        body: JSON.stringify({
          path: renaming.path,
          newPath: renaming.names.map((n) => n.trim()),
        }),
      });
      setRenaming(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error inesperado");
    }
  }

  async function toggle(s: Service) {
    setError("");
    try {
      if (s.active) {
        await api(`/services/${s.id}`, { method: "DELETE" });
      } else {
        await api(`/services/${s.id}`, {
          method: "PATCH",
          body: JSON.stringify({ active: true }),
        });
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error inesperado");
    }
  }

  // Una lista por categoría o subcategoría con servicios, cada una antes que
  // sus subcategorías y con su camino completo (Cortes › Hombre)
  const groups = flattenTree(categoryTree(services, NO_CATEGORY));
  // Sin ninguna categoría se muestra una sola lista, sin encabezados
  const showGroupHeaders = services.some((s) => s.category);

  const renderRow = (s: Service) =>
    editingId === s.id ? (
      <li key={s.id} className="flex flex-col gap-3 bg-gray-50 p-4">
        <ServiceFields value={edit} onChange={setEdit} paths={paths} editing />
        <PhotoPicker
          imageUrl={s.imageUrl}
          busy={photoBusyId === s.id}
          onPick={(file) => changePhoto(s.id, file)}
          onRemove={() => changePhoto(s.id, null)}
        />
        <div className="flex gap-2">
          <Button className="px-3 py-1" onClick={() => saveEdit(s.id)}>
            Guardar
          </Button>
          <Button
            variant="secondary"
            className="px-3 py-1"
            onClick={() => setEditingId(null)}
          >
            Cancelar
          </Button>
        </div>
      </li>
    ) : (
      <li
        key={s.id}
        className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-x-3 gap-y-3 p-4 sm:grid-cols-[3.5rem_minmax(0,1fr)_auto] sm:items-center"
      >
        <div className={s.active ? "" : "opacity-50"}>
          <ServiceThumb src={s.imageUrl} />
        </div>
        <div className={s.active ? "" : "opacity-50"}>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="break-words font-medium">{s.name}</p>
            {!s.active && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                Desactivado
              </span>
            )}
          </div>
          <p className="mt-0.5 text-sm text-gray-600">
            {s.durationMin} min de atención
            {s.totalMin &&
              ` · total ${formatTotalRange(s.totalMin, s.totalMaxMin)}`}
            {s.price !== null && ` · $${s.price.toLocaleString("es-CL")}`}
          </p>
          {s.description && (
            <p className="mt-1 whitespace-pre-line break-words text-sm text-gray-500">
              {s.description}
            </p>
          )}
        </div>
        {/* En celular los botones bajan a su propia fila, alineados con el texto */}
        <div className="col-start-2 flex gap-2 sm:col-start-3 sm:row-start-1">
          <Button
            variant="secondary"
            className="px-3 py-1"
            onClick={() => startEdit(s)}
          >
            Editar
          </Button>
          <Button
            variant="secondary"
            className="px-3 py-1"
            onClick={() => toggle(s)}
          >
            {s.active ? "Desactivar" : "Activar"}
          </Button>
        </div>
      </li>
    );

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight">Servicios</h1>
        {!adding && (
          <Button onClick={() => setAdding(true)}>Nuevo servicio</Button>
        )}
      </div>

      {adding && (
        <Card className="mb-4">
          <form onSubmit={create} className="flex flex-col gap-3">
            <h2 className="text-sm font-semibold text-gray-900">
              Nuevo servicio
            </h2>
            <ServiceFields value={form} onChange={setForm} paths={paths} />
            <PhotoPicker
              imageUrl={newPhoto?.preview ?? null}
              onPick={pickNewPhoto}
              onRemove={clearNewPhoto}
            />
            <div className="flex gap-2">
              <Button>Agregar</Button>
              <Button type="button" variant="secondary" onClick={closeNew}>
                Cancelar
              </Button>
            </div>
          </form>
        </Card>
      )}

      {error && <p className="mb-3 text-sm text-red-600">{error}</p>}

      {services.length === 0 ? (
        <Card className="p-6 text-center text-sm text-gray-500">
          Aún no tienes servicios.
        </Card>
      ) : (
        groups.map(({ path, services: items }) => (
          <section key={path.join(" › ")} className="mb-6">
            {renaming && renaming.path.join(" › ") === path.join(" › ") ? (
              <Card className="mb-2">
                <form onSubmit={saveRename} className="flex flex-col gap-3">
                  <h2 className="text-sm font-semibold text-gray-900">
                    Renombrar {path.length === 1 ? "categoría" : "subcategoría"}
                  </h2>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    {renaming.names.map((name, i) => (
                      <Field
                        key={i}
                        label={i === 0 ? "Categoría" : "Subcategoría"}
                      >
                        <Input
                          value={name}
                          onChange={(e) => {
                            const names = [...renaming.names];
                            names[i] = e.target.value;
                            setRenaming({ ...renaming, names });
                          }}
                          required
                          maxLength={CATEGORY_MAX}
                          pattern=".*\S.*"
                          autoFocus={i === path.length - 1}
                        />
                      </Field>
                    ))}
                  </div>
                  <p className="text-xs text-muted">
                    Cambia en todos los servicios que la usan, también en los
                    desactivados y en sus subcategorías.
                  </p>
                  <div className="flex gap-2">
                    <Button className="px-3 py-1">Guardar</Button>
                    <Button
                      type="button"
                      variant="secondary"
                      className="px-3 py-1"
                      onClick={() => setRenaming(null)}
                    >
                      Cancelar
                    </Button>
                  </div>
                </form>
              </Card>
            ) : (
              showGroupHeaders && (
                <h2 className="mb-2 flex flex-wrap items-baseline gap-x-2 text-sm font-semibold text-gray-900">
                  <span className="min-w-0 break-words">
                    {/* las categorías de arriba, más suaves */}
                    {path.slice(0, -1).map((name, i) => (
                      <span key={i} className="font-normal text-gray-500">
                        {name} ›{" "}
                      </span>
                    ))}
                    {path.at(-1)}
                  </span>
                  <span className="text-xs font-normal text-gray-500">
                    {items.length}{" "}
                    {items.length === 1 ? "servicio" : "servicios"}
                  </span>
                  {/* "Sin categoría" no es una categoría: no se renombra */}
                  {items.every((s) => s.category) && (
                    <button
                      type="button"
                      onClick={() => startRename(path)}
                      aria-label={`Renombrar ${path.join(" › ")}`}
                      // área de toque más alta que el texto, sin mover la fila
                      className="-my-2 rounded-control px-1 py-2 text-xs font-medium text-accent hover:text-accent-hover hover:underline"
                    >
                      Renombrar
                    </button>
                  )}
                </h2>
              )
            )}
            <ul className="divide-y divide-gray-200 rounded-card border border-line bg-white">
              {items.map(renderRow)}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
