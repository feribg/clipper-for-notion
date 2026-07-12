import type { DatabaseObject, DbPropertySchema } from "./notion";
import type { PropertyMapping } from "./types";
import { sameNotionId } from "./util";

/**
 * Detect the Reading List's property names by *type* (with name hints as
 * tie-breakers), per the brief's "verify live property names" open item.
 * Throws if no title property exists (impossible for a real database).
 */
export function detectMapping(db: DatabaseObject, projectsDbId: string | null): PropertyMapping {
  const props = Object.values(db.properties);

  const byType = (type: string): DbPropertySchema[] => props.filter((p) => p.type === type);

  const pick = (candidates: DbPropertySchema[], nameHint: RegExp): DbPropertySchema | undefined =>
    candidates.find((p) => nameHint.test(p.name)) ?? candidates[0];

  const title = byType("title")[0];
  if (!title) throw new Error("Reading List database has no title property");

  const url = pick(byType("url"), /^url$/i);
  const meaning = pick(byType("multi_select"), /meaning/i);
  const files = pick(byType("files"), /file/i);

  const relations = projectsDbId
    ? byType("relation").filter((p) => sameNotionId(p.relation?.database_id, projectsDbId))
    : [];
  const project = pick(relations, /project/i);

  // Read-state: prefer a status property, else a checkbox. Name hints keep us
  // from grabbing an unrelated checkbox if several exist.
  const statusProp = pick(byType("status"), /status|read/i);
  const checkboxProp = pick(byType("checkbox"), /read|done|finished/i);

  // Selects: matched by name hint only (no first-of-type fallback) so an
  // unrelated select property can't get hijacked into the wrong popup field.
  const selects = byType("select");
  const score = selects.find((p) => /score/i.test(p.name));
  const docType = selects.find((p) => /^type$/i.test(p.name)) ?? selects.find((p) => /type/i.test(p.name) && !/score/i.test(p.name));

  const mapping: PropertyMapping = { title: title.name };
  if (url) mapping.url = url.name;
  if (meaning) mapping.meaning = meaning.name;
  if (files) mapping.files = files.name;
  if (project) mapping.project = project.name;
  if (score) {
    mapping.score = { name: score.name, options: (score.select?.options ?? []).map((o) => o.name) };
  }
  if (docType) {
    mapping.docType = {
      name: docType.name,
      options: (docType.select?.options ?? []).map((o) => o.name),
    };
  }
  if (statusProp) {
    mapping.readState = {
      name: statusProp.name,
      kind: "status",
      options: (statusProp.status?.options ?? []).map((o) => o.name),
    };
  } else if (checkboxProp) {
    mapping.readState = { name: checkboxProp.name, kind: "checkbox" };
  }
  return mapping;
}

/** The Meaning multi-select's option names from the database schema. */
export function meaningOptions(db: DatabaseObject, mapping: PropertyMapping): string[] {
  if (!mapping.meaning) return [];
  const prop = db.properties[mapping.meaning];
  return (prop?.multi_select?.options ?? []).map((o) => o.name);
}
