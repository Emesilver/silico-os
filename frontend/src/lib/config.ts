export function getPublicApiBaseUrl(
  value = process.env.NEXT_PUBLIC_API_BASE_URL,
): string {
  if (!value?.trim()) {
    throw new Error("Variável de ambiente obrigatória: NEXT_PUBLIC_API_BASE_URL");
  }

  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("NEXT_PUBLIC_API_BASE_URL deve ser uma URL HTTP(S) válida");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error("NEXT_PUBLIC_API_BASE_URL deve ser uma URL HTTP(S) válida");
  }
  return value.trim();
}
