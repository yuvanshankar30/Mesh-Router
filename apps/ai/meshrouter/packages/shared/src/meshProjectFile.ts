import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { MeshProjectFile } from "@meshrouter/contracts/meshProjectFile";

import { fromLenientJson } from "./schemaJson.ts";

export const MeshProjectFileFromJson = fromLenientJson(MeshProjectFile);

const decodeMeshProjectFile = Schema.decodeExit(MeshProjectFileFromJson);

export function parseMeshProjectFile(contents: string): MeshProjectFile | null {
  const decoded = decodeMeshProjectFile(contents);
  return Exit.isSuccess(decoded) ? decoded.value : null;
}

export function buildMeshProjectFileJsonSchema(): Record<string, unknown> {
  const document = Schema.toJsonSchemaDocument(MeshProjectFile, { onExcessProperty: "error" });
  const jsonSchema: Record<string, unknown> = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    ...document.schema,
  };
  if (document.definitions && Object.keys(document.definitions).length > 0) {
    jsonSchema.$defs = document.definitions;
  }
  return jsonSchema;
}
