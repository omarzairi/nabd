import { readFile } from 'node:fs/promises';
import { usePersistedOperations } from '@graphql-yoga/plugin-persisted-operations';
import type { Plugin } from 'graphql-yoga';

const notPersisted = {
  message: 'Document non persisté refusé : seuls les documents persistés sont acceptés.',
  extensions: { code: 'PERSISTED_QUERY_NOT_FOUND' },
};

/**
 * Persisted-documents allow-list (spec §6.3 « documents persistés en production »): when configured, only the
 * documents of the list can run, designated by their SHA-256 (`extensions.persistedQuery.sha256Hash` or
 * `documentId`); arbitrary documents are refused with `PERSISTED_QUERY_NOT_FOUND`.
 */
export function usePersistedDocuments<TContext extends Record<string, any>>(
  documents: ReadonlyMap<string, string>,
): Plugin<TContext> {
  return usePersistedOperations<TContext>({
    allowArbitraryOperations: false,
    getPersistedOperation: (key) => documents.get(key) ?? null,
    customErrors: { notFound: notPersisted, persistedQueryOnly: notPersisted, keyNotFound: notPersisted },
  });
}

/** Reads the allow-list file: a JSON object `{ "<sha256>": "<document>" }` (GraphQL Codegen client preset format). */
export async function loadPersistedDocuments(path: string): Promise<ReadonlyMap<string, string>> {
  const parsed = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  const entries = Object.entries(parsed).filter((e): e is [string, string] => typeof e[1] === 'string');
  if (entries.length === 0) throw new Error(`Liste de documents persistés vide ou invalide : ${path}`);
  return new Map(entries);
}
