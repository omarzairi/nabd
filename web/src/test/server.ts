import { setupServer } from 'msw/node';

/** In-process HTTP mock of the gateway (MSW). Each test registers the handlers it needs. */
export const server = setupServer();

export const GATEWAY = 'http://localhost:8000';
