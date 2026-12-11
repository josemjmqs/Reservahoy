"use client";

import { Input } from "@/components/ui";

// Iguales que en el backend (SERVICE_NAME_MAX; los productos usan el mismo)
export const NAME_MAX = 80;

// Nombre de un servicio o un producto: obligatorio y con al menos 2
// caracteres sin contar espacios, como valida el backend
export function NameInput({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <Input
      value={value}
      onChange={(e) => {
        e.currentTarget.setCustomValidity("");
        onChange(e.target.value);
      }}
      placeholder={placeholder}
      required
      maxLength={NAME_MAX}
      pattern=".*\S.*\S.*"
      onInvalid={(e) =>
        e.currentTarget.setCustomValidity(
          e.currentTarget.validity.patternMismatch
            ? "El nombre debe tener al menos 2 caracteres"
            : "",
        )
      }
    />
  );
}
