"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { Button, Card, Field, Textarea } from "@/components/ui";
import { removeCatalogImage, uploadCatalogImage } from "@/lib/image";
import { CatalogGroups } from "@/components/CatalogGroups";
import { CatalogOrder } from "@/components/CatalogOrder";
import { CatalogSwitch } from "@/components/CatalogSwitch";
import { CategoryFields, formPath } from "@/components/CategoryFields";
import { NameInput } from "@/components/NameInput";
import { PhotoPicker } from "@/components/PhotoPicker";
import { PriceInput } from "@/components/PriceInput";
import { ServiceThumb } from "@/components/ServiceThumb";
import { categoryPath } from "@/lib/services";
import { scrollFieldUp } from "@/lib/scroll-field";
import { kindFeatures } from "@/lib/business-kind";
import { useMe } from "@/lib/me";
import type { Product } from "@/lib/types";

// Catálogo de productos del negocio (docs/plan-productos.md, PR 1b): lo que
// vende y el cliente retira, sin duración ni profesionales. Va dentro de la
// pestaña Servicios (CatalogSwitch) y, como ella, solo la ve un dueño

const NO_CATEGORY = "Sin categoría";
// Iguales que en el backend (create-product.dto.ts)
const DESCRIPTION_MAX = 300;
const PRICE_MAX_DIGITS = 8; // PRODUCT_PRICE_MAX: $99.999.999

const empty = {
  name: "",
  category: "",
  subcategories: [] as string[],
  description: "",
  price: "", // solo dígitos (PriceInput)
};

type ProductForm = typeof empty;

const fetchProducts = () => api<Product[]>("/products");

const toForm = (p: Product): ProductForm => ({
  name: p.name,
  category: p.category ?? "",
  subcategories: p.subcategories,
  description: p.description ?? "",
  price: String(p.price),
});

// Campos de un producto, iguales al crear y al editar
function ProductFields({
  value,
  onChange,
  paths,
  editing = false,
}: {
  value: ProductForm;
  onChange: (value: ProductForm) => void;
  paths: string[][];
  editing?: boolean;
}) {
  const set = (patch: Partial<ProductForm>) => onChange({ ...value, ...patch });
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
          placeholder="Ej. Filtro de aceite"
        />
      </Field>
      <Field label="Precio (CLP)">
        <PriceInput
          value={value.price}
          onChange={(price) => set({ price })}
          required
          maxDigits={PRICE_MAX_DIGITS}
        />
      </Field>
      <CategoryFields
        value={value}
        onChange={set}
        paths={paths}
        hint={`Utilízalo para agrupar productos${editing ? ". Vacío = sin categoría" : ""}`}
        placeholder="Ej. Repuestos"
        subPlaceholder="Ej. Filtros"
      />
      <Field
        label="Información adicional"
        hint={`Opcional. Marca, medida o lo que ayude a elegirlo · ${value.description.length}/${DESCRIPTION_MAX}`}
        className="sm:col-span-3"
      >
        <Textarea
          value={value.description}
          onChange={(e) => set({ description: e.target.value })}
          maxLength={DESCRIPTION_MAX}
          rows={2}
          className="min-h-[3.75rem] field-sizing-content"
        />
      </Field>
    </div>
  );
}

// Lo que cambió al editar: el panel manda solo eso
function changes(current: Product, edit: ProductForm) {
  const body: Record<string, unknown> = {};
  if (edit.name.trim() !== current.name) body.name = edit.name;
  if (Number(edit.price) !== current.price) body.price = Number(edit.price);
  const [category, ...subcategories] = formPath(edit);
  if (
    (category ?? null) !== current.category ||
    subcategories.join("\n") !== current.subcategories.join("\n")
  ) {
    body.category = category ?? null;
    body.subcategories = subcategories;
  }
  if (edit.description.trim() !== (current.description ?? "")) {
    body.description = edit.description;
  }
  return body;
}

export default function ProductsPage() {
  const router = useRouter();
  // Un rubro sin productos (canchas) no tiene esta pantalla: quien abre la
  // dirección a mano vuelve a la lista (en canchas, Arriendos)
  const withProducts = kindFeatures(useMe().membership.business.kind).products;
  const [products, setProducts] = useState<Product[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [form, setForm] = useState(empty);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [edit, setEdit] = useState<ProductForm>(empty);
  const [error, setError] = useState("");
  // Ordenando productos y categorías (CatalogOrder reemplaza la lista)
  const [ordering, setOrdering] = useState(false);
  // foto elegida para el producto nuevo; se sube después de crearlo
  const [newPhoto, setNewPhoto] = useState<{
    file: File;
    preview: string;
  } | null>(null);
  const [photoBusyId, setPhotoBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!withProducts) {
      router.replace("/dashboard/services");
      return;
    }
    fetchProducts()
      .then((list) => {
        setProducts(list);
        setLoaded(true);
      })
      .catch((e) => setError(e.message));
  }, [withProducts, router]);

  const load = async () => setProducts(await fetchProducts());
  const paths = useMemo(() => products.map(categoryPath), [products]);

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
    const [category, ...subcategories] = formPath(form);
    let created: Product;
    try {
      created = await api<Product>("/products", {
        method: "POST",
        body: JSON.stringify({
          name: form.name,
          price: Number(form.price),
          ...(category && { category }),
          ...(subcategories.length > 0 && { subcategories }),
          ...(form.description.trim() !== "" && {
            description: form.description,
          }),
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
        await uploadCatalogImage("products", created.id, newPhoto.file);
      } catch (err) {
        const reason = err instanceof Error ? err.message : "Error inesperado";
        setError(
          `El producto se creó, pero la foto no se pudo subir: ${reason}`,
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
      if (file) await uploadCatalogImage("products", id, file);
      else await removeCatalogImage("products", id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error inesperado");
    } finally {
      setPhotoBusyId(null);
    }
  }

  function startEdit(p: Product) {
    setError("");
    setEditingId(p.id);
    setEdit(toForm(p));
  }

  async function saveEdit(e: React.FormEvent, p: Product) {
    e.preventDefault();
    setError("");
    const body = changes(p, edit);
    try {
      if (Object.keys(body).length > 0) {
        await api(`/products/${p.id}`, {
          method: "PATCH",
          body: JSON.stringify(body),
        });
        await load();
      }
      setEditingId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error inesperado");
    }
  }

  // Un producto no se borra (lo usarán reservas y pedidos): se desactiva
  async function toggle(p: Product) {
    setError("");
    try {
      await api(`/products/${p.id}`, {
        method: "PATCH",
        body: JSON.stringify({ active: !p.active }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error inesperado");
    }
  }

  const renderRow = (p: Product) =>
    editingId === p.id ? (
      <li key={p.id} className="bg-gray-50 p-4">
        <form
          onSubmit={(e) => saveEdit(e, p)}
          className="flex flex-col gap-3"
          aria-label={`Editar ${p.name}`}
        >
          <ProductFields
            value={edit}
            onChange={setEdit}
            paths={paths}
            editing
          />
          <PhotoPicker
            imageUrl={p.imageUrl}
            busy={photoBusyId === p.id}
            alt="Foto del producto"
            onPick={(file) => changePhoto(p.id, file)}
            onRemove={() => changePhoto(p.id, null)}
          />
          <div className="flex gap-2">
            <Button className="px-3 py-1">Guardar</Button>
            <Button
              type="button"
              variant="secondary"
              className="px-3 py-1"
              onClick={() => setEditingId(null)}
            >
              Cancelar
            </Button>
          </div>
        </form>
      </li>
    ) : (
      <li
        key={p.id}
        className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-x-3 gap-y-3 p-4 sm:grid-cols-[3.5rem_minmax(0,1fr)_auto] sm:items-center"
      >
        <div className={p.active ? "" : "opacity-50"}>
          <ServiceThumb src={p.imageUrl} />
        </div>
        <div className={p.active ? "" : "opacity-50"}>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="break-words font-medium">{p.name}</p>
            {!p.active && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                Desactivado
              </span>
            )}
          </div>
          <p className="mt-0.5 text-sm text-gray-600">
            ${p.price.toLocaleString("es-CL")}
          </p>
          {p.description && (
            <p className="mt-1 whitespace-pre-line break-words text-sm text-gray-500">
              {p.description}
            </p>
          )}
        </div>
        {/* En celular los botones bajan a su propia fila, alineados con el texto */}
        <div className="col-start-2 flex gap-2 sm:col-start-3 sm:row-start-1">
          <Button
            variant="secondary"
            className="px-3 py-1"
            onClick={() => startEdit(p)}
          >
            Editar
          </Button>
          <Button
            variant="secondary"
            className="px-3 py-1"
            onClick={() => toggle(p)}
          >
            {p.active ? "Desactivar" : "Activar"}
          </Button>
        </div>
      </li>
    );

  if (!withProducts) return null;

  return (
    <div>
      {!ordering && <CatalogSwitch current="products" />}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight">
          {ordering ? "Ordenar productos" : "Productos"}
        </h1>
        {!adding && !ordering && (
          <div className="flex flex-wrap gap-2">
            {products.length > 1 && editingId === null && (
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
            <Button onClick={() => setAdding(true)}>Nuevo producto</Button>
          </div>
        )}
      </div>

      {/* Hasta el PR 2 del plan los clientes no los ven: se avisa para que
          nadie los cargue esperando venderlos ya */}
      {!ordering && (
        <p className="mb-4 rounded-card border border-accent/20 bg-accent-soft p-3 text-sm text-ink">
          Los productos son lo que vendes y tus clientes retiran, como un
          repuesto o un shampoo: no tienen duración ni ocupan tu agenda.{" "}
          <strong className="font-semibold">
            Por ahora no aparecen en tu página:
          </strong>{" "}
          muy pronto tus clientes podrán pedirlos.
        </p>
      )}

      {adding && (
        <Card className="mb-4">
          <form onSubmit={create} className="flex flex-col gap-3">
            <h2 className="text-sm font-semibold text-gray-900">
              Nuevo producto
            </h2>
            <ProductFields value={form} onChange={setForm} paths={paths} />
            <PhotoPicker
              imageUrl={newPhoto?.preview ?? null}
              alt="Foto del producto"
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

      {ordering ? (
        <CatalogOrder
          items={products}
          endpoint="/products/order"
          noun={["producto", "productos"]}
          note="Así se verán en tu página cuando tus clientes puedan pedirlos."
          fallback={NO_CATEGORY}
          onDone={(saved) => {
            if (saved) setProducts(saved);
            setOrdering(false);
          }}
        />
      ) : loaded && products.length === 0 ? (
        <Card className="p-6 text-center text-sm text-gray-500">
          Aún no tienes productos.
        </Card>
      ) : (
        <CatalogGroups
          items={products}
          fallback={NO_CATEGORY}
          noun={["producto", "productos"]}
          renderRow={renderRow}
        />
      )}
    </div>
  );
}
