// Enlace al perfil de Instagram del negocio (el backend guarda solo el usuario,
// sin @ y en minúsculas)
export const instagramUrl = (handle: string) =>
  `https://www.instagram.com/${encodeURIComponent(handle)}/`;
