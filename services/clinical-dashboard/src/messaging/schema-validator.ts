import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Ajv, type ErrorObject, type ValidateFunction } from 'ajv';
import addFormatsModule from 'ajv-formats';
import { SCHEMA_FILES } from '../readmodel/events.js';

// ajv-formats is published as CommonJS: its default export is the plugin function.
const addFormats = addFormatsModule as unknown as (ajv: Ajv) => Ajv;

export type ValidationResult = { valid: true } | { valid: false; errors: string };

function describe(errors: readonly ErrorObject[] | null | undefined): string {
  return (errors ?? [])
    .map((e) => `${e.instancePath || '/'} ${e.message ?? 'invalide'}${'missingProperty' in e.params ? ` (${String(e.params.missingProperty)})` : ''}`)
    .join('; ');
}

/**
 * Validates event payloads against the contract JSON Schemas (`contracts/jsonschema`, draft-07, `$ref` to
 * `common.schema.json` resolved by `$id`). Schemas are loaded at startup from `EVENT_SCHEMAS_PATH`.
 */
export class EventSchemaValidator {
  private constructor(private readonly validators: ReadonlyMap<string, ValidateFunction>) {}

  static async load(directory: string): Promise<EventSchemaValidator> {
    const ajv = new Ajv({ allErrors: true, strict: false });
    addFormats(ajv);
    const files = (await readdir(directory)).filter((f) => f.endsWith('.schema.json'));
    const byFile = new Map<string, { $id: string }>();
    for (const file of files) {
      const schema = JSON.parse(await readFile(join(directory, file), 'utf8')) as { $id: string };
      ajv.addSchema(schema);
      byFile.set(file, schema);
    }
    const validators = new Map<string, ValidateFunction>();
    for (const [type, file] of Object.entries(SCHEMA_FILES)) {
      const schema = byFile.get(file);
      if (!schema) throw new Error(`Schéma JSON manquant pour ${type} : ${file}`);
      const validate = ajv.getSchema(schema.$id);
      if (!validate) throw new Error(`Schéma JSON non compilable : ${file}`);
      validators.set(type, validate);
    }
    return new EventSchemaValidator(validators);
  }

  hasSchema(type: string): boolean {
    return this.validators.has(type);
  }

  validate(type: string, data: unknown): ValidationResult {
    const validate = this.validators.get(type);
    if (!validate) return { valid: false, errors: `aucun schéma pour ${type}` };
    return validate(data) ? { valid: true } : { valid: false, errors: describe(validate.errors) };
  }
}
