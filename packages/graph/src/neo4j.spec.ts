// Runs the store contract against a real Neo4j. Optional: it runs only when
// NEO4J_TEST_URI is set, and never in CI by default. It clears the database
// it is pointed at, so point it at a throwaway one, for example:
//
//   docker run -d --rm -p 17687:7687 -e NEO4J_AUTH=neo4j/kit-test-password neo4j:5.26-community
//   NEO4J_TEST_URI=bolt://localhost:17687 NEO4J_TEST_PASSWORD=kit-test-password npx nx run graph:test

import { Neo4jStore } from './neo4j-store.js';
import { storeContract } from './store.test-support.js';

const uri = process.env.NEO4J_TEST_URI;

if (!uri) {
  describe.skip('GraphStore contract: neo4j (set NEO4J_TEST_URI to run)', () => {
    it('is skipped', () => undefined);
  });
} else {
  storeContract(
    'neo4j',
    async () => {
      const store = new Neo4jStore({
        uri,
        user: process.env.NEO4J_TEST_USER ?? 'neo4j',
        password: process.env.NEO4J_TEST_PASSWORD ?? '',
      });
      await store.clear();
      return store;
    },
    async (store) => {
      await (store as Neo4jStore).clear();
      await store.close();
    },
  );
}
