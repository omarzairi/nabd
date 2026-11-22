import { InMemoryReadModelRepository } from '../../src/readmodel/memory-repository.js';
import { repositoryContract } from './repository-contract.js';

repositoryContract('in-memory', async () => new InMemoryReadModelRepository());
