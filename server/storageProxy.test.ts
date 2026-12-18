import { describe, expect, it } from "vitest";
import { canAccessStorageDocument } from "./_core/storageProxy";

describe("acesso a documentos armazenados", () => {
  it("permite que gestores leiam documentos das escolas que validam sem vínculo escolar", async () => {
    await expect(canAccessStorageDocument({ id: 42, role: "manager" }, 7)).resolves.toBe(true);
  });
});
