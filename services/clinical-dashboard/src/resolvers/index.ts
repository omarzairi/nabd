import type { Resolvers } from '../generated/graphql.js';
import { DateScalar, DateTimeScalar, MillimesScalar } from '../schema/scalars.js';
import type { GraphQLContext } from './context.js';
import { Mutation } from './mutation.js';
import { Patient } from './patient.js';
import { Query } from './query.js';
import { Subscription } from './subscription.js';
import { AiAnomaly, Alert, Intervention, News2Assessment } from './types.js';

export const resolvers: Resolvers<GraphQLContext> = {
  DateTime: DateTimeScalar,
  Date: DateScalar,
  Millimes: MillimesScalar,
  Query,
  Mutation,
  Subscription,
  Patient,
  Alert,
  AiAnomaly,
  Intervention,
  News2Assessment,
};
