import { defaultFieldResolver, type GraphQLFieldConfig, type GraphQLObjectType, type GraphQLSchema } from 'graphql';
import { getDirective, MapperKind, mapSchema } from '@graphql-tools/utils';
import { assertRoles, canSeeSensitive, type SchemaRole } from '../auth/policies.js';
import type { Principal } from '../auth/principal.js';

const ROOT_TYPES = new Set(['Query', 'Mutation', 'Subscription']);

interface AuthAware {
  principal: Principal;
}

/**
 * Schema transform implementing the contract directive `@auth(roles: [Role!]!)` (field or object):
 *   - on a root operation field: the caller must hold one of the roles, otherwise `FORBIDDEN`;
 *   - on any other field: the value is masked (`null`) for callers without one of the roles (field-level
 *     authorisation of sensitive data, spec §6.3).
 */
export function applyAuthDirective(schema: GraphQLSchema): GraphQLSchema {
  return mapSchema(schema, {
    [MapperKind.OBJECT_FIELD]: (fieldConfig, _fieldName, typeName, mappedSchema) => {
      const type = mappedSchema.getType(typeName) as GraphQLObjectType;
      const directive =
        getDirective(mappedSchema, fieldConfig, 'auth')?.[0] ?? getDirective(mappedSchema, type, 'auth')?.[0];
      if (!directive) return fieldConfig;
      const roles = directive.roles as SchemaRole[];
      const resolve = fieldConfig.resolve ?? defaultFieldResolver;

      if (ROOT_TYPES.has(typeName)) {
        const guarded: GraphQLFieldConfig<unknown, AuthAware> = {
          ...fieldConfig,
          resolve: (source, args, context, info) => {
            assertRoles(context.principal, roles);
            return resolve(source, args, context, info);
          },
        };
        const subscribe = fieldConfig.subscribe;
        if (subscribe) {
          guarded.subscribe = (source, args, context, info) => {
            assertRoles(context.principal, roles);
            return subscribe(source, args, context, info);
          };
        }
        return guarded;
      }

      return {
        ...fieldConfig,
        resolve: (source, args, context: AuthAware, info) =>
          canSeeSensitive(context.principal, roles) ? resolve(source, args, context, info) : null,
      };
    },
  });
}
