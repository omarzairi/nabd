import {
  getNamedType,
  getNullableType,
  GraphQLError,
  isLeafType,
  isListType,
  isObjectType,
  Kind,
  type ASTVisitor,
  type DocumentNode,
  type FieldNode,
  type FragmentDefinitionNode,
  type GraphQLField,
  type GraphQLObjectType,
  type GraphQLSchema,
  type OperationDefinitionNode,
  type SelectionSetNode,
  type ValidationContext,
} from 'graphql';
import type { Plugin } from 'graphql-yoga';

/**
 * Protection against abusive queries (OWASP API4 — unrestricted resource consumption):
 *   - depth limit (validation rule, introspection fields ignored);
 *   - cost limit, evaluated with the operation variables just before execution;
 *   - introspection refused in production.
 */

const tooComplex = (message: string, nodes?: readonly FieldNode[] | OperationDefinitionNode) =>
  new GraphQLError(message, { nodes: nodes ?? null, extensions: { code: 'QUERY_TOO_COMPLEX' } });

function fragmentsOf(document: DocumentNode): Map<string, FragmentDefinitionNode> {
  const fragments = new Map<string, FragmentDefinitionNode>();
  for (const definition of document.definitions) {
    if (definition.kind === Kind.FRAGMENT_DEFINITION) fragments.set(definition.name.value, definition);
  }
  return fragments;
}

/** Depth of a selection set: `{ patient { id } }` has depth 2. Fragments are expanded, cycles ignored. */
export function selectionDepth(
  selectionSet: SelectionSetNode,
  fragments: ReadonlyMap<string, FragmentDefinitionNode>,
  depth = 0,
  visiting: ReadonlySet<string> = new Set(),
): number {
  let max = depth;
  for (const selection of selectionSet.selections) {
    if (selection.kind === Kind.FIELD) {
      if (selection.name.value.startsWith('__')) continue;
      max = Math.max(
        max,
        selection.selectionSet ? selectionDepth(selection.selectionSet, fragments, depth + 1, visiting) : depth + 1,
      );
    } else if (selection.kind === Kind.INLINE_FRAGMENT) {
      max = Math.max(max, selectionDepth(selection.selectionSet, fragments, depth, visiting));
    } else {
      const name = selection.name.value;
      const fragment = fragments.get(name);
      if (!fragment || visiting.has(name)) continue;
      max = Math.max(max, selectionDepth(fragment.selectionSet, fragments, depth, new Set([...visiting, name])));
    }
  }
  return max;
}

export function depthLimitRule(maxDepth: number) {
  return (context: ValidationContext): ASTVisitor => {
    const fragments = fragmentsOf(context.getDocument());
    return {
      OperationDefinition(operation) {
        const depth = selectionDepth(operation.selectionSet, fragments);
        if (depth > maxDepth) {
          context.reportError(
            tooComplex(`Requête trop profonde : ${depth} niveaux (maximum ${maxDepth}).`, operation),
          );
        }
      },
    };
  };
}

/** Refuses `__schema` / `__type` (introspection disabled in production). `__typename` stays allowed. */
export function noIntrospectionRule(context: ValidationContext): ASTVisitor {
  return {
    Field(node) {
      if (node.name.value === '__schema' || node.name.value === '__type') {
        context.reportError(
          new GraphQLError('Introspection désactivée en production.', {
            nodes: node,
            extensions: { code: 'FORBIDDEN' },
          }),
        );
      }
    },
  };
}

// ----------------------------------------------------------------------------------------------------------------
// Cost
// ----------------------------------------------------------------------------------------------------------------

/** Fields served by an upstream call (telemetry, CNAM mediation, portal) weigh more than read-model fields. */
const UPSTREAM_WEIGHT = 3;
const WEIGHTED_FIELDS: ReadonlySet<string> = new Set([
  'Patient.latestVitals',
  'Patient.news2',
  'Patient.riskLevel',
  'Patient.devices',
  'Patient.coverage',
  'Patient.currentTreatment',
  'Patient.upcomingAppointments',
  'Query.careHistory',
]);
/** Assumed size of a list field without a `first` argument. */
const DEFAULT_LIST_SIZE = 10;

function firstArgument(
  field: GraphQLField<unknown, unknown>,
  node: FieldNode,
  variables: Readonly<Record<string, unknown>>,
): number | null {
  const argument = node.arguments?.find((a) => a.name.value === 'first');
  if (argument?.value.kind === Kind.INT) return Number.parseInt(argument.value.value, 10);
  if (argument?.value.kind === Kind.VARIABLE) {
    const value = variables[argument.value.name.value];
    if (typeof value === 'number') return value;
  }
  const definition = field.args.find((a) => a.name === 'first') as
    | { defaultValue?: unknown; default?: { value?: unknown } }
    | undefined;
  const fallback = definition?.default?.value ?? definition?.defaultValue;
  return typeof fallback === 'number' ? fallback : null;
}

function selectionCost(
  selectionSet: SelectionSetNode,
  parent: GraphQLObjectType,
  multiplier: number,
  fragments: ReadonlyMap<string, FragmentDefinitionNode>,
  variables: Readonly<Record<string, unknown>>,
  visiting: ReadonlySet<string>,
): number {
  let total = 0;
  for (const selection of selectionSet.selections) {
    if (selection.kind === Kind.INLINE_FRAGMENT) {
      total += selectionCost(selection.selectionSet, parent, multiplier, fragments, variables, visiting);
      continue;
    }
    if (selection.kind === Kind.FRAGMENT_SPREAD) {
      const fragment = fragments.get(selection.name.value);
      if (fragment && !visiting.has(fragment.name.value)) {
        const next = new Set([...visiting, fragment.name.value]);
        total += selectionCost(fragment.selectionSet, parent, multiplier, fragments, variables, next);
      }
      continue;
    }
    const name = selection.name.value;
    if (name.startsWith('__')) continue;
    const field = parent.getFields()[name];
    if (!field) continue;
    const named = getNamedType(field.type);
    const weighted = WEIGHTED_FIELDS.has(`${parent.name}.${name}`);
    total += multiplier * (weighted ? UPSTREAM_WEIGHT : isLeafType(named) ? 0 : 1);
    if (selection.selectionSet && isObjectType(named)) {
      const first = firstArgument(field, selection, variables);
      const isList = isListType(getNullableType(field.type));
      const size = first ?? (isList && name !== 'edges' ? DEFAULT_LIST_SIZE : 1);
      total += selectionCost(selection.selectionSet, named, multiplier * Math.max(size, 0), fragments, variables, visiting);
    }
  }
  return total;
}

/** Estimated cost of the selected operation: Σ field weight × number of parent instances (list multipliers). */
export function estimateCost(
  schema: GraphQLSchema,
  document: DocumentNode,
  operationName: string | null | undefined,
  variables: Readonly<Record<string, unknown>> = {},
): number {
  const operations = document.definitions.filter(
    (d): d is OperationDefinitionNode => d.kind === Kind.OPERATION_DEFINITION,
  );
  const operation = operationName ? operations.find((o) => o.name?.value === operationName) : operations[0];
  if (!operation) return 0;
  const root = schema.getRootType(operation.operation);
  if (!root) return 0;
  return selectionCost(operation.selectionSet, root, 1, fragmentsOf(document), variables, new Set());
}

export interface QueryLimitSettings {
  maxDepth: number;
  maxCost: number;
  production: boolean;
}

export function useQueryLimits<TContext extends Record<string, any>>(settings: QueryLimitSettings): Plugin<TContext> {
  const reject = (cost: number) => ({
    errors: [tooComplex(`Requête trop coûteuse : coût estimé ${cost} (maximum ${settings.maxCost}).`)],
  });
  return {
    onValidate({ addValidationRule }) {
      addValidationRule(depthLimitRule(settings.maxDepth));
      if (settings.production) addValidationRule(noIntrospectionRule);
    },
    onExecute({ args, setResultAndStopExecution }) {
      const cost = estimateCost(args.schema, args.document, args.operationName, args.variableValues ?? {});
      if (cost > settings.maxCost) setResultAndStopExecution(reject(cost));
    },
    onSubscribe({ args, setResultAndStopExecution }) {
      const cost = estimateCost(args.schema, args.document, args.operationName, args.variableValues ?? {});
      if (cost > settings.maxCost) setResultAndStopExecution(reject(cost));
    },
  };
}
