import type { CodegenConfig } from '@graphql-codegen/cli';

// Typed GraphQL documents generated from the SDL contract (client preset) — `npm run codegen:graphql`.
const config: CodegenConfig = {
  schema: '../contracts/graphql/clinical-dashboard.graphql',
  documents: ['src/api/graphql/documents/**/*.ts'],
  ignoreNoDocuments: false,
  generates: {
    'src/api/graphql/generated/': {
      preset: 'client',
      presetConfig: { fragmentMasking: false },
      config: {
        useTypeImports: true,
        enumsAsTypes: true,
        skipTypename: true,
        scalars: { DateTime: 'string', Date: 'string', Millimes: 'number' },
      },
    },
  },
};

export default config;
