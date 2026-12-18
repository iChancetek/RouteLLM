import { describe, expect, it } from "vitest";
import {
  formatContextWindow,
  groupModelsByCanonicalAlias,
  normalizeClientModelEntry,
  parseModelSnapshot,
} from "../model-catalog";
import { ModelRegistryEntry } from "../types";

function makeModel(overrides: Partial<ModelRegistryEntry> & { modelId: string }): ModelRegistryEntry {
  return {
    entryId: `e_${overrides.modelId}`,
    tenantId: "t1",
    connectionId: "conn_oa",
    connectionName: "OpenAI",
    servingProvider: "openai",
    endpointUrl: "https://api.openai.com/v1",
    displayName: overrides.modelId,
    modelFamily: "openai",
    enabled: true,
    modalities: ["text"],
    pricingProvenance: "unknown",
    capabilityProvenance: "discovered_live",
    deprecationStatus: "active",
    discoveredAt: "2026-12-17T00:00:00Z",
    updatedAt: "2026-12-17T00:00:00Z",
    ...overrides,
  };
}

describe("model-catalog normalizer and snapshot grouping", () => {
  it("fixes inverted audio/image/vision modalities and populates context windows", () => {
    const tts = normalizeClientModelEntry(
      makeModel({ modelId: "gpt-4o-mini-tts", modalities: ["text", "image"], supportsVision: true })
    );
    expect(tts.modalities).toEqual(["audio", "tts"]);
    expect(tts.supportsAudio).toBe(true);
    expect(tts.supportsVision).toBe(false);
    expect(formatContextWindow(tts.contextWindow)).toBe("16K");

    const stt = normalizeClientModelEntry(
      makeModel({ modelId: "gpt-4o-transcribe", modalities: ["text", "image"] })
    );
    expect(stt.modalities).toEqual(["audio", "stt"]);
    expect(stt.supportsAudio).toBe(true);
    expect(stt.supportsVision).toBe(false);

    const img = normalizeClientModelEntry(
      makeModel({ modelId: "gpt-image-2.6-flare", modalities: ["text"] })
    );
    expect(img.modalities).toEqual(["image"]);
    expect(img.supportsVision).toBe(false);

    const gpt54 = normalizeClientModelEntry(makeModel({ modelId: "gpt-5.4", modalities: ["text"] }));
    expect(gpt54.modalities).toEqual(["text", "vision"]);
    expect(gpt54.supportsVision).toBe(true);
    expect(gpt54.supportsTools).toBe(true);
    expect(gpt54.supportsReasoning).toBe(true);
    expect(formatContextWindow(gpt54.contextWindow)).toBe("1M");

    const gpt61 = normalizeClientModelEntry(
      makeModel({ modelId: "gpt-6.1-terra", modalities: ["text"] })
    );
    expect(gpt61.modalities).toEqual(["text", "vision"]);
    expect(gpt61.supportsVision).toBe(true);
    expect(formatContextWindow(gpt61.contextWindow)).toBe("1M");
  });

  it("parses dated snapshot suffixes and nests them under canonical model cards", () => {
    expect(parseModelSnapshot("gpt-4o-mini-2024-07-18")).toEqual({
      canonicalBase: "gpt-4o-mini",
      snapshotTag: "2024-07-18",
      isSnapshot: true,
    });
    expect(parseModelSnapshot("gpt-5.4-mini-2026-03-17")).toEqual({
      canonicalBase: "gpt-5.4-mini",
      snapshotTag: "2026-03-17",
      isSnapshot: true,
    });
    expect(parseModelSnapshot("gpt-5.4-mini")).toEqual({
      canonicalBase: "gpt-5.4-mini",
      snapshotTag: null,
      isSnapshot: false,
    });

    const models = [
      makeModel({ modelId: "gpt-4o-mini-2024-07-18" }),
      makeModel({ modelId: "gpt-4o-mini" }),
      makeModel({ modelId: "gpt-5.4-mini-2026-03-17" }),
      makeModel({ modelId: "gpt-5.4-mini-2026-01-10" }),
      makeModel({ modelId: "gpt-5.4-mini" }),
    ];

    const groups = groupModelsByCanonicalAlias(models);
    expect(groups).toHaveLength(2);

    const g4o = groups.find((g) => g.canonicalBase === "gpt-4o-mini")!;
    expect(g4o.primary.modelId).toBe("gpt-4o-mini");
    expect(g4o.snapshots.map((s) => s.modelId)).toEqual(["gpt-4o-mini-2024-07-18"]);

    const g54 = groups.find((g) => g.canonicalBase === "gpt-5.4-mini")!;
    expect(g54.primary.modelId).toBe("gpt-5.4-mini");
    expect(g54.snapshots.map((s) => s.modelId)).toEqual([
      "gpt-5.4-mini-2026-03-17",
      "gpt-5.4-mini-2026-01-10",
    ]);
  });
});

