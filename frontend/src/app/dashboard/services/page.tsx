"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { Button, Card, Field, Input, Textarea } from "@/components/ui";
import { formatTotalRange } from "@/lib/format";
import { removeServiceImage, uploadServiceImage } from "@/lib/image";
import { PhotoPicker } from "@/components/PhotoPicker";
import { PriceInput } from "@/components/PriceInput";
import { CategoryFields, formPath } from "@/components/CategoryFields";
import { CatalogGroups } from "@/components/CatalogGroups";
import { CatalogSwitch } from "@/components/CatalogSwitch";
import { NameInput } from "@/components/NameInput";
import { DurationInput } from "@/components/DurationInput";
import { ServiceThumb } from "@/components/ServiceThumb";
import { CatalogOrder } from "@/components/CatalogOrder";
import { categoryPath } from "@/lib/services";
import { scrollFieldUp } from "@/lib/scroll-field";
import { useMe, useVocabulary } from "@/lib/me";
import { kindFeatures } from "@/lib/business-kind";
import { fill } from "@/lib/vocabulary";
import type { Service } from "@/lib/types";

const NO_CATEGORY = "Sin categoría";
// Iguales que en el backend (create-service.dto.ts)
const DESCRIPTION_MAX = 300;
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

const fetchServices = () => api<Service[]>("/services");

// Máximo de la duración total en minutos, o null si no es un rango
function totalMax(f: ServiceForm): number | null {
  return f.totalRange && f.totalMin !== "" && f.totalMaxMin !== ""
    ? Number(f.totalMaxMin)
    : null;
}

// Si el rubro usa la duración total además del tiempo de atención (en
// canchas no: el arriendo tiene una sola duración)
function useTotalDuration(): boolean {
  return kindFeatures(useMe().membership.business.kind).totalDuration;
}

// Si el servicio lleva foto (en canchas no: la foto es la de la cancha). Sin
// ella, el formulario no la ofrece y la lista va sin la columna de la miniatura
function useServicePhotos(): boolean {
  return kindFeatures(useMe().membership.business.kind).servicePhotos;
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
  const withTotal = useTotalDuration();
  const v = useVocabulary();
  const set = (patch: Partial<ServiceForm>) => onChange({ ...value, ...patch });
  const range = value.totalRange && value.totalMin !== "";
  return (
    // en el celular, el campo que se toca sube para no quedar bajo el teclado
    <div
      className="grid grid-cols-1 gap-3 sm:grid-cols-3"
      onFocus={scrollFieldUp}
    >
      <Field label="Nombre" className="sm:col-span-2">
        <NameInput
          value={value.name}
          onChange={(name) => set({ name })}
          placeholder={v.serviceNamePlaceholder}
        />
      </Field>
      <CategoryFields
        value={value}
        onChange={set}
        paths={paths}
        hint={`${v.serviceCategoryHint}${editing ? ". Vacío = sin categoría" : ""}`}
        placeholder={v.serviceCategoryPlaceholder}
        subPlaceholder={v.serviceSubcategoryPlaceholder}
      />
      <Field label={v.serviceDuration} hint="Bloquea la agenda">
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
      {withTotal && (
        <div className="flex min-w-0 flex-col gap-2">
          <Field
            label={range ? "Duración total, desde" : v.serviceTotalDuration}
            hint={v.serviceTotalDurationHint}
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
      )}
      <Field label="Precio (CLP)" hint="Opcional">
        <PriceInput value={value.price} onChange={(price) => set({ price })} />
      </Field>
      <Field
        label="Información adicional"
        hint={`${v.serviceDescriptionHint} · ${value.description.length}/${DESCRIPTION_MAX}`}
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
  const v = useVocabulary();
  const withTotal = useTotalDuration();
  const withPhotos = useServicePhotos();
  const [services, setServices] = useState<Service[]>([]);
  const [form, setForm] = useState(empty);
  // El formulario de servicio nuevo abre con un botón: cerrado, la lista queda
  // arriba (en el celular el formulario ocupa más de una pantalla)
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  // Ordenando servicios y categorías (CatalogOrder reemplaza la lista)
  const [ordering, setOrdering] = useState(false);
  const [edit, setEdit] = useState<ServiceForm>(empty);
  const [error, setError] = useState("");
  // foto elegida para el servicio nuevo; se sube después de crearlo
  const [newPhoto, setNewPhoto] = useState<{
    file: File;
    preview: string;
  } | null>(null);
  const [photoBusyId, setPhotoBusyId] = useState<string | null>(null);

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
        setError(`${v.servicePhotoFailed}: ${reason}`);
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
    setEditingId(s.id);
    setEdit({
      ...empty,
      name: s.name,
      category: s.category ?? "",
      subcategories: s.subcategories ?? [],
      description: s.description ?? "",
      durationMin: String(s.durationMin),
      // sin duración total en el rubro, la que haya quedado de otro rubro se
      // quita al guardar (no se ve en el formulario)
      ...(withTotal && {
        totalMin: s.totalMin === null ? "" : String(s.totalMin),
        totalRange: Boolean(s.totalMaxMin),
        totalMaxMin: s.totalMaxMin ? String(s.totalMaxMin) : "",
      }),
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

  const renderRow = (s: Service) =>
    editingId === s.id ? (
      <li key={s.id} className="flex flex-col gap-3 bg-gray-50 p-4">
        <ServiceFields value={edit} onChange={setEdit} paths={paths} editing />
        {withPhotos && (
          <PhotoPicker
            alt={v.servicePhotoAlt}
            imageUrl={s.imageUrl}
            busy={photoBusyId === s.id}
            onPick={(file) => changePhoto(s.id, file)}
            onRemove={() => changePhoto(s.id, null)}
          />
        )}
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
        className={`grid gap-x-3 gap-y-3 p-4 sm:items-center ${
          withPhotos
            ? "grid-cols-[3.5rem_minmax(0,1fr)] sm:grid-cols-[3.5rem_minmax(0,1fr)_auto]"
            : "grid-cols-[minmax(0,1fr)] sm:grid-cols-[minmax(0,1fr)_auto]"
        }`}
      >
        {withPhotos && (
          <div className={s.active ? "" : "opacity-50"}>
            <ServiceThumb src={s.imageUrl} />
          </div>
        )}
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
            {fill(v.serviceDurationLine, { min: String(s.durationMin) })}
            {withTotal &&
              s.totalMin &&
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
        <div
          className={`flex gap-2 sm:row-start-1 ${
            withPhotos ? "col-start-2 sm:col-start-3" : "sm:col-start-2"
          }`}
        >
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
      {!ordering && <CatalogSwitch current="services" />}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight">
          {ordering ? v.orderServices : v.services}
        </h1>
        {!adding && !ordering && (
          <div className="flex flex-wrap gap-2">
            {services.length > 1 && editingId === null && (
              <Button
                variant="secondary"
                onClick={() => {
                  setError("");
                  setOrdering(true);
                }}
              >
                Ordenar
              </Button>
            )}
            <Button onClick={() => setAdding(true)}>{v.newService}</Button>
          </div>
        )}
      </div>

      {adding && (
        <Card className="mb-4">
          <form onSubmit={create} className="flex flex-col gap-3">
            <h2 className="text-sm font-semibold text-gray-900">
              {v.newService}
            </h2>
            <ServiceFields value={form} onChange={setForm} paths={paths} />
            {withPhotos && (
              <PhotoPicker
                alt={v.servicePhotoAlt}
                imageUrl={newPhoto?.preview ?? null}
                onPick={pickNewPhoto}
                onRemove={clearNewPhoto}
              />
            )}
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

      {ordering ? (
        <CatalogOrder
          items={services}
          endpoint="/services/order"
          noun={v.serviceNoun}
          note="Así se verán en tu página de reservas."
          fallback={NO_CATEGORY}
          onDone={(saved) => {
            if (saved) setServices(saved);
            setOrdering(false);
          }}
        />
      ) : services.length === 0 ? (
        <Card className="p-6 text-center text-sm text-gray-500">
          {v.noServices}
        </Card>
      ) : (
        <CatalogGroups
          items={services}
          fallback={NO_CATEGORY}
          noun={v.serviceNoun}
          renderRow={renderRow}
        />
      )}
    </div>
  );
}
