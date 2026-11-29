import { describe, expect, it } from "@jest/globals";
import { getPublicApiBaseUrl } from "./config";

describe("URL da API", () => {
  it("aceita URLs locais e de produção com estágio", () => {
    expect(getPublicApiBaseUrl("http://localhost:3001")).toBe(
      "http://localhost:3001",
    );
    expect(getPublicApiBaseUrl("https://api.example.com/Prod")).toBe(
      "https://api.example.com/Prod",
    );
  });

  it.each(["", " ", "not-a-url", "ftp://example.com", "https://user:pass@example.com", "https://example.com/?key=secret"])(
    "rejeita URL ausente ou inválida",
    (value) => {
      expect(() => getPublicApiBaseUrl(value)).toThrow("NEXT_PUBLIC_API_BASE_URL");
    },
  );
});
