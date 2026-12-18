import { describe, expect, it } from "vitest";
import { getInventorySubmissionRequirements } from "./inventorySubmission";

describe("requisitos de submissão do inventário", () => {
  it("lista claramente todos os requisitos ausentes", () => {
    expect(getInventorySubmissionRequirements({ itemCount: 0, memberCount: 0 })).toEqual({
      ready: false,
      missing: ["Ao menos um item patrimonial", "Ao menos um integrante da subcomissão"],
    });
  });

  it("libera a submissão com item e um integrante ou mais, sem exigir documentos", () => {
    expect(getInventorySubmissionRequirements({ itemCount: 1, memberCount: 1 })).toEqual({ ready: true, missing: [] });
    expect(getInventorySubmissionRequirements({ itemCount: 1, memberCount: 25 })).toEqual({ ready: true, missing: [] });
  });

  it("libera a submissão com progresso completo e documentos oficiais, mesmo com bens importados pendentes", () => {
    expect(getInventorySubmissionRequirements({
      itemCount: 150,
      memberCount: 1,
      documentTypes: ["opening_minutes", "responsibility_term", "closing_minutes", "consolidated"],
      requireDocuments: true,
    })).toEqual({ ready: true, missing: [] });
  });

  it("continua exigindo todos os documentos do inventário oficial", () => {
    expect(getInventorySubmissionRequirements({
      itemCount: 150,
      memberCount: 1,
      documentTypes: ["opening_minutes", "responsibility_term", "closing_minutes"],
      requireDocuments: true,
    })).toEqual({ ready: false, missing: ["Enviar: Consolidado"] });
  });
});

